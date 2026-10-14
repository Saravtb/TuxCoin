// Testes do step-up: token de uso unico, preso a sessao e a acao, obtido com
// o segundo fator. Rodam so com TEST_ADMIN_URL (banco descartavel).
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
let admin; let servidor; let appPool; let L; let tesouraria; let risco; let riscoOriginal;

const codigoAgora = (segredoB32) => totp.hotp(totp.base32Decode(segredoB32), totp.passoDe());
const esquecer = (id) => admin.query(
  'UPDATE mfa_totp SET ultimo_passo = NULL, tentativas_falhas = 0, bloqueado_ate = NULL WHERE cliente_id = $1', [id]);

async function novoCliente(saldo = 0) {
  const email = `s${crypto.randomUUID()}@tuxcoin.test`;
  const { rows: [c] } = await admin.query(
    `INSERT INTO clientes (nome, email, senha_hash) VALUES ('Teste Step', $1, $2) RETURNING id`,
    [email, await bcrypt.hash(SENHA, 4)]);
  const { rows: [k] } = await admin.query(
    `INSERT INTO contas (cliente_id, tipo, nome) VALUES ($1, 'corrente', 'Conta corrente') RETURNING id`, [c.id]);
  if (saldo) {
    await L.moverSaldo({ origemContaId: tesouraria, destinoContaId: Number(k.id), valorCentavos: saldo, tipo: 'saldo_inicial' },
      { pool: appPool, interno: true, auditoria: async () => {} });
  }
  await chaveEmail(admin, c.id, email);
  return { id: c.id, email, conta: Number(k.id) };
}
const saldoDe = async (conta) => Number((await admin.query('SELECT saldo_centavos FROM contas WHERE id=$1', [conta])).rows[0].saldo_centavos);

// Cliente com MFA ativo e uma sessao ja aberta (login completo com codigo).
async function clienteComMfa(saldo = 0) {
  const c = await novoCliente(saldo); const b = new Navegador();
  assert.equal((await b.login(c.email)).status, 200);
  const ini = await b.req('POST', '/api/auth/mfa/iniciar', { corpo: { senha: SENHA } });
  const ativ = await b.req('POST', '/api/auth/mfa/ativar', { corpo: { codigo: codigoAgora(ini.json.segredo) } });
  assert.equal(ativ.status, 200, JSON.stringify(ativ.json));
  await esquecer(c.id);
  return { ...c, segredo: ini.json.segredo, codigos: ativ.json.codigosRecuperacao, nav: b };
}
const obterToken = async (c, nav, acao, fator) => {
  await esquecer(c.id);
  return nav.req('POST', '/api/auth/mfa/stepup', { corpo: { acao, ...(fator || { codigo: codigoAgora(c.segredo) }) } });
};
const cabecalho = (t) => ({ 'X-StepUp-Token': t });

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
  tesouraria = Number((await admin.query(`SELECT id FROM contas WHERE tipo='sistema' AND nome='Tesouraria'`)).rows[0].id);
  risco = require('../src/contratos/risco');
  riscoOriginal = risco.avaliar;
  const app = require('../server');
  await new Promise((ok) => { servidor = app.listen(0, '127.0.0.1', ok); });
  Navegador.base = `http://127.0.0.1:${servidor.address().port}`;
});
test.afterEach(() => { if (risco) risco.avaliar = riscoOriginal; });
test.after(async () => {
  if (!ADMIN) return;
  await new Promise((ok) => servidor.close(ok)); await appPool.end(); await admin.end();
});

test('com MFA: a acao pede o token; com ele passa; o token vale uma vez so', { skip: pular }, async () => {
  const c = await clienteComMfa();
  const corpo = { senha: SENHA };
  const sem = await c.nav.req('POST', '/api/auth/sessoes/encerrar-outras', { corpo });
  assert.equal(sem.status, 403); assert.equal(sem.json.codigo, 'STEPUP_REQUERIDO'); assert.equal(sem.json.acao, 'encerrar_outras');

  const t = await obterToken(c, c.nav, 'encerrar_outras');
  assert.equal(t.status, 200, JSON.stringify(t.json));
  assert.equal(t.json.expiraEmSegundos, 300);
  const ok = await c.nav.req('POST', '/api/auth/sessoes/encerrar-outras', { corpo, headers: cabecalho(t.json.token) });
  assert.equal(ok.status, 200, JSON.stringify(ok.json));

  const de_novo = await c.nav.req('POST', '/api/auth/sessoes/encerrar-outras', { corpo, headers: cabecalho(t.json.token) });
  assert.equal(de_novo.status, 403); assert.equal(de_novo.json.codigo, 'STEPUP_INVALIDO');
});

