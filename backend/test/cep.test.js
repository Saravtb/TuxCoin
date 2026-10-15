const test = require('node:test');
const assert = require('node:assert/strict');
const { consultarCep, CepIndisponivel, limparCache } = require('../src/cep');

const ENDERECO = { logradouro: 'Praça da Sé', bairro: 'Sé', cidade: 'São Paulo', uf: 'SP' };

test.beforeEach(() => limparCache());

test('consultarCep: recusa CEP invalido sem chamar provedor', async () => {
  let chamou = false;
  const provedores = [async () => { chamou = true; return ENDERECO; }];
  for (const v of ['123', '00000000', '../../etc', '01001-000x1', '', undefined]) {
    await assert.rejects(consultarCep(v, { provedores }), TypeError);
  }
  assert.equal(chamou, false);
});

test('consultarCep: aceita mascara e passa so os 8 digitos ao provedor', async () => {
  let recebido;
  const r = await consultarCep('01001-000', { provedores: [async (cep) => { recebido = cep; return ENDERECO; }] });
  assert.equal(recebido, '01001000');
  assert.deepEqual(r, ENDERECO);
});

test('consultarCep: cai no segundo provedor quando o primeiro falha', async () => {
  const r = await consultarCep('01001000', {
    provedores: [async () => { throw new Error('fora do ar'); }, async () => ENDERECO],
  });
  assert.deepEqual(r, ENDERECO);
});

test('consultarCep: CEP inexistente devolve null; todos falhando lanca CepIndisponivel', async () => {
  assert.equal(await consultarCep('99999999', { provedores: [async () => null] }), null);
  const original = console.error;
  console.error = () => {};
  try {
    await assert.rejects(
      consultarCep('88888888', { provedores: [async () => { throw new Error('a'); }, async () => { throw new Error('b'); }] }),
      CepIndisponivel
    );
  } finally {
    console.error = original;
  }
});

test('consultarCep: guarda o resultado em cache', async () => {
  let chamadas = 0;
  const provedores = [async () => { chamadas += 1; return ENDERECO; }];
  await consultarCep('01001000', { provedores });
  await consultarCep('01001000', { provedores });
  assert.equal(chamadas, 1);
});

// Provedores reais com fetch simulado: formatos de resposta do ViaCEP e da BrasilAPI.
function simularFetch(respostas) {
  const chamadas = [];
  const original = global.fetch;
  global.fetch = async (url, opcoes) => {
    chamadas.push({ url, opcoes });
    const r = respostas(url);
    if (r instanceof Error) throw r;
    return { status: r.status, text: async () => (typeof r.corpo === 'string' ? r.corpo : JSON.stringify(r.corpo)) };
  };
  return { chamadas, restaurar: () => { global.fetch = original; } };
}

test('provedores reais: le o ViaCEP, limpa os campos e recusa redirecionamento', async () => {
  const f = simularFetch(() => ({
    status: 200,
    corpo: { cep: '01001-000', logradouro: 'Praça da Sé <script>', bairro: 'Sé', localidade: 'São Paulo', uf: 'SP', ibge: '3550308' },
  }));
  try {
    const r = await consultarCep('01001000');
    assert.deepEqual(r, { logradouro: 'Praça da Sé script', bairro: 'Sé', cidade: 'São Paulo', uf: 'SP' });
    assert.equal(f.chamadas[0].url, 'https://viacep.com.br/ws/01001000/json/');
    assert.equal(f.chamadas[0].opcoes.redirect, 'error');
  } finally { f.restaurar(); }
});

test('provedores reais: ViaCEP {erro:true} vira null; ViaCEP fora do ar cai na BrasilAPI', async () => {
  let f = simularFetch(() => ({ status: 200, corpo: { erro: 'true' } }));
  try { assert.equal(await consultarCep('99999999'), null); } finally { f.restaurar(); }

  f = simularFetch((url) => url.includes('viacep')
    ? new Error('timeout')
    : { status: 200, corpo: { cep: '70040010', state: 'DF', city: 'Brasília', neighborhood: 'Asa Norte', street: 'SBN Quadra 1' } });
  try {
    assert.deepEqual(await consultarCep('70040010'), { logradouro: 'SBN Quadra 1', bairro: 'Asa Norte', cidade: 'Brasília', uf: 'DF' });
    assert.equal(f.chamadas[1].url, 'https://brasilapi.com.br/api/cep/v1/70040010');
  } finally { f.restaurar(); }
});

test('provedores reais: UF fora da lista ou resposta enorme nao sao aceitas', async () => {
  const original = console.error;
  console.error = () => {};
  let f = simularFetch(() => ({ status: 200, corpo: { localidade: 'X', uf: 'ZZ', street: '', city: 'X', state: 'ZZ' } }));
  try { await assert.rejects(consultarCep('12345678'), CepIndisponivel); } finally { f.restaurar(); }
  f = simularFetch(() => ({ status: 200, corpo: 'a'.repeat(10000) }));
  try { await assert.rejects(consultarCep('12345679'), CepIndisponivel); } finally { f.restaurar(); console.error = original; }
});
