// Rigor do login por faixa: aviso ao dono e atraso, com dependencias falsas.
const test = require('node:test');
const assert = require('node:assert/strict');
const { aplicarRigorDoLogin } = require('../src/risco/rigorLogin');
const CFG = require('../src/risco/config');

function deps({ jaAvisado = false, falhaPool = false } = {}) {
  const chamadas = { avisos: [], esperas: [] };
  return {
    chamadas,
    pool: { query: async () => { if (falhaPool) throw new Error('banco fora'); return { rowCount: jaAvisado ? 1 : 0 }; } },
    notificar: async (id, aviso) => { chamadas.avisos.push([id, aviso.tipo]); return true; },
    dormir: async (ms) => { chamadas.esperas.push(ms); },
  };
}

test('normal e suspeito: sem aviso e sem atraso', async () => {
  for (const motivos of [[], ['dispositivo_novo']]) {
    const d = deps();
    const r = await aplicarRigorDoLogin({ clienteId: 1, motivos, pontos: motivos.length ? 25 : 0 }, d);
    assert.equal(r.rigor, false);
    assert.deepEqual(d.chamadas, { avisos: [], esperas: [] });
  }
});

test('alto avisa e atrasa; muito alto atrasa mais', async () => {
  const a = deps();
  const ra = await aplicarRigorDoLogin({ clienteId: 7, motivos: ['falhas_recentes'], pontos: 40 }, a);
  assert.equal(ra.faixa, 'alto');
  assert.deepEqual(a.chamadas.avisos, [[7, 'atividade_incomum']]);
  assert.deepEqual(a.chamadas.esperas, [CFG.ATRASO_LOGIN_MS.alto]);

  const m = deps();
  const rm = await aplicarRigorDoLogin({ clienteId: 7, motivos: ['credential_stuffing'], pontos: 80 }, m);
  assert.equal(rm.faixa, 'muito_alto');
  assert.deepEqual(m.chamadas.esperas, [CFG.ATRASO_LOGIN_MS.muito_alto]);
  assert.ok(CFG.ATRASO_LOGIN_MS.muito_alto > CFG.ATRASO_LOGIN_MS.alto);
});

test('aviso nao se repete dentro da janela, mas o atraso continua', async () => {
  const d = deps({ jaAvisado: true });
  const r = await aplicarRigorDoLogin({ clienteId: 7, motivos: ['viagem_impossivel'], pontos: 50 }, d);
  assert.equal(r.avisou, false);
  assert.deepEqual(d.chamadas.avisos, []);
  assert.equal(d.chamadas.esperas.length, 1);
});

test('falha ao avisar nao derruba o login e o atraso ainda vale', async () => {
  const d = deps({ falhaPool: true });
  const r = await aplicarRigorDoLogin({ clienteId: 7, motivos: ['falhas_recentes'], pontos: 40 }, d);
  assert.equal(r.rigor, true);
  assert.equal(d.chamadas.esperas.length, 1);
});
