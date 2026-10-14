// Coleta dos sinais que o servidor ja consegue medir (roadmap 4.3). Cada
// coletor so le o banco e devolve os sinais ativos; quem soma e decide e
// pontuacao.js. Listas de IP de Tor/datacenter ainda nao entram: dependem de
// bases externas. O fingerprint do navegador entra so como sinal fraco.
const { sha256, faixaIp } = require('../sessao');
const { distanciaKm, distanciaHoras } = require('./geografia');

const sinal = (nome, peso, extra = {}) => ({ sinal: nome, peso, ...extra });

async function sinaisDeFalhas(pool, ctx, cfg) {
  const [porCliente, porIp, emails] = await Promise.all([
    ctx.clienteId == null ? { rows: [{ n: 0 }] } : pool.query(
      `SELECT count(*)::int AS n FROM logs_auditoria
        WHERE cliente_id = $1 AND acao = 'login_falhou'
          AND criado_em > now() - make_interval(mins => $2)`,
      [ctx.clienteId, cfg.JANELA_FALHAS_MIN]),
    // So falhas contra OUTRAS contas (ou e-mails que nem existem): as senhas
    // erradas desta propria conta ja pontuam em falhas_recentes, e contar de
    // novo aqui faria um erro de digitacao valer como dois indicios de ataque.
    !ctx.ip ? { rows: [{ n: 0 }] } : pool.query(
      `SELECT count(*)::int AS n FROM logs_auditoria
        WHERE ip = $1 AND acao = 'login_falhou'
          AND cliente_id IS DISTINCT FROM $3
          AND criado_em > now() - make_interval(mins => $2)`,
      [ctx.ip, cfg.JANELA_FALHAS_MIN, ctx.clienteId]),
    !ctx.ip ? { rows: [{ n: 0 }] } : pool.query(
      `SELECT count(DISTINCT detalhes->>'email')::int AS n FROM logs_auditoria
        WHERE ip = $1 AND acao = 'login_falhou'
          AND criado_em > now() - make_interval(mins => $2)`,
      [ctx.ip, cfg.JANELA_STUFFING_MIN]),
  ]);
  const out = [];
  if (porCliente.rows[0].n >= cfg.FALHAS_CLIENTE) out.push(sinal('falhas_recentes', cfg.PESOS.falhas_recentes));
  if (porIp.rows[0].n >= cfg.FALHAS_IP) out.push(sinal('sucesso_apos_falhas_ip', cfg.PESOS.sucesso_apos_falhas_ip));
  if (emails.rows[0].n >= cfg.EMAILS_DISTINTOS_STUFFING) out.push(sinal('credential_stuffing', cfg.PESOS.credential_stuffing));
  return out;
}

