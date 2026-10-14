// Rigor do login por faixa (fase 2, item 2): em login de risco alto ou muito
// alto, depois de senha e segundo fator conferidos, o dono recebe um aviso e a
// resposta demora um pouco. O atraso nao muda quem entra; encarece a tentativa
// em massa (credential stuffing) e da tempo de o aviso chegar. So vale com
// RISCO_MODO_LOGIN=imposicao.
const CFG = require('./config');
const { faixaDoLogin, atinge } = require('./faixas');

const AVISO = {
  tipo: 'atividade_incomum',
  titulo: 'Entrada na sua conta com sinais incomuns',
  corpo: 'Um acesso foi concluído a partir de uma rede ou aparelho fora do seu padrão. Se não foi você, troque a senha e encerre os dispositivos que você não reconhece.',
};

const dormir = (ms) => new Promise((ok) => setTimeout(ok, ms));

// Devolve { faixa, rigor, atrasoMs, avisou }. Nunca lanca: falha aqui nao pode
// derrubar um login que ja passou por senha, segundo fator e avaliacao.
async function aplicarRigorDoLogin({ clienteId, motivos, pontos }, deps = {}) {
  const cfg = deps.cfg || CFG;
  const faixa = faixaDoLogin(motivos, pontos, cfg);
  const saida = { faixa, rigor: false, atrasoMs: 0, avisou: false };
  if (!atinge(faixa, cfg.RIGOR_LOGIN_A_PARTIR)) return saida;
  saida.rigor = true;
  try {
    const pool = deps.pool || require('../db').pool;
    const notificar = deps.notificar || require('../contratos/notificacoes').enviar;
    const { rowCount } = await pool.query(
      `SELECT 1 FROM notificacoes WHERE cliente_id = $1 AND tipo = $2
          AND criada_em > now() - make_interval(mins => $3) LIMIT 1`,
      [clienteId, AVISO.tipo, cfg.NOTIFICAR_A_CADA_MIN]);
    if (!rowCount) saida.avisou = await notificar(clienteId, AVISO);
  } catch (err) {
    console.error('Falha ao avisar login de risco:', err.message);
  }
  saida.atrasoMs = Number((cfg.ATRASO_LOGIN_MS || {})[faixa]) || 0;
  if (saida.atrasoMs > 0) await (deps.dormir || dormir)(saida.atrasoMs);
  return saida;
}

module.exports = { aplicarRigorDoLogin, AVISO };