test('o banco guarda so o hash do token', { skip: pular }, async () => {
  const c = await clienteComMfa();
  const t = await obterToken(c, c.nav, 'encerrar_outras');
  const { rows } = await admin.query('SELECT token_hash, acao FROM mfa_stepup WHERE cliente_id = $1', [c.id]);
  assert.equal(rows.length, 1);
  assert.notEqual(rows[0].token_hash, t.json.token);
  assert.equal(rows[0].token_hash, crypto.createHash('sha256').update(t.json.token).digest('hex'));
});

test('token de outra acao nao serve', { skip: pular }, async () => {
  const c = await clienteComMfa();
  const t = await obterToken(c, c.nav, 'trocar_senha');
  const r = await c.nav.req('POST', '/api/auth/sessoes/encerrar-outras', { corpo: { senha: SENHA }, headers: cabecalho(t.json.token) });
  assert.equal(r.status, 403); assert.equal(r.json.codigo, 'STEPUP_INVALIDO');
  // e o token continua intacto para a acao certa
  const ok = await c.nav.req('POST', '/api/auth/senha', {
    corpo: { senhaAtual: SENHA, novaSenha: 'outra-senha-bem-longa-9' }, headers: cabecalho(t.json.token) });
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
});

test('token de outra sessao da mesma conta nao serve', { skip: pular }, async () => {
  const c = await clienteComMfa();
  const outra = new Navegador('Mozilla/5.0 (X11; Linux x86_64) Firefox/120.0');
  const d = (await outra.req('POST', '/api/auth/login', { corpo: { email: c.email, senha: SENHA }, csrf: false })).json.desafio;
  await esquecer(c.id);
  const l = await outra.req('POST', '/api/auth/login/mfa', { corpo: { desafio: d, codigo: codigoAgora(c.segredo) }, csrf: false });
  assert.equal(l.status, 200); outra.csrf = l.json.csrfToken;

  const t = await obterToken(c, c.nav, 'encerrar_outras');
  const r = await outra.req('POST', '/api/auth/sessoes/encerrar-outras', { corpo: { senha: SENHA }, headers: cabecalho(t.json.token) });
  assert.equal(r.status, 403); assert.equal(r.json.codigo, 'STEPUP_INVALIDO');
});

test('token de outra conta nao serve', { skip: pular }, async () => {
  const a = await clienteComMfa(); const b = await clienteComMfa();
  const t = await obterToken(a, a.nav, 'encerrar_outras');
  const r = await b.nav.req('POST', '/api/auth/sessoes/encerrar-outras', { corpo: { senha: SENHA }, headers: cabecalho(t.json.token) });
  assert.equal(r.status, 403); assert.equal(r.json.codigo, 'STEPUP_INVALIDO');
});

test('token vencido, adulterado ou inventado nao serve', { skip: pular }, async () => {
  const c = await clienteComMfa();
  const t = await obterToken(c, c.nav, 'encerrar_outras');
  await admin.query(`UPDATE mfa_stepup SET expira_em = now() - interval '1 second' WHERE cliente_id = $1`, [c.id]);
  const corpo = { senha: SENHA };
  for (const tok of [t.json.token, t.json.token.slice(0, -2) + 'xx', 'a'.repeat(43), 'curto']) {
    const r = await c.nav.req('POST', '/api/auth/sessoes/encerrar-outras', { corpo, headers: cabecalho(tok) });
    assert.equal(r.status, 403, tok); assert.equal(r.json.codigo, 'STEPUP_INVALIDO');
  }
});

test('emitir exige o fator certo; codigo errado e repetido nao emitem token', { skip: pular }, async () => {
  const c = await clienteComMfa();
  const errado = await c.nav.req('POST', '/api/auth/mfa/stepup', { corpo: { acao: 'encerrar_outras', codigo: '000000' } });
  assert.equal(errado.status, 401); assert.equal(errado.json.codigo, 'CODIGO_INVALIDO');
  const vazio = await c.nav.req('POST', '/api/auth/mfa/stepup', { corpo: { acao: 'encerrar_outras' } });
  assert.equal(vazio.status, 401);
  // o codigo ja gasto num step-up nao emite outro
  const ok = await obterToken(c, c.nav, 'encerrar_outras');
  assert.equal(ok.status, 200);
  const repetido = await c.nav.req('POST', '/api/auth/mfa/stepup', { corpo: { acao: 'encerrar_outras', codigo: codigoAgora(c.segredo) } });
  assert.equal(repetido.status, 401);
  const { rows: [{ n }] } = await admin.query('SELECT count(*)::int AS n FROM mfa_stepup WHERE cliente_id = $1', [c.id]);
  assert.equal(n, 1, 'so o token do codigo certo existe');
  const { rows: aud } = await admin.query(`SELECT acao FROM logs_auditoria WHERE cliente_id = $1 AND acao LIKE 'stepup_%'`, [c.id]);
  assert.ok(aud.some((a) => a.acao === 'stepup_falhou') && aud.some((a) => a.acao === 'stepup_emitido'));
});

