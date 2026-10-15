// Testes HTTP do segundo fator TOTP: cadastro, login em duas etapas, codigos
// de recuperacao, abuso (reuso, forca bruta, desafio) e falha fechado.
// Rodam so com TEST_ADMIN_URL (banco descartavel); TEST_APP_URL e o usuario
// restrito tuxcoin_app.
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

let admin; let servidor; let appPool; let chaveMfa;

async function novoCliente() {
  const email = `m${crypto.randomUUID()}@tuxcoin.test`;
  const hash = await bcrypt.hash(SENHA, 4);
  const { rows: [c] } = await admin.query(
    `INSERT INTO clientes (nome, email, senha_hash) VALUES ('Teste MFA', $1, $2) RETURNING id`, [email, hash]);
  await admin.query(`INSERT INTO contas (cliente_id, tipo, nome) VALUES ($1, 'corrente', 'Conta corrente')`, [c.id]);
  return { id: c.id, email };
}

const codigoAgora = (segredoB32, deslocamento = 0) =>
  totp.hotp(totp.base32Decode(segredoB32), totp.passoDe() + deslocamento);
// Faz de conta que o ultimo codigo aceito foi ha muito tempo: cada teste que
// precisa de "outro login" usa isso em vez de esperar 30 segundos.
const esquecerUltimoPasso = (id) => admin.query(
  'UPDATE mfa_totp SET ultimo_passo = NULL, tentativas_falhas = 0, bloqueado_ate = NULL WHERE cliente_id = $1', [id]);

async function entrarComSenha(b, email, senha = SENHA) {
  return b.req('POST', '/api/auth/login', { corpo: { email, senha }, csrf: false });
}
async function entrarComMfa(b, desafio, fator) {
  const r = await b.req('POST', '/api/auth/login/mfa', { corpo: { desafio, ...fator }, csrf: false });
  if (r.status === 200) b.csrf = r.json.csrfToken;
  return r;
}

// Cria um cliente com MFA ativo. Devolve o necessario para os testes.
async function clienteComMfa() {
  const c = await novoCliente(); const b = new Navegador();
  assert.equal((await b.login(c.email)).status, 200);
  const ini = await b.req('POST', '/api/auth/mfa/iniciar', { corpo: { senha: SENHA } });
  assert.equal(ini.status, 200);
  const ativ = await b.req('POST', '/api/auth/mfa/ativar', { corpo: { codigo: codigoAgora(ini.json.segredo) } });
  assert.equal(ativ.status, 200, JSON.stringify(ativ.json));
  await esquecerUltimoPasso(c.id);
  return { ...c, segredo: ini.json.segredo, codigos: ativ.json.codigosRecuperacao, sessaoInicial: b };
}

test.before(async () => {
  if (!ADMIN) return;
  chaveMfa = crypto.randomBytes(32).toString('base64');
  process.env.NODE_ENV = 'test';
  process.env.LOGIN_MAX_FALHAS = '1000';
  process.env.JWT_SECRET = crypto.randomBytes(48).toString('hex');
  process.env.MFA_CHAVE_V1 = chaveMfa;
  process.env.DATABASE_URL = APP;
  process.env.DATABASE_ADMIN_URL = ADMIN;
  const { migrar } = require('../db/migrar');
  const c = new Client({ connectionString: ADMIN }); await c.connect(); await migrar(c); await c.end();
  admin = new Pool({ connectionString: ADMIN, max: 4 });
  const app = require('../server');
  appPool = require('../src/db').pool;
  await new Promise((ok) => { servidor = app.listen(0, '127.0.0.1', ok); });
  Navegador.base = `http://127.0.0.1:${servidor.address().port}`;
});
test.after(async () => {
  if (!ADMIN) return;
  await new Promise((ok) => servidor.close(ok));
  await appPool.end(); await admin.end();
});

test('sem MFA o login continua so com a senha', { skip: pular }, async () => {
  const c = await novoCliente(); const b = new Navegador();
  const r = await entrarComSenha(b, c.email);
  assert.equal(r.status, 200);
  assert.equal(r.json.mfaNecessario, undefined);
  assert.ok(r.json.csrfToken);
  assert.deepEqual((await new Navegador().req('GET', '/api/auth/mfa')).json.codigo, 'SEM_SESSAO');
});

test('cadastro: exige senha, so ativa com codigo certo, entrega 10 codigos de recuperacao', { skip: pular }, async () => {
  const c = await novoCliente(); const b = new Navegador(); await b.login(c.email);
  assert.deepEqual((await b.req('GET', '/api/auth/mfa')).json, { configurado: false, ativo: false, ativadoEm: null, codigosRestantes: 0 });

  assert.equal((await b.req('POST', '/api/auth/mfa/iniciar', { corpo: {} })).status, 400, 'sem senha');
  const errada = await b.req('POST', '/api/auth/mfa/iniciar', { corpo: { senha: 'senha-errada-qualquer' } });
  assert.equal(errada.status, 403);
  assert.equal(errada.json.codigo, 'SENHA_INCORRETA');

  const ini = await b.req('POST', '/api/auth/mfa/iniciar', { corpo: { senha: SENHA } });
  assert.equal(ini.status, 200);
  assert.match(ini.json.segredo, /^[A-Z2-7]{32}$/);
  assert.match(ini.json.uri, /^otpauth:\/\/totp\/TuxCoin:/);
  assert.ok(ini.json.uri.includes(`secret=${ini.json.segredo}`));

  // Ainda nao vale: o login segue so com a senha.
  assert.equal((await entrarComSenha(new Navegador(), c.email)).json.mfaNecessario, undefined);
  const st = (await b.req('GET', '/api/auth/mfa')).json;
  assert.equal(st.configurado, true); assert.equal(st.ativo, false);

  const ruim = await b.req('POST', '/api/auth/mfa/ativar', { corpo: { codigo: '000000' } });
  assert.equal(ruim.status, 401); assert.equal(ruim.json.codigo, 'CODIGO_INVALIDO');
  assert.equal((await b.req('POST', '/api/auth/mfa/ativar', { corpo: {} })).status, 401, 'sem codigo');

  const ok = await b.req('POST', '/api/auth/mfa/ativar', { corpo: { codigo: codigoAgora(ini.json.segredo) } });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.codigosRecuperacao.length, 10);
  assert.equal(new Set(ok.json.codigosRecuperacao).size, 10);
  for (const cod of ok.json.codigosRecuperacao) assert.match(cod, /^[a-hj-km-np-z2-9]{4}-[a-hj-km-np-z2-9]{4}-[a-hj-km-np-z2-9]{4}$/);
  const st2 = (await b.req('GET', '/api/auth/mfa')).json;
  assert.equal(st2.ativo, true); assert.equal(st2.codigosRestantes, 10);

  assert.equal((await b.req('POST', '/api/auth/mfa/iniciar', { corpo: { senha: SENHA } })).status, 409, 'ja ativo');
  assert.equal((await b.req('POST', '/api/auth/mfa/ativar', { corpo: { codigo: codigoAgora(ini.json.segredo, 1) } })).status, 409);
  const { rows } = await admin.query(`SELECT acao FROM logs_auditoria WHERE cliente_id = $1 AND acao LIKE 'mfa_%' ORDER BY id`, [c.id]);
  assert.deepEqual(rows.map((x) => x.acao), ['mfa_iniciado', 'mfa_ativacao_falhou', 'mfa_ativacao_falhou', 'mfa_ativado'],
    'cada tentativa errada de ativacao fica na auditoria');
});

