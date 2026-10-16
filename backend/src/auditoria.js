const net = require('net');
const { pool } = require('./db');
const blob = require('./blob');

// Registra uma acao de auditoria em dois lugares, como decidido pela
// equipe: tabela logs_auditoria no Postgres (consulta rapida pela app) e
// arquivo em texto no container "logs-auditoria" do Blob (fonte
// somente-leitura para a Laura, que so tem acesso de leitura ali).
//
// Nunca deixa uma falha de log derrubar a requisicao principal: auditoria e
// importante, mas nao pode ser motivo de indisponibilidade do banco.

const { sanitizar } = require('./sanitizar');
const retencao = require('./retencaoAuditoria');

// Teto dos "detalhes" ja sanitizados, em caracteres de JSON. Os detalhes de
// hoje cabem em poucas centenas; o teto so impede que um valor inesperado
// infle o Postgres e o Blob a cada requisicao. Passou disso, grava so o
// inicio, marcado como truncado.
const LIMITE_DETALHES = 2000;

function limitarTamanho(detalhes) {
  const json = JSON.stringify(detalhes);
  if (json === undefined || json.length <= LIMITE_DETALHES) return detalhes;
  return { truncado: true, tamanhoOriginal: json.length, inicio: json.slice(0, LIMITE_DETALHES) };
}

// Valor bruto de ip/acao que nao passou na validacao: vai para os detalhes,
// sanitizado e curto, para nao sumir com a pista nem gravar lixo grande.
const LIMITE_BRUTO = 64;
const bruto = (v) => sanitizar(String(v)).slice(0, LIMITE_BRUTO);

// ip invalido vira null e acao fora do formato vira 'acao_invalida', com o
// valor original nos detalhes. O evento nunca e descartado.
function validarGravacao(acao, ip) {
  const extras = {};
  let ipOk = ip;
  if (ip !== null && ip !== undefined && !(typeof ip === 'string' && net.isIP(ip))) {
    ipOk = null;
    extras.ipBruto = bruto(ip);
  }
  let acaoOk = acao;
  if (!(typeof acao === 'string' && FORMATO_ACAO.test(acao))) {
    acaoOk = 'acao_invalida';
    extras.acaoOriginal = acao === null || acao === undefined ? null : bruto(acao);
  }
  return { acao: acaoOk, ip: ipOk ?? null, extras };
}

async function registrarAuditoria({ clienteId = null, acao: acaoRecebida, detalhes = {}, ip: ipRecebido = null }) {
  const { acao, ip, extras } = validarGravacao(acaoRecebida, ipRecebido);
  let detalhesSeguros = limitarTamanho(sanitizar(detalhes));
  // Os extras entram depois do teto, para nao se perderem num truncamento.
  if (Object.keys(extras).length) {
    const base = detalhesSeguros && typeof detalhesSeguros === 'object' && !Array.isArray(detalhesSeguros)
      ? detalhesSeguros : { valor: detalhesSeguros };
    detalhesSeguros = { ...base, ...extras };
  }

  // A mensagem de erro tambem passa pelo filtro: um erro do pg ou do Azure
  // pode trazer string de conexao ou chave, e o console vai pro log do App
  // Service.
  try {
    await pool.query(
      `INSERT INTO logs_auditoria (cliente_id, acao, detalhes, ip) VALUES ($1, $2, $3, $4)`,
      [clienteId, acao, JSON.stringify(detalhesSeguros), ip]
    );
  } catch (err) {
    console.error('Falha ao gravar auditoria no Postgres:', sanitizar(err.message));
  }

  try {
    const linha = JSON.stringify({
      timestamp: new Date().toISOString(),
      clienteId,
      acao,
      detalhes: detalhesSeguros,
      ip,
    });
    await blob.anexarLog(linha);
  } catch (err) {
    console.error('Falha ao gravar auditoria no Blob Storage:', sanitizar(err.message));
  }

  dispararRetencao();
}

// Retencao: no maximo uma vez por dia por processo, sem esperar e sem
// atrasar a requisicao. O proprio expurgo fica registrado na auditoria.
let ultimaRetencao = 0;
function dispararRetencao() {
  const agora = Date.now();
  if (agora - ultimaRetencao < retencao.INTERVALO_MS) return;
  ultimaRetencao = agora;
  retencao.expurgarAntigos()
    .then(({ removidos, dias }) => {
      if (removidos > 0) {
        return registrarAuditoria({ acao: 'auditoria_expurgada', detalhes: { removidos, dias } });
      }
      return undefined;
    })
    .catch((err) => console.error('Falha no expurgo da auditoria:', sanitizar(String(err && err.message))));
}

// --- Consulta ------------------------------------------------------------------
// Por enquanto so pelo script db/consultarAuditoria.js (sem rota na API: o app
// ainda nao tem papel de auditor). Paginacao por cursor (id), do mais novo para
// o mais antigo: rapida em tabela grande e sem repetir linha quando chegam logs
// novos entre uma pagina e outra.
const CONSULTA = { LIMITE_PADRAO: 50, LIMITE_MAXIMO: 200, DIAS_PADRAO: 7, DIAS_MAXIMO: 90 };
const DIA_MS = 24 * 60 * 60 * 1000;

