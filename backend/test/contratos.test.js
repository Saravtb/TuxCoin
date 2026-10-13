const test = require('node:test');
const assert = require('node:assert/strict');

const AMBIENTE = { ...process.env };
test.afterEach(() => { process.env = { ...AMBIENTE }; });

const carregar = (nome) => require(`../src/contratos/${nome}`);

test('risco: sem cliente identificado, permite e nao avalia', async () => {
  const r = await carregar('risco').avaliar({ momento: 'login' });
  assert.equal(r.decisao, 'permitir');
  assert.equal(r.modo, 'observacao');
  assert.deepEqual(r.motivos, ['sem_cliente']);
});

test('risco: modo imposicao so liga com valor exato', () => {
  const { modoAtual } = carregar('risco');
  process.env.RISCO_MODO = 'imposicao';
  assert.equal(modoAtual(), 'imposicao');
  process.env.RISCO_MODO = 'IMPOSICAO ';
  assert.equal(modoAtual(), 'observacao');
});

test('stepup: sem sessao identificada fecha sempre, em qualquer ambiente', async () => {
  const { exigirStepUp } = carregar('stepup');
  const mw = exigirStepUp('transferir_alto');
  for (const env of ['development', 'production', undefined]) {
    if (env === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = env;
    let status; let corpo; let chamouNext = false;
    const res = { status(s) { status = s; return this; }, json(c) { corpo = c; } };
    await mw({}, res, () => { chamouNext = true; });
    assert.equal(chamouNext, false, String(env));
    assert.equal(status, 403);
    assert.equal(corpo.codigo, 'STEPUP_INDISPONIVEL');
  }
});

test('stepup: exige o nome da acao', () => {
  assert.throws(() => carregar('stepup').exigirStepUp(), /nome da acao/);
});

test('geo: le cabecalho de teste fora de producao e ignora em producao', async () => {
  const { localizar } = carregar('geo');
  const req = { headers: { 'x-teste-geo': 'BR,-23.55,-46.63' } };
  process.env.NODE_ENV = 'development';
  assert.deepEqual(await localizar('1.2.3.4', req), { pais: 'BR', lat: -23.55, lon: -46.63 });
  process.env.NODE_ENV = 'production';
  assert.equal(await localizar('1.2.3.4', req), null);
});

test('geo: rejeita valores invalidos', async () => {
  const { localizar } = carregar('geo');
  process.env.NODE_ENV = 'development';
  for (const h of ['BRA,1,2', 'BR,,1', 'BR,200,0', 'BR,abc,1', 'br,1,1', 'BR,1']) {
    assert.equal(await localizar('1.1.1.1', { headers: { 'x-teste-geo': h } }), null, h);
  }
});

test('email: simulado guarda a mensagem; producao exige opt-in', async () => {
  const { enviarCodigo, ultimaMensagemPara } = carregar('emailProvider');
  process.env.NODE_ENV = 'development';
  await enviarCodigo('a@tuxcoin.test', '123456');
  assert.equal(ultimaMensagemPara('a@tuxcoin.test').codigo, '123456');

  process.env.NODE_ENV = 'production';
  delete process.env.EMAIL_PROVIDER;
  await assert.rejects(enviarCodigo('a@tuxcoin.test', '111111'), /nao configurado/);
});

test('notificacoes: valida os argumentos antes de tocar no banco', async () => {
  const { enviar } = carregar('notificacoes');
  await assert.rejects(enviar('1', { tipo: 'x', titulo: 'y' }), /obrigatorios/);
  await assert.rejects(enviar(1, { tipo: 'x' }), /obrigatorios/);
});

test('ambiente: sem NODE_ENV conta como producao (falha fechado)', async () => {
  const { emDesenvolvimento, emProducao } = require('../src/ambiente');
  delete process.env.NODE_ENV;
  assert.equal(emDesenvolvimento(), false);
  assert.equal(emProducao(), true);
  for (const v of ['development', 'test']) { process.env.NODE_ENV = v; assert.equal(emDesenvolvimento(), true, v); }
  process.env.NODE_ENV = 'Development'; assert.equal(emDesenvolvimento(), false);

  // com NODE_ENV ausente: o cabecalho de geo e ignorado
  delete process.env.NODE_ENV;
  assert.equal(await carregar('geo').localizar('1.1.1.1', { headers: { 'x-teste-geo': 'BR,1,1' } }), null);
});

test('risco: modo por momento sobrepoe RISCO_MODO so para o seu momento', () => {
  const { modoAtual } = carregar('risco');
  const antes = { m: process.env.RISCO_MODO, l: process.env.RISCO_MODO_LOGIN, a: process.env.RISCO_MODO_ACAO };
  try {
    delete process.env.RISCO_MODO; delete process.env.RISCO_MODO_LOGIN; delete process.env.RISCO_MODO_ACAO;
    assert.equal(modoAtual('login'), 'observacao');
    assert.equal(modoAtual('acao'), 'observacao');
    // So as acoes em imposicao: o login continua em observacao.
    process.env.RISCO_MODO_ACAO = 'imposicao';
    assert.equal(modoAtual('acao'), 'imposicao');
    assert.equal(modoAtual('login'), 'observacao');
    // RISCO_MODO vale para tudo, e a variavel do momento ganha dele.
    delete process.env.RISCO_MODO_ACAO;
    process.env.RISCO_MODO = 'imposicao';
    assert.equal(modoAtual('login'), 'imposicao');
    process.env.RISCO_MODO_LOGIN = 'observacao';
    assert.equal(modoAtual('login'), 'observacao');
    assert.equal(modoAtual('acao'), 'imposicao');
    // Valor torto nunca liga.
    process.env.RISCO_MODO_ACAO = 'IMPOSICAO ';
    assert.equal(modoAtual('acao'), 'observacao');
  } finally {
    for (const [k, v] of [['RISCO_MODO', antes.m], ['RISCO_MODO_LOGIN', antes.l], ['RISCO_MODO_ACAO', antes.a]]) {
      if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
  }
});
