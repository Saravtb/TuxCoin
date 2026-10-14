// Esqueci minha senha: codigo por e-mail, anti-enumeracao, limites, queda das
// sessoes e fail closed. O caso com MFA fica em mfa.test.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { Pool, Client } = require('pg');
const { Navegador } = require('./helpers/navegador');

const ADMIN = process.env.TEST_ADMIN_URL;
const APP = process.env.TEST_APP_URL || ADMIN;
const pular = ADMIN ? false : 'defina TEST_ADMIN_URL para rodar os testes de banco';
const ANTIGA = 'cafe-com-leite-quente-77';
const NOVA = 'chuva-fina-no-telhado-91';
let admin; let servidor; let appPool; let nav; let emailProvider;

async function novoCliente() {
  const email = `r${crypto.randomUUID()}@tuxcoin.test`;
  const { rows: [c] } = await admin.query(
    `INSERT INTO clientes (nome, email, senha_hash) VALUES ('Teste Recuperacao', $1, $2) RETURNING id`,
    [email, await bcrypt.hash(ANTIGA, 4)]);
  await admin.query(`INSERT INTO contas (cliente_id, tipo, nome) VALUES ($1, 'corrente', 'Conta corrente')`, [c.id]);
  return { id: c.id, email };
}
const pedir = (email) => nav.req('POST', '/api/recuperar-senha', { csrf: false, corpo: { email } });
const concluir = (corpo) => nav.req('POST', '/api/recuperar-senha/concluir', { csrf: false, corpo: { novaSenha: NOVA, ...corpo } });
const codigoDoEmail = (email) => emailProvider.ultimaMensagemPara(email).codigo;
const linha = async (id) => (await admin.query('SELECT * FROM redefinicoes_senha WHERE cliente_id = $1', [id])).rows[0];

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
  emailProvider = require('../src/contratos/emailProvider');
  const app = require('../server');
  await new Promise((ok) => { servidor = app.listen(0, '127.0.0.1', ok); });
  Navegador.base = `http://127.0.0.1:${servidor.address().port}`;
  nav = new Navegador();
});
test.after(async () => { if (!ADMIN) return; await new Promise((ok) => servidor.close(ok)); await appPool.end(); await admin.end(); });

test('fluxo completo: codigo por e-mail, senha nova vale, antiga nao, sessoes caem, dono e avisado', { skip: pular }, async () => {
  const c = await novoCliente();
  const antigo = new Navegador();
  assert.equal((await antigo.login(c.email, ANTIGA)).status, 200);
  assert.equal((await antigo.req('GET', '/api/clientes/me')).status, 200);

  const r = await pedir(c.email.toUpperCase());
  assert.equal(r.status, 202);
  assert.equal(r.json.codigoDemo, undefined, 'nunca devolve o codigo na resposta');
  assert.doesNotMatch(JSON.stringify(r.json), /\d{6}/);
  const codigo = codigoDoEmail(c.email);
  assert.match(codigo, /^\d{6}$/);
  assert.notEqual((await linha(c.id)).codigo_hash, codigo, 'o banco guarda so o hash');

  const ok = await concluir({ email: c.email, codigo });
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  assert.equal(await linha(c.id), undefined, 'pedido apagado ao concluir');
  assert.equal((await antigo.req('GET', '/api/clientes/me')).status, 401, 'sessao antiga caiu');
  assert.equal((await new Navegador().login(c.email, ANTIGA)).status, 401);
  assert.equal((await new Navegador().login(c.email, NOVA)).status, 200);
  const { rows: n } = await admin.query(`SELECT titulo FROM notificacoes WHERE cliente_id = $1 AND tipo = 'senha_alterada'`, [c.id]);
  assert.equal(n.length, 1);
  const { rows: a } = await admin.query(`SELECT detalhes FROM logs_auditoria WHERE cliente_id = $1 AND acao = 'senha_redefinida'`, [c.id]);
  assert.equal(a.length, 1); assert.equal(a[0].detalhes.mfa, null);

  // O codigo e de uso unico.
  const reuso = await concluir({ email: c.email, codigo, novaSenha: 'outra-senha-bem-longa-55' });
  assert.equal(reuso.status, 400);
});

test('e-mail desconhecido: mesma resposta, nada enviado, so auditoria', { skip: pular }, async () => {
  const c = await novoCliente();
  const fantasma = `fantasma${crypto.randomUUID()}@tuxcoin.test`;
  const real = await pedir(c.email);
  const falso = await pedir(fantasma);
  assert.equal(falso.status, 202);
  assert.deepEqual(falso.json, real.json);
  assert.equal(emailProvider.ultimaMensagemPara(fantasma), null);
  const { rows } = await admin.query(`SELECT detalhes FROM logs_auditoria WHERE acao = 'redefinicao_email_desconhecido' ORDER BY id DESC LIMIT 1`);
  assert.match(rows[0].detalhes.email, /^f\*\*\*@/);
  // A conclusao com codigo qualquer responde igual a "codigo errado".
  const a = await concluir({ email: fantasma, codigo: '123456' });
  const b = await concluir({ email: c.email, codigo: codigoDoEmail(c.email) === '123456' ? '654321' : '123456' });
  assert.equal(a.status, 400); assert.deepEqual(a.json, b.json);
});

