// Base de geolocalizacao por IP: integridade, falha fechada e contrato.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const base = require('../src/geo/base');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'geo-'));
const arquivo = path.join(dir, 'base.mmdb');
const conteudo = Buffer.from('conteudo-qualquer-de-teste');
fs.writeFileSync(arquivo, conteudo);
const hashOk = base.sha256(conteudo);

const leitorFalso = (extra = {}) => () => ({
  metadata: { databaseType: 'DBIP-City-Lite', buildEpoch: Math.floor(Date.now() / 1000) - 86400, ...extra },
  get: (ip) => (ip === '200.160.2.3'
    ? { country: { iso_code: 'BR' }, location: { latitude: -23.56, longitude: -46.68 } }
    : ip === '1.1.1.1' ? { country: { iso_code: 'xx' }, location: { latitude: 1, longitude: 1 } }
      : ip === '2.2.2.2' ? { country: { iso_code: 'BR' }, location: { latitude: 999, longitude: 1 } }
        : ip === '3.3.3.3' ? (() => { throw new Error('quebrou'); })() : null),
});

test.afterEach(async () => { await base.iniciar({ caminho: arquivo, hashEsperado: '' }); });

test('sem GEO_DB_SHA256 nao carrega, mesmo com o arquivo la', async () => {
  const e = await base.iniciar({ caminho: arquivo, hashEsperado: undefined, fabrica: leitorFalso() });
  assert.equal(e.carregada, false); assert.equal(e.motivo, 'sem_hash');
  assert.equal(base.consultar('200.160.2.3'), null);
});

test('hash de formato errado ou diferente do arquivo nao carrega', async () => {
  for (const h of ['abc', 'g'.repeat(64), '0'.repeat(64)]) {
    const e = await base.iniciar({ caminho: arquivo, hashEsperado: h, fabrica: leitorFalso() });
    assert.equal(e.carregada, false, h);
  }
  assert.equal((await base.iniciar({ caminho: arquivo, hashEsperado: '0'.repeat(64), fabrica: leitorFalso() })).motivo, 'hash_diferente');
  assert.equal(base.consultar('200.160.2.3'), null);
});

test('arquivo adulterado depois de aprovado deixa de carregar', async () => {
  const copia = path.join(dir, 'copia.mmdb');
  fs.writeFileSync(copia, conteudo);
  assert.equal((await base.iniciar({ caminho: copia, hashEsperado: hashOk, fabrica: leitorFalso() })).carregada, true);
  fs.appendFileSync(copia, 'x');
  const e = await base.iniciar({ caminho: copia, hashEsperado: hashOk, fabrica: leitorFalso() });
  assert.equal(e.carregada, false); assert.equal(e.motivo, 'hash_diferente');
});

test('arquivo inexistente e tipo de base inesperado nao carregam', async () => {
  assert.equal((await base.iniciar({ caminho: path.join(dir, 'nao-existe'), hashEsperado: hashOk })).motivo, 'sem_arquivo');
  const e = await base.iniciar({ caminho: arquivo, hashEsperado: hashOk, fabrica: leitorFalso({ databaseType: 'Outra-Base' }) });
  assert.equal(e.carregada, false); assert.equal(e.motivo, 'arquivo_invalido');
});

test('com hash certo, consulta devolve pais e coordenadas; entrada ruim vira null', async () => {
  const e = await base.iniciar({ caminho: arquivo, hashEsperado: hashOk.toUpperCase(), fabrica: leitorFalso() });
  assert.equal(e.carregada, true);
  assert.deepEqual(base.consultar('200.160.2.3'), { pais: 'BR', lat: -23.56, lon: -46.68 });
  for (const ip of ['nao-e-ip', '', null, undefined, 123, '10.0.0.1', '1.1.1.1', '2.2.2.2', '3.3.3.3']) {
    assert.equal(base.consultar(ip), null, String(ip));
  }
});

test('contrato geo: em producao o cabecalho de teste e ignorado e sem base da null', async () => {
  const antes = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    delete require.cache[require.resolve('../src/contratos/geo')];
    const { localizar } = require('../src/contratos/geo');
    assert.equal(await localizar('200.160.2.3', { headers: { 'x-teste-geo': 'US,40,-74' } }), null);
    await base.iniciar({ caminho: arquivo, hashEsperado: hashOk, fabrica: leitorFalso() });
    const r = await localizar('200.160.2.3', { headers: { 'x-teste-geo': 'US,40,-74' } });
    assert.equal(r.pais, 'BR', 'o cabecalho nao decide a localizacao em producao');
  } finally {
    if (antes === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = antes;
    delete require.cache[require.resolve('../src/contratos/geo')];
  }
});

const real = process.env.GEO_TESTE_MMDB;
test('base real DB-IP: Sao Paulo e Mountain View', { skip: real ? false : 'defina GEO_TESTE_MMDB com um .mmdb real' }, async () => {
  const buf = fs.readFileSync(real);
  const e = await base.iniciar({ caminho: real, hashEsperado: base.sha256(buf) });
  assert.equal(e.carregada, true);
  const sp = base.consultar('200.160.2.3');
  assert.equal(sp.pais, 'BR'); assert.ok(Math.abs(sp.lat - -23.5) < 1);
  assert.equal(base.consultar('8.8.8.8').pais, 'US');
  assert.equal(base.consultar('192.168.0.1'), null);
  assert.ok(base.consultar('2804:14c:1::1'), 'IPv6');
});
