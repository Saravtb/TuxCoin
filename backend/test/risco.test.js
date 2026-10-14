// Motor de risco contra um Postgres de verdade (roadmap 4.3).
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { chaveEmail } = require('./helpers/pix');
const bcrypt = require('bcryptjs');
const { Pool, Client } = require('pg');
const { Navegador } = require('./helpers/navegador');

const ADMIN = process.env.TEST_ADMIN_URL;
const APP = process.env.TEST_APP_URL || ADMIN;
const pular = ADMIN ? false : 'defina TEST_ADMIN_URL para rodar os testes de banco';
const SENHA = 'senha-forte-de-teste-123';
const UA = 'Mozilla/5.0 (Windows NT 10.0) Chrome/120 Safari/537';
const UA2 = 'Mozilla/5.0 (Macintosh; Intel Mac OS X) Safari/605';
const AMBIENTE = { ...process.env };

let admin; let appPool; let sessao; let L; let motor; let tesouraria; let servidor;
const semAuditoria = async () => {};

async function cliente(saldo = 0) {
  const email = `r${crypto.randomUUID()}@tuxcoin.test`;
  const { rows: [c] } = await admin.query(
    `INSERT INTO clientes (nome, email, senha_hash) VALUES ('Teste Risco', $1, $2) RETURNING id`,
    [email, await bcrypt.hash(SENHA, 4)]);
  const { rows: [k] } = await admin.query(
    `INSERT INTO contas (cliente_id, tipo, nome) VALUES ($1, 'corrente', 'C') RETURNING id`, [c.id]);
  // O limite por operacao vale tambem para o saldo inicial: financia em parcelas.
  for (let resta = saldo; resta > 0; resta -= 500000) {
    await L.moverSaldo({ origemContaId: tesouraria, destinoContaId: Number(k.id), valorCentavos: Math.min(resta, 500000), tipo: 'saldo_inicial' },
      { pool: appPool, interno: true, auditoria: semAuditoria });
  }
  await chaveEmail(admin, c.id, email);
  return { id: c.id, email, conta: Number(k.id) };
}

// Cliente que ja entrou antes: tem dispositivo, faixa de IP e navegador conhecidos.
async function comHistorico(ip = '200.9.23.5', ua = UA) {
  const c = await cliente(1000000);
  const s = await sessao.criarSessao({ clienteId: c.id, ip, userAgent: ua }, appPool);
  return { ...c, cookie: s.cookieDispositivo, sessaoId: s.sessaoId, ip, ua };
}

// Senhas erradas deste IP contra contas que nao sao a de quem entra: sinal de ataque.
const falhasDoIp = (ip, n = 3) => admin.query(
  `INSERT INTO logs_auditoria (cliente_id, acao, detalhes, ip)
   SELECT NULL, 'login_falhou', '{}', $1 FROM generate_series(1, $2)`, [ip, n]);
const deps = (extra = {}) => ({ pool: appPool, auditoria: semAuditoria, ...extra });
const ctxLogin = (c, extra = {}) => ({
  momento: 'login', clienteId: c.id, ip: c.ip, userAgent: c.ua, cookieDispositivo: c.cookie, ...extra });
const nomes = (r) => [...r.motivos].sort();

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
  sessao = require('../src/sessao');
  L = require('../src/ledger');
  motor = require('../src/risco/motor');
  tesouraria = Number((await admin.query(`SELECT id FROM contas WHERE tipo='sistema' AND nome='Tesouraria'`)).rows[0].id);
  const app = require('../server');
  await new Promise((ok) => { servidor = app.listen(0, '127.0.0.1', ok); });
  Navegador.base = `http://127.0.0.1:${servidor.address().port}`;
});
test.afterEach(() => { process.env.RISCO_MODO = AMBIENTE.RISCO_MODO; if (!AMBIENTE.RISCO_MODO) delete process.env.RISCO_MODO; });
test.after(async () => { if (!ADMIN) return; await new Promise((ok) => servidor.close(ok)); await appPool.end(); await admin.end(); });