test('emitir: acao desconhecida e conta sem MFA sao recusadas, sem gastar o codigo', { skip: pular }, async () => {
  const c = await clienteComMfa();
  await esquecer(c.id);
  const inv = await c.nav.req('POST', '/api/auth/mfa/stepup', { corpo: { acao: 'apagar_tudo', codigo: codigoAgora(c.segredo) } });
  assert.equal(inv.status, 400); assert.equal(inv.json.codigo, 'ACAO_INVALIDA');
  assert.equal((await obterToken(c, c.nav, 'encerrar_outras')).status, 200, 'o codigo ainda valia');

  const s = await novoCliente(); const nav = new Navegador(); await nav.login(s.email);
  const semMfa = await nav.req('POST', '/api/auth/mfa/stepup', { corpo: { acao: 'encerrar_outras', codigo: '123456' } });
  assert.equal(semMfa.status, 409);
});

test('codigo de recuperacao tambem emite o token', { skip: pular }, async () => {
  const c = await clienteComMfa();
  const t = await c.nav.req('POST', '/api/auth/mfa/stepup', { corpo: { acao: 'encerrar_outras', recuperacao: c.codigos[0] } });
  assert.equal(t.status, 200, JSON.stringify(t.json));
  const de_novo = await c.nav.req('POST', '/api/auth/mfa/stepup', { corpo: { acao: 'encerrar_outras', recuperacao: c.codigos[0] } });
  assert.equal(de_novo.status, 401, 'o codigo de recuperacao e de uso unico');
});

test('forca bruta no step-up tem o mesmo atraso progressivo do login', { skip: pular }, async () => {
  const c = await clienteComMfa();
  for (let i = 0; i < 5; i++) {
    assert.equal((await c.nav.req('POST', '/api/auth/mfa/stepup', { corpo: { acao: 'encerrar_outras', codigo: '000000' } })).status, 401);
  }
  const bloqueado = await c.nav.req('POST', '/api/auth/mfa/stepup', { corpo: { acao: 'encerrar_outras', codigo: codigoAgora(c.segredo) } });
  assert.equal(bloqueado.status, 429); assert.ok(bloqueado.json.esperarSegundos > 0);
});

test('trocar senha com MFA: senha errada nao gasta o token; sem token pede o codigo', { skip: pular }, async () => {
  const c = await clienteComMfa();
  const sem = await c.nav.req('POST', '/api/auth/senha', { corpo: { senhaAtual: SENHA, novaSenha: 'outra-senha-bem-longa-9' } });
  assert.equal(sem.status, 403); assert.equal(sem.json.codigo, 'STEPUP_REQUERIDO');

  const t = await obterToken(c, c.nav, 'trocar_senha');
  const errada = await c.nav.req('POST', '/api/auth/senha', {
    corpo: { senhaAtual: 'errada-errada-errada', novaSenha: 'outra-senha-bem-longa-9' }, headers: cabecalho(t.json.token) });
  assert.equal(errada.status, 403); assert.equal(errada.json.codigo, 'SENHA_INCORRETA');
  const ok = await c.nav.req('POST', '/api/auth/senha', {
    corpo: { senhaAtual: SENHA, novaSenha: 'outra-senha-bem-longa-9' }, headers: cabecalho(t.json.token) });
  assert.equal(ok.status, 200, 'o mesmo token ainda valia');
});

test('trocar senha SEM MFA continua so com a senha', { skip: pular }, async () => {
  const c = await novoCliente(); const nav = new Navegador(); await nav.login(c.email);
  const ok = await nav.req('POST', '/api/auth/senha', { corpo: { senhaAtual: SENHA, novaSenha: 'outra-senha-bem-longa-9' } });
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
});

