// Contas antigas obrigadas a preencher os dados pessoais (dados:exigir + portao).
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { Pool, Client } = require('pg');
const bcrypt = require('bcryptjs');
const { Navegador } = require('./helpers/navegador');
const { dadosValidos } = require('./helpers/dadosPessoais');
const dp = require('../src/dadosPessoais');

const ADMIN = process.env.TEST_ADMIN_URL;
const APP = process.env.TEST_APP_URL || ADMIN;
const pular = ADMIN ? false : 'defina TEST_ADMIN_URL para rodar os testes de banco';
const SENHA = 'cafe-com-leite-quente-77';
let admin; let servidor; let appPool; let exigir;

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
  ({ exigir } = require('../db/exigirDados'));
  const app = require('../server');
  await new Promise((ok) => { servidor = app.listen(0, '127.0.0.1', ok); });
  Navegador.base = `http://127.0.0.1:${servidor.address().port}`;
});
test.after(async () => { if (!ADMIN) return; await new Promise((ok) => servidor.close(ok)); await appPool.end(); await admin.end(); });

// Conta "antiga": so senha, sem CPF, sem MFA obrigatorio.
async function antiga({ removida = false } = {}) {
  const email = `v${crypto.randomUUID()}@tuxcoin.test`;
  const { rows: [c] } = await admin.query(
    `INSERT INTO clientes (nome, email, senha_hash) VALUES ('Conta Antiga', $1, $2) RETURNING id`,
    [email, removida ? '!removida' : await bcrypt.hash(SENHA, 4)]);
  await admin.query(`INSERT INTO contas (cliente_id, tipo, nome) VALUES ($1, 'corrente', 'Conta corrente')`, [c.id]);
  return { id: c.id, email };
}
const marcada = async (id) => (await admin.query('SELECT dados_obrigatorios FROM clientes WHERE id = $1', [id])).rows[0].dados_obrigatorios;

test('simulacao nao grava; confirmar marca, audita e avisa', { skip: pular }, async () => {
  const a = await antiga();
  let r = await exigir(admin, { email: a.email, confirmar: false });
  assert.equal(r.aplicado, false); assert.equal(r.contas.length, 1);
  assert.equal(await marcada(a.id), false);
  r = await exigir(admin, { email: a.email, confirmar: true });
  assert.equal(r.aplicado, true); assert.equal(await marcada(a.id), true);
  assert.equal((await admin.query(`SELECT 1 FROM logs_auditoria WHERE cliente_id = $1 AND acao = 'conta_dados_obrigatorios_por_admin'`, [a.id])).rowCount, 1);
  assert.deepEqual((await admin.query('SELECT tipo FROM notificacoes WHERE cliente_id = $1', [a.id])).rows.map((x) => x.tipo), ['dados_obrigatorios_por_admin']);
});

test('ignora conta removida, conta que ja tem CPF e conta ja marcada', { skip: pular }, async () => {
  const rem = await antiga({ removida: true });
  const comCpf = await antiga();
  await admin.query(`UPDATE clientes SET cpf_hash = $2 WHERE id = $1`, [comCpf.id, crypto.randomBytes(32).toString('hex')]);
  const jaMarcada = await antiga();
  await admin.query('UPDATE clientes SET dados_obrigatorios = true WHERE id = $1', [jaMarcada.id]);
  for (const x of [rem, comCpf, jaMarcada]) {
    assert.equal((await exigir(admin, { email: x.email, confirmar: true })).contas.length, 0);
  }
  assert.equal(await marcada(rem.id), false);
  assert.equal(await marcada(comCpf.id), false);
});

test('conta marcada fica presa na tela de dados ate preencher; depois libera', { skip: pular }, async () => {
  const a = await antiga();
  await exigir(admin, { email: a.email, confirmar: true });
  const nav = new Navegador();
  assert.equal((await nav.login(a.email, SENHA)).status, 200);
  for (const [m, p] of [['GET', '/api/clientes/me'], ['GET', '/api/notificacoes'], ['POST', '/api/transacoes/transferir']]) {
    const r = await nav.req(m, p, { corpo: m === 'POST' ? {} : undefined });
    assert.equal(r.status, 403, `${m} ${p}`);
    assert.equal(r.json.codigo, 'DADOS_PESSOAIS_OBRIGATORIOS', `${m} ${p}`);
  }
  const s = await nav.req('GET', '/api/auth/sessao');
  assert.equal(s.status, 200); assert.equal(s.json.dadosPendentes, true);
  assert.equal((await nav.req('GET', '/api/conta/dados')).json.preenchidos, false);

  assert.equal((await nav.req('POST', '/api/conta/dados', { corpo: dadosValidos({ cpf: '111.111.111-11' }) })).status, 400);
  const cpf = dp.gerarCpf();
  const ok = await nav.req('POST', '/api/conta/dados', { corpo: dadosValidos({ cpf }) });
  assert.equal(ok.status, 201);

  assert.equal((await nav.req('GET', '/api/clientes/me')).status, 200);
  assert.equal((await nav.req('GET', '/api/auth/sessao')).json.dadosPendentes, false);
  const d = await nav.req('GET', '/api/conta/dados');
  assert.equal(d.json.preenchidos, true);
  assert.equal(d.json.cpfMascarado, `***.***.***-${cpf.slice(9)}`);
  assert.ok(!JSON.stringify(d.json).includes(cpf));
  // so uma vez
  const de_novo = await nav.req('POST', '/api/conta/dados', { corpo: dadosValidos() });
  assert.equal(de_novo.status, 409);
});

test('CPF de outra conta e recusado com mensagem generica', { skip: pular }, async () => {
  const cpf = dp.gerarCpf();
  const a = await antiga(); const b = await antiga();
  for (const x of [a, b]) await exigir(admin, { email: x.email, confirmar: true });
  const na = new Navegador(); const nb = new Navegador();
  await na.login(a.email, SENHA); await nb.login(b.email, SENHA);
  assert.equal((await na.req('POST', '/api/conta/dados', { corpo: dadosValidos({ cpf }) })).status, 201);
  const r = await nb.req('POST', '/api/conta/dados', { corpo: dadosValidos({ cpf }) });
  assert.equal(r.status, 400); assert.match(r.json.erro, /CPF/);
  assert.equal((await nb.req('GET', '/api/clientes/me')).status, 403);
});

test('conta sem a marca continua livre (nada muda para ninguem sem o comando do admin)', { skip: pular }, async () => {
  const a = await antiga();
  const nav = new Navegador();
  await nav.login(a.email, SENHA);
  assert.equal((await nav.req('GET', '/api/clientes/me')).status, 200);
  assert.equal((await nav.req('GET', '/api/auth/sessao')).json.dadosPendentes, false);
});

test('sem sessao, a rota de dados exige login', { skip: pular }, async () => {
  const nav = new Navegador();
  assert.equal((await nav.req('GET', '/api/conta/dados')).status, 401);
});
