const test = require('node:test');
const assert = require('node:assert/strict');
const { configCliente, explicarErro } = require('../db/migrar');

function comUrl(valor, fn) {
  const antes = { a: process.env.DATABASE_ADMIN_URL, d: process.env.DATABASE_URL };
  process.env.DATABASE_ADMIN_URL = valor;
  try { fn(); } finally {
    if (antes.a === undefined) delete process.env.DATABASE_ADMIN_URL; else process.env.DATABASE_ADMIN_URL = antes.a;
    if (antes.d === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = antes.d;
  }
}

test('URL que nao e Postgres e recusada sem vazar o conteudo', () => {
  comUrl('base', () => {
    assert.throws(() => configCliente(), (e) => /nao parece uma conexao Postgres/.test(e.message) && !/base$/.test(e.message));
  });
  comUrl('senha-secreta-123', () => {
    assert.throws(() => configCliente(), (e) => !e.message.includes('senha-secreta-123'));
  });
});

test('URL postgresql valida passa', () => {
  comUrl('postgresql://u:p@localhost:5432/db?sslmode=disable', () => {
    assert.doesNotThrow(() => configCliente());
  });
});

test('explicarErro traduz permissao, DNS, rede, senha e banco', () => {
  assert.match(explicarErro({ code: '42501', message: 'permission denied for schema public' }), /DATABASE_ADMIN_URL/);
  assert.match(explicarErro(new Error('permission denied for table x')), /administrador/);
  assert.match(explicarErro({ code: 'ENOTFOUND', message: 'getaddrinfo ENOTFOUND base' }), /DNS/);
  assert.match(explicarErro({ code: 'ECONNREFUSED', message: 'x' }), /conectar/);
  assert.match(explicarErro({ code: '28P01', message: 'x' }), /senha/);
  assert.match(explicarErro({ code: '3D000', message: 'x' }), /nao existe/);
  assert.equal(explicarErro(new Error('Falha em 013.sql: boom')), 'Falha em 013.sql: boom');
});
