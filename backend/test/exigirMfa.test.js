// Ferramenta que exige MFA das contas antigas (db/exigirMfa.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { Client } = require('pg');

const ADMIN = process.env.TEST_ADMIN_URL;
const pular = ADMIN ? false : 'defina TEST_ADMIN_URL para rodar os testes de banco';
let c; let exigir; let mascarar;

test.before(async () => {
  if (!ADMIN) return;
  process.env.DATABASE_ADMIN_URL = ADMIN;
  const { migrar } = require('../db/migrar');
  c = new Client({ connectionString: ADMIN }); await c.connect(); await migrar(c);
  ({ exigir, mascarar } = require('../db/exigirMfa'));
});
test.after(async () => { if (c) await c.end(); });

async function conta({ obrigatorio = false, mfaAtivo = false, removida = false } = {}) {
  const email = `m${crypto.randomUUID()}@tuxcoin.test`;
  const { rows: [cli] } = await c.query(
    `INSERT INTO clientes (nome, email, senha_hash, mfa_obrigatorio) VALUES ('Teste MFA', $1, $2, $3) RETURNING id`,
    [email, removida ? '!removida' : 'hash', obrigatorio]);
  if (mfaAtivo) {
    await c.query(`INSERT INTO mfa_totp (cliente_id, segredo_cifrado, ativo) VALUES ($1, 'x', true)`, [cli.id]);
  }
  return { id: cli.id, email };
}
const estado = async (id) => (await c.query('SELECT mfa_obrigatorio FROM clientes WHERE id = $1', [id])).rows[0].mfa_obrigatorio;

test('mascara o e-mail', () => {
  if (!mascarar) return;
  assert.equal(mascarar('maria@x.com'), 'm***@x.com');
});

test('simulacao lista a conta e nao grava nada', { skip: pular }, async () => {
  const a = await conta();
  const r = await exigir(c, { email: a.email, confirmar: false });
  assert.equal(r.aplicado, false);
  assert.equal(r.contas.length, 1);
  assert.match(r.contas[0].email, /^m\*\*\*@tuxcoin\.test$/);
  assert.equal(await estado(a.id), false);
  const { rows: [n] } = await c.query(`SELECT count(*)::int AS n FROM notificacoes WHERE cliente_id = $1`, [a.id]);
  assert.equal(n.n, 0);
});

test('confirmar liga a exigencia, audita e avisa', { skip: pular }, async () => {
  const a = await conta();
  const r = await exigir(c, { email: a.email, confirmar: true });
  assert.equal(r.aplicado, true);
  assert.equal(await estado(a.id), true);
  const { rows: log } = await c.query(
    `SELECT acao FROM logs_auditoria WHERE cliente_id = $1 AND acao = 'conta_mfa_obrigatorio_por_admin'`, [a.id]);
  assert.equal(log.length, 1);
  const { rows: ntf } = await c.query(`SELECT tipo FROM notificacoes WHERE cliente_id = $1`, [a.id]);
  assert.deepEqual(ntf.map((x) => x.tipo), ['mfa_obrigatorio_por_admin']);
});

test('nao mexe em conta que ja exige, que ja tem MFA ativo ou que foi removida', { skip: pular }, async () => {
  const ja = await conta({ obrigatorio: true });
  const ativo = await conta({ mfaAtivo: true });
  const removida = await conta({ removida: true });
  for (const x of [ja, ativo, removida]) {
    const r = await exigir(c, { email: x.email, confirmar: true });
    assert.equal(r.contas.length, 0);
    assert.equal(r.aplicado, false);
  }
  assert.equal(await estado(ativo.id), false);
  assert.equal(await estado(removida.id), false);
  const { rows: [n] } = await c.query(`SELECT count(*)::int AS n FROM notificacoes WHERE cliente_id = $1`, [ja.id]);
  assert.equal(n.n, 0);
});

test('repetir a execucao nao duplica aviso nem auditoria', { skip: pular }, async () => {
  const a = await conta();
  await exigir(c, { email: a.email, confirmar: true });
  const r = await exigir(c, { email: a.email, confirmar: true });
  assert.equal(r.contas.length, 0);
  const { rows: [n] } = await c.query(`SELECT count(*)::int AS n FROM notificacoes WHERE cliente_id = $1`, [a.id]);
  assert.equal(n.n, 1);
});

test('sem e-mail, atinge todas as elegiveis e so elas', { skip: pular }, async () => {
  const a = await conta();
  const b = await conta();
  const ja = await conta({ obrigatorio: true });
  const r = await exigir(c, { confirmar: true });
  const ids = r.contas.map((x) => x.id);
  assert.ok(ids.includes(a.id) && ids.includes(b.id));
  assert.ok(!ids.includes(ja.id));
  assert.equal(await estado(a.id), true);
  assert.equal(await estado(b.id), true);
});
