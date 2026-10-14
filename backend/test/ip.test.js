const test = require('node:test');
const assert = require('node:assert/strict');
const { limparIp, normalizarIp } = require('../src/ip');

test('limparIp: tira a porta e o prefixo IPv4-mapeado, e mantem o que nao e IP', () => {
  assert.equal(limparIp('177.9.8.7:54321'), '177.9.8.7');
  assert.equal(limparIp('177.9.8.7'), '177.9.8.7');
  assert.equal(limparIp('::ffff:177.9.8.7'), '177.9.8.7');
  assert.equal(limparIp('[2804:14d:1::5]:443'), '2804:14d:1::5');
  assert.equal(limparIp('2804:14d:1::5'), '2804:14d:1::5');
  assert.equal(limparIp('::1'), '::1');
  assert.equal(limparIp('lixo:123'), 'lixo:123');
  assert.equal(limparIp(undefined), undefined);
});

test('normalizarIp: req.ip passa a valer o IP limpo', () => {
  const req = {};
  Object.defineProperty(req, 'ip', { get: () => '177.9.8.7:54321', configurable: true });
  normalizarIp(req, {}, () => {});
  assert.equal(req.ip, '177.9.8.7');
});