const eventos = async (id) => (await admin.query(
  'SELECT * FROM eventos_risco WHERE cliente_id=$1 ORDER BY id', [id])).rows;

test('primeiro acesso: sem historico, novidade nao pontua', { skip: pular }, async () => {
  const c = await cliente();
  const r = await motor.avaliar({ momento: 'login', clienteId: c.id, ip: '200.9.23.5', userAgent: UA }, deps());
  assert.equal(r.pontos, 0);
  assert.equal(r.decisao, 'permitir');
});

test('login conhecido (mesmo dispositivo, rede e navegador): zero pontos', { skip: pular }, async () => {
  const c = await comHistorico();
  const r = await motor.avaliar(ctxLogin(c), deps());
  assert.equal(r.pontos, 0);
  assert.deepEqual(r.motivos, []);
});

test('dispositivo novo em rede nova: no login a sombra pede segundo fator (nao nega) e grava o evento', { skip: pular }, async () => {
  const c = await comHistorico();
  const r = await motor.avaliar(ctxLogin(c, { cookieDispositivo: 'cookie-desconhecido', ip: '189.1.2.3' }), deps());
  assert.deepEqual(nomes(r), ['dispositivo_novo', 'ip_faixa_nova']);
  assert.equal(r.pontos, 60);
  assert.equal(r.decisaoSombra, 'stepup', 'sem sinal de ataque, 60 pontos no login nao negam');
  assert.equal(r.decisao, 'permitir', 'observacao nunca bloqueia');
  assert.equal(r.modo, 'observacao');
  const ev = (await eventos(c.id)).at(-1);
  assert.equal(ev.decisao, 'permitir'); assert.equal(ev.decisao_sombra, 'stepup');
  assert.equal(ev.ip_faixa, '189.1.2.0/24'); assert.equal(ev.pontos, 60);
  assert.deepEqual(ev.motivos.map((m) => m.sinal).sort(), ['dispositivo_novo', 'ip_faixa_nova']);
});

const FP1 = 'a'.repeat(64);
const FP2 = 'b'.repeat(64);

test('fingerprint: so aceita 64 hex minusculos no cabecalho', () => {
  const { lerFingerprint } = require('../src/fingerprint');
  const req = (v) => ({ get: (n) => (n === 'X-Fingerprint' ? v : undefined) });
  assert.equal(lerFingerprint(req(FP1)), FP1);
  for (const ruim of [undefined, '', 'abc', FP1.toUpperCase(), FP1 + 'a', `${'a'.repeat(63)}'`, 'x'.repeat(64)]) {
    assert.equal(lerFingerprint(req(ruim)), null);
  }
});

test('fingerprint: igual nao pontua; diferente e ausente pontuam pouco; sem referencia nao compara', { skip: pular }, async () => {
  const c = await cliente(1000000);
  const s = await sessao.criarSessao({ clienteId: c.id, ip: '200.9.23.5', userAgent: UA, fingerprint: FP1 }, appPool);
  const base = { momento: 'login', clienteId: c.id, ip: '200.9.23.5', userAgent: UA, cookieDispositivo: s.cookieDispositivo };

  assert.equal((await motor.avaliar({ ...base, fingerprint: FP1 }, deps())).pontos, 0);
  const dif = await motor.avaliar({ ...base, fingerprint: FP2 }, deps());
  assert.deepEqual(nomes(dif), ['fingerprint_diferente']);
  assert.equal(dif.pontos, 15);
  assert.equal(dif.decisaoSombra, 'permitir', 'sozinho nunca leva a negar nem a pedir codigo');
  const aus = await motor.avaliar({ ...base, fingerprint: null }, deps());
  assert.deepEqual(nomes(aus), ['fingerprint_ausente']);
  assert.equal(aus.pontos, 10);

  // Dispositivo sem impressao gravada (conta antiga): nada a comparar.
  const velho = await comHistorico();
  const r = await motor.avaliar(ctxLogin(velho, { fingerprint: FP2 }), deps());
  assert.equal(r.pontos, 0);
});

