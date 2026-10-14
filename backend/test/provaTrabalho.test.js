// Prova de trabalho do login: emissao, verificacao e uso unico, sem banco
// (pool falso). O teste HTTP completo fica em mfa.test.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');

process.env.JWT_SECRET = process.env.JWT_SECRET || crypto.randomBytes(48).toString('hex');
const pt = require('../src/provaTrabalho');
const CFG = require('../src/risco/config');

const IP = '189.1.2.3';
function resolver(d, nonceInicial = 0) {
  for (let n = nonceInicial; ; n += 1) {
    const h = crypto.createHash('sha256').update(`${d.sal}:${n}`).digest();
    if (pt.zerosIniciais(h) >= d.dificuldade) return n;
  }
}
const valor = (d, n) => `${d.sal}.${d.expira}.${d.dificuldade}.${d.assinatura}.${n}`;
function poolFalso() {
  const usados = new Set();
  return { usados, query: async (sql, p) => {
    if (/INSERT INTO provas_usadas/.test(sql)) { if (usados.has(p[0])) return { rowCount: 0 }; usados.add(p[0]); return { rowCount: 1 }; }
    return { rowCount: 0 };
  } };
}

test('zerosIniciais conta bits zero do inicio', () => {
  assert.equal(pt.zerosIniciais(Buffer.from([0x00, 0x00, 0xff])), 16);
  assert.equal(pt.zerosIniciais(Buffer.from([0x00, 0x0f])), 12);
  assert.equal(pt.zerosIniciais(Buffer.from([0x80])), 0);
  assert.equal(pt.zerosIniciais(Buffer.from([0x01])), 7);
});

test('prova valida passa uma vez; a mesma de novo e recusada (uso unico)', async () => {
  const pool = poolFalso();
  const d = pt.emitir(IP, 10);
  const v = valor(d, resolver(d));
  assert.equal(await pt.verificarEConsumir(pool, v, IP, 10), true);
  assert.equal(await pt.verificarEConsumir(pool, v, IP, 10), false);
});

test('recusa: trabalho insuficiente, outro IP, assinatura adulterada, vencida, dificuldade menor que a exigida, lixo', async () => {
  const pool = poolFalso();
  const d = pt.emitir(IP, 12);
  const n = resolver(d);
  // nonce que nao resolve
  let ruim = 0;
  while (pt.zerosIniciais(crypto.createHash('sha256').update(`${d.sal}:${ruim}`).digest()) >= 12) ruim += 1;
  assert.equal(await pt.verificarEConsumir(pool, valor(d, ruim), IP, 12), false);
  assert.equal(await pt.verificarEConsumir(pool, valor(d, n), '200.0.0.9', 12), false, 'preso ao IP');
  assert.equal(await pt.verificarEConsumir(pool, valor({ ...d, assinatura: 'f'.repeat(64) }, n), IP, 12), false);
  assert.equal(await pt.verificarEConsumir(pool, valor(d, n), IP, 12, CFG, (d.expira + 5) * 1000), false, 'vencida');
  assert.equal(await pt.verificarEConsumir(pool, valor(d, n), IP, 14), false, 'abaixo da dificuldade exigida agora');
  for (const lixo of [undefined, null, '', 'abc', 123, `${d.sal}.1.2.3.4`]) {
    assert.equal(await pt.verificarEConsumir(pool, lixo, IP, 8), false);
  }
  assert.equal(pool.usados.size, 0, 'nada foi gasto por prova invalida');
  assert.equal(await pt.verificarEConsumir(pool, valor(d, n), IP, 12), true);
});

test('dificuldade fora de 8..24 e recusada mesmo com assinatura e trabalho certos', async () => {
  const pool = poolFalso();
  const d = pt.emitir(IP, 4);
  assert.equal(await pt.verificarEConsumir(pool, valor(d, resolver(d)), IP, 0), false);
});

test('bitsExigidos: sem abuso 0; falhas do IP pedem a normal; muitas ou stuffing pedem a forte', async () => {
  const com = (r) => ({ query: async () => ({ rows: [r] }) });
  assert.equal(await pt.bitsExigidos(com({ falhas: 2, emails: 2 }), IP), 0);
  assert.equal(await pt.bitsExigidos(com({ falhas: CFG.FALHAS_IP, emails: 1 }), IP), CFG.PROVA_BITS.normal);
  assert.equal(await pt.bitsExigidos(com({ falhas: CFG.PROVA_FALHAS_FORTE, emails: 1 }), IP), CFG.PROVA_BITS.forte);
  assert.equal(await pt.bitsExigidos(com({ falhas: 1, emails: CFG.EMAILS_DISTINTOS_STUFFING }), IP), CFG.PROVA_BITS.forte);
  assert.equal(await pt.bitsExigidos(com({ falhas: 99, emails: 99 }), null), 0, 'sem IP nao exige');
});

test('middleware: observacao passa direto; erro de banco falha fechado com 503', async () => {
  const res = () => { const r = { codigo: null, corpo: null, status(c) { r.codigo = c; return r; }, json(b) { r.corpo = b; return r; } }; return r; };
  const req = { ip: IP, get: () => undefined };
  let seguiu = false;
  await pt.exigirProva({ modo: () => 'observacao', pool: { query: async () => { throw new Error('nao deveria consultar'); } } })(req, res(), () => { seguiu = true; });
  assert.equal(seguiu, true);
  const r = res(); seguiu = false;
  await pt.exigirProva({ modo: () => 'imposicao', pool: { query: async () => { throw new Error('banco fora'); } } })(req, r, () => { seguiu = true; });
  assert.equal(seguiu, false);
  assert.equal(r.codigo, 503);
});
