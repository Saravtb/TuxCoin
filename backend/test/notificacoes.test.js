// Rotas da central de notificacoes: so as proprias, paginacao, marcar lida.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { Pool, Client } = require('pg');
const { Navegador } = require('./helpers/navegador');

const ADMIN = process.env.TEST_ADMIN_URL;
const APP = process.env.TEST_APP_URL || ADMIN;
const pular = ADMIN ? false : 'defina TEST_ADMIN_URL para rodar os testes de banco';
const SENHA = 'senha-forte-de-teste-123';
let admin; let servidor; let appPool;

async function cliente(qtd = 0) {
  const email = `n${crypto.randomUUID()}@tuxcoin.test`;
  const { rows: [c] } = await admin.query(
    `INSERT INTO clientes (nome, email, senha_hash) VALUES ('Teste Notif', $1, $2) RETURNING id`,
    [email, await bcrypt.hash(SENHA, 4)]);
  await admin.query(`INSERT INTO contas (cliente_id, tipo, nome) VALUES ($1, 'corrente', 'C')`, [c.id]);
  const ids = [];
  for (let i = 1; i <= qtd; i += 1) {
    const { rows: [n] } = await admin.query(
      `INSERT INTO notificacoes (cliente_id, tipo, titulo, corpo) VALUES ($1, 'teste', $2, $3) RETURNING id`,
      [c.id, `Aviso ${i}`, `Corpo ${i}`]);
    ids.push(String(n.id));
  }
  return { id: c.id, email, ids };
}

// O proprio login de um cliente novo gera "Novo dispositivo conectado". Para
// o teste contar so as notificacoes que ele mesmo criou, descarta essa.
async function entrar(c) {
  const nav = new Navegador();
  assert.equal((await nav.login(c.email)).status, 200);
  await admin.query(`DELETE FROM notificacoes WHERE cliente_id = $1 AND tipo <> 'teste'`, [c.id]);
  return nav;
}

test.before(async () => {
  if (!ADMIN) return;
  process.env.NODE_ENV = 'test';
  process.env.LOGIN_MAX_FALHAS = '1000';
  process.env.JWT_SECRET = crypto.randomBytes(48).toString('hex');
  process.env.DATABASE_URL = APP;
  process.env.DATABASE_ADMIN_URL = ADMIN;
  const { migrar } = require('../db/migrar');
  const c = new Client({ connectionString: ADMIN }); await c.connect(); await migrar(c); await c.end();
  admin = new Pool({ connectionString: ADMIN, max: 4 });
  appPool = require('../src/db').pool;
  const app = require('../server');
  await new Promise((ok) => { servidor = app.listen(0, '127.0.0.1', ok); });
  Navegador.base = `http://127.0.0.1:${servidor.address().port}`;
});
test.after(async () => { if (!ADMIN) return; await new Promise((ok) => servidor.close(ok)); await appPool.end(); await admin.end(); });

test('exige sessao', { skip: pular }, async () => {
  const anon = new Navegador();
  assert.equal((await anon.req('GET', '/api/notificacoes')).status, 401);
  assert.equal((await anon.req('GET', '/api/notificacoes/contagem')).status, 401);
  assert.equal((await anon.req('POST', '/api/notificacoes/lidas', { csrf: false })).status, 401);
});

test('lista so as proprias, da mais nova para a mais antiga, com contador', { skip: pular }, async () => {
  const a = await cliente(3); await cliente(5);
  const nav = await entrar(a);
  const r = await nav.req('GET', '/api/notificacoes');
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.itens.map((i) => i.titulo), ['Aviso 3', 'Aviso 2', 'Aviso 1']);
  assert.equal(r.json.naoLidas, 3);
  assert.equal(r.json.proximo, null);
  assert.deepEqual(Object.keys(r.json.itens[0]).sort(), ['corpo', 'criadaEm', 'id', 'lida', 'tipo', 'titulo']);
  assert.equal(r.json.itens[0].lida, false);
  assert.equal((await nav.req('GET', '/api/notificacoes/contagem')).json.naoLidas, 3);
});