test('fingerprint: login completo grava a impressao nova como referencia', { skip: pular }, async () => {
  const c = await cliente(1000000);
  const s1 = await sessao.criarSessao({ clienteId: c.id, ip: '200.9.23.5', userAgent: UA, fingerprint: FP1 }, appPool);
  await sessao.criarSessao({ clienteId: c.id, cookieDispositivo: s1.cookieDispositivo, ip: '200.9.23.5', userAgent: UA, fingerprint: FP2 }, appPool);
  const { rows } = await admin.query('SELECT fingerprint_hash FROM dispositivos WHERE id = $1', [s1.dispositivoId]);
  assert.equal(rows[0].fingerprint_hash, FP2);
  // Login sem impressao nao apaga a referencia.
  await sessao.criarSessao({ clienteId: c.id, cookieDispositivo: s1.cookieDispositivo, ip: '200.9.23.5', userAgent: UA }, appPool);
  const { rows: depois } = await admin.query('SELECT fingerprint_hash FROM dispositivos WHERE id = $1', [s1.dispositivoId]);
  assert.equal(depois[0].fingerprint_hash, FP2);
});

test('fingerprint: o cabecalho chega ao motor pelo login HTTP', { skip: pular }, async () => {
  await admin.query(`DELETE FROM logs_auditoria WHERE acao = 'login_falhou'`);
  const a = await cliente();
  const nav = new Navegador();
  const entrar = (fp) => nav.req('POST', '/api/auth/login', { corpo: { email: a.email, senha: SENHA }, csrf: false, headers: fp ? { 'X-Fingerprint': fp } : {} });
  assert.equal((await entrar(FP1)).status, 200);
  assert.equal((await entrar(FP2)).status, 200);
  const ev = await eventos(a.id);
  assert.deepEqual(ev.at(-1).motivos.map((m) => m.sinal), ['fingerprint_diferente']);
});

test('IP com porta (App Service): auditoria e motor recebem o IP limpo', { skip: pular }, async () => {
  const a = await cliente();
  const nav = new Navegador();
  const r = await nav.req('POST', '/api/auth/login', {
    corpo: { email: a.email, senha: SENHA }, csrf: false, headers: { 'X-Forwarded-For': '200.9.23.5:4444' } });
  assert.equal(r.status, 200);
  const { rows } = await admin.query(`SELECT ip FROM logs_auditoria WHERE cliente_id = $1 AND ip IS NOT NULL ORDER BY id DESC LIMIT 1`, [a.id]);
  assert.equal(rows[0].ip, '200.9.23.5');
});

test('comportamento: so aceita t=<ms>;k=<teclas> bem formado', () => {
  const { lerComportamento } = require('../src/comportamento');
  const req = (v) => ({ get: (n) => (n === 'X-Comportamento' ? v : undefined) });
  assert.deepEqual(lerComportamento(req('t=4200;k=31')), { tempoMs: 4200, teclas: 31 });
  for (const ruim of [undefined, '', 't=1', 't=a;k=1', 't=-5;k=1', 't=1;k=1;x=2', 't=12345678;k=1', 't=1;k=123456', ' t=1;k=1']) {
    assert.equal(lerComportamento(req(ruim)), null);
  }
});

test('comportamento: preenchimento instantaneo pontua 5; digitacao normal e ausencia nao pontuam', { skip: pular }, async () => {
  const rapido = await comHistorico();
  const r = await motor.avaliar(ctxLogin(rapido, { comportamento: { tempoMs: 300, teclas: 0 } }), deps());
  assert.deepEqual(nomes(r), ['preenchimento_instantaneo']);
  assert.equal(r.pontos, 5);
  assert.equal(r.decisaoSombra, 'permitir', 'sozinho nunca pede codigo');
  const lento = await comHistorico();
  assert.equal((await motor.avaliar(ctxLogin(lento, { comportamento: { tempoMs: 6000, teclas: 25 } }), deps())).pontos, 0);
  const sem = await comHistorico();
  assert.equal((await motor.avaliar(ctxLogin(sem, { comportamento: null }), deps())).pontos, 0);
});

