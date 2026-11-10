// Credito de teste pelo livro-razao (db/creditarTeste.js).
// O limite do livro-razao e lido ao carregar o modulo: este arquivo roda no
// proprio processo e sobe o teto, como o comando faz com --acima-do-limite.
process.env.LIMITE_OPERACAO_CENTAVOS = '100000000';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { Client, Pool } = require('pg');
const { lerValor, lerArgs, creditar } = require('../db/creditarTeste');

test('le valores em reais com e sem separador de milhar', () => {
  assert.equal(lerValor('1000000'), 100000000);
  assert.equal(lerValor('1.000.000'), 100000000);
  assert.equal(lerValor('250,50'), 25050);
  assert.equal(lerValor('250,5'), 25050);
  assert.equal(lerValor('5000'), 500000);
  for (const ruim of ['', '-10', '10.5', '1,234', 'abc', '1e6', '1.00.000', undefined]) {
    assert.equal(lerValor(ruim), null, String(ruim));
  }
});

test('separa valor, e-mails e opcoes', () => {
  const a = lerArgs(['1.000', 'X@Y.com', '--acima-do-limite', 'z@y.com', '--confirmar']);
  assert.deepEqual(a, { centavos: 100000, emails: ['X@Y.com', 'z@y.com'], confirmar: true, acimaDoLimite: true });
});

test('recusa valor acima do limite sem a opcao e acima do teto com ela', async () => {
  await assert.rejects(creditar({ centavos: 500001, emails: ['a@b.com'] }), /--acima-do-limite/);
  await assert.rejects(creditar({ centavos: 100000001, emails: ['a@b.com'], acimaDoLimite: true }), /teto/);
  await assert.rejects(creditar({ centavos: 0, emails: ['a@b.com'] }), /invalido/);
  await assert.rejects(creditar({ centavos: 100, emails: [] }), /e-mail/);
});

const ADMIN = process.env.TEST_ADMIN_URL;
const pular = ADMIN ? false : 'defina TEST_ADMIN_URL para rodar os testes de banco';
let c; let pool;
const deps = () => ({
  pool,
  risco: { avaliar: async () => ({ decisao: 'permitir', motivos: [] }) },
  auditoria: async () => {},
});

test.before(async () => {
  if (!ADMIN) return;
  const { migrar } = require('../db/migrar');
  c = new Client({ connectionString: ADMIN }); await c.connect(); await migrar(c);
  pool = new Pool({ connectionString: ADMIN });
});
test.after(async () => {
  if (c) await c.end();
  if (pool) await pool.end();
});

async function conta() {
  const email = `credito-${crypto.randomUUID()}@tuxcoin.test`;
  const { rows: [cli] } = await c.query(
    `INSERT INTO clientes (nome, email, senha_hash) VALUES ('Teste Credito', $1, 'x') RETURNING id`, [email]);
  const { rows: [k] } = await c.query(
    `INSERT INTO contas (cliente_id, tipo, nome) VALUES ($1, 'corrente', 'C') RETURNING id`, [cli.id]);
  return { email, clienteId: cli.id, contaId: Number(k.id) };
}
const saldo = async (contaId) =>
  Number((await c.query('SELECT saldo_centavos FROM contas WHERE id = $1', [contaId])).rows[0].saldo_centavos);
const somaLancamentos = async (contaId) => Number((await c.query(
  `SELECT COALESCE(sum(CASE WHEN sentido = 'C' THEN valor_centavos ELSE -valor_centavos END), 0) AS s
     FROM lancamentos WHERE conta_id = $1`, [contaId])).rows[0].s);

test('simulacao lista e nao grava', { skip: pular }, async () => {
  const a = await conta();
  const r = await creditar({ centavos: 1000, emails: [a.email.toUpperCase()] }, deps());
  assert.equal(r.aplicado, false);
  assert.equal(r.contas.length, 1);
  assert.equal(await saldo(a.contaId), 0);
});

test('credita pelo livro-razao, com extrato e saldo batendo com os lancamentos', { skip: pular }, async () => {
  const a = await conta(); const b = await conta();
  const fantasma = `ninguem-${crypto.randomUUID()}@tuxcoin.test`;
  const r = await creditar({ centavos: 100000000, emails: [a.email, b.email, fantasma], confirmar: true, acimaDoLimite: true }, deps());
  assert.equal(r.aplicado, true);
  assert.deepEqual(r.naoEncontrados, [fantasma]);
  for (const x of [a, b]) {
    assert.equal(await saldo(x.contaId), 100000000);
    assert.equal(await somaLancamentos(x.contaId), 100000000);
    const { rows } = await c.query(
      `SELECT valor_centavos FROM transacoes WHERE cliente_id = $1 AND descricao = 'Credito de teste'`, [x.clienteId]);
    assert.deepEqual(rows.map((t) => Number(t.valor_centavos)), [100000000]);
  }
  assert.ok(r.contas.every((x) => x.erro == null && x.depois === 100000000));
});

test('conta removida nao recebe credito', { skip: pular }, async () => {
  const a = await conta();
  await c.query(`UPDATE clientes SET senha_hash = '!removida' WHERE id = $1`, [a.clienteId]);
  const r = await creditar({ centavos: 1000, emails: [a.email], confirmar: true }, deps());
  assert.equal(r.contas.length, 0);
  assert.deepEqual(r.naoEncontrados, [a.email]);
  assert.equal(await saldo(a.contaId), 0);
});