test('segredo e codigos de recuperacao ficam cifrados e com hash no banco', { skip: pular }, async () => {
  const c = await clienteComMfa();
  const { rows: [l] } = await admin.query('SELECT segredo_cifrado FROM mfa_totp WHERE cliente_id = $1', [c.id]);
  assert.match(l.segredo_cifrado, /^v1\./);
  assert.ok(!l.segredo_cifrado.includes(c.segredo));
  const { rows: cods } = await admin.query('SELECT codigo_hash FROM mfa_codigos_recuperacao WHERE cliente_id = $1', [c.id]);
  assert.equal(cods.length, 10);
  for (const x of cods) {
    assert.match(x.codigo_hash, /^[0-9a-f]{64}$/);
    for (const cod of c.codigos) assert.notEqual(x.codigo_hash, crypto.createHash('sha256').update(cod.replace(/-/g, '')).digest('hex'), 'nao e SHA-256 simples');
  }
});

test('login em duas etapas: a senha sozinha nao abre sessao', { skip: pular }, async () => {
  const c = await clienteComMfa(); const b = new Navegador();
  const r1 = await entrarComSenha(b, c.email);
  assert.equal(r1.status, 200);
  assert.equal(r1.json.mfaNecessario, true);
  assert.ok(r1.json.desafio); assert.equal(r1.json.csrfToken, undefined); assert.equal(r1.json.cliente, undefined);
  assert.equal(b.jar.size, 0, 'nenhum cookie de sessao ou dispositivo ainda');
  assert.equal((await b.req('GET', '/api/clientes/me')).status, 401);

  const r2 = await entrarComMfa(b, r1.json.desafio, { codigo: codigoAgora(c.segredo) });
  assert.equal(r2.status, 200);
  assert.ok(r2.json.csrfToken); assert.equal(r2.json.cliente.email, c.email);
  assert.equal([...b.jar.keys()].length, 3, 'acesso, refresh e dispositivo');
  assert.equal((await b.req('GET', '/api/clientes/me')).status, 200);
  const { rows: [a] } = await admin.query(`SELECT detalhes FROM logs_auditoria WHERE cliente_id = $1 AND acao = 'login' ORDER BY id DESC LIMIT 1`, [c.id]);
  assert.equal(a.detalhes.fator, 'totp');
});

test('e-mail inexistente e senha errada continuam respondendo igual (MFA nao vaza)', { skip: pular }, async () => {
  const c = await clienteComMfa();
  const a = await entrarComSenha(new Navegador(), c.email, 'senha-errada-qualquer');
  const b = await entrarComSenha(new Navegador(), 'nao-existe@tuxcoin.test');
  assert.equal(a.status, 401); assert.equal(b.status, 401);
  assert.deepEqual(a.json, b.json);
});

test('o mesmo codigo nao vale duas vezes, nem o usado na ativacao', { skip: pular }, async () => {
  const c = await clienteComMfa();
  const cod = codigoAgora(c.segredo);
  const b1 = new Navegador();
  const d1 = (await entrarComSenha(b1, c.email)).json.desafio;
  assert.equal((await entrarComMfa(b1, d1, { codigo: cod })).status, 200);
  const b2 = new Navegador();
  const d2 = (await entrarComSenha(b2, c.email)).json.desafio;
  const rep = await entrarComMfa(b2, d2, { codigo: cod });
  assert.equal(rep.status, 401); assert.equal(rep.json.codigo, 'CODIGO_INVALIDO');
  // O do passo seguinte ainda vale.
  assert.equal((await entrarComMfa(b2, d2, { codigo: codigoAgora(c.segredo, 1) })).status, 200);
});

test('o codigo usado na ativacao nao serve para o primeiro login', { skip: pular }, async () => {
  const c = await novoCliente(); const b = new Navegador(); await b.login(c.email);
  const ini = (await b.req('POST', '/api/auth/mfa/iniciar', { corpo: { senha: SENHA } })).json;
  const cod = codigoAgora(ini.segredo);
  assert.equal((await b.req('POST', '/api/auth/mfa/ativar', { corpo: { codigo: cod } })).status, 200);
  const b2 = new Navegador();
  const d = (await entrarComSenha(b2, c.email)).json.desafio;
  assert.equal((await entrarComMfa(b2, d, { codigo: cod })).status, 401);
});

test('dois pedidos ao mesmo tempo com o mesmo codigo: so um passa', { skip: pular }, async () => {
  const c = await clienteComMfa();
  const cod = codigoAgora(c.segredo);
  const nav = [new Navegador(), new Navegador(), new Navegador(), new Navegador()];
  const desafios = await Promise.all(nav.map(async (n) => (await entrarComSenha(n, c.email)).json.desafio));
  const rs = await Promise.all(nav.map((n, i) => entrarComMfa(n, desafios[i], { codigo: cod })));
  assert.equal(rs.filter((r) => r.status === 200).length, 1, rs.map((r) => r.status).join(','));
});

test('forca bruta: 5 erros abrem atraso que vale ate para o codigo certo', { skip: pular }, async () => {
  const c = await clienteComMfa();
  const b = new Navegador();
  const d = (await entrarComSenha(b, c.email)).json.desafio;
  for (let i = 0; i < 4; i++) {
    const r = await entrarComMfa(b, d, { codigo: '000000' });
    assert.equal(r.status, 401); assert.equal(r.json.codigo, 'CODIGO_INVALIDO');
  }
  const quinto = await entrarComMfa(b, d, { codigo: '000000' });
  assert.equal(quinto.status, 401);
  assert.ok(quinto.json.esperarSegundos >= 30);
  // O desafio gastou as 5 tentativas.
  const gasto = await entrarComMfa(b, d, { codigo: codigoAgora(c.segredo) });
  assert.equal(gasto.json.codigo, 'DESAFIO_INVALIDO');
  // Novo desafio (a senha continua certa), codigo certo, mas a conta esta em atraso.
  const b2 = new Navegador();
  const d2 = (await entrarComSenha(b2, c.email)).json.desafio;
  const bloq = await entrarComMfa(b2, d2, { codigo: codigoAgora(c.segredo) });
  assert.equal(bloq.status, 429); assert.equal(bloq.json.codigo, 'MFA_BLOQUEADO');
  assert.ok(bloq.json.esperarSegundos > 0 && bloq.json.esperarSegundos <= 30);
  assert.equal(b2.jar.size, 0);
  // Tambem nao vale por recuperacao durante o atraso.
  assert.equal((await entrarComMfa(b2, d2, { recuperacao: c.codigos[0] })).status, 429);
  const { rows: n } = await admin.query(`SELECT tipo FROM notificacoes WHERE cliente_id = $1`, [c.id]);
  assert.ok(n.some((x) => x.tipo === 'mfa_bloqueado'), 'avisa o dono da conta');
  // Passado o atraso, volta a funcionar e zera o contador.
  await admin.query(`UPDATE mfa_totp SET bloqueado_ate = now() - interval '1 second' WHERE cliente_id = $1`, [c.id]);
  assert.equal((await entrarComMfa(b2, d2, { codigo: codigoAgora(c.segredo) })).status, 200);
  const { rows: [l] } = await admin.query('SELECT tentativas_falhas, bloqueado_ate FROM mfa_totp WHERE cliente_id = $1', [c.id]);
  assert.equal(l.tentativas_falhas, 0); assert.equal(l.bloqueado_ate, null);
});

