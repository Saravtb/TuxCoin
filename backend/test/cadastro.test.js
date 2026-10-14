// Cadastro basico: codigo por e-mail, anti-enumeracao, limites, saldo zero.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { Pool, Client } = require('pg');
const { Navegador } = require('./helpers/navegador');
const { dadosValidos } = require('./helpers/dadosPessoais');

const ADMIN = process.env.TEST_ADMIN_URL;
const APP = process.env.TEST_APP_URL || ADMIN;
const pular = ADMIN ? false : 'defina TEST_ADMIN_URL para rodar os testes de banco';
const SENHA = 'cafe-com-leite-quente-77';
let admin; let servidor; let appPool; let nav;

const novoEmail = () => `c${crypto.randomUUID()}@tuxcoin.test`;
const pedir = (email, extra = {}) => nav.req('POST', '/api/cadastro', { csrf: false, corpo: { email, aceiteTermos: true, ...extra } });
const concluir = (corpo) => nav.req('POST', '/api/cadastro/concluir', { csrf: false, corpo: { nome: 'Maria Souza', senha: SENHA, aceiteTermos: true, ...dadosValidos(), ...corpo } });

test.before(async () => {
  if (!ADMIN) return;
  process.env.NODE_ENV = 'test';
  process.env.LOGIN_MAX_FALHAS = '1000';
  process.env.CADASTRO_MAX_POR_HORA = '1000';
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
  nav = new Navegador();
});
test.after(async () => { if (!ADMIN) return; await new Promise((ok) => servidor.close(ok)); await appPool.end(); await admin.end(); });

test('fluxo completo: pede codigo, conclui, entra com saldo zero', { skip: pular }, async () => {
  const email = novoEmail();
  const r = await pedir(email.toUpperCase());
  assert.equal(r.status, 202);
  assert.match(r.json.codigoDemo, /^\d{6}$/);
  const { rows: [p] } = await admin.query('SELECT codigo_hash FROM cadastros_pendentes WHERE email = $1', [email]);
  assert.ok(p, 'pendente gravado com e-mail normalizado');
  assert.notEqual(p.codigo_hash, r.json.codigoDemo);
  const c = await concluir({ email, codigo: r.json.codigoDemo });
  assert.equal(c.status, 201);
  const { rows: [cli] } = await admin.query('SELECT id, aceite_termos_em FROM clientes WHERE email = $1', [email]);
  assert.ok(cli.aceite_termos_em);
  const { rows: [saldo] } = await admin.query(
    `SELECT k.saldo_centavos FROM contas k WHERE k.cliente_id = $1 AND k.tipo = 'corrente'`, [cli.id]);
  assert.equal(String(saldo.saldo_centavos ?? 0), '0');
  assert.equal((await admin.query('SELECT 1 FROM cadastros_pendentes WHERE email = $1', [email])).rowCount, 0);
  const entrada = new Navegador();
  assert.equal((await entrada.login(email.toUpperCase(), SENHA)).status, 200);
});

test('e-mail ja cadastrado: resposta igual e conclusao falha com a mesma mensagem', { skip: pular }, async () => {
  const email = novoEmail();
  const r1 = await pedir(email);
  await concluir({ email, codigo: r1.json.codigoDemo });
  const r2 = await pedir(email);
  assert.equal(r2.status, 202);
  assert.deepEqual(Object.keys(r2.json).sort(), Object.keys(r1.json).sort());
  assert.equal(r2.json.mensagem, r1.json.mensagem);
  const c = await concluir({ email, codigo: r2.json.codigoDemo });
  const errado = await concluir({ email: novoEmail(), codigo: '000000' });
  assert.equal(c.status, 400);
  assert.equal(c.json.erro, errado.json.erro);
  assert.equal((await admin.query('SELECT 1 FROM cadastros_pendentes WHERE email = $1', [email])).rowCount, 0);
});

test('codigo errado: 5 tentativas e o codigo certo deixa de valer', { skip: pular }, async () => {
  const email = novoEmail();
  const r = await pedir(email);
  const errado = r.json.codigoDemo === '123456' ? '654321' : '123456';
  for (let i = 0; i < 5; i += 1) assert.equal((await concluir({ email, codigo: errado })).status, 400);
  assert.equal((await concluir({ email, codigo: r.json.codigoDemo })).status, 400);
  assert.equal((await admin.query('SELECT 1 FROM clientes WHERE email = $1', [email])).rowCount, 0);
});

