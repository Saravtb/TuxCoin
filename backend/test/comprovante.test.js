const test = require('node:test');
const assert = require('node:assert/strict');
const { dataHoraBrasilia } = require('../src/comprovante');

test('dataHoraBrasilia: mostra no fuso de Brasilia, qualquer que seja o fuso do servidor', () => {
  // 00:57:50 UTC de 16/10 = 21:57:50 de 15/10 em Brasilia (UTC-3).
  assert.equal(dataHoraBrasilia('2026-10-16T00:57:50Z'), '15/10/2026, 21:57:50');
  assert.equal(dataHoraBrasilia(new Date('2026-01-01T02:00:00Z')), '31/12/2025, 23:00:00');
});