test('faixas do login: normal, suspeito, alto e muito alto', () => {
  const { faixaDoLogin } = require('../src/risco/faixas');
  const m = (...nomes) => nomes.map((sinal) => ({ sinal }));
  assert.equal(faixaDoLogin([], 0), 'normal');
  assert.equal(faixaDoLogin(m('dispositivo_novo'), 40), 'suspeito');
  assert.equal(faixaDoLogin(m('preenchimento_instantaneo'), 5), 'suspeito');
  assert.equal(faixaDoLogin(m('falhas_recentes'), 25), 'alto');
  assert.equal(faixaDoLogin(m('viagem_impossivel'), 40), 'alto');
  assert.equal(faixaDoLogin(m('dispositivo_novo', 'ip_faixa_nova'), 60), 'alto', 'aparelho novo em rede nova nao e muito alto');
  assert.equal(faixaDoLogin(m('credential_stuffing'), 30), 'muito_alto');
  assert.equal(faixaDoLogin([{ sinal: 'x', regraDura: true }], 0), 'muito_alto');
});

test('previa (simular) calcula sem gravar evento nem notificar; atinge compara faixas', { skip: pular }, async () => {
  const c = await comHistorico();
  const antes = (await eventos(c.id)).length;
  const r = await motor.avaliar(ctxLogin(c, { cookieDispositivo: 'desconhecido', ip: '189.1.2.3' }), deps({ simular: true }));
  assert.equal(r.pontos, 60);
  assert.deepEqual(nomes(r), ['dispositivo_novo', 'ip_faixa_nova']);
  assert.equal((await eventos(c.id)).length, antes, 'nada gravado');
  const { atinge } = require('../src/risco/faixas');
  assert.ok(atinge('alto', 'alto')); assert.ok(atinge('muito_alto', 'alto'));
  assert.ok(!atinge('suspeito', 'alto')); assert.ok(!atinge('normal', 'alto'));
  assert.ok(!atinge('inexistente', 'alto')); assert.ok(!atinge('alto', 'inexistente'));
});

test('modo imposicao devolve a decisao real', { skip: pular }, async () => {
  process.env.RISCO_MODO = 'imposicao';
  const c = await comHistorico();
  const r = await motor.avaliar(ctxLogin(c, { cookieDispositivo: 'outro', ip: '189.1.2.3' }), deps());
  assert.equal(r.pontos, 60);
  assert.equal(r.decisao, 'stepup', 'aparelho novo em rede nova nao nega no login');
  await falhasDoIp('189.1.2.3');
  const ataque = await motor.avaliar(ctxLogin(c, { cookieDispositivo: 'outro', ip: '189.1.2.3' }), deps());
  assert.ok(ataque.motivos.includes('sucesso_apos_falhas_ip'));
  assert.equal(ataque.decisao, 'negar', 'com sinal de ataque, nega');
  const so = await motor.avaliar(ctxLogin(c, { cookieDispositivo: 'outro' }), deps());
  assert.equal(so.pontos, 40); assert.equal(so.decisao, 'stepup');
});

