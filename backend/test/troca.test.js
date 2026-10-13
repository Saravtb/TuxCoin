// Troca de dispositivo com segundo fator: com o limite de 3 cheio, quem prova
// senha E codigo escolhe um dispositivo para encerrar e entra neste.
// Rodam so com TEST_ADMIN_URL (banco descartavel).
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
let admin; let servidor; let appPool;

const codigoAgora = (seg) => totp.hotp(totp.base32Decode(seg), totp.passoDe());
const esquecer = (id) => admin.query(
  'UPDATE mfa_totp SET ultimo_passo = NULL, tentativas_falhas = 0, bloqueado_ate = NULL WHERE cliente_id = $1', [id]);
const navegador = (n) => new Navegador(`Mozilla/5.0 (X11; Linux x86_64) Firefox/${100 + n}.0`);

async function novoCliente() {
  const email = `t${crypto.randomUUID()}@tuxcoin.test`;
  const { rows: [c] } = await admin.query(
    `INSERT INTO clientes (nome, email, senha_hash) VALUES ('Teste Troca', $1, $2) RETURNING id`,
    [email, await bcrypt.hash(SENHA, 4)]);
  await admin.query(`INSERT INTO contas (cliente_id, tipo, nome) VALUES ($1, 'corrente', 'Conta corrente')`, [c.id]);
  return { id: c.id, email };
}

// Login completo com senha + codigo num navegador dado.
async function entrarComMfa(nav, c) {
  const l = await nav.req('POST', '/api/auth/login', { corpo: { email: c.email, senha: SENHA }, csrf: false });
  assert.equal(l.status, 200, JSON.stringify(l.json));
  await esquecer(c.id);
  const m = await nav.req('POST', '/api/auth/login/mfa', { corpo: { desafio: l.json.desafio, codigo: codigoAgora(c.segredo) }, csrf: false });
  if (m.status === 200) nav.csrf = m.json.csrfToken;
  return m;
}

// Cliente com MFA ativo e `n` dispositivos reais (cada um um navegador com sessao).
async function clienteComDispositivos(n = 3) {
  const c = await novoCliente(); const b0 = navegador(0);
  assert.equal((await b0.login(c.email)).status, 200);
  const ini = await b0.req('POST', '/api/auth/mfa/iniciar', { corpo: { senha: SENHA } });
  const ativ = await b0.req('POST', '/api/auth/mfa/ativar', { corpo: { codigo: codigoAgora(ini.json.segredo) } });
  assert.equal(ativ.status, 200);
  c.segredo = ini.json.segredo; c.codigos = ativ.json.codigosRecuperacao;
  const navs = [b0];
  for (let i = 1; i < n; i++) { const b = navegador(i); assert.equal((await entrarComMfa(b, c)).status, 200); navs.push(b); }
  return { ...c, navs };
}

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
  const app = require('../server');
  await new Promise((ok) => { servidor = app.listen(0, '127.0.0.1', ok); });
  Navegador.base = `http://127.0.0.1:${servidor.address().port}`;
});
test.after(async () => {
  if (!ADMIN) return;
  await new Promise((ok) => servidor.close(ok)); await appPool.end(); await admin.end();
});

test('limite cheio com MFA: depois do codigo vem a lista e o token de troca', { skip: pular }, async () => {
  const c = await clienteComDispositivos(3);
  const novo = navegador(9);
  const l = await novo.req('POST', '/api/auth/login', { corpo: { email: c.email, senha: SENHA }, csrf: false });
  assert.equal(l.json.mfaNecessario, true);
  assert.equal(l.json.dispositivos, undefined, 'so com a senha nao ha lista');
  await esquecer(c.id);
  const m = await novo.req('POST', '/api/auth/login/mfa', { corpo: { desafio: l.json.desafio, codigo: codigoAgora(c.segredo) }, csrf: false });
  assert.equal(m.status, 403); assert.equal(m.json.codigo, 'LIMITE_DISPOSITIVOS');
  assert.ok(m.json.troca && m.json.troca.length >= 20);
  assert.equal(m.json.expiraEmSegundos, 300);
  assert.equal(m.json.dispositivos.length, 3);
  for (const d of m.json.dispositivos) assert.deepEqual(Object.keys(d).sort(), ['faixaIp', 'id', 'nome', 'ultimoUsoEm']);
  assert.equal(m.res.headers.getSetCookie().filter((x) => /sess|acesso|refresh/i.test(x)).length, 0, 'sem sessao ainda');
  const { rows } = await admin.query('SELECT token_hash FROM troca_dispositivo WHERE cliente_id = $1', [c.id]);
  assert.equal(rows.length, 1); assert.notEqual(rows[0].token_hash, m.json.troca);
});

