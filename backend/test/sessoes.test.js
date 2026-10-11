// Testes HTTP de ponta a ponta de sessao, cookies, CSRF, refresh e dispositivos.
// Rodam so com TEST_ADMIN_URL (banco descartavel). TEST_APP_URL (opcional) e o
// usuario tuxcoin_app, usado pela aplicacao durante o teste.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { Pool, Client } = require('pg');

const ADMIN = process.env.TEST_ADMIN_URL;
const APP = process.env.TEST_APP_URL || ADMIN;
const pular = ADMIN ? false : 'defina TEST_ADMIN_URL para rodar os testes de banco';

let admin; let servidor; let base; let appPool;
const SENHA = 'senha-forte-de-teste-123';

// Simula um navegador: guarda cookies respeitando o caminho (Path) e manda
// so os que valem para a URL, como o navegador de verdade.
class Navegador {
  constructor(ua = 'Mozilla/5.0 (Windows NT 10.0) Chrome/120 Safari/537') {
    this.jar = new Map(); this.csrf = null; this.ua = ua; this.origem = null;
  }
  cookiesPara(caminho) {
    return [...this.jar.entries()]
      .filter(([, c]) => caminho.startsWith(c.path))
      .map(([nome, c]) => `${nome}=${c.valor}`).join('; ');
  }
  guardar(res) {
    for (const linha of res.headers.getSetCookie()) {
      const [par, ...attrs] = linha.split(';').map((x) => x.trim());
      const i = par.indexOf('=');
      const nome = par.slice(0, i); const valor = par.slice(i + 1);
      const a = Object.fromEntries(attrs.map((x) => { const [k, ...v] = x.split('='); return [k.toLowerCase(), v.join('=') || true]; }));
      if (a.expires && new Date(a.expires).getTime() < Date.now()) { this.jar.delete(nome); continue; }
      this.jar.set(nome, { valor, path: a.path || '/', httpOnly: !!a.httponly, sameSite: a.samesite, secure: !!a.secure });
    }
  }
  async req(metodo, caminho, { corpo, csrf = true, headers = {} } = {}) {
    const h = { 'User-Agent': this.ua, ...headers };
    const ck = this.cookiesPara(caminho); if (ck) h.Cookie = ck;
    if (corpo !== undefined) h['Content-Type'] = 'application/json';
    if (csrf && this.csrf && metodo !== 'GET') h['X-CSRF-Token'] = this.csrf;
    if (this.origem) h.Origin = this.origem;
    const res = await fetch(base + caminho, { method: metodo, headers: h, body: corpo === undefined ? undefined : JSON.stringify(corpo) });
    this.guardar(res);
    const json = await res.json().catch(() => ({}));
    return { status: res.status, json, res };
  }
  async login(email, senha = SENHA) {
    const r = await this.req('POST', '/api/auth/login', { corpo: { email, senha }, csrf: false });
    if (r.status === 200) this.csrf = r.json.csrfToken;
    return r;
  }
}

async function novoCliente() {
  const email = `s${crypto.randomUUID()}@tuxcoin.test`;
  const hash = await bcrypt.hash(SENHA, 4);
  const { rows: [c] } = await admin.query(
    `INSERT INTO clientes (nome, email, senha_hash) VALUES ('Teste Sessao', $1, $2) RETURNING id`, [email, hash]);
  return { id: c.id, email };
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
  const app = require('../server');
  appPool = require('../src/db').pool;
  await new Promise((ok) => { servidor = app.listen(0, '127.0.0.1', ok); });
  base = `http://127.0.0.1:${servidor.address().port}`;
});
test.after(async () => {
  if (!ADMIN) return;
  await new Promise((ok) => servidor.close(ok));
  await appPool.end(); await admin.end();
});

test('login: cookies HttpOnly, sem token no corpo, sessao funciona', { skip: pular }, async () => {
  const c = await novoCliente(); const b = new Navegador();
  const r = await b.login(c.email);
  assert.equal(r.status, 200);
  assert.equal(r.json.token, undefined, 'o JWT nao vem mais no corpo');
  assert.ok(r.json.csrfToken);
  const nomes = [...b.jar.keys()];
  assert.equal(nomes.length, 3, 'acesso, refresh e dispositivo');
  for (const ck of b.jar.values()) { assert.equal(ck.httpOnly, true); assert.equal(ck.sameSite, 'Strict'); }
  assert.equal((await b.req('GET', '/api/clientes/me')).status, 200);
  assert.equal((await new Navegador().req('GET', '/api/clientes/me')).json.codigo, 'SEM_SESSAO');
});