test('o atraso dobra a cada erro e tem teto de 15 minutos', { skip: pular }, async () => {
  const c = await clienteComMfa();
  await admin.query('UPDATE mfa_totp SET tentativas_falhas = 5 WHERE cliente_id = $1', [c.id]);
  const b = new Navegador();
  const d = (await entrarComSenha(b, c.email)).json.desafio;
  assert.equal((await entrarComMfa(b, d, { codigo: '000000' })).json.esperarSegundos, 60, '6o erro: 60 s');
  await admin.query('UPDATE mfa_totp SET tentativas_falhas = 29, bloqueado_ate = NULL WHERE cliente_id = $1', [c.id]);
  const b2 = new Navegador();
  const d2 = (await entrarComSenha(b2, c.email)).json.desafio;
  assert.equal((await entrarComMfa(b2, d2, { codigo: '000000' })).json.esperarSegundos, 900, 'teto de 15 min');
});

test('desafio: invalido, adulterado, expirado e de uso unico', { skip: pular }, async () => {
  const c = await clienteComMfa();
  const b = new Navegador();
  for (const lixo of [undefined, '', 'abc', 'x'.repeat(43), 12345, { a: 1 }]) {
    const r = await entrarComMfa(b, lixo, { codigo: codigoAgora(c.segredo) });
    assert.equal(r.status, 401); assert.equal(r.json.codigo, 'DESAFIO_INVALIDO');
  }
  const { rows: [{ n: antes }] } = await admin.query('SELECT count(*)::int AS n FROM mfa_desafios');
  void antes;
  // expirado
  const d = (await entrarComSenha(b, c.email)).json.desafio;
  await admin.query(`UPDATE mfa_desafios SET expira_em = now() - interval '1 second' WHERE cliente_id = $1`, [c.id]);
  assert.equal((await entrarComMfa(b, d, { codigo: codigoAgora(c.segredo) })).json.codigo, 'DESAFIO_INVALIDO');
  // uso unico
  const b2 = new Navegador();
  const d2 = (await entrarComSenha(b2, c.email)).json.desafio;
  assert.equal((await entrarComMfa(b2, d2, { codigo: codigoAgora(c.segredo) })).status, 200);
  await esquecerUltimoPasso(c.id);
  assert.equal((await entrarComMfa(new Navegador(), d2, { codigo: codigoAgora(c.segredo) })).json.codigo, 'DESAFIO_INVALIDO');
  // o token nao fica em claro no banco
  const { rows } = await admin.query('SELECT token_hash FROM mfa_desafios WHERE cliente_id = $1', [c.id]);
  assert.ok(rows.every((x) => x.token_hash !== d2 && x.token_hash.length === 64));
});

test('desafio de uma conta nao serve para outra', { skip: pular }, async () => {
  const a = await clienteComMfa(); const outro = await clienteComMfa();
  const b = new Navegador();
  const dA = (await entrarComSenha(b, a.email)).json.desafio;
  // Codigo valido, mas do outro cliente: o desafio manda em quem esta entrando.
  const r = await entrarComMfa(b, dA, { codigo: codigoAgora(outro.segredo) });
  assert.equal(r.status, 401); assert.equal(r.json.codigo, 'CODIGO_INVALIDO');
});

// Login em imposicao: faixa alta recusa o codigo de recuperacao (sem gasta-lo)
// e aceita o do aplicativo; faixa suspeita (so aparelho novo) ainda aceita.
test('recuperacao por faixa: alto recusa sem gastar o codigo; suspeito e observacao aceitam', { skip: pular }, async () => {
  const antes = process.env.RISCO_MODO_LOGIN;
  const falhas = (id) => admin.query(
    `INSERT INTO logs_auditoria (cliente_id, acao, detalhes, ip) VALUES ($1,'login_falhou','{}','127.0.0.1'), ($1,'login_falhou','{}','127.0.0.1')`, [id]);
  const livres = async (id) => Number((await admin.query(
    'SELECT count(*) FROM mfa_codigos_recuperacao WHERE cliente_id = $1 AND usado_em IS NULL', [id])).rows[0].count);
  try {
    process.env.RISCO_MODO_LOGIN = 'imposicao';
    await admin.query(`DELETE FROM logs_auditoria WHERE acao = 'login_falhou'`);

    // Faixa alta (2 senhas erradas recentes): recuperacao recusada, codigo intacto, app vale.
    const c = await clienteComMfa();
    await falhas(c.id);
    const b = c.sessaoInicial;
    const d = (await entrarComSenha(b, c.email)).json.desafio;
    const recusa = await entrarComMfa(b, d, { recuperacao: c.codigos[0] });
    assert.equal(recusa.status, 403);
    assert.equal(recusa.json.codigo, 'RECUPERACAO_INDISPONIVEL');
    assert.equal(await livres(c.id), 10, 'o codigo de recuperacao nao foi gasto');
    const { rows: [aud] } = await admin.query(`SELECT count(*)::int AS n FROM logs_auditoria WHERE cliente_id = $1 AND acao = 'login_recuperacao_recusada_risco'`, [c.id]);
    assert.equal(aud.n, 1);
    const { rows: [ev] } = await admin.query(`SELECT count(*)::int AS n FROM eventos_risco WHERE cliente_id = $1`, [c.id]);
    const eventosAntes = ev.n;
    const ok = await entrarComMfa(b, d, { codigo: codigoAgora(c.segredo) });
    assert.equal(ok.status, 200, JSON.stringify(ok.json));
    const { rows: [ev2] } = await admin.query(`SELECT count(*)::int AS n FROM eventos_risco WHERE cliente_id = $1`, [c.id]);
    assert.equal(ev2.n, eventosAntes + 1, 'a previa nao grava evento; so a avaliacao do login completo');

    // Faixa suspeita (so aparelho novo): recuperacao aceita. Falhas de login
    // deixadas por outros testes no mesmo IP viram sinal por IP, entao limpa antes.
    await admin.query(`DELETE FROM logs_auditoria WHERE acao = 'login_falhou'`);
    const s = await clienteComMfa();
    const b2 = new Navegador();
    const d2 = (await entrarComSenha(b2, s.email)).json.desafio;
    assert.equal((await entrarComMfa(b2, d2, { recuperacao: s.codigos[0] })).status, 200);
    assert.equal(await livres(s.id), 9);

    // Observacao: mesmo em faixa alta, nada muda.
    process.env.RISCO_MODO_LOGIN = 'observacao';
    const o = await clienteComMfa();
    await falhas(o.id);
    const d3 = (await entrarComSenha(o.sessaoInicial, o.email)).json.desafio;
    assert.equal((await entrarComMfa(o.sessaoInicial, d3, { recuperacao: o.codigos[0] })).status, 200);
  } finally {
    if (antes === undefined) delete process.env.RISCO_MODO_LOGIN; else process.env.RISCO_MODO_LOGIN = antes;
  }
});