test('revogar dispositivo com MFA pede o token', { skip: pular }, async () => {
  const c = await clienteComMfa();
  const outra = new Navegador('Mozilla/5.0 (X11; Linux x86_64) Firefox/120.0');
  const d = (await outra.req('POST', '/api/auth/login', { corpo: { email: c.email, senha: SENHA }, csrf: false })).json.desafio;
  await esquecer(c.id);
  assert.equal((await outra.req('POST', '/api/auth/login/mfa', { corpo: { desafio: d, codigo: codigoAgora(c.segredo) }, csrf: false })).status, 200);
  const lista = (await c.nav.req('GET', '/api/auth/dispositivos')).json.itens;
  const alvo = lista.find((x) => !x.atual);
  assert.ok(alvo);
  const sem = await c.nav.req('DELETE', `/api/auth/dispositivos/${alvo.id}`, { corpo: { senha: SENHA } });
  assert.equal(sem.status, 403); assert.equal(sem.json.codigo, 'STEPUP_REQUERIDO');
  const t = await obterToken(c, c.nav, 'revogar_dispositivo');
  const ok = await c.nav.req('DELETE', `/api/auth/dispositivos/${alvo.id}`, { corpo: { senha: SENHA }, headers: cabecalho(t.json.token) });
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
});

test('sem MFA: a acao so existe para quem tem o segundo fator (e falha fechado em producao)', { skip: pular }, async () => {
  const { exigirStepUp } = require('../src/contratos/stepup');
  const c = await novoCliente();
  const req = { cliente: { id: c.id, sessaoId: crypto.randomUUID() }, get: () => undefined };
  const rodar = async (mw) => {
    let status; let corpo; let passou = false;
    await mw(req, { status(s) { status = s; return this; }, json(b) { corpo = b; } }, () => { passou = true; });
    return { status, corpo, passou };
  };
  const antes = process.env.NODE_ENV;
  try {
    process.env.NODE_ENV = 'production';
    const bloq = await rodar(exigirStepUp('encerrar_outras'));
    assert.equal(bloq.passou, false); assert.equal(bloq.status, 403); assert.equal(bloq.corpo.codigo, 'MFA_NECESSARIO');
    delete process.env.NODE_ENV;
    assert.equal((await rodar(exigirStepUp('encerrar_outras'))).corpo.codigo, 'MFA_NECESSARIO', 'NODE_ENV ausente vale producao');
    assert.equal((await rodar(exigirStepUp('trocar_senha', { semMfa: 'senha' }))).passou, true);
    process.env.NODE_ENV = 'test';
    assert.equal((await rodar(exigirStepUp('encerrar_outras'))).passou, true, 'atalho so em desenvolvimento e teste');
    // sem sessao identificada: fecha sempre
    const sem = { status(s) { this.s = s; return this; }, json(b) { this.b = b; } };
    await exigirStepUp('x')({}, sem, () => assert.fail('nao deveria passar'));
    assert.equal(sem.b.codigo, 'STEPUP_INDISPONIVEL');
  } finally { process.env.NODE_ENV = antes; }
});

test('com MFA ativo nao ha atalho nem em desenvolvimento', { skip: pular }, async () => {
  const c = await clienteComMfa();
  assert.equal(process.env.NODE_ENV, 'test');
  const r = await c.nav.req('POST', '/api/auth/sessoes/encerrar-outras', { corpo: { senha: SENHA } });
  assert.equal(r.json.codigo, 'STEPUP_REQUERIDO');
});

test('sem a tabela do step-up (deploy antes da migracao) fecha em vez de liberar', { skip: pular }, async () => {
  const { exigirStepUp } = require('../src/contratos/stepup');
  const c = await clienteComMfa();
  const estragado = { ...appPool, query: appPool.query.bind(appPool) };
  const stepup = require('../src/mfa/stepup');
  const original = stepup.consumir;
  const log = console.error; console.error = () => {};
  stepup.consumir = async () => { const e = new Error('relation "mfa_stepup" does not exist'); e.code = '42P01'; throw e; };
  try {
    let status; let corpo; let passou = false;
    await exigirStepUp('encerrar_outras')(
      { cliente: { id: c.id, sessaoId: crypto.randomUUID() }, get: () => 'qualquer-token-com-mais-de-20-caracteres' },
      { status(s) { status = s; return this; }, json(b) { corpo = b; } }, () => { passou = true; });
    assert.equal(passou, false); assert.equal(status, 403); assert.equal(corpo.codigo, 'STEPUP_INDISPONIVEL');
  } finally { stepup.consumir = original; console.error = log; void estragado; }
});

// ---- transferencia ----------------------------------------------------------------

const stubPedirStepUp = () => { risco.avaliar = async () => ({ decisao: 'stepup', motivos: ['teste'], pontos: 40, modo: 'imposicao' }); };
const transferir = (nav, para, chave, headers = {}, valor = 1000) => nav.req('POST', '/api/transacoes/transferir', {
  corpo: { tipoChave: 'email', chave: para.email, valorCentavos: valor }, headers: { 'Idempotency-Key': chave, ...headers } });