// Mesmo formato de todas as acoes gravadas, ate o tamanho da coluna. Nao e lista
// fechada para nao travar quando alguem criar uma acao nova; o valor vai sempre
// como parametro, nunca no texto do SQL.
const FORMATO_ACAO = /^[a-z0-9_]{1,60}$/;

function inteiroPositivo(v) {
  if (!/^\d+$/.test(String(v))) return null;
  const n = Number(v);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

function lerData(v) {
  if (!(v instanceof Date) && typeof v !== 'string') return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

// Valida e completa os filtros. Lanca um Error com todos os problemas de uma vez.
function validarFiltrosConsulta(brutos = {}, agora = new Date()) {
  const erros = [];
  const f = {};
  const presente = (v) => v !== undefined && v !== null && v !== '';

  if (presente(brutos.clienteId)) {
    f.clienteId = inteiroPositivo(brutos.clienteId);
    if (!f.clienteId) erros.push('clienteId precisa ser um inteiro positivo');
  }
  if (presente(brutos.acao)) {
    f.acao = String(brutos.acao);
    if (!FORMATO_ACAO.test(f.acao)) erros.push('acao so aceita letras minusculas, numeros e "_" (ate 60)');
  }
  if (presente(brutos.ip)) {
    f.ip = String(brutos.ip);
    if (!net.isIP(f.ip)) erros.push('ip invalido');
  }
  if (presente(brutos.cursor)) {
    f.cursor = inteiroPositivo(brutos.cursor);
    if (!f.cursor) erros.push('cursor precisa ser um inteiro positivo');
  }
  f.limite = CONSULTA.LIMITE_PADRAO;
  if (presente(brutos.limite)) {
    f.limite = inteiroPositivo(brutos.limite);
    if (!f.limite || f.limite > CONSULTA.LIMITE_MAXIMO) {
      erros.push(`limite precisa ser um inteiro entre 1 e ${CONSULTA.LIMITE_MAXIMO}`);
    }
  }

  f.ate = presente(brutos.ate) ? lerData(brutos.ate) : agora;
  if (!f.ate) erros.push('ate precisa ser uma data valida');
  f.de = presente(brutos.de) ? lerData(brutos.de) : (f.ate && new Date(f.ate.getTime() - CONSULTA.DIAS_PADRAO * DIA_MS));
  if (!f.de) erros.push('de precisa ser uma data valida');
  if (f.de && f.ate) {
    if (f.de >= f.ate) erros.push('de precisa ser anterior a ate');
    else if (f.ate - f.de > CONSULTA.DIAS_MAXIMO * DIA_MS) erros.push(`periodo maximo e de ${CONSULTA.DIAS_MAXIMO} dias`);
  }

  if (erros.length) throw new Error(`Filtros invalidos: ${erros.join('; ')}.`);
  return f;
}

// Devolve { registros, proximoCursor, filtros }. proximoCursor e null quando
// nao ha mais registros; senao, e o valor a passar como cursor na proxima pagina.
// `pool` e qualquer objeto com query() (o pool da app ou um Client do pg).
async function consultarAuditoria(brutos, { pool: banco = pool, agora } = {}) {
  const f = validarFiltrosConsulta(brutos, agora);
  const condicoes = [];
  const params = [];
  const filtrar = (coluna, operador, valor) => {
    params.push(valor);
    condicoes.push(`${coluna} ${operador} $${params.length}`);
  };
  filtrar('criado_em', '>=', f.de);
  filtrar('criado_em', '<', f.ate);
  if (f.clienteId) filtrar('cliente_id', '=', f.clienteId);
  if (f.acao) filtrar('acao', '=', f.acao);
  if (f.ip) filtrar('ip', '=', f.ip);
  if (f.cursor) filtrar('id', '<', f.cursor);
  params.push(f.limite + 1); // um a mais so para saber se existe proxima pagina

  const { rows } = await banco.query(
    `SELECT id, cliente_id, acao, detalhes, ip, criado_em
       FROM logs_auditoria
      WHERE ${condicoes.join(' AND ')}
      ORDER BY id DESC
      LIMIT $${params.length}`,
    params
  );
  const registros = rows.slice(0, f.limite).map((r) => ({
    id: Number(r.id),
    clienteId: r.cliente_id,
    acao: r.acao,
    detalhes: sanitizar(r.detalhes),
    ip: r.ip,
    criadoEm: new Date(r.criado_em).toISOString(),
  }));
  const proximoCursor = rows.length > f.limite ? registros[registros.length - 1].id : null;
  return { registros, proximoCursor, filtros: f };
}

module.exports = {
  registrarAuditoria, sanitizar, LIMITE_DETALHES,
  consultarAuditoria, validarFiltrosConsulta, CONSULTA,
};
