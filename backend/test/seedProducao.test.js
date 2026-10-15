const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');

const SEED = path.join(__dirname, '..', 'db', 'seed.js');
// Banco inexistente: se o guard falhar, o seed ainda nao consegue tocar em nada.
const baseEnv = { PATH: process.env.PATH, DATABASE_URL: 'postgresql://x:x@127.0.0.1:1/x' };
const rodar = (extra) => spawnSync(process.execPath, [SEED], { env: { ...baseEnv, ...extra }, encoding: 'utf8', timeout: 20000 });

test('seed recusa rodar em producao, inclusive com NODE_ENV nao definido', () => {
  for (const extra of [{}, { NODE_ENV: 'production' }]) {
    const r = rodar(extra);
    assert.equal(r.status, 1, JSON.stringify(extra));
    assert.match(r.stderr, /Seed recusado/);
  }
});

test('seed passa do guard em desenvolvimento e com a liberacao explicita', () => {
  for (const extra of [{ NODE_ENV: 'development' }, { SEED_PERMITIR_PRODUCAO: 'sim' }]) {
    const r = rodar(extra);
    assert.doesNotMatch(r.stderr, /Seed recusado/, JSON.stringify(extra));
  }
});

test('liberacao so vale com o valor exato', () => {
  assert.match(rodar({ SEED_PERMITIR_PRODUCAO: '1' }).stderr, /Seed recusado/);
});
