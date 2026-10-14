// Encerramento da conta pelo cliente: anonimiza, preserva o livro-razao, exige
// saldo zero, MFA, senha, step-up e a palavra ENCERRAR.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { chaveEmail } = require('./helpers/pix');
const bcrypt = require('bcryptjs');
const { Pool, Client } = require('pg');
const { Navegador } = require('./helpers/navegador');
const totp = require('../src/mfa/totp');

const ADMIN = process.env.TEST_ADMIN_URL;
const APP = process.env.TEST_APP_URL || ADMIN;
const pular = ADMIN ? false : 'defina TEST_ADMIN_URL para rodar os testes de banco';
const SENHA = 'senha-forte-de-teste-123';
let admin; let servidor; let appPool; let L; let tesouraria; let emailProvider;

const codigoAgora = (b32) => totp.hotp(totp.base32Decode(b32), totp.passoDe());
const esquecer = (id) => admin.query(
  'UPDATE mfa_totp SET ultimo_passo = NULL, tentativas_falhas = 0, bloqueado_ate = NULL WHERE cliente_id = $1', [id]);

async function novoCliente() {
  const email = `e${crypto.randomUUID()}@tuxcoin.test`;
  const { rows: [c] } = await admin.query(
    `INSERT INTO clientes (nome, email, senha_hash) VALUES ('Teste Encerrar', $1, $2) RETURNING id`,
    [email, await bcrypt.hash(SENHA, 4)]);
  const { rows: [k] } = await admin.query(
    `INSERT INTO contas (cliente_id, tipo, nome) VALUES ($1, 'corrente', 'Conta corrente') RETURNING id`, [c.id]);
  await chaveEmail(admin, c.id, email);
  return { id: c.id, email, conta: Number(k.id) };
}
const mover = (origem, destino, valor, tipo) => L.moverSaldo(
  { origemContaId: origem, destinoContaId: destino, valorCentavos: valor, tipo },
  { pool: appPool, interno: true, auditoria: async () => {} });
async function clienteComMfa({ historico = false, saldo = 0 } = {}) {
  const c = await novoCliente(); const nav = new Navegador();
  assert.equal((await nav.login(c.email)).status, 200);
  const ini = await nav.req('POST', '/api/auth/mfa/iniciar', { corpo: { senha: SENHA } });
  const ativ = await nav.req('POST', '/api/auth/mfa/ativar', { corpo: { codigo: codigoAgora(ini.json.segredo) } });
  assert.equal(ativ.status, 200, JSON.stringify(ativ.json));
  await esquecer(c.id);
  const credito = historico ? 5000 : saldo;
  if (credito) await mover(tesouraria, c.conta, credito, 'saldo_inicial');
  if (historico && credito - saldo > 0) await mover(c.conta, tesouraria, credito - saldo, 'resgate');
  return { ...c, segredo: ini.json.segredo, nav };
}
async function token(c, acao = 'encerrar_conta') {
  await esquecer(c.id);
  const r = await c.nav.req('POST', '/api/auth/mfa/stepup', { corpo: { acao, codigo: codigoAgora(c.segredo) } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  return r.json.token;
}
const encerrar = async (c, { senha = SENHA, confirmacao = 'ENCERRAR', tk } = {}) => c.nav.req('POST', '/api/conta/encerrar', {
  corpo: { senha, confirmacao }, headers: { 'X-StepUp-Token': tk === undefined ? await token(c) : tk },
});
const cliente = async (id) => (await admin.query('SELECT * FROM clientes WHERE id = $1', [id])).rows[0];
const contar = async (tabela, id) => (await admin.query(`SELECT count(*)::int AS n FROM ${tabela} WHERE cliente_id = $1`, [id])).rows[0].n;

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
  L = require('../src/ledger');
  emailProvider = require('../src/contratos/emailProvider');
  tesouraria = Number((await admin.query(`SELECT id FROM contas WHERE tipo='sistema' AND nome='Tesouraria'`)).rows[0].id);
  const app = require('../server');
  await new Promise((ok) => { servidor = app.listen(0, '127.0.0.1', ok); });
  Navegador.base = `http://127.0.0.1:${servidor.address().port}`;
});
test.after(async () => {
  if (!ADMIN) return;
  await new Promise((ok) => servidor.close(ok)); await appPool.end(); await admin.end();
});

