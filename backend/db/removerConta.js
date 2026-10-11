// Remove uma conta criada pelo cadastro (uso: contas de teste):
//   npm run conta:remover -- <email>              (so mostra o que seria apagado)
//   npm run conta:remover -- <email> --confirmar  (apaga)
// Recusa contas do seed (sem aceite de termos) e contas com movimentacao no
// livro-razao, que e imutavel. A auditoria e mantida: as linhas de
// logs_auditoria perdem so o vinculo com o cliente (cliente_id vira NULL) e
// um registro "conta_removida" fica gravado. Rodar com o administrador.
require('dotenv').config();
const { Client } = require('pg');
const { configCliente } = require('./migrar');
const { normalizarEmail } = require('../src/email');

async function remover(c, email, confirmar) {
  const { rows: [cli] } = await c.query(
    'SELECT id, email, aceite_termos_em FROM clientes WHERE email = $1', [email]);
  if (!cli) throw new Error('Cliente nao encontrado.');
  if (!cli.aceite_termos_em) {
    throw new Error('Recusado: conta sem aceite de termos (conta do seed ou antiga). Esta ferramenta so remove contas criadas pelo cadastro.');
  }
  const { rows: contas } = await c.query('SELECT id FROM contas WHERE cliente_id = $1', [cli.id]);
  const ids = contas.map((x) => x.id);
  const { rows: [mov] } = await c.query(
    'SELECT count(*)::int AS n FROM lancamentos WHERE conta_id = ANY($1::bigint[])', [ids]);
  const { rows: [ops] } = await c.query('SELECT count(*)::int AS n FROM operacoes WHERE cliente_id = $1', [cli.id]);
  if (mov.n > 0 || ops.n > 0) {
    throw new Error(`Recusado: a conta tem movimentacao (${mov.n} lancamentos, ${ops.n} operacoes). O livro-razao e imutavel.`);
  }
  const contagem = {};
  const tabelas = [
    ['refresh_tokens', 'sessao_id IN (SELECT id FROM sessoes WHERE cliente_id = $1)'],
    ['sessoes', 'cliente_id = $1'],
    ['dispositivos', 'cliente_id = $1'],
    ['notificacoes', 'cliente_id = $1'],
    ['eventos_risco', 'cliente_id = $1'],
    ['contas', 'cliente_id = $1'],
  ];
  await c.query('BEGIN');
  try {
    for (const [t, onde] of tabelas) {
      const r = await c.query(`DELETE FROM ${t} WHERE ${onde}`, [cli.id]);
      contagem[t] = r.rowCount;
    }
    const aud = await c.query('UPDATE logs_auditoria SET cliente_id = NULL WHERE cliente_id = $1', [cli.id]);
    contagem.logs_auditoria_desvinculados = aud.rowCount;
    await c.query('DELETE FROM clientes WHERE id = $1', [cli.id]);
    contagem.clientes = 1;
    const [local, dominio] = email.split('@');
    await c.query(
      `INSERT INTO logs_auditoria (acao, detalhes) VALUES ('conta_removida', $1)`,
      [JSON.stringify({ email: `${local.slice(0, 1)}***@${dominio}`, clienteId: cli.id })]);
    if (!confirmar) { await c.query('ROLLBACK'); return { aplicado: false, contagem }; }
    await c.query('COMMIT');
    return { aplicado: true, contagem };
  } catch (e) {
    await c.query('ROLLBACK');
    throw e;
  }
}

module.exports = { remover };

if (require.main === module) {
  const args = process.argv.slice(2);
  const email = normalizarEmail(args.find((a) => !a.startsWith('--')));
  if (!email) { console.error('Uso: npm run conta:remover -- <email> [--confirmar]'); process.exit(1); }
  (async () => {
    const c = new Client(configCliente());
    await c.connect();
    try {
      const r = await remover(c, email, args.includes('--confirmar'));
      console.log(r.aplicado ? 'Conta removida.' : 'Simulacao (nada foi apagado). Use --confirmar para apagar.');
      console.log(r.contagem);
    } finally {
      await c.end();
    }
  })().catch((e) => { console.error(e.message); process.exitCode = 1; });
}
