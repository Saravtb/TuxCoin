// Consulta aos logs de auditoria no Postgres (so leitura):
//   npm run auditoria:consultar                                -> ultimos 7 dias, 50 registros
//   npm run auditoria:consultar -- --cliente 3 --acao login_falhou
//   npm run auditoria:consultar -- --dias 30 --ip 1.2.3.4 --limite 100
//   npm run auditoria:consultar -- --de 2026-10-01 --ate 2026-10-15
//   npm run auditoria:consultar -- --cursor 12345              -> proxima pagina
//   --json                                                     -> saida em JSON
//
// Datas em UTC; --ate inclui o dia inteiro. Periodo maximo de 90 dias, limite
// maximo de 200 por pagina. Quando ha mais registros, o comando mostra o
// --cursor da proxima pagina (repita os mesmos filtros com ele).
//
// Usa a DATABASE_URL (o usuario da aplicacao tem SELECT em logs_auditoria):
// nao precisa da credencial de administrador. Cada consulta fica registrada
// na propria auditoria (acao auditoria_consultada).

const DIA_MS = 24 * 60 * 60 * 1000;
const DATA = /^\d{4}-\d{2}-\d{2}$/;
const COM_VALOR = { '--cliente': 'clienteId', '--acao': 'acao', '--ip': 'ip', '--limite': 'limite', '--cursor': 'cursor' };

function lerDia(texto, opcao) {
  const d = DATA.test(texto) ? new Date(`${texto}T00:00:00Z`) : null;
  if (!d || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== texto) {
    throw new Error(`${opcao} precisa ser uma data AAAA-MM-DD`);
  }
  return d;
}

// Le as opcoes da linha de comando. Valida a forma (opcao conhecida, valor
// presente, datas); os limites dos filtros quem confere e consultarAuditoria.
function lerOpcoes(argv, agora = new Date()) {
  const filtros = {};
  let json = false;
  let dias; let de; let ate;
  for (let i = 0; i < argv.length; i++) {
    const opcao = argv[i];
    if (opcao === '--json') { json = true; continue; }
    if (!(opcao in COM_VALOR) && !['--dias', '--de', '--ate'].includes(opcao)) {
      throw new Error(`Opcao desconhecida: ${opcao}`);
    }
    const valor = argv[i + 1];
    if (valor === undefined || valor.startsWith('--')) throw new Error(`${opcao} precisa de um valor`);
    i++;
    if (opcao === '--dias') dias = valor;
    else if (opcao === '--de') de = lerDia(valor, '--de');
    else if (opcao === '--ate') ate = new Date(lerDia(valor, '--ate').getTime() + DIA_MS);
    else filtros[COM_VALOR[opcao]] = valor;
  }
  if (dias !== undefined) {
    if (de || ate) throw new Error('Use --dias ou --de/--ate, nao os dois');
    const n = Number(dias);
    if (!/^\d+$/.test(dias) || n < 1) throw new Error('--dias precisa ser um inteiro positivo');
    filtros.ate = agora;
    filtros.de = new Date(agora.getTime() - n * DIA_MS);
  } else {
    if (ate) filtros.ate = ate;
    if (de) filtros.de = de;
  }
  return { filtros, json };
}

function formatarRegistro(r) {
  const cliente = r.clienteId == null ? '-' : r.clienteId;
  return `${r.criadoEm}  #${r.id}  cliente=${cliente}  ${r.acao}  ip=${r.ip || '-'}  ${JSON.stringify(r.detalhes || {})}`;
}

// O que vai para o registro auditoria_consultada: os filtros ja validados.
function resumirFiltros(f) {
  return {
    de: f.de.toISOString(), ate: f.ate.toISOString(), limite: f.limite,
    clienteId: f.clienteId || null, acao: f.acao || null, ip: f.ip || null, cursor: f.cursor || null,
  };
}

async function main() {
  const { filtros, json } = lerOpcoes(process.argv.slice(2));
  require('dotenv').config();
  const { pool } = require('../src/db');
  const { consultarAuditoria, registrarAuditoria } = require('../src/auditoria');
  try {
    const r = await consultarAuditoria(filtros, { pool });
    await registrarAuditoria({
      acao: 'auditoria_consultada',
      detalhes: { origem: 'script', filtros: resumirFiltros(r.filtros), quantidade: r.registros.length },
    });
    if (json) {
      console.log(JSON.stringify({ registros: r.registros, proximoCursor: r.proximoCursor }, null, 2));
      return;
    }
    const f = r.filtros;
    console.log(`Logs de ${f.de.toISOString()} ate ${f.ate.toISOString()}: ${r.registros.length} registro(s)`);
    for (const reg of r.registros) console.log(formatarRegistro(reg));
    if (r.proximoCursor) {
      console.log(`Ha mais registros. Repita os mesmos filtros com --cursor ${r.proximoCursor}`);
    }
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  main().catch((e) => { console.error(e.message); process.exitCode = 1; });
}

module.exports = { lerOpcoes, formatarRegistro, resumirFiltros };