test('5 codigos errados invalidam o pedido; o certo deixa de valer', { skip: pular }, async () => {
  const c = await novoCliente();
  await pedir(c.email);
  const certo = codigoDoEmail(c.email);
  const errado = certo === '000000' ? '111111' : '000000';
  for (let i = 0; i < 5; i += 1) assert.equal((await concluir({ email: c.email, codigo: errado })).status, 400);
  assert.equal((await concluir({ email: c.email, codigo: certo })).status, 400);
  assert.equal((await new Navegador().login(c.email, ANTIGA)).status, 200, 'a senha nao mudou');
});

test('codigo vencido nao vale', { skip: pular }, async () => {
  const c = await novoCliente();
  await pedir(c.email);
  const codigo = codigoDoEmail(c.email);
  await admin.query(`UPDATE redefinicoes_senha SET expira_em = now() - interval '1 second' WHERE cliente_id = $1`, [c.id]);
  assert.equal((await concluir({ email: c.email, codigo })).status, 400);
});

test('senha fraca e senha igual a atual sao recusadas sem gastar o codigo', { skip: pular }, async () => {
  const c = await novoCliente();
  await pedir(c.email);
  const codigo = codigoDoEmail(c.email);
  const fraca = await concluir({ email: c.email, codigo, novaSenha: '12345678' });
  assert.equal(fraca.status, 400); assert.equal(fraca.json.codigo, 'SENHA_FRACA');
  const igual = await concluir({ email: c.email, codigo, novaSenha: ANTIGA });
  assert.equal(igual.status, 400); assert.equal(igual.json.codigo, 'SENHA_IGUAL');
  assert.equal((await linha(c.id)).tentativas, 0);
  assert.equal((await concluir({ email: c.email, codigo })).status, 200, 'o codigo continuava valendo');
});

test('pedido repetido em 30 s nao troca o codigo que ainda vale; depois de 3 por hora, barra', { skip: pular }, async () => {
  const c = await novoCliente();
  await pedir(c.email);
  const primeiro = codigoDoEmail(c.email);
  const hash1 = (await linha(c.id)).codigo_hash;
  assert.equal((await pedir(c.email)).status, 202);
  assert.equal((await linha(c.id)).codigo_hash, hash1, 'mesmo codigo');
  assert.equal(codigoDoEmail(c.email), primeiro);
  // Libera o intervalo e gasta os envios da hora.
  for (let i = 0; i < 2; i += 1) {
    await admin.query(`UPDATE redefinicoes_senha SET ultimo_envio_em = now() - interval '1 minute' WHERE cliente_id = $1`, [c.id]);
    await pedir(c.email);
  }
  assert.equal((await linha(c.id)).envios, 3);
  const antes = (await linha(c.id)).codigo_hash;
  await admin.query(`UPDATE redefinicoes_senha SET ultimo_envio_em = now() - interval '1 minute' WHERE cliente_id = $1`, [c.id]);
  assert.equal((await pedir(c.email)).status, 202, 'resposta igual mesmo barrado');
  assert.equal((await linha(c.id)).codigo_hash, antes, 'quarto pedido da hora nao troca o codigo');
});

test('sem provedor de e-mail em producao, fica fechado (503) e nunca ha modo demonstracao', { skip: pular }, async () => {
  const c = await novoCliente();
  const antes = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  delete process.env.EMAIL_PROVIDER; process.env.CADASTRO_DEMO = '1';
  try {
    const r = await pedir(c.email);
    assert.equal(r.status, 503);
    assert.equal(r.json.codigoDemo, undefined);
    assert.equal(await linha(c.id), undefined);
    assert.equal((await concluir({ email: c.email, codigo: '123456' })).status, 503);
  } finally { process.env.NODE_ENV = antes; delete process.env.CADASTRO_DEMO; }
});

test('formato de e-mail invalido e corpo vazio: 400', { skip: pular }, async () => {
  assert.equal((await pedir('nao-e-email')).status, 400);
  assert.equal((await nav.req('POST', '/api/recuperar-senha', { csrf: false, corpo: {} })).status, 400);
  assert.equal((await nav.req('POST', '/api/recuperar-senha/concluir', { csrf: false, corpo: {} })).status, 400);
});
