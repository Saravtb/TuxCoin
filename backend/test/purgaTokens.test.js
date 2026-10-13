// Purga de tokens vencidos (npm run tokens:purgar). So com TEST_ADMIN_URL.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { Pool } = require('pg');
const { migrar } = require('../db/migrar');
const { purgar } = require('../db/purgarTokens');

const ADMIN = process.env.TEST_ADMIN_URL;
const pular = ADMIN ? false : 'defina TEST_ADMIN_URL para rodar os testes de banco';
const hash = () => crypto.randomBytes(32).toString('hex');
let admin;

test.before(async () => {
  if (!ADMIN) return;
  const { Client } = require('pg');
  const c = new Client({ connectionString: ADMIN }); await c.connect(); await migrar(c); await c.end();
  admin = new Pool({ connectionString: ADMIN, max: 2 });
});
test.after(async () => { if (admin) await admin.end(); });

test('apaga so o que venceu ha mais de 1 dia, em todas as tabelas', { skip: pular }, async () => {
  const { rows: [c] } = await admin.query(
    `INSERT INTO clientes (nome, email, senha_hash) VALUES ('Purga', $1, 'x') RETURNING id`,
    [`p${crypto.randomUUID()}@tuxcoin.test`]);
  const { rows: [d] } = await admin.query(
    `INSERT INTO dispositivos (cliente_id, cookie_hash, nome_exibicao) VALUES ($1, $2, 'D') RETURNING id`, [c.id, hash()]);
  const { rows: [s] } = await admin.query(
    `INSERT INTO sessoes (cliente_id, dispositivo_id, expira_absoluta_em) VALUES ($1, $2, now() + interval '1 day') RETURNING id`,
    [c.id, d.id]);
  const velho = "now() - interval '2 days'";
  const recente = "now() - interval '1 hour'";
  const futuro = "now() + interval '5 minutes'";
  for (const quando of [velho, recente, futuro]) {
    await admin.query(`INSERT INTO mfa_desafios (cliente_id, token_hash, expira_em) VALUES ($1, $2, ${quando})`, [c.id, hash()]);
    await admin.query(`INSERT INTO mfa_stepup (cliente_id, sessao_id, acao, token_hash, expira_em) VALUES ($1, $2, 'transferencia', $3, ${quando})`, [c.id, s.id, hash()]);
    await admin.query(`INSERT INTO troca_dispositivo (cliente_id, token_hash, expira_em) VALUES ($1, $2, ${quando})`, [c.id, hash()]);
  }
  const antes = await admin.query(`SELECT count(*)::int AS n FROM mfa_desafios WHERE cliente_id = $1`, [c.id]);
  assert.equal(antes.rows[0].n, 3);
  const r = await purgar(admin);
  for (const t of ['mfa_desafios', 'mfa_stepup', 'troca_dispositivo']) assert.ok(r[t] >= 1, t);
  for (const t of ['mfa_desafios', 'mfa_stepup', 'troca_dispositivo']) {
    const { rows } = await admin.query(`SELECT count(*)::int AS n FROM ${t} WHERE cliente_id = $1`, [c.id]);
    assert.equal(rows[0].n, 2, `${t}: ficam o recente e o futuro`);
  }
  const { rows: [{ n }] } = await admin.query(`SELECT count(*)::int AS n FROM mfa_desafios WHERE cliente_id = $1 AND expira_em < now() - interval '1 day'`, [c.id]);
  assert.equal(n, 0);
});

test('cadastros_pendentes vencidos ha mais de 1 dia somem; os recentes ficam', { skip: pular }, async () => {
  const e1 = `v${crypto.randomUUID()}@x.test`; const e2 = `r${crypto.randomUUID()}@x.test`;
  await admin.query(`INSERT INTO cadastros_pendentes (email, codigo_hash, expira_em) VALUES ($1, $3, now() - interval '2 days'), ($2, $4, now() - interval '1 hour')`, [e1, e2, hash(), hash()]);
  await purgar(admin);
  assert.equal((await admin.query('SELECT 1 FROM cadastros_pendentes WHERE email = $1', [e1])).rowCount, 0);
  assert.equal((await admin.query('SELECT 1 FROM cadastros_pendentes WHERE email = $1', [e2])).rowCount, 1);
});