test('sombra negar notifica o cliente uma vez por janela, sem mostrar pontuacao', { skip: pular }, async () => {
  const c = await comHistorico();
  const notificacoes = require('../src/contratos/notificacoes');
  const forte = ctxLogin(c, { cookieDispositivo: 'x', ip: '189.1.2.3' });
  await falhasDoIp('189.1.2.3');
  await motor.avaliar(forte, deps({ notificar: notificacoes.enviar }));
  await motor.avaliar(forte, deps({ notificar: notificacoes.enviar }));
  const { rows } = await admin.query(`SELECT * FROM notificacoes WHERE cliente_id=$1 AND tipo='atividade_incomum'`, [c.id]);
  assert.equal(rows.length, 1);
  assert.doesNotMatch(`${rows[0].titulo} ${rows[0].corpo}`, /pontos?|\d{2,}|risco|negar/i);
  // Sombra so de step-up nao notifica.
  const d = await comHistorico();
  await motor.avaliar(ctxLogin(d, { cookieDispositivo: 'x' }), deps({ notificar: notificacoes.enviar }));
  assert.equal((await admin.query(`SELECT 1 FROM notificacoes WHERE cliente_id=$1`, [d.id])).rowCount, 0);
});

test('falhas recentes, sucesso apos falhas do IP e credential stuffing', { skip: pular }, async () => {
  const c = await comHistorico();
  const falha = (cid, ip, email) => admin.query(
    `INSERT INTO logs_auditoria (cliente_id, acao, detalhes, ip) VALUES ($1,'login_falhou',$2,$3)`,
    [cid, JSON.stringify({ email }), ip]);
  const ipAtacante = `45.7.${Math.floor(Math.random() * 200) + 1}.9`;
  for (let i = 0; i < 2; i += 1) await falha(c.id, ipAtacante, c.email);
  const r1 = await motor.avaliar(ctxLogin(c, { ip: ipAtacante }), deps());
  assert.ok(r1.motivos.includes('falhas_recentes'));
  assert.ok(!r1.motivos.includes('sucesso_apos_falhas_ip'), 'as proprias senhas erradas nao contam duas vezes');
  assert.deepEqual(nomes(r1), ['falhas_recentes', 'ip_faixa_nova'], 'so 25 das falhas, mais os 20 da rede nova');
  await falha(c.id, ipAtacante, c.email); // 3 erros da propria conta: continua so em falhas_recentes
  assert.ok(!(await motor.avaliar(ctxLogin(c, { ip: ipAtacante }), deps())).motivos.includes('sucesso_apos_falhas_ip'));
  await falha(null, ipAtacante, 'outro1@x.test');
  await falha(null, ipAtacante, 'outro2@x.test');
  assert.ok(!(await motor.avaliar(ctxLogin(c, { ip: ipAtacante }), deps())).motivos.includes('sucesso_apos_falhas_ip'), 'so 2 de outras contas');
  await falha(null, ipAtacante, 'outro3@x.test');
  const r2 = await motor.avaliar(ctxLogin(c, { ip: ipAtacante }), deps());
  assert.ok(r2.motivos.includes('sucesso_apos_falhas_ip'), '3 falhas contra outras contas');
  assert.ok(!r2.motivos.includes('credential_stuffing'), 'so 4 e-mails distintos');
  await falha(null, ipAtacante, 'a@x.test');
  const r3 = await motor.avaliar(ctxLogin(c, { ip: ipAtacante }), deps());
  assert.ok(r3.motivos.includes('credential_stuffing'));
});

test('falhas contra outra conta do mesmo IP contam; as da propria conta nao somam no sinal por IP', { skip: pular }, async () => {
  const a = await comHistorico(); const b = await comHistorico();
  const ip = `45.8.${Math.floor(Math.random() * 200) + 1}.9`;
  for (let i = 0; i < 3; i += 1) {
    await admin.query(`INSERT INTO logs_auditoria (cliente_id, acao, detalhes, ip) VALUES ($1,'login_falhou',$2,$3)`,
      [a.id, JSON.stringify({ email: a.email }), ip]);
  }
  // As 3 falhas sao da conta A. Para B (quem entra agora) sao falhas de OUTRA conta no mesmo IP.
  assert.ok((await motor.avaliar(ctxLogin(b, { ip }), deps())).motivos.includes('sucesso_apos_falhas_ip'));
  assert.ok(!(await motor.avaliar(ctxLogin(a, { ip }), deps())).motivos.includes('sucesso_apos_falhas_ip'));
});