async function sinaisDeHistorico(pool, ctx, cfg) {
  const { rows: [{ n }] } = await pool.query(
    'SELECT count(*)::int AS n FROM sessoes WHERE cliente_id = $1', [ctx.clienteId]);
  // Primeiro acesso: nao ha padrao para comparar, entao novidade nao pontua.
  if (n === 0) return { primeiroAcesso: true, sinais: [] };

  const faixa = faixaIp(ctx.ip);
  const agente = sha256(String(ctx.userAgent || ''));
  const [disp, ip, ag, horas, agora] = await Promise.all([
    typeof ctx.cookieDispositivo === 'string' && ctx.cookieDispositivo
      ? pool.query(`SELECT fingerprint_hash FROM dispositivos WHERE cookie_hash = $1 AND cliente_id = $2 AND revogado_em IS NULL`,
        [sha256(ctx.cookieDispositivo), ctx.clienteId])
      : { rowCount: 0 },
    faixa ? pool.query(
      `SELECT 1 FROM sessoes WHERE cliente_id = $1 AND ip_faixa = $2
          AND criada_em > now() - make_interval(days => $3) LIMIT 1`,
      [ctx.clienteId, faixa, cfg.DIAS_HISTORICO]) : { rowCount: 1 },
    pool.query(
      `SELECT 1 FROM sessoes WHERE cliente_id = $1 AND agente_hash = $2
          AND criada_em > now() - make_interval(days => $3) LIMIT 1`,
      [ctx.clienteId, agente, cfg.DIAS_HISTORICO]),
    pool.query(
      `SELECT EXTRACT(hour FROM criada_em AT TIME ZONE $2)::int AS h FROM sessoes
        WHERE cliente_id = $1 AND criada_em > now() - make_interval(days => $3)`,
      [ctx.clienteId, cfg.FUSO, cfg.DIAS_HISTORICO]),
    pool.query(`SELECT EXTRACT(hour FROM now() AT TIME ZONE $1)::int AS h`, [cfg.FUSO]),
  ]);

  const out = [];
  if (!disp.rowCount) out.push(sinal('dispositivo_novo', cfg.PESOS.dispositivo_novo));
  else {
    // So compara quando o dispositivo ja tem impressao gravada. Sem ela (conta
    // antiga ou navegador que nunca enviou), nao ha o que comparar.
    const guardada = disp.rows[0].fingerprint_hash;
    if (guardada && !ctx.fingerprint) out.push(sinal('fingerprint_ausente', cfg.PESOS.fingerprint_ausente));
    else if (guardada && ctx.fingerprint !== guardada) out.push(sinal('fingerprint_diferente', cfg.PESOS.fingerprint_diferente));
  }
  if (!ip.rowCount) out.push(sinal('ip_faixa_nova', cfg.PESOS.ip_faixa_nova));
  if (!ag.rowCount) out.push(sinal('agente_diferente', cfg.PESOS.agente_diferente));
  if (horas.rowCount >= cfg.SESSOES_MIN_HORARIO) {
    const h = agora.rows[0].h;
    const perto = horas.rows.some((r) => distanciaHoras(r.h, h) <= cfg.FOLGA_HORARIO_H);
    if (!perto) out.push(sinal('horario_fora_padrao', cfg.PESOS.horario_fora_padrao));
  }
  return { primeiroAcesso: false, sinais: out };
}

async function sinalDeViagem(pool, ctx, cfg, geoArredondada) {
  if (!geoArredondada || ctx.clienteId == null) return [];
  const { rows } = await pool.query(
    `SELECT geo_lat AS lat, geo_lon AS lon, EXTRACT(EPOCH FROM now() - criado_em) AS seg
       FROM eventos_risco WHERE cliente_id = $1 AND geo_lat IS NOT NULL
      ORDER BY criado_em DESC LIMIT 1`, [ctx.clienteId]);
  if (!rows[0]) return [];
  const km = distanciaKm({ lat: rows[0].lat, lon: rows[0].lon }, geoArredondada);
  // Tempo minimo de 1 minuto: evita dividir por zero e velocidade absurda de
  // duas leituras quase simultaneas com localizacao imprecisa.
  const horas = Math.max(Number(rows[0].seg), 60) / 3600;
  if (km >= cfg.DISTANCIA_MIN_KM && km / horas > cfg.VELOCIDADE_MAX_KMH) {
    return [sinal('viagem_impossivel', cfg.PESOS.viagem_impossivel, { km: Math.round(km) })];
  }
  return [];
}

// Pais que a conta nunca usou nos ultimos DIAS_HISTORICO dias. A referencia sao
// os eventos de login ja avaliados com pais conhecido, sem os que a regra
// teria negado (um atacante nao pode "ensinar" um pais novo para a conta).
// Sem nenhum evento com pais no historico, nao ha o que comparar.
async function sinalDePais(pool, ctx, cfg, geoArredondada) {
  if (!geoArredondada || !geoArredondada.pais || ctx.clienteId == null) return [];
  const { rows: [r] } = await pool.query(
    `SELECT count(*)::int AS total, count(*) FILTER (WHERE geo_pais = $2)::int AS deste
       FROM eventos_risco
      WHERE cliente_id = $1 AND momento = 'login' AND geo_pais IS NOT NULL
        AND decisao_sombra <> 'negar'
        AND criado_em > now() - make_interval(days => $3)`,
    [ctx.clienteId, geoArredondada.pais, cfg.DIAS_HISTORICO]);
  return r.total > 0 && r.deste === 0 ? [sinal('pais_novo', cfg.PESOS.pais_novo, { pais: geoArredondada.pais })] : [];
}