test('encerra: anonimiza, apaga o acesso e preserva o historico financeiro', { skip: pular }, async () => {
  const c = await clienteComMfa({ historico: true });
  const lancamentosAntes = (await admin.query('SELECT count(*)::int AS n FROM lancamentos WHERE conta_id = $1', [c.conta])).rows[0].n;
  assert.ok(lancamentosAntes > 0);
  const outro = await clienteComMfa();

  const r = await encerrar(c);
  assert.equal(r.status, 200, JSON.stringify(r.json));

  const depois = await cliente(c.id);
  assert.equal(depois.nome, 'Conta encerrada');
  assert.match(depois.email, /^encerrada-[0-9a-f]{24}@encerrada\.invalid$/);
  assert.equal(depois.senha_hash, '!removida');
  assert.equal(depois.avatar_url, null);
  assert.doesNotMatch(JSON.stringify(depois), new RegExp(c.email.split('@')[0]));

  // O historico fica e a conta continua existindo, so que sem dono identificavel.
  assert.equal((await admin.query('SELECT count(*)::int AS n FROM lancamentos WHERE conta_id = $1', [c.conta])).rows[0].n, lancamentosAntes);
  assert.equal(Number((await admin.query('SELECT saldo_centavos FROM contas WHERE id = $1', [c.conta])).rows[0].saldo_centavos), 0);

  // Acesso: nada do MFA ou do navegador sobra, sessoes encerradas, notificacoes esvaziadas.
  for (const t of ['mfa_totp', 'mfa_codigos_recuperacao', 'mfa_desafios', 'mfa_stepup', 'redefinicoes_senha', 'trocas_email']) {
    assert.equal(await contar(t, c.id), 0, t);
  }
  const { rows: disp } = await admin.query('SELECT revogado_em, nome_exibicao, fingerprint_hash FROM dispositivos WHERE cliente_id = $1', [c.id]);
  assert.ok(disp.length > 0 && disp.every((d) => d.revogado_em && d.nome_exibicao === null && d.fingerprint_hash === null));
  const { rows: ses } = await admin.query('SELECT encerrada_em, ip_faixa, agente_hash FROM sessoes WHERE cliente_id = $1', [c.id]);
  assert.ok(ses.length > 0 && ses.every((s) => s.encerrada_em && s.ip_faixa === null && s.agente_hash === null));
  const { rows: ntf } = await admin.query('SELECT titulo, corpo FROM notificacoes WHERE cliente_id = $1', [c.id]);
  assert.ok(ntf.every((n) => n.titulo === 'Removida' && n.corpo === null));

  // A sessao cai, o login com o e-mail antigo nao acha mais ninguem, o e-mail fica livre.
  assert.equal((await c.nav.req('GET', '/api/clientes/me')).status, 401);
  assert.equal((await new Navegador().login(c.email)).status, 401);
  assert.equal((await admin.query('SELECT 1 FROM clientes WHERE email = $1', [c.email])).rowCount, 0);

  const aviso = emailProvider.ultimaMensagemPara(c.email);
  assert.ok(aviso && aviso.aviso, 'o e-mail da conta recebe um aviso');
  const { rows: log } = await admin.query(`SELECT detalhes FROM logs_auditoria WHERE cliente_id = $1 AND acao = 'conta_encerrada'`, [c.id]);
  assert.equal(log.length, 1);
  assert.doesNotMatch(JSON.stringify(log[0].detalhes), new RegExp(c.email.split('@')[0]), 'a auditoria so guarda o e-mail mascarado');

  assert.equal((await cliente(outro.id)).nome, 'Teste Encerrar', 'outra conta nao muda');
  assert.equal((await outro.nav.req('GET', '/api/clientes/me')).status, 200);
});

test('com saldo, recusa e nao muda nada', { skip: pular }, async () => {
  const c = await clienteComMfa({ saldo: 1500 });
  const r = await encerrar(c);
  assert.equal(r.status, 409); assert.equal(r.json.codigo, 'SALDO_NAO_ZERO'); assert.equal(r.json.saldoCentavos, 1500);
  const depois = await cliente(c.id);
  assert.equal(depois.email, c.email); assert.notEqual(depois.senha_hash, '!removida');
  assert.equal(await contar('mfa_totp', c.id), 1);
  assert.equal((await c.nav.req('GET', '/api/clientes/me')).status, 200, 'a sessao continua');
});

test('com operacao pendente, recusa', { skip: pular }, async () => {
  const c = await clienteComMfa();
  await admin.query(`INSERT INTO operacoes (cliente_id, tipo, estado) VALUES ($1, 'transferencia', 'pendente')`, [c.id]);
  const r = await encerrar(c);
  assert.equal(r.status, 409); assert.equal(r.json.codigo, 'OPERACAO_PENDENTE');
  assert.equal((await cliente(c.id)).email, c.email);
});

