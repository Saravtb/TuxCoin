// Ferramenta de remocao de contas de teste (db/removerConta.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { Client } = require('pg');

const ADMIN = process.env.TEST_ADMIN_URL;
const pular = ADMIN ? false : 'defina TEST_ADMIN_URL para rodar os testes de banco';
let c; let remover;

test.before(async () => {
  if (!ADMIN) return;
  process.env.DATABASE_ADMIN_URL = ADMIN;
  const { migrar } = require('../db/migrar');
  c = new Client({ connectionString: ADMIN }); await c.connect(); await migrar(c);
  ({ remover } = require('../db/removerConta'));
});
test.after(async () => { if (c) await c.end(); });

async function conta({ termos = true } = {}) {
  const email = `r${crypto.randomUUID()}@tuxcoin.test`;
  const { rows: [cli] } = await c.query(
    `INSERT INTO clientes (nome, email, senha_hash, aceite_termos_em) VALUES ('Teste Remover', $1, $2, $3) RETURNING id`,
    [email, await bcrypt.hash('x', 4), termos ? new Date() : null]);
  const { rows: [k] } = await c.query(`INSERT INTO contas (cliente_id, tipo, nome) VALUES ($1, 'corrente', 'C') RETURNING id`, [cli.id]);
  await c.query(`INSERT INTO notificacoes (cliente_id, tipo, titulo, corpo) VALUES ($1, 'teste', 'a', 'b')`, [cli.id]);
  await c.query(`INSERT INTO logs_auditoria (cliente_id, acao) VALUES ($1, 'login')`, [cli.id]);
  return { email, id: cli.id, contaId: k.id };
}

test('simulacao nao apaga nada', { skip: pular }, async () => {
  const a = await conta();
  const r = await remover(c, a.email, false);
  assert.equal(r.aplicado, false);
  assert.equal((await c.query('SELECT 1 FROM clientes WHERE id = $1', [a.id])).rowCount, 1);
  assert.equal((await c.query('SELECT 1 FROM contas WHERE id = $1', [a.contaId])).rowCount, 1);
});

test('confirmar apaga a conta e mantem a auditoria sem o vinculo', { skip: pular }, async () => {
  const a = await conta();
  const r = await remover(c, a.email, true);
  assert.equal(r.aplicado, true);
  for (const [t, col] of [['clientes', 'id'], ['contas', 'cliente_id'], ['notificacoes', 'cliente_id']]) {
    assert.equal((await c.query(`SELECT 1 FROM ${t} WHERE ${col} = $1`, [a.id])).rowCount, 0, t);
  }
  assert.equal(r.contagem.logs_auditoria_desvinculados, 1);
  const { rows } = await c.query(`SELECT detalhes FROM logs_auditoria WHERE acao = 'conta_removida' ORDER BY id DESC LIMIT 1`);
  assert.ok(!JSON.stringify(rows[0].detalhes).includes(a.email), 'e-mail nao fica inteiro no log');
});

test('recusa conta sem aceite de termos (seed)', { skip: pular }, async () => {
  const a = await conta({ termos: false });
  await assert.rejects(remover(c, a.email, true), /aceite de termos/);
  assert.equal((await c.query('SELECT 1 FROM clientes WHERE id = $1', [a.id])).rowCount, 1);
});

test('recusa conta com movimentacao no livro-razao', { skip: pular }, async () => {
  const a = await conta();
  await c.query(`INSERT INTO operacoes (cliente_id, tipo, estado) VALUES ($1, 'transferencia', 'concluida')`, [a.id]);
  await assert.rejects(remover(c, a.email, true), /movimentacao/);
  assert.equal((await c.query('SELECT 1 FROM clientes WHERE id = $1', [a.id])).rowCount, 1);
});

test('cliente inexistente', { skip: pular }, async () => {
  await assert.rejects(remover(c, 'nao-existe@tuxcoin.test', true), /nao encontrado/);
});
