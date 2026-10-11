// Conferencia dos invariantes do livro-razao. Deve rodar nos testes e,
// depois, como tarefa periodica com alerta.
//  1. saldo de cada conta = soma dos creditos - soma dos debitos;
//  2. cada operacao concluida tem debitos = creditos;
//  3. nenhuma conta de cliente negativa (o banco ja impede; conferimos igual).
// Resultado: { ok, divergencias: [...] }.
const { pool: poolPadrao } = require('../db');

async function reconciliar(pool = poolPadrao) {
  const divergencias = [];

  const contas = await pool.query(
    `SELECT c.id, c.tipo, c.saldo_centavos,
            COALESCE(SUM(CASE l.sentido WHEN 'C' THEN l.valor_centavos ELSE -l.valor_centavos END), 0) AS soma
       FROM contas c LEFT JOIN lancamentos l ON l.conta_id = c.id
      GROUP BY c.id HAVING c.saldo_centavos <> COALESCE(SUM(CASE l.sentido WHEN 'C' THEN l.valor_centavos ELSE -l.valor_centavos END), 0)`);
  for (const r of contas.rows) {
    divergencias.push({ tipo: 'saldo_diferente_dos_lancamentos', contaId: Number(r.id), saldo: Number(r.saldo_centavos), soma: Number(r.soma) });
  }

  const desbal = await pool.query(
    `SELECT o.id FROM operacoes o JOIN lancamentos l ON l.operacao_id = o.id
      GROUP BY o.id
     HAVING SUM(CASE l.sentido WHEN 'D' THEN l.valor_centavos ELSE 0 END)
         <> SUM(CASE l.sentido WHEN 'C' THEN l.valor_centavos ELSE 0 END)`);
  for (const r of desbal.rows) divergencias.push({ tipo: 'operacao_desbalanceada', operacaoId: r.id });

  const neg = await pool.query(
    `SELECT id FROM contas WHERE tipo <> 'sistema' AND saldo_centavos < 0`);
  for (const r of neg.rows) divergencias.push({ tipo: 'conta_negativa', contaId: Number(r.id) });

  return { ok: divergencias.length === 0, divergencias };
}

module.exports = { reconciliar };