test('rigor do login: faixa alta em imposicao avisa e atrasa; observacao nao', { skip: pular }, async () => {
  const antes = process.env.RISCO_MODO_LOGIN;
  const atrasoAntes = process.env.RISCO_ATRASO_LOGIN_MS;
  const falhas = (id) => admin.query(
    `INSERT INTO logs_auditoria (cliente_id, acao, detalhes, ip) VALUES ($1,'login_falhou','{}','127.0.0.1'), ($1,'login_falhou','{}','127.0.0.1')`, [id]);
  const avisos = async (id) => Number((await admin.query(
    `SELECT count(*) FROM notificacoes WHERE cliente_id = $1 AND tipo = 'atividade_incomum'`, [id])).rows[0].count);
  try {
    process.env.RISCO_ATRASO_LOGIN_MS = '300,300';
    process.env.RISCO_MODO_LOGIN = 'imposicao';
    await admin.query(`DELETE FROM logs_auditoria WHERE acao = 'login_falhou'`);
    const c = await clienteComMfa();
    await falhas(c.id);
    const d = (await entrarComSenha(c.sessaoInicial, c.email)).json.desafio;
    const t0 = Date.now();
    const ok = await entrarComMfa(c.sessaoInicial, d, { codigo: codigoAgora(c.segredo) });
    assert.equal(ok.status, 200, JSON.stringify(ok.json));
    assert.ok(Date.now() - t0 >= 280, 'a resposta foi atrasada');
    assert.equal(await avisos(c.id), 1);
    const { rows: [a] } = await admin.query(`SELECT detalhes FROM logs_auditoria WHERE cliente_id = $1 AND acao = 'login' ORDER BY id DESC LIMIT 1`, [c.id]);
    assert.equal(a.detalhes.rigor, 'alto');

    // Observacao: mesma situacao, sem aviso e sem atraso.
    process.env.RISCO_MODO_LOGIN = 'observacao';
    const o = await clienteComMfa();
    await falhas(o.id);
    const d2 = (await entrarComSenha(o.sessaoInicial, o.email)).json.desafio;
    const t1 = Date.now();
    assert.equal((await entrarComMfa(o.sessaoInicial, d2, { codigo: codigoAgora(o.segredo) })).status, 200);
    assert.ok(Date.now() - t1 < 250);
    assert.equal(await avisos(o.id), 0);
  } finally {
    if (atrasoAntes === undefined) delete process.env.RISCO_ATRASO_LOGIN_MS; else process.env.RISCO_ATRASO_LOGIN_MS = atrasoAntes;
    if (antes === undefined) delete process.env.RISCO_MODO_LOGIN; else process.env.RISCO_MODO_LOGIN = antes;
  }
});

test('conta sem MFA com login de faixa alta vira sessao restrita; limpo e observacao nao', { skip: pular }, async () => {
  const antes = process.env.RISCO_MODO_LOGIN;
  const atrasoAntes = process.env.RISCO_ATRASO_LOGIN_MS;
  const falhas = (id) => admin.query(
    `INSERT INTO logs_auditoria (cliente_id, acao, detalhes, ip) VALUES ($1,'login_falhou','{}','127.0.0.1'), ($1,'login_falhou','{}','127.0.0.1')`, [id]);
  const flag = async (id) => (await admin.query('SELECT mfa_obrigatorio FROM clientes WHERE id = $1', [id])).rows[0].mfa_obrigatorio;
  try {
    process.env.RISCO_ATRASO_LOGIN_MS = '0,0';
    process.env.RISCO_MODO_LOGIN = 'imposicao';
    await admin.query(`DELETE FROM logs_auditoria WHERE acao = 'login_falhou'`);

    const c = await novoCliente();
    await falhas(c.id);
    const b = new Navegador();
    const r = await entrarComSenha(b, c.email);
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(await flag(c.id), true);
    const barrado = await b.req('GET', '/api/clientes/me');
    assert.equal(barrado.status, 403);
    assert.equal(barrado.json.codigo, 'MFA_CONFIGURACAO_OBRIGATORIA');
    const { rows: [aud] } = await admin.query(`SELECT count(*)::int AS n FROM logs_auditoria WHERE cliente_id = $1 AND acao = 'conta_mfa_obrigatorio_por_risco'`, [c.id]);
    assert.equal(aud.n, 1);

    // Login limpo (nenhum sinal): nada muda.
    await admin.query(`DELETE FROM logs_auditoria WHERE acao = 'login_falhou'`);
    const l = await novoCliente();
    const bl = new Navegador();
    assert.equal((await entrarComSenha(bl, l.email)).status, 200);
    assert.equal(await flag(l.id), false);

    // Observacao: mesmo em faixa alta, nada muda.
    process.env.RISCO_MODO_LOGIN = 'observacao';
    const o = await novoCliente();
    await falhas(o.id);
    assert.equal((await entrarComSenha(new Navegador(), o.email)).status, 200);
    assert.equal(await flag(o.id), false);
  } finally {
    if (atrasoAntes === undefined) delete process.env.RISCO_ATRASO_LOGIN_MS; else process.env.RISCO_ATRASO_LOGIN_MS = atrasoAntes;
    if (antes === undefined) delete process.env.RISCO_MODO_LOGIN; else process.env.RISCO_MODO_LOGIN = antes;
  }
});

