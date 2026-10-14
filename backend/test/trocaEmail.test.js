// Troca de e-mail dentro do app: so com MFA, senha + codigo do autenticador,
// codigo no novo endereco, anti-enumeracao, limites e efeitos colaterais.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { Pool, Client } = require('pg');
const { Navegador } = require('./helpers/navegador');
const totp = require('../src/mfa/totp');

const ADMIN = process.env.TEST_ADMIN_URL;
const APP = process.env.TEST_APP_URL || ADMIN;
const pular = ADMIN ? false : 'defina TEST_ADMIN_URL para rodar os testes de banco';
const SENHA = 'senha-forte-de-teste-123';
let admin; let servidor; let appPool; let emailProvider;

const codigoAgora = (b32) => totp.hotp(totp.base32Decode(b32), totp.passoDe());
const esquecer = (id) => admin.query(
  'UPDATE mfa_totp SET ultimo_passo = NULL, tentativas_falhas = 0, bloqueado_ate = NULL WHERE cliente_id = $1', [id]);
const emailNovo = () => `t${crypto.randomUUID()}@tuxcoin.test`;

async function novoCliente() {
  const email = emailNovo();
  const { rows: [c] } = await admin.query(
    `INSERT INTO clientes (nome, email, senha_hash) VALUES ('Teste Troca Email', $1, $2) RETURNING id`,
    [email, await bcrypt.hash(SENHA, 4)]);
  await admin.query(`INSERT INTO contas (cliente_id, tipo, nome) VALUES ($1, 'corrente', 'Conta corrente')`, [c.id]);
  return { id: c.id, email };
}
async function clienteComMfa() {
  const c = await novoCliente(); const nav = new Navegador();
  assert.equal((await nav.login(c.email)).status, 200);
  const ini = await nav.req('POST', '/api/auth/mfa/iniciar', { corpo: { senha: SENHA } });
  const ativ = await nav.req('POST', '/api/auth/mfa/ativar', { corpo: { codigo: codigoAgora(ini.json.segredo) } });
  assert.equal(ativ.status, 200, JSON.stringify(ativ.json));
  await esquecer(c.id);
  return { ...c, segredo: ini.json.segredo, nav };
}
async function token(c, acao = 'trocar_email') {
  await esquecer(c.id);
  const r = await c.nav.req('POST', '/api/auth/mfa/stepup', { corpo: { acao, codigo: codigoAgora(c.segredo) } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  return r.json.token;
}
const pedir = async (c, novoEmail, { senha = SENHA, tk } = {}) => c.nav.req('POST', '/api/conta/email', {
  corpo: { novoEmail, senha }, headers: { 'X-StepUp-Token': tk === undefined ? await token(c) : tk },
});
const confirmar = (c, codigo) => c.nav.req('POST', '/api/conta/email/confirmar', { corpo: { codigo } });
const codigoDo = (email) => emailProvider.ultimaMensagemPara(email).codigo;
const emailDe = async (id) => (await admin.query('SELECT email FROM clientes WHERE id = $1', [id])).rows[0].email;
const pendente = async (id) => (await admin.query('SELECT * FROM trocas_email WHERE cliente_id = $1', [id])).rows[0];

test.before(async () => {
  if (!ADMIN) return;
  process.env.NODE_ENV = 'test';
  process.env.LOGIN_MAX_FALHAS = '1000';
  process.env.JWT_SECRET = crypto.randomBytes(48).toString('hex');
  process.env.MFA_CHAVE_V1 = crypto.randomBytes(32).toString('base64');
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
});
test.after(async () => {
  if (!ADMIN) return;
  await new Promise((ok) => servidor.close(ok)); await appPool.end(); await admin.end();
});

test('fluxo completo: codigo no novo e-mail, troca, outras sessoes caem, antigo e avisado', { skip: pular }, async () => {
  const c = await clienteComMfa();
  const outra = new Navegador();
  // Segunda sessao: o cliente tem MFA, entao entra com senha e codigo.
  const l1 = await outra.req('POST', '/api/auth/login', { corpo: { email: c.email, senha: SENHA }, csrf: false });
  assert.equal(l1.json.mfaNecessario, true);
  await esquecer(c.id);
  const l2 = await outra.req('POST', '/api/auth/login/mfa', { corpo: { desafio: l1.json.desafio, codigo: codigoAgora(c.segredo) }, csrf: false });
  assert.equal(l2.status, 200, JSON.stringify(l2.json));
  outra.csrf = l2.json.csrfToken;
  assert.equal((await outra.req('GET', '/api/clientes/me')).status, 200);

  // Chaves Pix: a de e-mail e do endereco antigo e some na troca; as outras ficam.
  const hashes = require('../src/pixChave');
  const tem = async (tipo) => (await admin.query('SELECT 1 FROM chaves_pix WHERE cliente_id = $1 AND tipo = $2', [c.id, tipo])).rowCount;
  await admin.query('INSERT INTO chaves_pix (cliente_id, tipo, valor_hash) VALUES ($1, \'email\', $2), ($1, \'aleatoria\', $3)',
    [c.id, hashes.hashar('email', c.email), hashes.hashar('aleatoria', crypto.randomUUID())]);
  const novo = emailNovo();
  const r = await pedir(c, novo.toUpperCase());
  assert.equal(r.status, 202, JSON.stringify(r.json));
  assert.doesNotMatch(JSON.stringify(r.json), /\d{6}/, 'nunca devolve o codigo');
  assert.equal(await emailDe(c.id), c.email, 'ainda nao trocou');
  assert.equal((await pendente(c.id)).novo_email, novo);

  const ok = await confirmar(c, codigoDo(novo));
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  assert.equal(ok.json.email, novo);
  assert.equal(await emailDe(c.id), novo);
  assert.equal(await tem('email'), 0, 'a chave Pix de e-mail antiga saiu');
  assert.equal(await tem('aleatoria'), 1, 'as outras chaves ficam');
  assert.equal(await pendente(c.id), undefined, 'o pedido e consumido');

  assert.equal((await c.nav.req('GET', '/api/clientes/me')).json.email, novo, 'esta sessao continua aberta');
  assert.equal((await outra.req('GET', '/api/clientes/me')).status, 401, 'a outra sessao caiu');
  // O e-mail antigo nao entra mais; o novo chega ao passo do MFA.
  assert.equal((await new Navegador().login(c.email)).status, 401);
  const novoLogin = await new Navegador().req('POST', '/api/auth/login', { corpo: { email: novo, senha: SENHA }, csrf: false });
  assert.equal(novoLogin.json.mfaNecessario, true);

  const aviso = emailProvider.ultimaMensagemPara(c.email);
  assert.ok(aviso && aviso.aviso, 'o endereco antigo recebe um aviso');
  assert.doesNotMatch(aviso.aviso, new RegExp(novo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), 'o aviso mostra o novo e-mail mascarado');
  const { rows: ntf } = await admin.query(`SELECT tipo FROM notificacoes WHERE cliente_id = $1 AND tipo = 'email_alterado'`, [c.id]);
  assert.equal(ntf.length, 1);
  const { rows: log } = await admin.query(`SELECT acao FROM logs_auditoria WHERE cliente_id = $1 AND acao IN ('troca_email_solicitada','email_trocado')`, [c.id]);
  assert.deepEqual(log.map((x) => x.acao).sort(), ['email_trocado', 'troca_email_solicitada']);
});

test('sem MFA ativo: recusa, mesmo com a senha certa', { skip: pular }, async () => {
  const c = await novoCliente(); const nav = new Navegador();
  assert.equal((await nav.login(c.email)).status, 200);
  const r = await nav.req('POST', '/api/conta/email', { corpo: { novoEmail: emailNovo(), senha: SENHA } });
  assert.equal(r.status, 403); assert.equal(r.json.codigo, 'MFA_NECESSARIO');
  const k = await nav.req('POST', '/api/conta/email/confirmar', { corpo: { codigo: '123456' } });
  assert.equal(k.status, 403); assert.equal(k.json.codigo, 'MFA_NECESSARIO');
});

test('exige sessao, senha certa e o codigo do autenticador', { skip: pular }, async () => {
  const c = await clienteComMfa();
  const anonimo = await new Navegador().req('POST', '/api/conta/email', { corpo: { novoEmail: emailNovo(), senha: SENHA }, csrf: false });
  assert.equal(anonimo.status, 401);

  const senhaErrada = await pedir(c, emailNovo(), { senha: 'outra-senha-qualquer-12' });
  assert.equal(senhaErrada.status, 403); assert.equal(senhaErrada.json.codigo, 'SENHA_INCORRETA');

  const semToken = await c.nav.req('POST', '/api/conta/email', { corpo: { novoEmail: emailNovo(), senha: SENHA } });
  assert.equal(semToken.status, 403); assert.equal(semToken.json.codigo, 'STEPUP_REQUERIDO');

  const outraAcao = await pedir(c, emailNovo(), { tk: await token(c, 'encerrar_outras') });
  assert.equal(outraAcao.status, 403); assert.equal(outraAcao.json.codigo, 'STEPUP_INVALIDO');

  const tk = await token(c);
  const um = await pedir(c, emailNovo(), { tk });
  assert.equal(um.status, 202);
  const reuso = await pedir(c, emailNovo(), { tk });
  assert.equal(reuso.status, 403); assert.equal(reuso.json.codigo, 'STEPUP_INVALIDO', 'o token vale uma vez so');
});

test('e-mail em uso responde igual e nao envia nada', { skip: pular }, async () => {
  const c = await clienteComMfa();
  const outro = await novoCliente();
  const r = await pedir(c, outro.email);
  assert.equal(r.status, 202);
  await admin.query(`UPDATE trocas_email SET ultimo_envio_em = now() - interval '1 minute' WHERE cliente_id = $1`, [c.id]);
  const livre = await pedir(c, emailNovo());
  assert.equal(livre.status, r.status);
  assert.equal(livre.json.mensagem, r.json.mensagem, 'mesma resposta para e-mail livre e em uso');
  assert.equal(livre.json.expiraEmMinutos, r.json.expiraEmMinutos);
  assert.equal(emailProvider.ultimaMensagemPara(outro.email), null, 'nada foi enviado ao dono do endereco');
  const { rows } = await admin.query(`SELECT acao FROM logs_auditoria WHERE cliente_id = $1 AND acao = 'troca_email_em_uso'`, [c.id]);
  assert.equal(rows.length, 1);
});

test('recusa e-mail invalido e o mesmo e-mail da conta', { skip: pular }, async () => {
  const c = await clienteComMfa();
  assert.equal((await pedir(c, 'isto-nao-e-email')).status, 400);
  const igual = await pedir(c, c.email.toUpperCase());
  assert.equal(igual.status, 400);
});

test('codigo errado conta tentativa e trava na quinta; o certo deixa de valer', { skip: pular }, async () => {
  const c = await clienteComMfa();
  const novo = emailNovo();
  assert.equal((await pedir(c, novo)).status, 202);
  const certo = codigoDo(novo);
  const errado = certo === '000000' ? '111111' : '000000';
  for (let i = 0; i < 5; i += 1) assert.equal((await confirmar(c, errado)).status, 400);
  assert.equal((await confirmar(c, certo)).status, 400, 'depois de 5 erros o pedido trava');
  assert.equal(await emailDe(c.id), c.email);
  assert.equal((await confirmar(c, 'abc')).status, 400);
});

test('codigo vencido nao serve', { skip: pular }, async () => {
  const c = await clienteComMfa();
  const novo = emailNovo();
  assert.equal((await pedir(c, novo)).status, 202);
  await admin.query(`UPDATE trocas_email SET expira_em = now() - interval '1 minute' WHERE cliente_id = $1`, [c.id]);
  assert.equal((await confirmar(c, codigoDo(novo))).status, 400);
  assert.equal(await emailDe(c.id), c.email);
});

test('o codigo e do endereco pedido: pedir outro invalida o anterior', { skip: pular }, async () => {
  const c = await clienteComMfa();
  const a = emailNovo(); const b = emailNovo();
  assert.equal((await pedir(c, a)).status, 202);
  const codigoA = codigoDo(a);
  await admin.query(`UPDATE trocas_email SET ultimo_envio_em = now() - interval '1 minute' WHERE cliente_id = $1`, [c.id]);
  assert.equal((await pedir(c, b)).status, 202);
  assert.equal((await confirmar(c, codigoA)).status, 400, 'o codigo enviado a A nao troca para B');
  assert.equal((await confirmar(c, codigoDo(b))).status, 200);
  assert.equal(await emailDe(c.id), b);
});

test('limita o reenvio: 30 s entre pedidos e 3 por hora', { skip: pular }, async () => {
  const c = await clienteComMfa();
  assert.equal((await pedir(c, emailNovo())).status, 202);
  const rapido = await pedir(c, emailNovo());
  assert.equal(rapido.status, 429); assert.equal(rapido.json.codigo, 'LIMITE_ENVIOS');
  for (let i = 0; i < 2; i += 1) {
    await admin.query(`UPDATE trocas_email SET ultimo_envio_em = now() - interval '1 minute' WHERE cliente_id = $1`, [c.id]);
    assert.equal((await pedir(c, emailNovo())).status, 202);
  }
  await admin.query(`UPDATE trocas_email SET ultimo_envio_em = now() - interval '1 minute' WHERE cliente_id = $1`, [c.id]);
  assert.equal((await pedir(c, emailNovo())).status, 429, 'o terceiro envio da hora foi o ultimo');
});

test('se alguem tomou o endereco entre o pedido e a confirmacao, nao troca', { skip: pular }, async () => {
  const c = await clienteComMfa();
  const novo = emailNovo();
  assert.equal((await pedir(c, novo)).status, 202);
  const codigo = codigoDo(novo);
  await admin.query(`INSERT INTO clientes (nome, email, senha_hash) VALUES ('Intruso', $1, 'x')`, [novo]);
  const r = await confirmar(c, codigo);
  assert.equal(r.status, 400); assert.equal(r.json.codigo, 'EMAIL_INDISPONIVEL');
  assert.equal(await emailDe(c.id), c.email);
});
