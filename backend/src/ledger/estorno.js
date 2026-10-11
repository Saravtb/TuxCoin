// Estorno: lancamento contrario ligado a operacao original (nunca UPDATE ou
// DELETE em lancamentos). So o sistema chama; a regra de quem pode pedir
// estorno ainda esta em aberto no roadmap (secao 12).
const { pool: poolPadrao } = require('../db');
const { moverSaldo } = require('./moverSaldo');
const { ErroMover } = require('./erros');

async function estornar(operacaoId, opts = {}) {
  const pool = opts.pool || poolPadrao;
  const { rows } = await pool.query(
    `SELECT o.estado,
            (SELECT conta_id FROM lancamentos WHERE operacao_id = o.id AND sentido = 'D') AS debito,
            (SELECT conta_id FROM lancamentos WHERE operacao_id = o.id AND sentido = 'C') AS credito,
            (SELECT valor_centavos FROM lancamentos WHERE operacao_id = o.id AND sentido = 'D') AS valor
       FROM operacoes o WHERE o.id = $1`, [operacaoId]);
  const op = rows[0];
  if (!op || op.estado !== 'concluida' || !op.debito || !op.credito) {
    throw new ErroMover('ESTORNO_INVALIDO', 'Operacao original nao pode ser estornada.');
  }
  return moverSaldo({
    origemContaId: Number(op.credito),
    destinoContaId: Number(op.debito),
    valorCentavos: Number(op.valor),
    tipo: 'estorno',
    operacaoOriginalId: operacaoId,
  }, { ...opts, pool, interno: true });
}

module.exports = { estornar };