test('transferencia com MFA: o motor pede confirmacao, o token libera uma vez e o dinheiro anda uma vez', { skip: pular }, async () => {
  const a = await clienteComMfa(50000); const b = await novoCliente();
  stubPedirStepUp();
  const chave = crypto.randomBytes(12).toString('hex');
  const sem = await transferir(a.nav, b, chave);
  assert.equal(sem.status, 403); assert.equal(sem.json.codigo, 'STEPUP_REQUERIDO'); assert.equal(sem.json.acao, 'transferencia');
  assert.equal(await saldoDe(a.conta), 50000, 'nada se moveu');

  const t = await obterToken(a, a.nav, 'transferencia');
  const ok = await transferir(a.nav, b, chave, cabecalho(t.json.token));
  assert.equal(ok.status, 201, JSON.stringify(ok.json));
  assert.equal(await saldoDe(a.conta), 49000); assert.equal(await saldoDe(b.conta), 1000);

  // outro envio com o mesmo token: recusado, sem mexer no saldo
  const reuso = await transferir(a.nav, b, crypto.randomBytes(12).toString('hex'), cabecalho(t.json.token));
  assert.equal(reuso.status, 403); assert.equal(reuso.json.codigo, 'STEPUP_INVALIDO');
  assert.equal(await saldoDe(a.conta), 49000);
  assert.deepEqual((await L.reconciliar(admin)).divergencias, []);
});

test('transferencia: token de outra acao nao libera; negar continua negando', { skip: pular }, async () => {
  const a = await clienteComMfa(50000); const b = await novoCliente();
  stubPedirStepUp();
  const t = await obterToken(a, a.nav, 'encerrar_outras');
  const r = await transferir(a.nav, b, crypto.randomBytes(12).toString('hex'), cabecalho(t.json.token));
  assert.equal(r.status, 403); assert.equal(r.json.codigo, 'STEPUP_INVALIDO');

  risco.avaliar = async () => ({ decisao: 'negar', motivos: ['teste'], pontos: 80, modo: 'imposicao' });
  const t2 = await obterToken(a, a.nav, 'transferencia');
  const neg = await transferir(a.nav, b, crypto.randomBytes(12).toString('hex'), cabecalho(t2.json.token));
  assert.equal(neg.status, 403); assert.equal(neg.json.codigo, undefined);
  assert.equal(await saldoDe(a.conta), 50000);
});

test('transferencia sem MFA quando o motor pede confirmacao: orienta a ativar o MFA', { skip: pular }, async () => {
  const a = await novoCliente(50000); const b = await novoCliente();
  const nav = new Navegador(); await nav.login(a.email);
  stubPedirStepUp();
  const r = await transferir(nav, b, crypto.randomBytes(12).toString('hex'));
  assert.equal(r.status, 403); assert.equal(r.json.codigo, 'MFA_NECESSARIO');
  assert.match(r.json.erro, /duas etapas/);
  assert.equal(await saldoDe(a.conta), 50000);
});

test('transferencia normal (motor permite) nao pede step-up, nem de quem tem MFA', { skip: pular }, async () => {
  const a = await clienteComMfa(50000); const b = await novoCliente();
  const r = await transferir(a.nav, b, crypto.randomBytes(12).toString('hex'));
  assert.equal(r.status, 201, JSON.stringify(r.json));
});

test('desativar o MFA apaga tokens pendentes; conta:remover leva o step-up junto', { skip: pular }, async () => {
  const c = await clienteComMfa();
  await obterToken(c, c.nav, 'encerrar_outras');
  await esquecer(c.id);
  const d = await c.nav.req('POST', '/api/auth/mfa/desativar', { corpo: { senha: SENHA, codigo: codigoAgora(c.segredo) } });
  assert.equal(d.status, 200);
  assert.equal((await admin.query('SELECT 1 FROM mfa_stepup WHERE cliente_id = $1', [c.id])).rowCount, 0);

  const { remover } = require('../db/removerConta');
  const c2 = await clienteComMfa();
  await obterToken(c2, c2.nav, 'encerrar_outras');
  await admin.query('UPDATE clientes SET aceite_termos_em = now() WHERE id = $1', [c2.id]);
  const cx = await admin.connect();
  try { await remover(cx, c2.email, true); } finally { cx.release(); }
  assert.equal((await admin.query('SELECT 1 FROM mfa_stepup WHERE cliente_id = $1', [c2.id])).rowCount, 0);
});
