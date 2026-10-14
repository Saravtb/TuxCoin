// TLS do Postgres: o sslmode da URL vira um `ssl` explicito com verificacao.
const test = require('node:test');
const assert = require('node:assert/strict');
const { configurarSsl } = require('../src/dbSsl');

const sem = { caFile: undefined };

test('sem sslmode ou disable: sem TLS, URL intacta', () => {
  for (const u of ['postgresql://u:p@h/d', 'postgresql://u:p@h/d?sslmode=disable']) {
    const r = configurarSsl(u, sem);
    assert.equal(r.ssl, false); assert.equal(r.connectionString, u);
  }
  assert.equal(configurarSsl(undefined, sem).ssl, false);
});

test('require, verify-ca e verify-full verificam o certificado, sem sslmode na URL', () => {
  for (const modo of ['require', 'verify-ca', 'verify-full']) {
    const r = configurarSsl(`postgresql://u:p@h:5432/d?sslmode=${modo}`, sem);
    assert.equal(r.ssl.rejectUnauthorized, true, modo);
    assert.equal(r.connectionString, 'postgresql://u:p@h:5432/d', modo);
  }
});

test('preserva senha com caracteres especiais e outros parametros', () => {
  const senha = 'p%40ss%3Aw%2Ford%26x%3D1';
  assert.equal(configurarSsl(`postgresql://adm:${senha}@h/d?sslmode=require&application_name=x`, sem).connectionString,
    `postgresql://adm:${senha}@h/d?application_name=x`);
  assert.equal(configurarSsl(`postgresql://adm:${senha}@h/d?application_name=x&sslmode=require`, sem).connectionString,
    `postgresql://adm:${senha}@h/d?application_name=x`);
});

test('no-verify e escolha explicita; CA opcional entra no ssl', () => {
  assert.equal(configurarSsl('postgresql://u:p@h/d?sslmode=no-verify', sem).ssl.rejectUnauthorized, false);
  const r = configurarSsl('postgresql://u:p@h/d?sslmode=require', { caFile: '/x.pem', ler: () => 'PEM-DE-TESTE' });
  assert.equal(r.ssl.rejectUnauthorized, true);
  assert.equal(r.ssl.ca, 'PEM-DE-TESTE');
});

test('o pg respeita o ssl explicito (nao e sobrescrito pela URL)', () => {
  const { Client } = require('pg');
  const c = new Client(configurarSsl('postgresql://u:p@h/d?sslmode=require', sem));
  assert.equal(c.connectionParameters.ssl.rejectUnauthorized, true);
  const n = new Client(configurarSsl('postgresql://u:p@h/d?sslmode=no-verify', sem));
  assert.equal(n.connectionParameters.ssl.rejectUnauthorized, false);
});
