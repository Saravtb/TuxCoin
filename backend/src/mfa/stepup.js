// Step-up (roadmap 4.3): token de uso unico, valido por 5 minutos, preso a
// sessao e a UMA acao, emitido so depois de um segundo fator correto.
//
// Emitir reaproveita mfaServico.conferir, entao herda tudo dele: atraso
// progressivo, protecao contra reuso do codigo e codigos de recuperacao. O
// token nasce na mesma transacao que confirma o codigo.
const crypto = require('crypto');
const { pool: poolPadrao } = require('../db');
const mfa = require('./servico');

const VALIDADE_MIN = 5;

// Lista fechada: o cliente nao inventa nomes de acao.
const ACOES = Object.freeze([
  'transferencia',
  'trocar_senha',
  'revogar_dispositivo',
  'encerrar_outras',
  'trocar_email',
  'encerrar_conta',
  'consultar_auditoria',
]);

const sha256 = (v) => crypto.createHash('sha256').update(v).digest('hex');

async function emitir(clienteId, sessaoId, acao, fator, pool = poolPadrao) {
  if (!ACOES.includes(acao)) {
    throw new mfa.ErroMfa('ACAO_INVALIDA', 'Acao desconhecida.', 400);
  }
  const token = crypto.randomBytes(32).toString('base64url');
  await mfa.conferir(clienteId, fator, { ativo: true }, async (c) => {
    await c.query(`DELETE FROM mfa_stepup WHERE cliente_id = $1 AND (usado_em IS NOT NULL OR expira_em < now())`, [clienteId]);
    await c.query(
      `INSERT INTO mfa_stepup (cliente_id, sessao_id, acao, token_hash, expira_em)
       VALUES ($1, $2, $3, $4, now() + make_interval(mins => $5))`,
      [clienteId, sessaoId, acao, sha256(token), VALIDADE_MIN]);
    return null;
  }, pool);
  return { token, expiraEmSegundos: VALIDADE_MIN * 60 };
}

// Uso unico: so um pedido consegue marcar o token. Cliente, sessao e acao
// precisam bater; um token de outra sessao ou de outra acao nao serve.
async function consumir(token, { clienteId, sessaoId, acao }, executor = poolPadrao) {
  if (typeof token !== 'string' || token.length < 20 || token.length > 100) return false;
  const r = await executor.query(
    `UPDATE mfa_stepup SET usado_em = now()
      WHERE token_hash = $1 AND cliente_id = $2 AND sessao_id = $3 AND acao = $4
        AND usado_em IS NULL AND expira_em > now()
      RETURNING id`,
    [sha256(token), clienteId, sessaoId, acao]);
  return r.rowCount > 0;
}

module.exports = { ACOES, VALIDADE_MIN, emitir, consumir };