// Sem o cabecalho (cliente antigo ou chamada direta) nao ha o que medir: nao pontua.
function sinalDeComportamento(ctx, cfg) {
  const c = ctx.comportamento;
  if (!c || c.tempoMs >= cfg.PREENCHIMENTO_MIN_MS) return [];
  return [sinal('preenchimento_instantaneo', cfg.PESOS.preenchimento_instantaneo, { tempoMs: c.tempoMs, teclas: c.teclas })];
}

async function coletarLogin(pool, ctx, cfg, geoArredondada) {
  const [falhas, hist, viagem, pais] = await Promise.all([
    sinaisDeFalhas(pool, ctx, cfg),
    sinaisDeHistorico(pool, ctx, cfg),
    sinalDeViagem(pool, ctx, cfg, geoArredondada),
    sinalDePais(pool, ctx, cfg, geoArredondada),
  ]);
  return { sinais: [...falhas, ...hist.sinais, ...viagem, ...pais, ...sinalDeComportamento(ctx, cfg)], regras: [] };
}

async function coletarAcao(pool, ctx, cfg) {
  const sinais = [];
  const regras = [];
  const valor = Number.isSafeInteger(ctx.valorCentavos) ? ctx.valorCentavos : 0;
  const limiarValor = Math.floor((cfg.LIMITE_OPERACAO_CENTAVOS * cfg.PERTO_LIMITE_PCT) / 100);

  const [sessao, conhecido, repeticao, credencial] = await Promise.all([
    ctx.sessaoId ? pool.query(
      `SELECT agente_hash, ip_faixa, EXTRACT(EPOCH FROM now() - criada_em) AS idade
         FROM sessoes WHERE id = $1 AND cliente_id = $2`, [ctx.sessaoId, ctx.clienteId]) : { rows: [] },
    ctx.destinoContaId ? pool.query(
      `SELECT 1 FROM lancamentos l JOIN operacoes o ON o.id = l.operacao_id
        WHERE o.cliente_id = $1 AND o.tipo = $3 AND o.estado = 'concluida'
          AND l.conta_id = $2 AND l.sentido = 'C' LIMIT 1`,
      [ctx.clienteId, ctx.destinoContaId, ctx.acao]) : { rowCount: 1 },
    valor >= limiarValor ? pool.query(
      `SELECT count(*)::int AS n FROM operacoes o
         JOIN lancamentos l ON l.operacao_id = o.id AND l.sentido = 'D'
        WHERE o.cliente_id = $1 AND o.tipo = ANY($2) AND o.estado = 'concluida'
          AND o.criada_em > now() - interval '24 hours' AND l.valor_centavos >= $3`,
      [ctx.clienteId, cfg.ACOES_AVALIADAS, limiarValor]) : { rows: [{ n: 0 }] },
    valor >= cfg.VALOR_ALTO_CENTAVOS ? pool.query(
      `SELECT 1 FROM logs_auditoria WHERE cliente_id = $1 AND acao = 'troca_senha'
          AND criado_em > now() - make_interval(hours => $2) LIMIT 1`,
      [ctx.clienteId, cfg.CREDENCIAL_RECENTE_H]) : { rowCount: 0 },
  ]);

  const s = sessao.rows[0];
  if (s) {
    if (s.agente_hash && s.agente_hash !== sha256(String(ctx.userAgent || ''))) {
      sinais.push(sinal('sessao_navegador_mudou', cfg.PESOS.sessao_navegador_mudou));
    }
    const faixa = faixaIp(ctx.ip);
    if (faixa && s.ip_faixa && faixa !== s.ip_faixa) {
      sinais.push(sinal('sessao_ip_mudou', cfg.PESOS.sessao_ip_mudou));
    }
    if (Number(s.idade) < cfg.SEGUNDOS_VELOCIDADE) {
      sinais.push(sinal('velocidade_nao_humana', cfg.PESOS.velocidade_nao_humana));
    }
  }
  if (!conhecido.rowCount) sinais.push(sinal('destinatario_novo', cfg.PESOS.destinatario_novo));
  if (repeticao.rows[0].n >= 1 && valor >= limiarValor) {
    sinais.push(sinal('valor_perto_do_limite', cfg.PESOS.valor_perto_do_limite));
  }
  if (credencial.rowCount) {
    regras.push({ regra: 'credencial_recente_valor_alto', decisao: 'negar' });
  }
  return { sinais, regras };
}

module.exports = { coletarLogin, coletarAcao };
