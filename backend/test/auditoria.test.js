const test = require('node:test');
const assert = require('node:assert');
const { sanitizar } = require('../src/sanitizar');

test('redige senha, token, codigo e segredos pelo nome da chave', () => {
  const r = sanitizar({ senha: 'abc', token: 'x', codigoRecuperacao: '123', jwtSecret: 's', sessaoId: 5 });
  assert.strictEqual(r.senha, '[REDIGIDO]');
  assert.strictEqual(r.token, '[REDIGIDO]');
  assert.strictEqual(r.codigoRecuperacao, '[REDIGIDO]');
  assert.strictEqual(r.jwtSecret, '[REDIGIDO]');
  assert.strictEqual(r.sessaoId, 5);
});

test('mascara e-mail', () => {
  assert.strictEqual(sanitizar({ email: 'sara@tuxcoin.test' }).email, 's***@tuxcoin.test');
});

test('limpa JWT e connection string escondidos em texto livre', () => {
  const jwt = 'eyJhbGciOi.eyJzdWIiOjF9.assinatura123';
  const r = sanitizar({ erro: `falhou com ${jwt} e postgresql://u:SenhaSecreta@host/db` });
  assert.ok(!r.erro.includes('eyJhbGciOi'));
  assert.ok(!r.erro.includes('SenhaSecreta'));
});

test('preserva dados normais e trata aninhados', () => {
  const r = sanitizar({ valorCentavos: 1500, destinoId: 2, extra: { password: 'x', ok: true } });
  assert.strictEqual(r.valorCentavos, 1500);
  assert.strictEqual(r.extra.password, '[REDIGIDO]');
  assert.strictEqual(r.extra.ok, true);
});

test('codigo de erro da recusa de mover saldo continua legivel na auditoria', () => {
  // Qualquer chave que contenha "codigo" e redigida (pode ser codigo de MFA).
  // O motivo da recusa usa a chave "motivo", que o filtro deixa passar.
  const r = sanitizar({ motivo: 'SALDO_INSUFICIENTE', tipo: 'guardar', valorCentavos: 100 });
  assert.strictEqual(r.motivo, 'SALDO_INSUFICIENTE');
  assert.strictEqual(sanitizar({ codigo: 'SALDO_INSUFICIENTE' }).codigo, '[REDIGIDO]');
});

test('mascara emails dentro de mensagens de auditoria', () => {
  const resultado = sanitizar({
    mensagem: 'Contato: teste@exemplo.com'
  });

  assert.strictEqual(
    resultado.mensagem,
    'Contato: t***@exemplo.com'
  );
});
