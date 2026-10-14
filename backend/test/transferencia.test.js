// A transferencia continua funcionando com sessao em cookie + CSRF + chave de
// idempotencia (junta o livro-razao e as sessoes).
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { chaveEmail } = require('./helpers/pix');
const bcrypt = require('bcryptjs');
const { Pool, Client } = require('pg');
const { Navegador } = require('./helpers/navegador');

const ADMIN = process.env.TEST_ADMIN_URL;
const APP = process.env.TEST_APP_URL || ADMIN;
const pular = ADMIN ? false : 'defina TEST_ADMIN_URL para rodar os testes de banco';
const SENHA = 'senha-forte-de-teste-123';
let admin; let servidor; let appPool; let L; let tesouraria;

async function cliente(saldo) {
  const email = `x${crypto.randomUUID()}@tuxcoin.test`;
  const { rows: [c] } = await admin.query(
    `INSERT INTO clientes (nome, email, senha_hash) VALUES ('Teste', $1, $2) RETURNING id`, [email, await bcrypt.hash(SENHA, 4)]);
  const { rows: [k] } = await admin.query(
    `INSERT INTO contas (cliente_id, tipo, nome) VALUES ($1, 'corrente', 'C') RETURNING id`, [c.id]);
  if (saldo) {
    await L.moverSaldo({ origemContaId: tesouraria, destinoContaId: Number(k.id), valorCentavos: saldo, tipo: 'saldo_inicial' },
      { pool: appPool, interno: true, auditoria: async () => {} });
  }
  await chaveEmail(admin, c.id, email);
  return { id: c.id, email, conta: Number(k.id) };
}
const saldoDe = async (conta) => Number((await admin.query('SELECT saldo_centavos FROM contas WHERE id=$1', [conta])).rows[0].saldo_centavos);

test.before(async () => {
  if (!ADMIN) return;
  process.env.NODE_ENV = 'test';
  process.env.LOGIN_MAX_FALHAS = '1000';
  process.env.JWT_SECRET = crypto.randomBytes(48).toString('hex');
  process.env.DATABASE_URL = APP;
  const { migrar } = require('../db/migrar');
  const c = new Client({ connectionString: ADMIN }); await c.connect(); await migrar(c); await c.end();
  admin = new Pool({ connectionString: ADMIN, max: 4 });
  appPool = require('../src/db').pool;
  L = require('../src/ledger');
  tesouraria = Number((await admin.query(`SELECT id FROM contas WHERE tipo='sistema' AND nome='Tesouraria'`)).rows[0].id);
  const app = require('../server');
  await new Promise((ok) => { servidor = app.listen(0, '127.0.0.1', ok); });
  Navegador.base = `http://127.0.0.1:${servidor.address().port}`;
});
test.after(async () => { if (!ADMIN) return; await new Promise((ok) => servidor.close(ok)); await appPool.end(); await admin.end(); });

test('transferir com sessao em cookie: precisa de CSRF e de Idempotency-Key', { skip: pular }, async () => {
  const a = await cliente(10000); const b = await cliente(0);
  const nav = new Navegador(); await nav.login(a.email);
  const corpo = { tipoChave: 'email', chave: b.email, valorCentavos: 2500 };
  const k = { 'Idempotency-Key': crypto.randomBytes(12).toString('hex') };

  assert.equal((await nav.req('POST', '/api/transacoes/transferir', { corpo, csrf: false, headers: k })).json.codigo, 'CSRF');
  assert.equal((await nav.req('POST', '/api/transacoes/transferir', { corpo })).status, 400, 'sem chave de idempotencia');

  const r1 = await nav.req('POST', '/api/transacoes/transferir', { corpo, headers: k });
  assert.equal(r1.status, 201);
  const r2 = await nav.req('POST', '/api/transacoes/transferir', { corpo, headers: k });
  assert.equal(r2.status, 200); assert.equal(r2.json.repetida, true);
  assert.equal(await saldoDe(a.conta), 7500);
  assert.equal(await saldoDe(b.conta), 2500);
  assert.deepEqual((await L.reconciliar(admin)).divergencias, []);

  // Cada ponta recebe uma notificacao, so uma (a repeticao nao duplica).
  const notas = async (id) => (await admin.query(
    "SELECT tipo FROM notificacoes WHERE cliente_id = $1 AND tipo LIKE 'transferencia_%' ORDER BY id", [id])).rows.map((n) => n.tipo);
  assert.deepEqual(await notas(a.id), ['transferencia_enviada']);
  assert.deepEqual(await notas(b.id), ['transferencia_recebida']);
});

test('sessao encerrada nao transfere mais', { skip: pular }, async () => {
  const a = await cliente(10000); const b = await cliente(0);
  const nav = new Navegador(); await nav.login(a.email);
  const copia = new Navegador(); copia.jar = new Map(nav.jar); copia.csrf = nav.csrf;
  await nav.req('POST', '/api/auth/logout');
  const r = await copia.req('POST', '/api/transacoes/transferir', {
    corpo: { tipoChave: 'email', chave: b.email, valorCentavos: 100 }, headers: { 'Idempotency-Key': crypto.randomBytes(12).toString('hex') } });
  assert.equal(r.status, 401);
  assert.equal(await saldoDe(a.conta), 10000);
});