test('viagem impossivel: Sao Paulo e depois Toquio 10 minutos depois', { skip: pular }, async () => {
  const c = await comHistorico();
  await admin.query(
    `INSERT INTO eventos_risco (cliente_id, momento, pontos, decisao, decisao_sombra, modo, geo_pais, geo_lat, geo_lon, criado_em)
     VALUES ($1,'login',0,'permitir','permitir','observacao','BR',-23.5,-46.6, now() - interval '10 minutes')`, [c.id]);
  const longe = await motor.avaliar(ctxLogin(c, { geo: { pais: 'JP', lat: 35.68, lon: 139.69 } }), deps());
  assert.ok(longe.motivos.includes('viagem_impossivel'));
  const d = await comHistorico();
  await admin.query(
    `INSERT INTO eventos_risco (cliente_id, momento, pontos, decisao, decisao_sombra, modo, geo_pais, geo_lat, geo_lon, criado_em)
     VALUES ($1,'login',0,'permitir','permitir','observacao','BR',-23.5,-46.6, now() - interval '10 minutes')`, [d.id]);
  const perto = await motor.avaliar(ctxLogin(d, { geo: { pais: 'BR', lat: -23.55, lon: -46.63 } }), deps());
  assert.ok(!perto.motivos.includes('viagem_impossivel'));
  const gravado = (await eventos(c.id)).at(-1);
  assert.equal(gravado.geo_lat, 35.7, 'localizacao arredondada a 1 casa');
});

test('pais novo: pontua so quando ha historico com pais e nenhum e este', { skip: pular }, async () => {
  const evento = (id, pais, sombra = 'permitir', dias = 2) => admin.query(
    `INSERT INTO eventos_risco (cliente_id, momento, pontos, decisao, decisao_sombra, modo, geo_pais, geo_lat, geo_lon, criado_em)
     VALUES ($1,'login',0,'permitir',$2,'observacao',$3,-23.5,-46.6, now() - make_interval(days => $4))`, [id, sombra, pais, dias]);
  const BR = { pais: 'BR', lat: -23.55, lon: -46.63 };
  const PT = { pais: 'PT', lat: 38.7, lon: -9.1 };

  // Sem nenhum evento com pais: nada a comparar.
  const novo = await comHistorico();
  assert.ok(!(await motor.avaliar(ctxLogin(novo, { geo: PT }), deps())).motivos.includes('pais_novo'));

  // Cada avaliacao grava um evento; por isso cada caso usa uma conta propria.
  const c = await comHistorico();
  await evento(c.id, 'BR');
  const r = await motor.avaliar(ctxLogin(c, { geo: PT }), deps());
  assert.ok(r.motivos.includes('pais_novo'));
  assert.equal(r.pontos, 20);
  assert.equal(r.decisaoSombra, 'permitir', 'sozinho nao pede codigo nem nega');
  const igual = await comHistorico();
  await evento(igual.id, 'BR');
  assert.ok(!(await motor.avaliar(ctxLogin(igual, { geo: BR }), deps())).motivos.includes('pais_novo'));
  // Sem localizacao (base nao carregada): sem sinal.
  const sem = await comHistorico();
  await evento(sem.id, 'BR');
  assert.ok(!(await motor.avaliar(ctxLogin(sem, { geo: null }), deps())).motivos.includes('pais_novo'));

  // Pais visto depois de uma avaliacao que seria negada nao conta como conhecido.
  const d = await comHistorico();
  await evento(d.id, 'BR'); await evento(d.id, 'PT', 'negar');
  assert.ok((await motor.avaliar(ctxLogin(d, { geo: PT }), deps())).motivos.includes('pais_novo'));
  // Pais visto ha mais de 90 dias nao conta.
  const e = await comHistorico();
  await evento(e.id, 'BR'); await evento(e.id, 'PT', 'permitir', 120);
  assert.ok((await motor.avaliar(ctxLogin(e, { geo: PT }), deps())).motivos.includes('pais_novo'));
});

