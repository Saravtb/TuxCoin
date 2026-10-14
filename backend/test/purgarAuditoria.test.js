const test = require('node:test');
const assert = require('node:assert');
const { lerOpcoes } = require('../db/purgarAuditoria');

test('padrao: 90 dias e so simula', () => {
  assert.deepStrictEqual(lerOpcoes([]), { confirmar: false, dias: 90 });
});
test('--confirmar e --dias sao lidos', () => {
  assert.deepStrictEqual(lerOpcoes(['--dias', '180', '--confirmar']), { confirmar: true, dias: 180 });
});
test('recusa prazo menor que 30 dias ou invalido', () => {
  assert.throws(() => lerOpcoes(['--dias', '7']));
  assert.throws(() => lerOpcoes(['--dias', 'abc']));
  assert.throws(() => lerOpcoes(['--dias']));
});
