// MFA obrigatorio para contas novas: a conta nasce com a exigencia e a sessao
// so alcanca as rotas do MFA ate o segundo fator ficar ativo.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { dadosValidos } = require('./helpers/dadosPessoais');
const bcrypt = require('bcryptjs');
const { Pool, Client } = require('pg');
const { Navegador } = require('./helpers/navegador');
const totp = require('../src/mfa/totp');

const ADMIN = process.env.TEST_ADMIN_URL;
const APP = process.env.TEST_APP_URL || ADMIN;
const pular = ADMIN ? false : 'defina TEST_ADMIN_URL para rodar os testes de banco';
const SENHA = 'cafe-com-leite-quente-77';
let admin; let servidor; let appPool;

const codigoAgora = (seg) => totp.hotp(totp.base32Decode(seg), totp.passoDe());

test.before(async () => {
  if (!ADMIN) return;
  process.env.NODE_ENV = 'test';
  process.env.LOGIN_MAX_FALHAS = '1000';
  process.env.CADASTRO_MAX_POR_HORA = '1000';
  process.env.JWT_SECRET = crypto.randomBytes(48).toString('hex');
  process.env.MFA_CHAVE_V1 = crypto.randomBytes(32).toString('base64');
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

async function cadastrar() {
  const email = `o${crypto.randomUUID()}@tuxcoin.test`;
  const nav = new Navegador();
  const r = await nav.req('POST', '/api/cadastro', { csrf: false, corpo: { email, aceiteTermos: true } });
  const c = await nav.req('POST', '/api/cadastro/concluir', {
    csrf: false, corpo: { email, codigo: r.json.codigoDemo, nome: 'Maria Souza', senha: SENHA, aceiteTermos: true, ...dadosValidos() } });
  assert.equal(c.status, 201);
  return email;
}

test('cadastro marca a conta como MFA obrigatorio', { skip: pular }, async () => {
  const email = await cadastrar();
  const { rows: [c] } = await admin.query('SELECT mfa_obrigatorio FROM clientes WHERE email = $1', [email]);
  assert.equal(c.mfa_obrigatorio, true);
});

test('sem MFA ativo, so as rotas do MFA, o logout e a sessao respondem', { skip: pular }, async () => {
  const email = await cadastrar();
  const nav = new Navegador();
  assert.equal((await nav.login(email, SENHA)).status, 200);
  for (const [m, p] of [['GET', '/api/clientes/me'], ['GET', '/api/notificacoes'], ['GET', '/api/auth/dispositivos'],
    ['POST', '/api/auth/senha'], ['POST', '/api/transacoes/transferir']]) {
    const r = await nav.req(m, p, { corpo: m === 'POST' ? {} : undefined });
    assert.equal(r.status, 403, `${m} ${p}`);
    assert.equal(r.json.codigo, 'MFA_CONFIGURACAO_OBRIGATORIA', `${m} ${p}`);
  }
  const s = await nav.req('GET', '/api/auth/sessao');
  assert.equal(s.status, 200); assert.equal(s.json.mfaConfiguracaoPendente, true);
  assert.equal((await nav.req('GET', '/api/auth/mfa')).status, 200);
  assert.equal((await nav.req('POST', '/api/auth/logout')).status, 200);
});

test('ativar o MFA libera a conta, e depois ela nao pode desativar', { skip: pular }, async () => {
  const email = await cadastrar();
  const nav = new Navegador();
  assert.equal((await nav.login(email, SENHA)).status, 200);
  const ini = await nav.req('POST', '/api/auth/mfa/iniciar', { corpo: { senha: SENHA } });
  assert.equal(ini.status, 200);
  const ativ = await nav.req('POST', '/api/auth/mfa/ativar', { corpo: { codigo: codigoAgora(ini.json.segredo) } });
  assert.equal(ativ.status, 200);
  assert.equal((await nav.req('GET', '/api/clientes/me')).status, 200);
  const s = await nav.req('GET', '/api/auth/sessao');
  assert.equal(s.json.mfaConfiguracaoPendente, false);
  const d = await nav.req('POST', '/api/auth/mfa/desativar', { corpo: { senha: SENHA, codigo: codigoAgora(ini.json.segredo) } });
  assert.equal(d.status, 403); assert.equal(d.json.codigo, 'MFA_OBRIGATORIO');
  const { rows: [t] } = await admin.query(
    'SELECT ativo FROM mfa_totp WHERE cliente_id = (SELECT id FROM clientes WHERE email = $1)', [email]);
  assert.equal(t.ativo, true);
});

test('conta antiga (sem a exigencia) continua usando so a senha', { skip: pular }, async () => {
  const email = `a${crypto.randomUUID()}@tuxcoin.test`;
  const { rows: [c] } = await admin.query(
    `INSERT INTO clientes (nome, email, senha_hash) VALUES ('Antiga', $1, $2) RETURNING id, mfa_obrigatorio`,
    [email, await bcrypt.hash(SENHA, 4)]);
  assert.equal(c.mfa_obrigatorio, false);
  await admin.query(`INSERT INTO contas (cliente_id, tipo, nome) VALUES ($1, 'corrente', 'Conta corrente')`, [c.id]);
  const nav = new Navegador();
  assert.equal((await nav.login(email, SENHA)).status, 200);
  assert.equal((await nav.req('GET', '/api/clientes/me')).status, 200);
  assert.equal((await nav.req('GET', '/api/auth/sessao')).json.mfaConfiguracaoPendente, false);
});
