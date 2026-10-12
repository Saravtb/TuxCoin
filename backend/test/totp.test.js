// TOTP e cifra do segredo, sem banco: vetores da RFC 6238 e propriedades.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const totp = require('../src/mfa/totp');

const SEG = Buffer.from('12345678901234567890'); // segredo de teste da RFC 6238 (SHA-1)

test('RFC 6238: vetores de teste (SHA-1, 8 digitos)', () => {
  const vetores = [
    [59, '94287082'], [1111111109, '07081804'], [1111111111, '14050471'],
    [1234567890, '89005924'], [2000000000, '69279037'], [20000000000, '65353130'],
  ];
  for (const [t, esperado] of vetores) {
    assert.equal(totp.hotp(SEG, Math.floor(t / 30), 8), esperado, `t=${t}`);
  }
});

test('RFC 4226: vetores de teste do HOTP (6 digitos)', () => {
  const esperados = ['755224', '287082', '359152', '969429', '338314', '254676', '287922', '162583', '399871', '520489'];
  esperados.forEach((e, i) => assert.equal(totp.hotp(SEG, i), e, `contador ${i}`));
});

test('base32: ida e volta, sem espacos e sem preenchimento', () => {
  assert.equal(totp.base32Encode(Buffer.from('foobar')), 'MZXW6YTBOI');
  assert.equal(totp.base32Decode('mzxw 6ytb-oi').toString(), 'foobar');
  for (let i = 0; i < 50; i++) {
    const b = crypto.randomBytes(1 + (i % 25));
    assert.deepEqual(totp.base32Decode(totp.base32Encode(b)), b);
  }
  assert.throws(() => totp.base32Decode('1!@#'), /Base32/);
  assert.equal(totp.gerarSegredo().length, 20);
});

test('verificar: janela de um passo, formato e codigos fixos', () => {
  const agora = 1700000000000;
  const passo = totp.passoDe(agora);
  const cod = (p) => totp.hotp(SEG, p);
  assert.equal(totp.verificar(SEG, cod(passo), { agora }), passo);
  assert.equal(totp.verificar(SEG, cod(passo - 1), { agora }), passo - 1, 'um passo atras');
  assert.equal(totp.verificar(SEG, cod(passo + 1), { agora }), passo + 1, 'um passo a frente');
  assert.equal(totp.verificar(SEG, cod(passo - 2), { agora }), null, 'dois passos atras nao vale');
  assert.equal(totp.verificar(SEG, cod(passo + 2), { agora }), null);
  assert.equal(totp.verificar(SEG, `${cod(passo).slice(0, 3)} ${cod(passo).slice(3)}`, { agora }), passo, 'espaco no meio');
  for (const ruim of ['', '12345', '1234567', 'abcdef', null, undefined, 123456, '12345a', '１２３４５６']) {
    assert.equal(totp.verificar(SEG, ruim, { agora }), null, String(ruim));
  }
});

test('verificar: o mesmo codigo nao vale duas vezes (ultimoPasso)', () => {
  const agora = 1700000000000;
  const passo = totp.passoDe(agora);
  const c = totp.hotp(SEG, passo);
  assert.equal(totp.verificar(SEG, c, { agora, ultimoPasso: passo - 1 }), passo);
  assert.equal(totp.verificar(SEG, c, { agora, ultimoPasso: passo }), null, 'mesmo passo ja usado');
  assert.equal(totp.verificar(SEG, c, { agora, ultimoPasso: passo + 1 }), null, 'passo anterior ao ultimo usado');
  // O codigo do passo seguinte ainda vale depois de usar o atual.
  assert.equal(totp.verificar(SEG, totp.hotp(SEG, passo + 1), { agora, ultimoPasso: passo }), passo + 1);
});

test('otpauth: formato que os apps esperam', () => {
  const uri = totp.uriOtpauth({ segredo: SEG, conta: 'ana@tuxcoin.test' });
  const u = new URL(uri);
  assert.equal(u.protocol, 'otpauth:');
  assert.equal(u.host, 'totp');
  assert.equal(decodeURIComponent(u.pathname), '/TuxCoin:ana@tuxcoin.test');
  assert.equal(u.searchParams.get('secret'), totp.base32Encode(SEG));
  assert.equal(u.searchParams.get('issuer'), 'TuxCoin');
  assert.equal(u.searchParams.get('digits'), '6');
  assert.equal(u.searchParams.get('period'), '30');
});

