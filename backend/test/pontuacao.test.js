const test = require('node:test');
const assert = require('node:assert/strict');
const { pontuar, faixa } = require('../src/risco/pontuacao');
const { distanciaKm, distanciaHoras } = require('../src/risco/geografia');
const CFG = require('../src/risco/config');

test('faixas: 0-29 permite, 30-59 pede segundo fator, 60 ou mais nega', () => {
  assert.equal(faixa(0), 'permitir');
  assert.equal(faixa(29), 'permitir');
  assert.equal(faixa(30), 'stepup');
  assert.equal(faixa(59), 'stepup');
  assert.equal(faixa(60), 'negar');
  assert.equal(faixa(500), 'negar');
});

test('pontuar soma os pesos e lista os motivos', () => {
  const r = pontuar([{ sinal: 'dispositivo_novo', peso: 40 }, { sinal: 'ip_faixa_nova', peso: 20 }]);
  assert.equal(r.pontos, 60);
  assert.equal(r.decisao, 'negar');
  assert.deepEqual(r.motivos.map((m) => m.sinal), ['dispositivo_novo', 'ip_faixa_nova']);
});

test('um sinal fraco sozinho nao decide', () => {
  assert.equal(pontuar([{ sinal: 'horario_fora_padrao', peso: CFG.PESOS.horario_fora_padrao }]).decisao, 'permitir');
});

test('regra dura nega mesmo com soma zero, e nunca rebaixa uma decisao mais forte', () => {
  assert.equal(pontuar([], [{ regra: 'credencial_recente_valor_alto', decisao: 'negar' }]).decisao, 'negar');
  assert.equal(pontuar([{ sinal: 'x', peso: 70 }], [{ regra: 'r', decisao: 'stepup' }]).decisao, 'negar');
  assert.equal(pontuar([], [{ regra: 'r', decisao: 'stepup' }]).decisao, 'stepup');
});

test('peso invalido e ignorado (nao vira NaN)', () => {
  assert.equal(pontuar([{ sinal: 'a', peso: NaN }, { sinal: 'b', peso: 10 }]).pontos, 10);
});

test('todos os pesos definidos somam sozinhos menos que a faixa de negar, salvo os fortes', () => {
  // Dispositivo novo (40) sozinho pede segundo fator, nao nega.
  assert.equal(faixa(CFG.PESOS.dispositivo_novo), 'stepup');
  assert.equal(faixa(CFG.PESOS.sessao_navegador_mudou), 'stepup');
});

test('distancia: Sao Paulo e Rio ~360 km; Sao Paulo e Toquio > 18000 km; mesmo ponto 0', () => {
  const sp = { lat: -23.5, lon: -46.6 };
  const rio = { lat: -22.9, lon: -43.2 };
  const toquio = { lat: 35.7, lon: 139.7 };
  assert.ok(Math.abs(distanciaKm(sp, rio) - 360) < 25);
  assert.ok(distanciaKm(sp, toquio) > 18000);
  assert.equal(distanciaKm(sp, sp), 0);
});

test('distancia entre horas e circular', () => {
  assert.equal(distanciaHoras(23, 1), 2);
  assert.equal(distanciaHoras(10, 10), 0);
  assert.equal(distanciaHoras(0, 12), 12);
});

test('login: 60 pontos sem sinal de ataque viram step-up; com sinal ou regra dura, negar', () => {
  const { decisaoDoLogin } = require('../src/risco/pontuacao');
  const dn = [{ sinal: 'dispositivo_novo' }, { sinal: 'ip_faixa_nova' }];
  assert.equal(decisaoDoLogin('negar', dn), 'stepup');
  assert.equal(decisaoDoLogin('negar', [...dn, { sinal: 'sucesso_apos_falhas_ip' }]), 'negar');
  assert.equal(decisaoDoLogin('negar', [{ sinal: 'viagem_impossivel' }]), 'negar');
  assert.equal(decisaoDoLogin('negar', [{ sinal: 'r', regraDura: true }]), 'negar');
  assert.equal(decisaoDoLogin('stepup', dn), 'stepup');
  assert.equal(decisaoDoLogin('permitir', []), 'permitir');
  assert.equal(decisaoDoLogin('negar', dn, { LOGIN_NEGAR_COM: [] }), 'negar', 'lista vazia desliga');
});