test('prova de trabalho: IP com varias falhas exige a prova; vale uma vez; 428 nao gasta a cota; observacao dispensa', { skip: pular }, async () => {
  const antes = process.env.RISCO_MODO_LOGIN;
  const bitsAntes = process.env.RISCO_PROVA_BITS;
  const pt = require('../src/provaTrabalho');
  const resolver = (d) => { for (let n = 0; ; n += 1) {
    if (pt.zerosIniciais(crypto.createHash('sha256').update(`${d.sal}:${n}`).digest()) >= d.dificuldade) return n; } };
  const valor = (d) => `${d.sal}.${d.expira}.${d.dificuldade}.${d.assinatura}.${resolver(d)}`;
  try {
    process.env.RISCO_PROVA_BITS = '10,12';
    await admin.query(`DELETE FROM logs_auditoria WHERE acao = 'login_falhou'`);
    const c = await novoCliente();
    process.env.RISCO_MODO_LOGIN = 'imposicao';

    // Poucas falhas: sem prova. O mesmo navegador segue nos passos abaixo, para
    // o aparelho ser conhecido (aparelho novo + falhas do IP seria negado pelo risco).
    process.env.RISCO_ATRASO_LOGIN_MS = '0,0';
    await admin.query(`INSERT INTO logs_auditoria (cliente_id, acao, detalhes, ip) VALUES (NULL,'login_falhou','{}','127.0.0.1'), (NULL,'login_falhou','{}','127.0.0.1')`);
    const b = new Navegador();
    assert.equal((await entrarComSenha(b, c.email)).status, 200);

    // Tres falhas do IP: pede a prova (428), mesmo com a senha certa.
    await admin.query(`INSERT INTO logs_auditoria (cliente_id, acao, detalhes, ip) VALUES (NULL,'login_falhou','{}','127.0.0.1')`);
    const r1 = await entrarComSenha(b, c.email);
    assert.equal(r1.status, 428);
    assert.equal(r1.json.codigo, 'PROVA_NECESSARIA');
    assert.equal(r1.json.desafio.dificuldade, 10);
    assert.doesNotMatch(JSON.stringify(r1.json), /@tuxcoin/);

    // Prova certa: entra. A mesma prova de novo: 428 outra vez.
    const v = valor(r1.json.desafio);
    const ok = await b.req('POST', '/api/auth/login', { corpo: { email: c.email, senha: SENHA }, csrf: false, headers: { 'X-Prova': v } });
    assert.equal(ok.status, 200, JSON.stringify(ok.json));
    const reuso = await new Navegador().req('POST', '/api/auth/login', { corpo: { email: c.email, senha: SENHA }, csrf: false, headers: { 'X-Prova': v } });
    assert.equal(reuso.status, 428);

    // Prova valida com senha errada: gasta a prova e conta como falha de senha (401).
    const r2 = await entrarComSenha(new Navegador(), c.email);
    const errada = await new Navegador().req('POST', '/api/auth/login', { corpo: { email: c.email, senha: 'errada-errada-123' }, csrf: false, headers: { 'X-Prova': valor(r2.json.desafio) } });
    assert.equal(errada.status, 401);

    // Observacao: nada de prova.
    process.env.RISCO_MODO_LOGIN = 'observacao';
    assert.equal((await entrarComSenha(new Navegador(), c.email)).status, 200);
  } finally {
    if (bitsAntes === undefined) delete process.env.RISCO_PROVA_BITS; else process.env.RISCO_PROVA_BITS = bitsAntes;
    delete process.env.RISCO_ATRASO_LOGIN_MS;
    await admin.query(`DELETE FROM logs_auditoria WHERE acao = 'login_falhou'`);
    if (antes === undefined) delete process.env.RISCO_MODO_LOGIN; else process.env.RISCO_MODO_LOGIN = antes;
  }
});

test('esqueci minha senha com MFA: o e-mail sozinho nao basta; o fator vale e o codigo do e-mail nao e gasto antes', { skip: pular }, async () => {
  const emailProvider = require('../src/contratos/emailProvider');
  const NOVA = 'chuva-fina-no-telhado-91';
  const c = await clienteComMfa();
  const pedir = () => new Navegador().req('POST', '/api/recuperar-senha', { csrf: false, corpo: { email: c.email } });
  const concluir = (extra) => new Navegador().req('POST', '/api/recuperar-senha/concluir', {
    csrf: false, corpo: { email: c.email, codigo: emailProvider.ultimaMensagemPara(c.email).codigo, novaSenha: NOVA, ...extra } });
  assert.equal((await pedir()).status, 202);

  const sem = await concluir({});
  assert.equal(sem.status, 400); assert.equal(sem.json.codigo, 'MFA_NECESSARIO');
  const errado = await concluir({ mfaCodigo: '000000' });
  assert.equal(errado.status, 401); assert.equal(errado.json.codigo, 'CODIGO_INVALIDO');
  assert.equal((await new Navegador().req('POST', '/api/auth/login', { corpo: { email: c.email, senha: SENHA }, csrf: false })).status, 200, 'senha antiga ainda vale');

  const ok = await concluir({ mfaCodigo: codigoAgora(c.segredo) });
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  const { rows: [a] } = await admin.query(`SELECT detalhes FROM logs_auditoria WHERE cliente_id = $1 AND acao = 'senha_redefinida'`, [c.id]);
  assert.equal(a.detalhes.mfa, 'totp');
  assert.equal((await new Navegador().req('POST', '/api/auth/login', { corpo: { email: c.email, senha: SENHA }, csrf: false })).status, 401);
  assert.equal((await new Navegador().req('POST', '/api/auth/login', { corpo: { email: c.email, senha: NOVA }, csrf: false })).status, 200);
});

test('codigo de recuperacao: uso unico, aceita maiusculas e sem hifen, avisa o dono', { skip: pular }, async () => {
  const c = await clienteComMfa();
  const cod = c.codigos[3];
  const b = new Navegador();
  const d = (await entrarComSenha(b, c.email)).json.desafio;
  const r = await entrarComMfa(b, d, { recuperacao: cod.toUpperCase().replace(/-/g, ' ') });
  assert.equal(r.status, 200);
  const { rows: [a] } = await admin.query(`SELECT detalhes FROM logs_auditoria WHERE cliente_id = $1 AND acao = 'login' ORDER BY id DESC LIMIT 1`, [c.id]);
  assert.equal(a.detalhes.fator, 'recuperacao');
  const { rows: n } = await admin.query(`SELECT titulo, corpo FROM notificacoes WHERE cliente_id = $1 AND tipo = 'mfa_recuperacao_usada'`, [c.id]);
  assert.equal(n.length, 1); assert.match(n[0].corpo, /Restam 9/);
  assert.equal((await b.req('GET', '/api/auth/mfa')).json.codigosRestantes, 9);
  // o mesmo codigo nao volta a valer
  const b2 = new Navegador();
  const d2 = (await entrarComSenha(b2, c.email)).json.desafio;
  assert.equal((await entrarComMfa(b2, d2, { recuperacao: cod })).status, 401);
  // um codigo errado, parecido ou curto, tambem nao
  assert.equal((await entrarComMfa(b2, d2, { recuperacao: 'aaaa-bbbb-cccc' })).status, 401);
  assert.equal((await entrarComMfa(b2, d2, { recuperacao: 'aaaa' })).status, 401);
  // outro codigo do mesmo conjunto vale
  await esquecerUltimoPasso(c.id);
  const b3 = new Navegador();
  const d3 = (await entrarComSenha(b3, c.email)).json.desafio;
  assert.equal((await entrarComMfa(b3, d3, { recuperacao: c.codigos[0] })).status, 200);
});

test('codigo de recuperacao de outra conta nao vale', { skip: pular }, async () => {
  const a = await clienteComMfa(); const outro = await clienteComMfa();
  const b = new Navegador();
  const d = (await entrarComSenha(b, a.email)).json.desafio;
  assert.equal((await entrarComMfa(b, d, { recuperacao: outro.codigos[0] })).status, 401);
});