test('paginacao por cursor nao repete nem pula, mesmo com uma nova no meio', { skip: pular }, async () => {
  const a = await cliente(5);
  const nav = await entrar(a);
  const p1 = (await nav.req('GET', '/api/notificacoes?limite=2')).json;
  assert.deepEqual(p1.itens.map((i) => i.titulo), ['Aviso 5', 'Aviso 4']);
  assert.equal(p1.proximo, p1.itens[1].id);
  await admin.query(`INSERT INTO notificacoes (cliente_id, tipo, titulo) VALUES ($1,'teste','Aviso novo')`, [a.id]);
  const p2 = (await nav.req('GET', `/api/notificacoes?limite=2&antes=${p1.proximo}`)).json;
  assert.deepEqual(p2.itens.map((i) => i.titulo), ['Aviso 3', 'Aviso 2']);
  const p3 = (await nav.req('GET', `/api/notificacoes?limite=2&antes=${p2.proximo}`)).json;
  assert.deepEqual(p3.itens.map((i) => i.titulo), ['Aviso 1']);
  assert.equal(p3.proximo, null);
});

test('marcar uma como lida: idempotente, atualiza contador, filtro nao_lidas', { skip: pular }, async () => {
  const a = await cliente(3);
  const nav = await entrar(a);
  assert.equal((await nav.req('POST', `/api/notificacoes/${a.ids[0]}/lida`)).status, 200);
  assert.equal((await nav.req('POST', `/api/notificacoes/${a.ids[0]}/lida`)).status, 200, 'repetir nao faz mal');
  const { rows } = await admin.query('SELECT lida_em FROM notificacoes WHERE id=$1', [a.ids[0]]);
  assert.ok(rows[0].lida_em);
  const l = (await nav.req('GET', '/api/notificacoes')).json;
  assert.equal(l.naoLidas, 2);
  assert.equal(l.itens.find((i) => i.id === a.ids[0]).lida, true);
  const nao = (await nav.req('GET', '/api/notificacoes?nao_lidas=1')).json;
  assert.deepEqual(nao.itens.map((i) => i.titulo), ['Aviso 3', 'Aviso 2']);
});

test('nao marca nem enxerga a notificacao de outro cliente', { skip: pular }, async () => {
  const a = await cliente(1); const b = await cliente(1);
  const nav = await entrar(a);
  assert.equal((await nav.req('POST', `/api/notificacoes/${b.ids[0]}/lida`)).status, 404);
  const { rows } = await admin.query('SELECT lida_em FROM notificacoes WHERE id=$1', [b.ids[0]]);
  assert.equal(rows[0].lida_em, null, 'a do outro cliente continua nao lida');
});

test('marcar todas como lidas so atinge as do proprio cliente', { skip: pular }, async () => {
  const a = await cliente(3); const b = await cliente(2);
  const nav = await entrar(a);
  const r = await nav.req('POST', '/api/notificacoes/lidas');
  assert.equal(r.status, 200); assert.equal(r.json.marcadas, 3);
  assert.equal((await nav.req('GET', '/api/notificacoes/contagem')).json.naoLidas, 0);
  assert.equal((await nav.req('POST', '/api/notificacoes/lidas')).json.marcadas, 0);
  const { rows } = await admin.query('SELECT count(*)::int n FROM notificacoes WHERE cliente_id=$1 AND lida_em IS NULL', [b.id]);
  assert.equal(rows[0].n, 2);
});

test('POST exige CSRF; parametros invalidos sao recusados', { skip: pular }, async () => {
  const a = await cliente(1);
  const nav = await entrar(a);
  assert.equal((await nav.req('POST', '/api/notificacoes/lidas', { csrf: false })).json.codigo, 'CSRF');
  assert.equal((await nav.req('POST', `/api/notificacoes/${a.ids[0]}/lida`, { csrf: false })).json.codigo, 'CSRF');
  for (const q of ['limite=0', 'limite=51', 'limite=abc', 'limite=1.5', 'antes=abc', 'antes=-1', "antes=1;DROP TABLE x"]) {
    assert.equal((await nav.req('GET', `/api/notificacoes?${q}`)).status, 400, q);
  }
  for (const id of ['abc', '-1', '1e3', '99999999999999999999']) {
    assert.equal((await nav.req('POST', `/api/notificacoes/${id}/lida`)).status, 404, id);
  }
});
