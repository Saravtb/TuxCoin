const test = require('node:test');
const assert = require('node:assert');
const { lerOpcoes, mascararEmail } = require('../db/alertasAuditoria');

test('padrao: 15 minutos e 3 falhas', () => {
  assert.deepStrictEqual(lerOpcoes([]), { minutos: 15, min: 3 });
});
test('--minutos e --min sao lidos', () => {
  assert.deepStrictEqual(lerOpcoes(['--minutos', '60', '--min', '5']), { minutos: 60, min: 5 });
});
test('recusa valores invalidos', () => {
  assert.throws(() => lerOpcoes(['--min', '1']));
  assert.throws(() => lerOpcoes(['--minutos', 'abc']));
  assert.throws(() => lerOpcoes(['--minutos']));
});
test('e-mail sai mascarado e nunca inteiro', () => {
  assert.strictEqual(mascararEmail('laura@tuxcoin.test'), 'l***@tuxcoin.test');
  assert.strictEqual(mascararEmail(null), '(desconhecido)');
  assert.ok(!mascararEmail('laura@tuxcoin.test').includes('laura'));
});