test('regenerar codigos: pede senha e fator, os antigos deixam de valer', { skip: pular }, async () => {
  const c = await clienteComMfa(); const b = new Navegador();
  const d = (await entrarComSenha(b, c.email)).json.desafio;
  assert.equal((await entrarComMfa(b, d, { codigo: codigoAgora(c.segredo) })).status, 200);
  assert.equal((await b.req('POST', '/api/auth/mfa/codigos-recuperacao', { corpo: {} })).status, 400, 'sem senha');
  assert.equal((await b.req('POST', '/api/auth/mfa/codigos-recuperacao', { corpo: { senha: SENHA } })).status, 401, 'sem fator');
  const novos = await b.req('POST', '/api/auth/mfa/codigos-recuperacao', { corpo: { senha: SENHA, codigo: codigoAgora(c.segredo, 1) } });
  assert.equal(novos.status, 200); assert.equal(novos.json.codigosRecuperacao.length, 10);
  assert.equal(novos.json.codigosRecuperacao.filter((x) => c.codigos.includes(x)).length, 0);
  assert.equal((await b.req('GET', '/api/auth/mfa')).json.codigosRestantes, 10);
  await esquecerUltimoPasso(c.id);
  const b2 = new Navegador();
  const d2 = (await entrarComSenha(b2, c.email)).json.desafio;
  assert.equal((await entrarComMfa(b2, d2, { recuperacao: c.codigos[0] })).status, 401, 'antigo nao vale');
  assert.equal((await entrarComMfa(b2, d2, { recuperacao: novos.json.codigosRecuperacao[0] })).status, 200, 'novo vale');
});

test('desativar: exige senha e fator, encerra as outras sessoes e volta ao login so com senha', { skip: pular }, async () => {
  const c = await clienteComMfa();
  const a = new Navegador(); const outra = new Navegador('Mozilla/5.0 (X11; Linux x86_64) Firefox/120.0');
  for (const n of [a, outra]) {
    const d = (await entrarComSenha(n, c.email)).json.desafio;
    assert.equal((await entrarComMfa(n, d, { codigo: codigoAgora(c.segredo) })).status, 200);
    await esquecerUltimoPasso(c.id);
  }
  assert.equal((await a.req('POST', '/api/auth/mfa/desativar', { corpo: { senha: 'errada-qualquer-coisa', codigo: codigoAgora(c.segredo) } })).status, 403);
  assert.equal((await a.req('POST', '/api/auth/mfa/desativar', { corpo: { senha: SENHA } })).status, 401, 'senha sem fator');
  assert.equal((await a.req('POST', '/api/auth/mfa/desativar', { corpo: { senha: SENHA, codigo: '000000' } })).status, 401);
  const ok = await a.req('POST', '/api/auth/mfa/desativar', { corpo: { senha: SENHA, codigo: codigoAgora(c.segredo) } });
  assert.equal(ok.status, 200); assert.equal(ok.json.encerradas, 2, 'a do cadastro e a outra');
  assert.equal((await outra.req('GET', '/api/clientes/me')).status, 401, 'a outra sessao caiu');
  assert.equal((await c.sessaoInicial.req('GET', '/api/clientes/me')).status, 401, 'a do cadastro tambem');
  assert.equal((await a.req('GET', '/api/clientes/me')).status, 200, 'esta continua');
  const st = (await a.req('GET', '/api/auth/mfa')).json;
  assert.equal(st.configurado, false);
  const { rows: [{ n }] } = await admin.query('SELECT count(*)::int AS n FROM mfa_codigos_recuperacao WHERE cliente_id = $1', [c.id]);
  assert.equal(n, 0);
  assert.equal((await entrarComSenha(new Navegador(), c.email)).json.mfaNecessario, undefined, 'login so com senha');
  const { rows: notif } = await admin.query(`SELECT 1 FROM notificacoes WHERE cliente_id = $1 AND tipo = 'mfa_desativado'`, [c.id]);
  assert.equal(notif.length, 1);
});

test('desativar com codigo de recuperacao tambem funciona', { skip: pular }, async () => {
  const c = await clienteComMfa(); const b = new Navegador(); await b.login(c.email).catch(() => {});
  const d = (await entrarComSenha(b, c.email)).json.desafio;
  assert.equal((await entrarComMfa(b, d, { recuperacao: c.codigos[1] })).status, 200);
  const r = await b.req('POST', '/api/auth/mfa/desativar', { corpo: { senha: SENHA, recuperacao: c.codigos[2] } });
  assert.equal(r.status, 200);
});

test('rotas do MFA exigem sessao e CSRF', { skip: pular }, async () => {
  for (const [m, p] of [['GET', '/api/auth/mfa'], ['POST', '/api/auth/mfa/iniciar'], ['POST', '/api/auth/mfa/ativar'],
    ['POST', '/api/auth/mfa/desativar'], ['POST', '/api/auth/mfa/codigos-recuperacao']]) {
    assert.equal((await new Navegador().req(m, p, { corpo: m === 'POST' ? {} : undefined })).status, 401, `${m} ${p}`);
  }
  const c = await novoCliente(); const b = new Navegador(); await b.login(c.email);
  const r = await b.req('POST', '/api/auth/mfa/iniciar', { corpo: { senha: SENHA }, csrf: false });
  assert.equal(r.status, 403); assert.equal(r.json.codigo, 'CSRF');
});

test('falha fechado: com MFA ativo e sem a chave de cifra, ninguem entra so com a senha', { skip: pular }, async () => {
  const c = await clienteComMfa();
  const outro = await novoCliente(); const b2 = new Navegador(); await b2.login(outro.email);
  // Em desenvolvimento e teste existe uma chave derivada do JWT_SECRET; em
  // producao (NODE_ENV ausente tambem conta) nao existe, e e isso que se testa.
  const envAntes = process.env.NODE_ENV;
  delete process.env.MFA_CHAVE_V1; process.env.NODE_ENV = 'production';
  try {
    const b = new Navegador();
    const r = await entrarComSenha(b, c.email);
    assert.equal(r.status, 503); assert.equal(r.json.codigo, 'MFA_INDISPONIVEL');
    assert.equal(r.json.csrfToken, undefined); assert.equal(b.jar.size, 0);
    const ini = await b2.req('POST', '/api/auth/mfa/iniciar', { corpo: { senha: SENHA } });
    assert.equal(ini.status, 503); assert.equal(ini.json.codigo, 'MFA_INDISPONIVEL');
    // Quem nao tem MFA continua entrando normalmente.
    assert.equal((await entrarComSenha(new Navegador(), outro.email)).status, 200);
  } finally { process.env.MFA_CHAVE_V1 = chaveMfa; process.env.NODE_ENV = envAntes; }
});

test('falha fechado: chave errada nao abre o segredo e nao cai para so senha', { skip: pular }, async () => {
  const c = await clienteComMfa(); const b = new Navegador();
  const d = (await entrarComSenha(b, c.email)).json.desafio;
  process.env.MFA_CHAVE_V1 = crypto.randomBytes(32).toString('base64');
  try {
    const r = await entrarComMfa(b, d, { codigo: codigoAgora(c.segredo) });
    assert.equal(r.status, 503); assert.equal(r.json.codigo, 'MFA_INDISPONIVEL');
    assert.equal(b.jar.size, 0);
  } finally { process.env.MFA_CHAVE_V1 = chaveMfa; }
});