test('acao: destinatario novo pontua, e deixa de pontuar depois de pagar essa conta', { skip: pular }, async () => {
  const a = await comHistorico(); const b = await cliente();
  const ctx = { momento: 'acao', acao: 'transferencia', clienteId: a.id, ip: a.ip, userAgent: a.ua,
    valorCentavos: 1000, destinoContaId: b.conta, origemContaId: a.conta };
  assert.ok((await motor.avaliar(ctx, deps())).motivos.includes('destinatario_novo'));
  await L.moverSaldo({ origemContaId: a.conta, destinoContaId: b.conta, valorCentavos: 1000, tipo: 'transferencia',
    clienteId: a.id, chaveIdempotencia: crypto.randomBytes(12).toString('hex') },
  { pool: appPool, auditoria: semAuditoria, risco: { avaliar: async () => ({ decisao: 'permitir', motivos: [] }) } });
  assert.ok(!(await motor.avaliar(ctx, deps())).motivos.includes('destinatario_novo'));
});

test('acao: sessao em outro navegador e outra rede, e velocidade nao humana', { skip: pular }, async () => {
  const a = await comHistorico(); const b = await cliente();
  const base = { momento: 'acao', acao: 'transferencia', clienteId: a.id, sessaoId: a.sessaoId,
    valorCentavos: 500, destinoContaId: b.conta };
  const igual = await motor.avaliar({ ...base, ip: a.ip, userAgent: a.ua }, deps());
  assert.ok(!igual.motivos.includes('sessao_navegador_mudou') && !igual.motivos.includes('sessao_ip_mudou'));
  const outro = await motor.avaliar({ ...base, ip: '189.5.5.5', userAgent: UA2 }, deps());
  assert.ok(outro.motivos.includes('sessao_navegador_mudou'));
  assert.ok(outro.motivos.includes('sessao_ip_mudou'));
  assert.ok(outro.motivos.includes('velocidade_nao_humana'), 'a sessao acabou de ser criada');
  await admin.query(`UPDATE sessoes SET criada_em = now() - interval '5 minutes' WHERE id=$1`, [a.sessaoId]);
  const calmo = await motor.avaliar({ ...base, ip: a.ip, userAgent: a.ua }, deps());
  assert.ok(!calmo.motivos.includes('velocidade_nao_humana'));
});

test('acao: valor perto do limite so pontua na repeticao', { skip: pular }, async () => {
  const a = await comHistorico(); const b = await cliente();
  const alto = 450000; // 90% do limite por operacao
  const ctx = { momento: 'acao', acao: 'transferencia', clienteId: a.id, ip: a.ip, userAgent: a.ua,
    valorCentavos: alto, destinoContaId: b.conta };
  assert.ok(!(await motor.avaliar(ctx, deps())).motivos.includes('valor_perto_do_limite'));
  await L.moverSaldo({ origemContaId: a.conta, destinoContaId: b.conta, valorCentavos: alto, tipo: 'transferencia',
    clienteId: a.id, chaveIdempotencia: crypto.randomBytes(12).toString('hex') },
  { pool: appPool, auditoria: semAuditoria, risco: { avaliar: async () => ({ decisao: 'permitir', motivos: [] }) } });
  assert.ok((await motor.avaliar(ctx, deps())).motivos.includes('valor_perto_do_limite'));
});