test('Authorization Bearer nao e mais aceito', { skip: pular }, async () => {
  const c = await novoCliente(); const b = new Navegador(); await b.login(c.email);
  const jwt = b.jar.get([...b.jar.keys()].find((k) => k.endsWith('tc_acesso'))).valor;
  const r = await new Navegador().req('GET', '/api/clientes/me', { headers: { Authorization: `Bearer ${jwt}` } });
  assert.equal(r.status, 401);
});

test('login: senha errada e e-mail inexistente respondem igual', { skip: pular }, async () => {
  const c = await novoCliente();
  const a = await new Navegador().login(c.email, 'errada-errada-1');
  const x = await new Navegador().login('nao-existe@tuxcoin.test', 'errada-errada-1');
  assert.equal(a.status, 401); assert.equal(x.status, 401);
  assert.deepEqual(a.json, x.json);
});

test('CSRF: sem o token a requisicao que altera dados e recusada', { skip: pular }, async () => {
  const c = await novoCliente(); const b = new Navegador(); await b.login(c.email);
  const sem = await b.req('POST', '/api/auth/sessoes/encerrar-outras', { corpo: { senha: SENHA }, csrf: false });
  assert.equal(sem.status, 403); assert.equal(sem.json.codigo, 'CSRF');
  const errado = await b.req('POST', '/api/auth/sessoes/encerrar-outras', { corpo: { senha: SENHA }, csrf: false, headers: { 'X-CSRF-Token': 'abc' } });
  assert.equal(errado.json.codigo, 'CSRF');
  assert.equal((await b.req('POST', '/api/auth/sessoes/encerrar-outras', { corpo: { senha: SENHA } })).status, 200);
});

test('CSRF: token de uma sessao nao vale em outra', { skip: pular }, async () => {
  const c = await novoCliente(); const b1 = new Navegador(); const b2 = new Navegador();
  await b1.login(c.email); await b2.login(c.email);
  const r = await b2.req('POST', '/api/auth/sessoes/encerrar-outras', { corpo: { senha: SENHA }, csrf: false, headers: { 'X-CSRF-Token': b1.csrf } });
  assert.equal(r.json.codigo, 'CSRF');
});

test('Origin de outro site e recusada', { skip: pular }, async () => {
  const c = await novoCliente(); const b = new Navegador(); b.origem = 'https://evil.example';
  assert.equal((await b.login(c.email)).json.codigo, 'ORIGEM');
  b.origem = base; assert.equal((await b.login(c.email)).status, 200);
});

test('limite de 3 dispositivos: o quarto e recusado e o conhecido volta a entrar', { skip: pular }, async () => {
  const c = await novoCliente();
  const bs = [new Navegador(), new Navegador(), new Navegador()];
  for (const b of bs) assert.equal((await b.login(c.email)).status, 200);
  const quarto = await new Navegador().login(c.email);
  assert.equal(quarto.status, 403); assert.equal(quarto.json.codigo, 'LIMITE_DISPOSITIVOS');
  assert.equal((await bs[0].login(c.email)).status, 200, 'dispositivo conhecido entra de novo');
  const { rows } = await admin.query(`SELECT count(*) FROM notificacoes WHERE cliente_id=$1 AND tipo='login_bloqueado'`, [c.id]);
  assert.equal(Number(rows[0].count), 1);
});

test('corrida: 8 logins simultaneos de navegadores novos, so 3 entram', { skip: pular }, async () => {
  const c = await novoCliente();
  const rs = await Promise.all(Array.from({ length: 8 }, () => new Navegador().login(c.email)));
  assert.equal(rs.filter((r) => r.status === 200).length, 3);
  assert.equal(rs.filter((r) => r.json.codigo === 'LIMITE_DISPOSITIVOS').length, 5);
  const { rows } = await admin.query('SELECT count(*) FROM dispositivos WHERE cliente_id=$1 AND revogado_em IS NULL', [c.id]);
  assert.equal(Number(rows[0].count), 3);
});

test('um login novo no mesmo dispositivo substitui a sessao anterior', { skip: pular }, async () => {
  const c = await novoCliente(); const b = new Navegador(); await b.login(c.email);
  const copia = new Navegador(); copia.jar = new Map(b.jar);
  await b.login(c.email);
  assert.equal((await copia.req('GET', '/api/clientes/me')).json.codigo, 'SESSAO_ENCERRADA');
  assert.equal((await b.req('GET', '/api/clientes/me')).status, 200);
});

