// Motor de risco (roadmap 4.3). avaliar(contexto) devolve
//   { decisao, decisaoSombra, pontos, motivos: [nomes], modo }
// No modo observacao a decisao e sempre 'permitir'; a que teria sido tomada
// fica em decisaoSombra, e cada avaliacao e gravada em eventos_risco.
// Falha do proprio motor: na observacao libera (nao pode derrubar o login);
// na imposicao pede segundo fator, nunca libera nem nega no escuro.
const CFG = require('./config');
const { DECISOES, modoAtual } = require('./modo');
const { pontuar, decisaoDoLogin } = require('./pontuacao');
const { coletarLogin, coletarAcao } = require('./sinais');
const { faixaIp } = require('../sessao');

const TEXTO_AVISO = {
  tipo: 'atividade_incomum',
  titulo: 'Atividade incomum na sua conta',
  corpo: 'Notamos um acesso ou uma operação diferente do seu padrão. Se não foi você, troque a senha e encerre os dispositivos que você não reconhece.',
};

// Localizacao arredondada (1 casa decimal, cerca de 11 km): suficiente para
// medir distancia e pouco precisa para identificar alguem (LGPD).
function arredondarGeo(geo) {
  if (!geo || !Number.isFinite(geo.lat) || !Number.isFinite(geo.lon)) return null;
  return { pais: geo.pais || null, lat: Math.round(geo.lat * 10) / 10, lon: Math.round(geo.lon * 10) / 10 };
}

function simples(decisao, motivo, modo) {
  return { decisao, decisaoSombra: decisao, pontos: 0, motivos: [motivo], modo };
}

async function gravarEvento(pool, ctx, r, geo) {
  await pool.query(
    `INSERT INTO eventos_risco (cliente_id, sessao_id, momento, acao, pontos, decisao, decisao_sombra, modo,
                                motivos, valor_centavos, ip_faixa, geo_pais, geo_lat, geo_lon)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,$11,$12,$13,$14)`,
    [ctx.clienteId, ctx.sessaoId || null, ctx.momento, ctx.acao || null, r.pontos, r.decisao, r.decisaoSombra,
      r.modo, JSON.stringify(r.detalhes), Number.isSafeInteger(ctx.valorCentavos) ? ctx.valorCentavos : null,
      faixaIp(ctx.ip), geo && geo.pais, geo && geo.lat, geo && geo.lon]);
}

async function avisarSeNegar(pool, ctx, r, cfg, notificar) {
  if (r.decisaoSombra !== DECISOES.NEGAR) return;
  const { rowCount } = await pool.query(
    `SELECT 1 FROM notificacoes WHERE cliente_id = $1 AND tipo = $2
        AND criada_em > now() - make_interval(mins => $3) LIMIT 1`,
    [ctx.clienteId, TEXTO_AVISO.tipo, cfg.NOTIFICAR_A_CADA_MIN]);
  if (!rowCount) await notificar(ctx.clienteId, TEXTO_AVISO);
}

async function avaliar(ctx = {}, deps = {}) {
  const modo = modoAtual(ctx.momento);
  const cfg = deps.cfg || CFG;
  try {
    if (ctx.momento !== 'login' && ctx.momento !== 'acao') return simples(DECISOES.PERMITIR, 'contexto_invalido', modo);
    if (!Number.isInteger(ctx.clienteId)) {
      return simples(DECISOES.PERMITIR, ctx.momento === 'acao' ? 'operacao_interna' : 'sem_cliente', modo);
    }
    if (ctx.momento === 'acao' && !cfg.ACOES_AVALIADAS.includes(ctx.acao)) {
      return simples(DECISOES.PERMITIR, 'acao_nao_avaliada', modo);
    }

    const pool = deps.pool || require('../db').pool;
    const geo = arredondarGeo(ctx.geo);
    const { sinais, regras } = ctx.momento === 'login'
      ? await coletarLogin(pool, ctx, cfg, geo)
      : await coletarAcao(pool, ctx, cfg);
    const pont = pontuar(sinais, regras, cfg);
    const { pontos, motivos } = pont;
    const sombra = ctx.momento === 'login' ? decisaoDoLogin(pont.decisao, motivos, cfg) : pont.decisao;
    const r = {
      decisao: modo === 'imposicao' ? sombra : DECISOES.PERMITIR,
      decisaoSombra: sombra,
      pontos,
      motivos: motivos.map((m) => m.sinal),
      detalhes: motivos,
      modo,
    };

    // Previa: so calcula (usada antes de aceitar um codigo de recuperacao).
    // Nao grava evento, nao audita e nao notifica.
    if (deps.simular) {
      const { detalhes, ...publico } = r;
      return publico;
    }

    try {
      await gravarEvento(pool, ctx, r, geo);
      if (sombra !== DECISOES.PERMITIR) {
        const auditoria = deps.auditoria || require('../auditoria').registrarAuditoria;
        await auditoria({
          clienteId: ctx.clienteId, acao: 'risco_avaliacao', ip: ctx.ip,
          detalhes: { momento: ctx.momento, acao: ctx.acao || null, pontos, decisaoSombra: sombra, modo, motivos },
        });
      }
      const notificar = deps.notificar || require('../contratos/notificacoes').enviar;
      await avisarSeNegar(pool, ctx, r, cfg, notificar);
    } catch (err) {
      console.error('Falha ao registrar a avaliacao de risco:', err.message);
    }
    const { detalhes, ...publico } = r;
    return publico;
  } catch (err) {
    console.error('Falha no motor de risco:', err.message);
    return modo === 'imposicao'
      ? { decisao: DECISOES.STEPUP, decisaoSombra: DECISOES.STEPUP, pontos: 0, motivos: ['erro_motor'], modo }
      : simples(DECISOES.PERMITIR, 'erro_motor', modo);
  }
}

module.exports = { avaliar, arredondarGeo };