test('segredo cifrado de uma conta copiado para outra nao abre', { skip: pular }, async () => {
  const a = await clienteComMfa(); const outro = await clienteComMfa();
  await admin.query(
    `UPDATE mfa_totp SET segredo_cifrado = (SELECT segredo_cifrado FROM mfa_totp WHERE cliente_id = $1) WHERE cliente_id = $2`,
    [a.id, outro.id]);
  const b = new Navegador();
  const d = (await entrarComSenha(b, outro.email)).json.desafio;
  const r = await entrarComMfa(b, d, { codigo: codigoAgora(a.segredo) });
  assert.equal(r.status, 503, 'amarrado ao id do cliente (dado associado do GCM)');
});

test('rotacao de chave: segredo antigo continua valendo e os codigos de recuperacao tambem', { skip: pular }, async () => {
  const c = await clienteComMfa();
  process.env.MFA_CHAVE_V2 = crypto.randomBytes(32).toString('base64');
  try {
    const b = new Navegador();
    const d = (await entrarComSenha(b, c.email)).json.desafio;
    assert.equal((await entrarComMfa(b, d, { codigo: codigoAgora(c.segredo) })).status, 200, 'segredo v1 com v2 presente');
    const b2 = new Navegador();
    const d2 = (await entrarComSenha(b2, c.email)).json.desafio;
    assert.equal((await entrarComMfa(b2, d2, { recuperacao: c.codigos[5] })).status, 200, 'codigo emitido com v1');
  } finally { delete process.env.MFA_CHAVE_V2; }
});

test('iniciar de novo antes de ativar troca o segredo; o antigo deixa de servir', { skip: pular }, async () => {
  const c = await novoCliente(); const b = new Navegador(); await b.login(c.email);
  const um = (await b.req('POST', '/api/auth/mfa/iniciar', { corpo: { senha: SENHA } })).json;
  const dois = (await b.req('POST', '/api/auth/mfa/iniciar', { corpo: { senha: SENHA } })).json;
  assert.notEqual(um.segredo, dois.segredo);
  assert.equal((await b.req('POST', '/api/auth/mfa/ativar', { corpo: { codigo: codigoAgora(um.segredo) } })).status, 401);
  assert.equal((await b.req('POST', '/api/auth/mfa/ativar', { corpo: { codigo: codigoAgora(dois.segredo) } })).status, 200);
});

test('conta encerrada com conta:remover leva o MFA junto', { skip: pular }, async () => {
  const { remover } = require('../db/removerConta');
  const c = await clienteComMfa();
  await admin.query('UPDATE clientes SET aceite_termos_em = now() WHERE id = $1', [c.id]);
  const cx = await admin.connect();
  try { await remover(cx, c.email, true); } finally { cx.release(); }
  for (const t of ['mfa_totp', 'mfa_codigos_recuperacao', 'mfa_desafios']) {
    const { rows: [{ n }] } = await admin.query(`SELECT count(*)::int AS n FROM ${t} WHERE cliente_id = $1`, [c.id]);
    assert.equal(n, 0, t);
  }
});

// ---- trocar o aplicativo autenticador (MFA continua ativo) ---------------------

// Passar o mesmo navegador evita abrir um dispositivo novo (o limite e 3).
async function logarComMfa(email, fator, b = new Navegador()) {
  const d = (await entrarComSenha(b, email)).json.desafio;
  const r = await entrarComMfa(b, d, fator);
  return { b, r };
}

test('trocar o aplicativo: o antigo vale ate a confirmacao; depois so o novo vale', { skip: pular }, async () => {
  const c = await clienteComMfa();
  const { b, r } = await logarComMfa(c.email, { codigo: codigoAgora(c.segredo) });
  assert.equal(r.status, 200);
  await esquecerUltimoPasso(c.id);
  const outra = c.sessaoInicial; // outro dispositivo, com sessao aberta: cai na troca
  assert.equal((await outra.req('GET', '/api/clientes/me')).status, 200);

  // pede senha E fator atual
  assert.equal((await b.req('POST', '/api/auth/mfa/trocar/iniciar', { corpo: { codigo: codigoAgora(c.segredo) } })).status, 400, 'sem senha');
  assert.equal((await b.req('POST', '/api/auth/mfa/trocar/iniciar', { corpo: { senha: 'errada-qualquer-coisa', codigo: codigoAgora(c.segredo) } })).status, 403);
  assert.equal((await b.req('POST', '/api/auth/mfa/trocar/iniciar', { corpo: { senha: SENHA } })).status, 401, 'senha sem fator');
  assert.equal((await b.req('POST', '/api/auth/mfa/trocar/iniciar', { corpo: { senha: SENHA, codigo: '000000' } })).status, 401);

  const ini = await b.req('POST', '/api/auth/mfa/trocar/iniciar', { corpo: { senha: SENHA, codigo: codigoAgora(c.segredo) } });
  assert.equal(ini.status, 200, JSON.stringify(ini.json));
  assert.ok(ini.json.segredo && ini.json.uri.startsWith('otpauth://totp/'));
  assert.notEqual(ini.json.segredo, c.segredo);
  assert.equal((await b.req('GET', '/api/auth/mfa')).json.ativo, true, 'o MFA nunca fica desligado no meio');

  // segredo novo cifrado no banco, nunca em claro
  const { rows: [l] } = await admin.query('SELECT segredo_novo_cifrado FROM mfa_totp WHERE cliente_id = $1', [c.id]);
  assert.ok(l.segredo_novo_cifrado && !l.segredo_novo_cifrado.includes(ini.json.segredo));

  // antes de confirmar, so o app antigo abre o login; o novo ainda nao
  await esquecerUltimoPasso(c.id);
  const antes = await logarComMfa(c.email, { codigo: codigoAgora(ini.json.segredo) }, b);
  assert.equal(antes.r.status, 401, 'o app novo ainda nao vale');
  await esquecerUltimoPasso(c.id);
  assert.equal((await logarComMfa(c.email, { codigo: codigoAgora(c.segredo) }, b)).r.status, 200, 'o app antigo ainda vale');
  await esquecerUltimoPasso(c.id);

  // codigo errado nao troca
  assert.equal((await b.req('POST', '/api/auth/mfa/trocar/confirmar', { corpo: { codigo: '000000' } })).status, 401);
  // o codigo do app ANTIGO nao confirma a troca
  assert.equal((await b.req('POST', '/api/auth/mfa/trocar/confirmar', { corpo: { codigo: codigoAgora(c.segredo) } })).status, 401);
  await esquecerUltimoPasso(c.id);

  const ok = await b.req('POST', '/api/auth/mfa/trocar/confirmar', { corpo: { codigo: codigoAgora(ini.json.segredo) } });
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  assert.ok(ok.json.encerradas >= 1, 'as outras sessoes caem');
  assert.equal((await outra.req('GET', '/api/clientes/me')).status, 401);
  assert.equal((await b.req('GET', '/api/clientes/me')).status, 200, 'esta continua');
  const st = (await b.req('GET', '/api/auth/mfa')).json;
  assert.equal(st.ativo, true); assert.equal(st.codigosRestantes, 10, 'codigos de recuperacao seguem os mesmos');
  const { rows: [pos] } = await admin.query('SELECT segredo_novo_cifrado, novo_criado_em FROM mfa_totp WHERE cliente_id = $1', [c.id]);
  assert.equal(pos.segredo_novo_cifrado, null); assert.equal(pos.novo_criado_em, null);

  // agora so o novo vale
  await esquecerUltimoPasso(c.id);
  assert.equal((await logarComMfa(c.email, { codigo: codigoAgora(c.segredo) }, b)).r.status, 401, 'o app antigo morreu');
  await esquecerUltimoPasso(c.id);
  assert.equal((await logarComMfa(c.email, { codigo: codigoAgora(ini.json.segredo) }, b)).r.status, 200, 'o app novo vale');
  await esquecerUltimoPasso(c.id);
  assert.equal((await logarComMfa(c.email, { recuperacao: c.codigos[0] }, b)).r.status, 200, 'recuperacao continua valendo');

  const { rows: notif } = await admin.query(`SELECT 1 FROM notificacoes WHERE cliente_id = $1 AND tipo = 'mfa_trocado'`, [c.id]);
  assert.equal(notif.length, 1);
  const { rows: aud } = await admin.query(
    `SELECT acao FROM logs_auditoria WHERE cliente_id = $1 AND acao LIKE 'mfa_troca%' OR cliente_id = $1 AND acao = 'mfa_trocado'`, [c.id]);
  const acoes = aud.map((x) => x.acao);
  for (const a of ['mfa_troca_iniciada', 'mfa_troca_falhou', 'mfa_trocado']) assert.ok(acoes.includes(a), a);
});