test('refresh: gira o token, tolera duas abas e encerra a sessao no reuso', { skip: pular }, async () => {
  const c = await novoCliente(); const b = new Navegador(); await b.login(c.email);
  const nomeRefresh = [...b.jar.keys()].find((k) => k.endsWith('tc_refresh'));
  const antigo = b.jar.get(nomeRefresh).valor;

  const r1 = await b.req('POST', '/api/auth/refresh', { csrf: false });
  assert.equal(r1.status, 200);
  assert.notEqual(b.jar.get(nomeRefresh).valor, antigo, 'refresh novo a cada uso');
  assert.equal((await b.req('GET', '/api/clientes/me')).status, 200);

  // outra aba ainda com o cookie antigo, dentro da tolerancia: nao derruba
  const aba = new Navegador(); aba.jar = new Map(b.jar); aba.jar.get(nomeRefresh).valor = antigo;
  const concorrente = await aba.req('POST', '/api/auth/refresh', { csrf: false });
  assert.equal(concorrente.status, 409); assert.equal(concorrente.json.codigo, 'REFRESH_CONCORRENTE');
  assert.equal((await b.req('GET', '/api/clientes/me')).status, 200, 'sessao segue valida');

  // passada a tolerancia, o mesmo token antigo e reuso: sessao encerrada
  await admin.query(`UPDATE refresh_tokens SET usado_em = now() - interval '5 minutes' WHERE usado_em IS NOT NULL AND sessao_id IN (SELECT id FROM sessoes WHERE cliente_id=$1)`, [c.id]);
  const reuso = await aba.req('POST', '/api/auth/refresh', { csrf: false });
  assert.equal(reuso.status, 401); assert.equal(reuso.json.codigo, 'REFRESH_REUSADO');
  assert.equal((await b.req('GET', '/api/clientes/me')).json.codigo, 'SESSAO_ENCERRADA');
  const { rows } = await admin.query(`SELECT motivo_encerramento FROM sessoes WHERE cliente_id=$1`, [c.id]);
  assert.equal(rows[0].motivo_encerramento, 'reuso_refresh');
  const { rows: n } = await admin.query(`SELECT count(*) FROM notificacoes WHERE cliente_id=$1 AND tipo='sessao_encerrada_seguranca'`, [c.id]);
  assert.equal(Number(n[0].count), 1);
});

test('refresh em corrida: dez renovacoes simultaneas, uma vence e as outras sao tolerancia', { skip: pular }, async () => {
  const c = await novoCliente(); const b = new Navegador(); await b.login(c.email);
  const copias = Array.from({ length: 10 }, () => { const x = new Navegador(); x.jar = new Map(b.jar); return x; });
  const rs = await Promise.all(copias.map((x) => x.req('POST', '/api/auth/refresh', { csrf: false })));
  assert.equal(rs.filter((r) => r.status === 200).length, 1);
  assert.equal(rs.filter((r) => r.json.codigo === 'REFRESH_CONCORRENTE').length, 9);
});

test('sessao ociosa por mais de 30 minutos expira, inclusive no refresh', { skip: pular }, async () => {
  const c = await novoCliente(); const b = new Navegador(); await b.login(c.email);
  await admin.query(`UPDATE sessoes SET ultimo_uso_em = now() - interval '31 minutes' WHERE cliente_id=$1`, [c.id]);
  assert.equal((await b.req('GET', '/api/clientes/me')).json.codigo, 'SESSAO_ENCERRADA');
  const r = await b.req('POST', '/api/auth/refresh', { csrf: false });
  assert.equal(r.json.codigo, 'SESSAO_EXPIRADA');
});

test('maximo absoluto de 8 horas', { skip: pular }, async () => {
  const c = await novoCliente(); const b = new Navegador(); await b.login(c.email);
  await admin.query(`UPDATE sessoes SET expira_absoluta_em = now() - interval '1 second' WHERE cliente_id=$1`, [c.id]);
  assert.equal((await b.req('GET', '/api/clientes/me')).status, 401);
  assert.equal((await b.req('POST', '/api/auth/refresh', { csrf: false })).json.codigo, 'SESSAO_EXPIRADA');
});

