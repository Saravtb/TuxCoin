const test = require('node:test');
const assert = require('node:assert/strict');
const { validarSenhaNova } = require('../src/senha');

test('politica: aceita senha boa', () => {
  assert.equal(validarSenhaNova('cafe-com-leite-2026', { atual: 'x', email: 'ana@x.com' }), null);
  assert.equal(validarSenhaNova('frase com espacos no meio', {}), null);
});
test('politica: recusa curta, longa, igual, com e-mail, sem variedade, espacos nas pontas', () => {
  assert.match(validarSenhaNova('curta123'), /pelo menos/);
  assert.match(validarSenhaNova('a'.repeat(73)), /maximo/);
  assert.match(validarSenhaNova('é'.repeat(37)), /maximo/, 'o teto e em bytes');
  assert.match(validarSenhaNova('mesma-senha-longa', { atual: 'mesma-senha-longa' }), /diferente/);
  assert.match(validarSenhaNova('xxjoaosilva2026xx', { email: 'joaosilva@x.com' }), /e-mail/);
  assert.match(validarSenhaNova('aaaaaaaaaaaaaaaa'), /variedade/);
  assert.match(validarSenhaNova(' senha-com-espaco '), /espaco/);
  assert.match(validarSenhaNova(123456789012), /Informe/);
  assert.match(validarSenhaNova({ a: 1 }), /Informe/);
});