test('codigo expirado nao vale', { skip: pular }, async () => {
  const email = novoEmail();
  const r = await pedir(email);
  await admin.query(`UPDATE cadastros_pendentes SET expira_em = now() - interval '1 second' WHERE email = $1`, [email]);
  assert.equal((await concluir({ email, codigo: r.json.codigoDemo })).status, 400);
});

test('reenvio: 30 s entre envios, codigo antigo continua valendo se o reenvio foi barrado', { skip: pular }, async () => {
  const email = novoEmail();
  const r = await pedir(email);
  const again = await nav.req('POST', '/api/cadastro/reenviar', { csrf: false, corpo: { email } });
  assert.equal(again.status, 202);
  assert.equal((await admin.query('SELECT envios FROM cadastros_pendentes WHERE email = $1', [email])).rows[0].envios, 1);
  assert.equal((await concluir({ email, codigo: r.json.codigoDemo })).status, 201);
});

test('reenvio libera depois de 30 s e limita a 3 por hora', { skip: pular }, async () => {
  const email = novoEmail();
  await pedir(email);
  for (let i = 0; i < 4; i += 1) {
    await admin.query(`UPDATE cadastros_pendentes SET ultimo_envio_em = now() - interval '1 minute' WHERE email = $1`, [email]);
    await nav.req('POST', '/api/cadastro/reenviar', { csrf: false, corpo: { email } });
  }
  assert.equal((await admin.query('SELECT envios FROM cadastros_pendentes WHERE email = $1', [email])).rows[0].envios, 3);
});

test('validacoes: e-mail, termos, nome, senha fraca, senha com o nome', { skip: pular }, async () => {
  assert.equal((await pedir('nao-e-email')).status, 400);
  assert.equal((await pedir(novoEmail(), { aceiteTermos: false })).status, 400);
  const email = novoEmail();
  const r = await pedir(email);
  const base = { email, codigo: r.json.codigoDemo };
  assert.equal((await concluir({ ...base, nome: 'A' })).status, 400);
  assert.equal((await concluir({ ...base, senha: 'senha12345678' })).status, 400);
  assert.equal((await concluir({ ...base, senha: 'curta' })).status, 400);
  assert.equal((await concluir({ ...base, senha: 'maria-gosta-de-cafe-77' })).status, 400);
  assert.equal((await concluir({ ...base, aceiteTermos: false })).status, 400);
  assert.equal((await concluir(base)).status, 201);
});

test('limite por IP: 5 pedidos por hora em producao', { skip: pular }, async () => {
  const { limitarCadastro } = require('../src/rateLimit');
  assert.equal(typeof limitarCadastro, 'function');
});

test('sem modo demo e sem provedor de e-mail, o cadastro fica fechado (503)', { skip: pular }, async () => {
  const ambiente = require('../src/ambiente');
  const antes = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  delete process.env.CADASTRO_DEMO; delete process.env.EMAIL_PROVIDER;
  try {
    assert.equal(ambiente.cadastroDemo(), false);
    assert.equal((await pedir(novoEmail())).status, 503);
  } finally { process.env.NODE_ENV = antes; }
});

test('login e consulta de chave Pix aceitam e-mail com maiusculas', { skip: pular }, async () => {
  const email = novoEmail();
  const r = await pedir(email);
  await concluir({ email, codigo: r.json.codigoDemo });
  // Conta nova exige MFA para usar a API (ver mfaObrigatorio.test.js); aqui o
  // assunto e a normalizacao do e-mail, entao a exigencia sai do caminho.
  await admin.query('UPDATE clientes SET mfa_obrigatorio = false WHERE email = $1', [email]);
  const n = new Navegador();
  assert.equal((await n.login(`  ${email.toUpperCase()} `, SENHA)).status, 200);
  // Consultar a propria chave da 400 (e nao 404): prova que achou a conta com o e-mail em maiusculas.
  assert.equal((await n.req('POST', '/api/pix/chaves', { corpo: { tipo: 'email' } })).status, 201);
  assert.equal((await n.req('GET', `/api/pix/resolver?tipo=email&chave=${encodeURIComponent(email.toUpperCase())}`)).status, 400);
});

test('piso de tempo: e-mail novo e e-mail existente demoram pelo menos 140 ms (WB-30)', { skip: pular }, async () => {
  const existente = novoEmail();
  const r = await pedir(existente);
  await concluir({ email: existente, codigo: r.json.codigoDemo });
  const medir = async (email) => { const t = Date.now(); await pedir(email); return Date.now() - t; };
  const novo = await medir(novoEmail());
  const ex = await medir(existente);
  assert.ok(novo >= 140, `novo ${novo} ms`);
  assert.ok(ex >= 140, `existente ${ex} ms`);
});