test('logout encerra no servidor: uma copia do cookie deixa de valer', { skip: pular }, async () => {
  const c = await novoCliente(); const b = new Navegador(); await b.login(c.email);
  const copia = new Navegador(); copia.jar = new Map(b.jar);
  assert.equal((await b.req('POST', '/api/auth/logout')).status, 200);
  assert.equal((await copia.req('GET', '/api/clientes/me')).json.codigo, 'SESSAO_ENCERRADA');
  assert.equal((await copia.req('POST', '/api/auth/refresh', { csrf: false })).json.codigo, 'SESSAO_ENCERRADA');
});

test('dispositivos: lista os proprios, revoga outro com a senha, nunca o de outra pessoa', { skip: pular }, async () => {
  const c = await novoCliente(); const outro = await novoCliente();
  const b1 = new Navegador('Mozilla/5.0 (Windows NT 10.0) Chrome/120 Safari/537');
  const b2 = new Navegador('Mozilla/5.0 (Macintosh; Intel Mac OS X) Firefox/121.0');
  const bo = new Navegador();
  await b1.login(c.email); await b2.login(c.email); await bo.login(outro.email);

  const lista = (await b1.req('GET', '/api/auth/dispositivos')).json.itens;
  assert.equal(lista.length, 2);
  assert.equal(lista.filter((d) => d.atual).length, 1);
  assert.ok(lista.some((d) => d.nome === 'Firefox em macOS'));
  assert.ok(lista.every((d) => d.faixaIp === null || /\.0\/24$|::\/64$/.test(d.faixaIp)), 'so a faixa do IP');
  const idOutroNavegador = lista.find((d) => !d.atual).id;
  const idAtual = lista.find((d) => d.atual).id;

  const idDeOutraPessoa = (await bo.req('GET', '/api/auth/dispositivos')).json.itens[0].id;
  assert.equal((await b1.req('DELETE', `/api/auth/dispositivos/${idDeOutraPessoa}`, { corpo: { senha: SENHA } })).status, 404);
  assert.equal((await bo.req('GET', '/api/clientes/me')).status, 200, 'o dispositivo alheio segue valendo');

  assert.equal((await b1.req('DELETE', `/api/auth/dispositivos/${idOutroNavegador}`, { corpo: { senha: 'errada-errada-1' } })).status, 403);
  assert.equal((await b1.req('DELETE', `/api/auth/dispositivos/${idOutroNavegador}`, { corpo: {} })).status, 400);
  assert.equal((await b1.req('DELETE', `/api/auth/dispositivos/${idAtual}`, { corpo: { senha: SENHA } })).status, 400);
  assert.equal((await b1.req('DELETE', '/api/auth/dispositivos/nao-e-uuid', { corpo: { senha: SENHA } })).status, 404);
  assert.equal((await b1.req('DELETE', `/api/auth/dispositivos/${idOutroNavegador}`, { corpo: { senha: SENHA } })).status, 200);

  assert.equal((await b2.req('GET', '/api/clientes/me')).json.codigo, 'SESSAO_ENCERRADA');
  // o dispositivo revogado nao reentra com o mesmo cookie: conta como novo e ha vaga
  assert.equal((await b2.login(c.email)).status, 200);
});

test('encerrar outras sessoes mantem so a atual', { skip: pular }, async () => {
  const c = await novoCliente(); const b1 = new Navegador(); const b2 = new Navegador(); const b3 = new Navegador();
  await b1.login(c.email); await b2.login(c.email); await b3.login(c.email);
  const r = await b1.req('POST', '/api/auth/sessoes/encerrar-outras', { corpo: { senha: SENHA } });
  assert.equal(r.json.encerradas, 2);
  assert.equal((await b1.req('GET', '/api/clientes/me')).status, 200);
  assert.equal((await b2.req('GET', '/api/clientes/me')).status, 401);
  assert.equal((await b3.req('GET', '/api/clientes/me')).status, 401);
});

test('no banco so ficam hashes: cookie de dispositivo e refresh nunca em claro', { skip: pular }, async () => {
  const c = await novoCliente(); const b = new Navegador(); await b.login(c.email);
  const valores = [...b.jar.values()].map((x) => x.valor);
  for (const v of valores) {
    const { rows: d } = await admin.query('SELECT 1 FROM dispositivos WHERE cookie_hash = $1', [v]);
    const { rows: r } = await admin.query('SELECT 1 FROM refresh_tokens WHERE token_hash = $1', [v]);
    assert.equal(d.length + r.length, 0);
  }
});