test('troca: encerra o dispositivo escolhido, derruba a sessao dele e abre a sessao no novo', { skip: pular }, async () => {
  const c = await clienteComDispositivos(3);
  const novo = navegador(9);
  const l = await novo.req('POST', '/api/auth/login', { corpo: { email: c.email, senha: SENHA }, csrf: false });
  await esquecer(c.id);
  const m = await novo.req('POST', '/api/auth/login/mfa', { corpo: { desafio: l.json.desafio, codigo: codigoAgora(c.segredo) }, csrf: false });
  const alvoNav = c.navs[1];
  const meusDispositivos = (await c.navs[0].req('GET', '/api/auth/dispositivos')).json.itens;
  const alvo = meusDispositivos.find((d) => d.nome && !d.atual && m.json.dispositivos.some((x) => x.id === d.id));
  assert.ok(alvo);
  // descobre qual navegador e o do alvo: o que perder a sessao
  const t = await novo.req('POST', '/api/auth/login/trocar-dispositivo', { corpo: { troca: m.json.troca, dispositivoId: alvo.id }, csrf: false });
  assert.equal(t.status, 200, JSON.stringify(t.json));
  assert.ok(t.json.csrfToken); novo.csrf = t.json.csrfToken;
  assert.equal((await novo.req('GET', '/api/clientes/me')).status, 200, 'sessao nova funciona');
  const { rows: [d] } = await admin.query('SELECT revogado_em FROM dispositivos WHERE id = $1', [alvo.id]);
  assert.ok(d.revogado_em);
  const vivos = [];
  for (const n of c.navs) vivos.push((await n.req('GET', '/api/clientes/me')).status);
  assert.equal(vivos.filter((s) => s === 401).length, 1, 'so a sessao do dispositivo encerrado caiu');
  void alvoNav;
  const { rows: ativos } = await admin.query('SELECT 1 FROM dispositivos WHERE cliente_id = $1 AND revogado_em IS NULL', [c.id]);
  assert.equal(ativos.length, 3, 'continua no limite, trocou um por outro');
  const { rows: aud } = await admin.query(`SELECT acao FROM logs_auditoria WHERE cliente_id = $1 AND acao IN ('dispositivo_trocado','login')`, [c.id]);
  assert.ok(aud.some((a) => a.acao === 'dispositivo_trocado'));
  const { rows: nt } = await admin.query(`SELECT 1 FROM notificacoes WHERE cliente_id = $1 AND tipo = 'dispositivo_trocado'`, [c.id]);
  assert.equal(nt.length, 1);
});

test('o token da troca vale uma vez so', { skip: pular }, async () => {
  const c = await clienteComDispositivos(3);
  const novo = navegador(9);
  const l = await novo.req('POST', '/api/auth/login', { corpo: { email: c.email, senha: SENHA }, csrf: false });
  await esquecer(c.id);
  const m = await novo.req('POST', '/api/auth/login/mfa', { corpo: { desafio: l.json.desafio, codigo: codigoAgora(c.segredo) }, csrf: false });
  const [a, b] = m.json.dispositivos;
  assert.equal((await novo.req('POST', '/api/auth/login/trocar-dispositivo', { corpo: { troca: m.json.troca, dispositivoId: a.id }, csrf: false })).status, 200);
  const outro = navegador(10);
  const de_novo = await outro.req('POST', '/api/auth/login/trocar-dispositivo', { corpo: { troca: m.json.troca, dispositivoId: b.id }, csrf: false });
  assert.equal(de_novo.status, 401); assert.equal(de_novo.json.codigo, 'TROCA_INVALIDA');
  const { rows } = await admin.query('SELECT revogado_em FROM dispositivos WHERE id = $1', [b.id]);
  assert.equal(rows[0].revogado_em, null, 'nada foi encerrado no segundo pedido');
});

test('token vencido, inventado ou sem dispositivo valido nao troca nada', { skip: pular }, async () => {
  const c = await clienteComDispositivos(3);
  const novo = navegador(9);
  const l = await novo.req('POST', '/api/auth/login', { corpo: { email: c.email, senha: SENHA }, csrf: false });
  await esquecer(c.id);
  const m = await novo.req('POST', '/api/auth/login/mfa', { corpo: { desafio: l.json.desafio, codigo: codigoAgora(c.segredo) }, csrf: false });
  const troca = (corpo) => novo.req('POST', '/api/auth/login/trocar-dispositivo', { corpo, csrf: false });
  for (const t of ['curto', 'a'.repeat(43), undefined, 12345]) {
    assert.equal((await troca({ troca: t, dispositivoId: m.json.dispositivos[0].id })).status, 401, String(t));
  }
  // dispositivo mal formado ou inexistente: erro, e o token continua valendo
  assert.equal((await troca({ troca: m.json.troca })).status, 400);
  assert.equal((await troca({ troca: m.json.troca, dispositivoId: 'nao-e-uuid' })).status, 400);
  assert.equal((await troca({ troca: m.json.troca, dispositivoId: crypto.randomUUID() })).status, 404);
  // dispositivo de OUTRA conta nao vale
  const outra = await clienteComDispositivos(1);
  const alheio = (await outra.navs[0].req('GET', '/api/auth/dispositivos')).json.itens[0].id;
  assert.equal((await troca({ troca: m.json.troca, dispositivoId: alheio })).status, 404);
  const { rows: [{ revogado_em }] } = await admin.query('SELECT revogado_em FROM dispositivos WHERE id = $1', [alheio]);
  assert.equal(revogado_em, null);
  // o token ainda funciona com um dispositivo certo
  assert.equal((await troca({ troca: m.json.troca, dispositivoId: m.json.dispositivos[0].id })).status, 200);
  // vencido
  await admin.query(`UPDATE troca_dispositivo SET expira_em = now() - interval '1 second' WHERE cliente_id = $1`, [c.id]);
  const l2 = await navegador(11).req('POST', '/api/auth/login', { corpo: { email: c.email, senha: SENHA }, csrf: false });
  assert.equal(l2.json.mfaNecessario, true);
});

