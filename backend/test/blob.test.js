const test = require('node:test');
const assert = require('node:assert/strict');
const { DefaultAzureCredential, ManagedIdentityCredential } = require('@azure/identity');
const { criarServiceClient } = require('../src/blob');

const CHAVE_AZURITE =
  'DefaultEndpointsProtocol=http;AccountName=devstoreaccount1;' +
  'AccountKey=Eby8vdM02xNOcqFlqUwJPLlmEtlCDXJ1OUzFT50uSRZ6IFsuFq2UVErCz4I6tq/K1SZFPTOtr/KBHBeksoGMGw==;' +
  'BlobEndpoint=http://127.0.0.1:10000/devstoreaccount1;';
const URL_CONTA = 'https://tuxcoinstorage.blob.core.windows.net';

function semAvisos(fn) {
  const original = console.warn;
  const avisos = [];
  console.warn = (m) => avisos.push(m);
  try { return { resultado: fn(), avisos }; } finally { console.warn = original; }
}

test('criarServiceClient: sem variaveis, fica sem Blob', () => {
  assert.deepEqual(criarServiceClient({}), { modo: null, client: null });
});

test('criarServiceClient: so a connection string usa a chave (Azurite local)', () => {
  const { modo, client } = criarServiceClient({ AZURE_STORAGE_CONNECTION_STRING: CHAVE_AZURITE });
  assert.equal(modo, 'chave');
  assert.equal(client.accountName, 'devstoreaccount1');
});

test('criarServiceClient: em producao a URL da conta usa so a identidade gerenciada', () => {
  const { modo, client } = criarServiceClient({ AZURE_STORAGE_ACCOUNT_URL: URL_CONTA }, { producao: true });
  assert.equal(modo, 'identidade');
  assert.ok(client.credential instanceof ManagedIdentityCredential);
  assert.equal(client.accountName, 'tuxcoinstorage');
});

test('criarServiceClient: em desenvolvimento a URL da conta usa DefaultAzureCredential', () => {
  const { client } = criarServiceClient({ AZURE_STORAGE_ACCOUNT_URL: URL_CONTA }, { producao: false });
  assert.ok(client.credential instanceof DefaultAzureCredential);
});

test('criarServiceClient: com as duas variaveis, a identidade vence e avisa', () => {
  const { resultado, avisos } = semAvisos(() => criarServiceClient(
    { AZURE_STORAGE_ACCOUNT_URL: URL_CONTA, AZURE_STORAGE_CONNECTION_STRING: CHAVE_AZURITE },
    { producao: true }
  ));
  assert.equal(resultado.modo, 'identidade');
  assert.ok(resultado.client.credential instanceof ManagedIdentityCredential);
  assert.match(avisos.join(' '), /remova a connection string/);
});

test('criarServiceClient: ignora caminho e query na URL da conta', () => {
  const { client } = criarServiceClient(
    { AZURE_STORAGE_ACCOUNT_URL: `${URL_CONTA}/avatars?sig=x` },
    { producao: true }
  );
  assert.equal(client.url.replace(/\/$/, ''), URL_CONTA);
});

test('criarServiceClient: recusa URL sem https ou invalida', () => {
  for (const url of ['http://tuxcoinstorage.blob.core.windows.net', 'tuxcoinstorage', 'ftp://x']) {
    assert.throws(() => criarServiceClient({ AZURE_STORAGE_ACCOUNT_URL: url }), /AZURE_STORAGE_ACCOUNT_URL invalida/);
  }
});
