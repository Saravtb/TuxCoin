const test = require('node:test');
const assert = require('node:assert/strict');

const AMBIENTE = { ...process.env };
test.afterEach(() => { process.env = { ...AMBIENTE }; });

const carregar = (nome) => require(`../src/contratos/${nome}`);

test('risco: padrao permite e informa que o motor nao existe', async () => {
  const r = await carregar('risco').avaliar({ momento: 'login' });
  assert.equal(r.decisao, 'permitir');
  assert.equal(r.modo, 'observacao');
  assert.deepEqual(r.motivos, ['motor_nao_implementado']);
});

test('risco: modo imposicao so liga com valor exato', () => {
  const { modoAtual } = carregar('risco');
  process.env.RISCO_MODO = 'imposicao';
  assert.equal(modoAtual(), 'imposicao');
  process.env.RISCO_MODO = 'IMPOSICAO ';
  assert.equal(modoAtual(), 'observacao');
});

test('stepup: libera fora de producao e falha fechado em producao', () => {
  const { exigirStepUp } = carregar('stepup');
  const mw = exigirStepUp('transferir_alto');
  let passou = false;
  process.env.NODE_ENV = 'development';
  mw({}, {}, () => { passou = true; });
  assert.equal(passou, true);

  process.env.NODE_ENV = 'production';
  let status; let corpo; let chamouNext = false;
  const res = { status(s) { status = s; return this; }, json(c) { corpo = c; } };
  mw({}, res, () => { chamouNext = true; });
  assert.equal(chamouNext, false);
  assert.equal(status, 403);
  assert.equal(corpo.codigo, 'STEPUP_INDISPONIVEL');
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

  // com NODE_ENV ausente: step-up bloqueia e o cabecalho de geo e ignorado
  delete process.env.NODE_ENV;
  let status;
  carregar('stepup').exigirStepUp('x')({}, { status(s) { status = s; return this; }, json() {} }, () => {});
  assert.equal(status, 403);
  assert.equal(await carregar('geo').localizar('1.1.1.1', { headers: { 'x-teste-geo': 'BR,1,1' } }), null);
});