test('token vencido na hora de trocar e recusado', { skip: pular }, async () => {
  const c = await clienteComDispositivos(3);
  const novo = navegador(9);
  const l = await novo.req('POST', '/api/auth/login', { corpo: { email: c.email, senha: SENHA }, csrf: false });
  await esquecer(c.id);
  const m = await novo.req('POST', '/api/auth/login/mfa', { corpo: { desafio: l.json.desafio, codigo: codigoAgora(c.segredo) }, csrf: false });
  await admin.query(`UPDATE troca_dispositivo SET expira_em = now() - interval '1 second' WHERE cliente_id = $1`, [c.id]);
  const r = await novo.req('POST', '/api/auth/login/trocar-dispositivo', { corpo: { troca: m.json.troca, dispositivoId: m.json.dispositivos[0].id }, csrf: false });
  assert.equal(r.status, 401); assert.equal(r.json.codigo, 'TROCA_INVALIDA');
});

test('sem MFA o limite continua bloqueando, sem lista nem token', { skip: pular }, async () => {
  const c = await novoCliente();
  const navs = [navegador(0), navegador(1), navegador(2)];
  for (const n of navs) assert.equal((await n.login(c.email)).status, 200);
  const novo = navegador(9);
  const r = await novo.login(c.email);
  assert.equal(r.status, 403); assert.equal(r.json.codigo, 'LIMITE_DISPOSITIVOS');
  assert.equal(r.json.troca, undefined); assert.equal(r.json.dispositivos, undefined);
  const t = await novo.req('POST', '/api/auth/login/trocar-dispositivo', { corpo: { troca: 'x'.repeat(43), dispositivoId: crypto.randomUUID() }, csrf: false });
  assert.equal(t.status, 401);
});

test('codigo errado nao leva a lista; codigo de recuperacao leva', { skip: pular }, async () => {
  const c = await clienteComDispositivos(3);
  const novo = navegador(9);
  const l = await novo.req('POST', '/api/auth/login', { corpo: { email: c.email, senha: SENHA }, csrf: false });
  const errado = await novo.req('POST', '/api/auth/login/mfa', { corpo: { desafio: l.json.desafio, codigo: '000000' }, csrf: false });
  assert.equal(errado.status, 401); assert.equal(errado.json.dispositivos, undefined); assert.equal(errado.json.troca, undefined);
  const rec = await novo.req('POST', '/api/auth/login/mfa', { corpo: { desafio: l.json.desafio, recuperacao: c.codigos[0] }, csrf: false });
  assert.equal(rec.status, 403); assert.equal(rec.json.codigo, 'LIMITE_DISPOSITIVOS');
  assert.equal(rec.json.dispositivos.length, 3); assert.ok(rec.json.troca);
});

test('conta:remover leva os tokens de troca junto', { skip: pular }, async () => {
  const { remover } = require('../db/removerConta');
  const c = await clienteComDispositivos(3);
  const novo = navegador(9);
  const l = await novo.req('POST', '/api/auth/login', { corpo: { email: c.email, senha: SENHA }, csrf: false });
  await esquecer(c.id);
  await novo.req('POST', '/api/auth/login/mfa', { corpo: { desafio: l.json.desafio, codigo: codigoAgora(c.segredo) }, csrf: false });
  assert.equal((await admin.query('SELECT 1 FROM troca_dispositivo WHERE cliente_id = $1', [c.id])).rowCount, 1);
  await admin.query('UPDATE clientes SET aceite_termos_em = now() WHERE id = $1', [c.id]);
  const cx = await admin.connect();
  try { await remover(cx, c.email, true); } finally { cx.release(); }
  assert.equal((await admin.query('SELECT 1 FROM troca_dispositivo WHERE cliente_id = $1', [c.id])).rowCount, 0);
});