test('trocar o aplicativo com codigo de recuperacao (celular perdido)', { skip: pular }, async () => {
  const c = await clienteComMfa();
  const { b, r } = await logarComMfa(c.email, { recuperacao: c.codigos[0] });
  assert.equal(r.status, 200);
  const ini = await b.req('POST', '/api/auth/mfa/trocar/iniciar', { corpo: { senha: SENHA, recuperacao: c.codigos[1] } });
  assert.equal(ini.status, 200, JSON.stringify(ini.json));
  assert.equal((await b.req('POST', '/api/auth/mfa/trocar/confirmar', { corpo: { codigo: codigoAgora(ini.json.segredo) } })).status, 200);
  await esquecerUltimoPasso(c.id);
  assert.equal((await logarComMfa(c.email, { codigo: codigoAgora(ini.json.segredo) }, b)).r.status, 200);
  assert.equal((await b.req('GET', '/api/auth/mfa')).json.codigosRestantes, 8, 'os dois usados foram gastos');
});

test('trocar o aplicativo: sem troca em andamento, expirada, sem MFA e conta obrigatoria', { skip: pular }, async () => {
  const c = await clienteComMfa();
  const { b } = await logarComMfa(c.email, { codigo: codigoAgora(c.segredo) });
  await esquecerUltimoPasso(c.id);
  const sem = await b.req('POST', '/api/auth/mfa/trocar/confirmar', { corpo: { codigo: '123456' } });
  assert.equal(sem.status, 409); assert.equal(sem.json.codigo, 'TROCA_NAO_INICIADA');

  const ini = await b.req('POST', '/api/auth/mfa/trocar/iniciar', { corpo: { senha: SENHA, codigo: codigoAgora(c.segredo) } });
  assert.equal(ini.status, 200);
  await admin.query(`UPDATE mfa_totp SET novo_criado_em = now() - interval '11 minutes' WHERE cliente_id = $1`, [c.id]);
  const exp = await b.req('POST', '/api/auth/mfa/trocar/confirmar', { corpo: { codigo: codigoAgora(ini.json.segredo) } });
  assert.equal(exp.status, 409); assert.equal(exp.json.codigo, 'TROCA_NAO_INICIADA');

  // iniciar de novo troca o segredo pendente: o primeiro pendente deixa de servir
  await esquecerUltimoPasso(c.id);
  const ini2 = await b.req('POST', '/api/auth/mfa/trocar/iniciar', { corpo: { senha: SENHA, codigo: codigoAgora(c.segredo) } });
  assert.equal(ini2.status, 200); assert.notEqual(ini2.json.segredo, ini.json.segredo);
  assert.equal((await b.req('POST', '/api/auth/mfa/trocar/confirmar', { corpo: { codigo: codigoAgora(ini.json.segredo) } })).status, 401);
  await esquecerUltimoPasso(c.id);
  assert.equal((await b.req('POST', '/api/auth/mfa/trocar/confirmar', { corpo: { codigo: codigoAgora(ini2.json.segredo) } })).status, 200);

  // conta obrigatoria nao desativa, mas troca
  await admin.query('UPDATE clientes SET mfa_obrigatorio = true WHERE id = $1', [c.id]);
  await esquecerUltimoPasso(c.id);
  const des = await b.req('POST', '/api/auth/mfa/desativar', { corpo: { senha: SENHA, codigo: codigoAgora(ini2.json.segredo) } });
  assert.equal(des.status, 403);
  await esquecerUltimoPasso(c.id);
  const ini3 = await b.req('POST', '/api/auth/mfa/trocar/iniciar', { corpo: { senha: SENHA, codigo: codigoAgora(ini2.json.segredo) } });
  assert.equal(ini3.status, 200, 'conta com MFA obrigatorio consegue trocar o aplicativo');

  // sem MFA ativo nao ha o que trocar
  const so = await novoCliente(); const bs = new Navegador();
  assert.equal((await bs.login(so.email)).status, 200);
  const nao = await bs.req('POST', '/api/auth/mfa/trocar/iniciar', { corpo: { senha: SENHA, codigo: '123456' } });
  assert.equal(nao.status, 409); assert.equal(nao.json.codigo, 'MFA_NAO_ATIVO');
});

test('trocar o aplicativo: forca bruta no segundo passo abre atraso e a troca nao acontece', { skip: pular }, async () => {
  const c = await clienteComMfa();
  const { b } = await logarComMfa(c.email, { codigo: codigoAgora(c.segredo) });
  await esquecerUltimoPasso(c.id);
  const ini = await b.req('POST', '/api/auth/mfa/trocar/iniciar', { corpo: { senha: SENHA, codigo: codigoAgora(c.segredo) } });
  assert.equal(ini.status, 200);
  for (let i = 0; i < 5; i++) {
    assert.equal((await b.req('POST', '/api/auth/mfa/trocar/confirmar', { corpo: { codigo: '000000' } })).status, 401);
  }
  const bloq = await b.req('POST', '/api/auth/mfa/trocar/confirmar', { corpo: { codigo: codigoAgora(ini.json.segredo) } });
  assert.equal(bloq.status, 429, 'atraso vale ate para o codigo certo');
  const { rows: [l] } = await admin.query('SELECT segredo_novo_cifrado FROM mfa_totp WHERE cliente_id = $1', [c.id]);
  assert.ok(l.segredo_novo_cifrado, 'segue pendente, nada trocou');
});

test('rotas de trocar o aplicativo exigem sessao e CSRF', { skip: pular }, async () => {
  const anon = new Navegador();
  for (const rota of ['/api/auth/mfa/trocar/iniciar', '/api/auth/mfa/trocar/confirmar']) {
    assert.equal((await anon.req('POST', rota, { corpo: {}, csrf: false })).status, 401, rota);
  }
});