test('regra dura: senha trocada nas ultimas 24 h + valor alto nega, qualquer que seja a soma', { skip: pular }, async () => {
  process.env.RISCO_MODO = 'imposicao';
  const a = await comHistorico(); const b = await cliente();
  await admin.query(`UPDATE sessoes SET criada_em = now() - interval '1 hour' WHERE id=$1`, [a.sessaoId]);
  await admin.query(`INSERT INTO logs_auditoria (cliente_id, acao, detalhes, ip) VALUES ($1,'troca_senha','{}',$2)`, [a.id, a.ip]);
  const base = { momento: 'acao', acao: 'transferencia', clienteId: a.id, sessaoId: a.sessaoId, ip: a.ip,
    userAgent: a.ua, destinoContaId: b.conta };
  const alto = await motor.avaliar({ ...base, valorCentavos: 100000 }, deps());
  assert.equal(alto.decisao, 'negar');
  assert.ok(alto.motivos.includes('credencial_recente_valor_alto'));
  const baixo = await motor.avaliar({ ...base, valorCentavos: 99999 }, deps());
  assert.notEqual(baixo.decisao, 'negar');
});

test('operacao interna e acao nao avaliada nao geram evento', { skip: pular }, async () => {
  const c = await cliente();
  const sem = await motor.avaliar({ momento: 'acao', acao: 'rendimento', clienteId: null }, deps());
  assert.deepEqual(sem.motivos, ['operacao_interna']);
  const outra = await motor.avaliar({ momento: 'acao', acao: 'resgate', clienteId: c.id }, deps());
  assert.deepEqual(outra.motivos, ['acao_nao_avaliada']);
  assert.equal((await eventos(c.id)).length, 0);
});

test('falha do motor: observacao libera; imposicao pede segundo fator', { skip: pular }, async () => {
  const quebrado = { query: async () => { throw new Error('banco fora'); } };
  const c = { momento: 'login', clienteId: 1 };
  const log = console.error; console.error = () => {};
  try {
    const obs = await motor.avaliar(c, { pool: quebrado });
    assert.equal(obs.decisao, 'permitir'); assert.deepEqual(obs.motivos, ['erro_motor']);
    process.env.RISCO_MODO = 'imposicao';
    const imp = await motor.avaliar(c, { pool: quebrado });
    assert.equal(imp.decisao, 'stepup');
  } finally { console.error = log; }
});

test('integracao HTTP: login e transferencia geram eventos; negacao nao vaza pontuacao', { skip: pular }, async () => {
  // Outros testes deixam falhas de login do mesmo IP (127.0.0.1) no banco
  // descartavel; sem limpar, o motor as le (corretamente) como forca bruta.
  await admin.query(`DELETE FROM logs_auditoria WHERE acao = 'login_falhou'`);
  const a = await cliente(500000); const b = await cliente();
  const nav = new Navegador();
  assert.equal((await nav.login(a.email)).status, 200);
  const ev1 = await eventos(a.id);
  assert.equal(ev1.length, 1); assert.equal(ev1[0].momento, 'login'); assert.equal(ev1[0].pontos, 0);

  const k = () => ({ 'Idempotency-Key': crypto.randomBytes(12).toString('hex') });
  const ok = await nav.req('POST', '/api/transacoes/transferir', { corpo: { tipoChave: 'email', chave: b.email, valorCentavos: 1000 }, headers: k() });
  assert.equal(ok.status, 201);
  const ev2 = await eventos(a.id);
  assert.equal(ev2.at(-1).momento, 'acao'); assert.equal(ev2.at(-1).acao, 'transferencia');
  assert.ok(ev2.at(-1).motivos.some((m) => m.sinal === 'destinatario_novo'));

  // Regra dura em imposicao: senha trocada ha pouco + valor alto.
  process.env.RISCO_MODO = 'imposicao';
  await admin.query(`INSERT INTO logs_auditoria (cliente_id, acao, detalhes, ip) VALUES ($1,'troca_senha','{}','1.1.1.1')`, [a.id]);
  const neg = await nav.req('POST', '/api/transacoes/transferir', { corpo: { tipoChave: 'email', chave: b.email, valorCentavos: 200000 }, headers: k() });
  assert.equal(neg.status, 403);
  assert.deepEqual(neg.json, { erro: 'Operacao nao autorizada.' });
});