test('sem MFA ativo, recusa', { skip: pular }, async () => {
  const c = await novoCliente(); const nav = new Navegador();
  assert.equal((await nav.login(c.email)).status, 200);
  const r = await nav.req('POST', '/api/conta/encerrar', { corpo: { senha: SENHA, confirmacao: 'ENCERRAR' } });
  assert.equal(r.status, 403); assert.equal(r.json.codigo, 'MFA_NECESSARIO');
  assert.equal((await cliente(c.id)).email, c.email);
});

test('exige sessao, palavra, senha e step-up; a palavra errada nao gasta o codigo', { skip: pular }, async () => {
  const c = await clienteComMfa();
  const anonimo = await new Navegador().req('POST', '/api/conta/encerrar', { corpo: { senha: SENHA, confirmacao: 'ENCERRAR' }, csrf: false });
  assert.equal(anonimo.status, 401);

  const tk = await token(c);
  const palavra = await encerrar(c, { confirmacao: 'encerrar a conta', tk });
  assert.equal(palavra.status, 400); assert.equal(palavra.json.codigo, 'CONFIRMACAO_INVALIDA');
  const semPalavra = await c.nav.req('POST', '/api/conta/encerrar', { corpo: { senha: SENHA }, headers: { 'X-StepUp-Token': tk } });
  assert.equal(semPalavra.status, 400);

  const senhaErrada = await encerrar(c, { senha: 'outra-senha-qualquer-12', tk });
  assert.equal(senhaErrada.status, 403); assert.equal(senhaErrada.json.codigo, 'SENHA_INCORRETA');

  const semToken = await c.nav.req('POST', '/api/conta/encerrar', { corpo: { senha: SENHA, confirmacao: 'ENCERRAR' } });
  assert.equal(semToken.status, 403); assert.equal(semToken.json.codigo, 'STEPUP_REQUERIDO');

  const outraAcao = await encerrar(c, { tk: await token(c, 'trocar_email') });
  assert.equal(outraAcao.status, 403); assert.equal(outraAcao.json.codigo, 'STEPUP_INVALIDO');

  assert.equal((await cliente(c.id)).email, c.email, 'nada disso encerrou a conta');
  const ok = await encerrar(c, { tk });
  assert.equal(ok.status, 200, 'o mesmo token ainda servia: so as recusas anteriores nao o gastaram');
});

test('conta encerrada nao recebe transferencia, nem pelo ledger nem pela rota', { skip: pular }, async () => {
  const c = await clienteComMfa();
  assert.equal((await encerrar(c)).status, 200);
  await assert.rejects(() => mover(tesouraria, c.conta, 100, 'saldo_inicial'), { codigo: 'CONTA_INVALIDA' });
  assert.equal(Number((await admin.query('SELECT saldo_centavos FROM contas WHERE id = $1', [c.conta])).rows[0].saldo_centavos), 0);

  const remetente = await clienteComMfa({ saldo: 3000 });
  const anonimo = (await cliente(c.id)).email;
  // Mesmo que sobrasse uma chave Pix do endereco antigo, a rota recusa conta encerrada.
  await chaveEmail(admin, c.id, c.email);
  for (const destino of [c.email, anonimo]) {
    const r = await remetente.nav.req('POST', '/api/transacoes/transferir', {
      corpo: { tipoChave: 'email', chave: destino, valorCentavos: 100 }, headers: { 'Idempotency-Key': crypto.randomUUID() },
    });
    assert.equal(r.status, 404, `${destino}: ${JSON.stringify(r.json)}`);
  }
  assert.equal(Number((await admin.query('SELECT saldo_centavos FROM contas WHERE id = $1', [remetente.conta])).rows[0].saldo_centavos), 3000);
});

test('encerrar duas vezes ao mesmo tempo: uma passa, a outra e recusada', { skip: pular }, async () => {
  const c = await clienteComMfa();
  const { encerrar: direto } = require('../src/contaEncerramento');
  const r = await Promise.allSettled([direto(c.id), direto(c.id)]);
  assert.equal(r.filter((x) => x.status === 'fulfilled').length, 1);
  const rej = r.find((x) => x.status === 'rejected');
  assert.equal(rej.reason.codigo, 'JA_ENCERRADA');
});