// ---- cifra ----------------------------------------------------------------------------
function comAmbiente(vars, fn) {
  const antes = {};
  for (const k of Object.keys(vars)) { antes[k] = process.env[k]; if (vars[k] === undefined) delete process.env[k]; else process.env[k] = vars[k]; }
  try { return fn(); } finally {
    for (const k of Object.keys(vars)) { if (antes[k] === undefined) delete process.env[k]; else process.env[k] = antes[k]; }
  }
}
const chave = () => crypto.randomBytes(32).toString('base64');
const SEM = { MFA_CHAVE_V1: undefined, MFA_CHAVE_V2: undefined, MFA_CHAVE_ATUAL: undefined };

test('cifra: ida e volta, amarrada ao cliente', () => {
  comAmbiente({ ...SEM, MFA_CHAVE_V1: chave(), NODE_ENV: 'production' }, () => {
    const cifra = require('../src/mfa/cifra');
    assert.equal(cifra.disponivel(), true);
    const seg = totp.gerarSegredo();
    const c = cifra.cifrar(seg, 7);
    assert.match(c, /^v1\.[\w-]+\.[\w-]+\.[\w-]+$/);
    assert.ok(!c.includes(totp.base32Encode(seg)));
    assert.deepEqual(cifra.decifrar(c, 7), seg);
    assert.throws(() => cifra.decifrar(c, 8), 'texto cifrado de outra conta nao abre');
    const adulterado = c.slice(0, -2) + (c.endsWith('AA') ? 'BB' : 'AA');
    assert.throws(() => cifra.decifrar(adulterado, 7), 'adulteracao e detectada');
    assert.notEqual(cifra.cifrar(seg, 7), c, 'IV novo a cada vez');
  });
});

test('cifra: rotacao de chave mantem o que ja foi cifrado', () => {
  const k1 = chave(); const k2 = chave();
  comAmbiente({ ...SEM, MFA_CHAVE_V1: k1, NODE_ENV: 'production' }, () => {
    const cifra = require('../src/mfa/cifra');
    const seg = totp.gerarSegredo();
    const antigo = cifra.cifrar(seg, 3);
    assert.ok(antigo.startsWith('v1.'));
    comAmbiente({ MFA_CHAVE_V2: k2 }, () => {
      assert.equal(cifra.versaoAtual(), 'v2', 'a de maior numero cifra os dados novos');
      assert.ok(cifra.cifrar(seg, 3).startsWith('v2.'));
      assert.deepEqual(cifra.decifrar(antigo, 3), seg, 'a antiga ainda decifra');
      assert.equal(cifra.chavesDeRecuperacao().length, 2);
      comAmbiente({ MFA_CHAVE_ATUAL: 'v1' }, () => assert.equal(cifra.versaoAtual(), 'v1'));
    });
    comAmbiente({ MFA_CHAVE_V1: undefined }, () => {
      assert.throws(() => cifra.decifrar(antigo, 3), /MFA_SEM_CHAVE/, 'sem a chave da versao nao decifra');
    });
  });
});

test('cifra: em producao, sem chave valida, fica indisponivel (falha fechado)', () => {
  comAmbiente({ ...SEM, NODE_ENV: 'production', JWT_SECRET: 'x'.repeat(48) }, () => {
    const cifra = require('../src/mfa/cifra');
    assert.equal(cifra.disponivel(), false, 'nao deriva do JWT_SECRET em producao');
    assert.throws(() => cifra.cifrar(Buffer.from('a'), 1), /MFA_SEM_CHAVE/);
  });
  comAmbiente({ ...SEM, NODE_ENV: undefined, MFA_CHAVE_V1: 'curta' , JWT_SECRET: 'x'.repeat(48) }, () => {
    const cifra = require('../src/mfa/cifra');
    assert.equal(cifra.disponivel(), false, 'chave com tamanho errado e ignorada, e NODE_ENV ausente conta como producao');
  });
  comAmbiente({ ...SEM, NODE_ENV: 'development', JWT_SECRET: 'x'.repeat(48) }, () => {
    const cifra = require('../src/mfa/cifra');
    assert.equal(cifra.disponivel(), true, 'em desenvolvimento deriva uma chave de teste');
  });
});

test('ativoParaLogin: tabela ausente nao tranca o login, outro erro nao e engolido', async () => {
  const { ativoParaLogin } = require('../src/mfa/servico');
  const falso = (code) => ({ query: async () => { const e = new Error('x'); e.code = code; throw e; } });
  const silencio = console.warn; console.warn = () => {};
  try {
    assert.equal(await ativoParaLogin(1, falso('42P01')), false);
  } finally { console.warn = silencio; }
  await assert.rejects(ativoParaLogin(1, falso('42501')), { code: '42501' });
  await assert.rejects(ativoParaLogin(1, falso('57P01')), { code: '57P01' });
  assert.equal(await ativoParaLogin(1, { query: async () => ({ rows: [{ ativo: true }] }) }), true);
  assert.equal(await ativoParaLogin(1, { query: async () => ({ rows: [] }) }), false);
});
