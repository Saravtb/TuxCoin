// Integracao com Azure Blob Storage.
//
// Tres containers, cada um com um dono/RBAC diferente (ver docs/matriz-acesso.md):
//   - comprovantes    : PDFs de comprovante de transferencia
//   - avatars         : fotos de perfil dos clientes
//   - logs-auditoria  : espelho em texto dos logs_auditoria do Postgres
//
// Todos os containers sao PRIVADOS (sem acesso publico anonimo) e a Storage
// Account em si nao tem acesso publico habilitado - so Private Endpoint
// dentro da VNet. O acesso de volta ao navegador (baixar comprovante,
// mostrar avatar) e feito via proxy do proprio backend (ver
// src/routes/media.js), nunca por uma URL publica direta ao Blob.
//
// Autenticacao (WB-18), em ordem de preferencia:
//   1. AZURE_STORAGE_ACCOUNT_URL (ex.: https://conta.blob.core.windows.net):
//      identidade gerenciada do App Service, sem chave nenhuma. As permissoes
//      vem do papel RBAC dado a identidade no Storage. Em producao usa so a
//      identidade gerenciada; em desenvolvimento usa DefaultAzureCredential
//      (aceita "az login"). AZURE_STORAGE_CLIENT_ID e opcional: so e preciso
//      se o App Service tiver mais de uma identidade atribuida ao usuario.
//   2. AZURE_STORAGE_CONNECTION_STRING: chave da conta. Fica para o Azurite
//      local (que nao aceita Entra ID) e para producao ate a troca.
// Passo a passo da troca no Azure: docs/infra/managed-identity-storage.md.
const { BlobServiceClient } = require('@azure/storage-blob');
const { DefaultAzureCredential, ManagedIdentityCredential } = require('@azure/identity');
const { emProducao } = require('./ambiente');

const CONTAINERS = {
  COMPROVANTES: 'comprovantes',
  AVATARS: 'avatars',
  LOGS: 'logs-auditoria',
};

// Decide como falar com o Storage a partir das variaveis de ambiente.
// Devolve { modo, client } com modo 'identidade', 'chave' ou null (sem Blob).
// Exportada para os testes; o app usa o resultado guardado em serviceClient.
function criarServiceClient(env = process.env, { producao = emProducao() } = {}) {
  const url = (env.AZURE_STORAGE_ACCOUNT_URL || '').trim();
  const connectionString = env.AZURE_STORAGE_CONNECTION_STRING;

  if (url) {
    let alvo;
    try { alvo = new URL(url); } catch { alvo = null; }
    // So https: o token da identidade nao pode trafegar em texto puro.
    if (!alvo || alvo.protocol !== 'https:') {
      throw new Error('AZURE_STORAGE_ACCOUNT_URL invalida: use https://<conta>.blob.core.windows.net');
    }
    if (connectionString) {
      console.warn(
        'AVISO: AZURE_STORAGE_ACCOUNT_URL e AZURE_STORAGE_CONNECTION_STRING definidas. Usando a identidade gerenciada; remova a connection string.'
      );
    }
    const clientId = (env.AZURE_STORAGE_CLIENT_ID || '').trim() || undefined;
    const credencial = producao
      ? new ManagedIdentityCredential(clientId ? { clientId } : {})
      : new DefaultAzureCredential(clientId ? { managedIdentityClientId: clientId } : {});
    return { modo: 'identidade', client: new BlobServiceClient(alvo.origin, credencial) };
  }

  if (connectionString) {
    return { modo: 'chave', client: BlobServiceClient.fromConnectionString(connectionString) };
  }

  return { modo: null, client: null };
}

const { modo: modoAutenticacao, client: serviceClient } = criarServiceClient();
if (!serviceClient) {
  console.warn(
    'AVISO: Blob Storage nao configurado (defina AZURE_STORAGE_ACCOUNT_URL ou AZURE_STORAGE_CONNECTION_STRING). As rotas que usam Blob Storage vao falhar ate configurar.'
  );
} else {
  console.log(`Blob Storage: autenticacao por ${modoAutenticacao === 'identidade' ? 'identidade gerenciada' : 'chave da conta'}.`);
}

async function garantirContainers() {
  if (!serviceClient) return;
  for (const nome of Object.values(CONTAINERS)) {
    const container = serviceClient.getContainerClient(nome);
    // Sem "access" = privado (sem acesso publico anonimo, nem ao container
    // nem aos blobs). O SDK so aceita "container" ou "blob" nesse campo
    // para os casos de acesso PUBLICO; omitir e a forma de pedir privado.
    await container.createIfNotExists();
  }
}

function clienteContainer(nomeContainer) {
  if (!serviceClient) {
    throw new Error('Blob Storage nao configurado (AZURE_STORAGE_ACCOUNT_URL ou AZURE_STORAGE_CONNECTION_STRING ausente).');
  }
  return serviceClient.getContainerClient(nomeContainer);
}

// Faz upload de um buffer e devolve o nome do blob salvo (nao a URL publica,
// ja que o container e privado).
async function subirArquivo(nomeContainer, nomeArquivo, buffer, contentType) {
  const container = clienteContainer(nomeContainer);
  const blockBlob = container.getBlockBlobClient(nomeArquivo);
  await blockBlob.uploadData(buffer, {
    blobHTTPHeaders: { blobContentType: contentType },
  });
  return nomeArquivo;
}

// Acrescenta uma linha a um arquivo de log do dia (append-friendly: cada dia
// tem seu proprio blob, ja que o SDK de blob "block blob" nao tem append
// nativo simples sem usar Append Blob; block blob + download+concat seria
// caro, entao usamos Append Blob especificamente para logs).
async function anexarLog(linha) {
  if (!serviceClient) return; // auditoria no Postgres ja cobre o essencial
  const container = clienteContainer(CONTAINERS.LOGS);
  const hoje = new Date().toISOString().slice(0, 10); // YYYY-MM-DD
  const nomeArquivo = `auditoria-${hoje}.log`;
  const appendBlob = container.getAppendBlobClient(nomeArquivo);
  const existe = await appendBlob.exists();
  if (!existe) {
    await appendBlob.create();
  }
  const conteudo = Buffer.from(linha + '\n', 'utf8');
  await appendBlob.appendBlock(conteudo, conteudo.length);
}

// Baixa um blob privado para ser servido pelo proprio backend (proxy),
// nunca por uma URL publica direta - a Storage Account nao tem acesso
// publico habilitado (so Private Endpoint dentro da VNet), entao o
// navegador do cliente nao consegue falar com ela diretamente. Quem baixa
// o blob e o App Service, que enxerga a Storage Account pela VNet
// Integration, e devolve o conteudo pro cliente via stream (ver
// src/routes/media.js). Substituiu a antiga gerarUrlTemporaria (SAS),
// que dependia de a Storage Account estar publicamente alcancavel.
async function baixarArquivo(nomeContainer, nomeArquivo) {
  const container = clienteContainer(nomeContainer);
  const blobClient = container.getBlobClient(nomeArquivo);
  const existe = await blobClient.exists();
  if (!existe) return null;
  const resposta = await blobClient.download();
  return {
    stream: resposta.readableStreamBody,
    contentType: resposta.contentType || 'application/octet-stream',
  };
}

// Diz se um blob existe (true/false). Chamada leve, so metadados.
async function arquivoExiste(nomeContainer, nomeArquivo) {
  const container = clienteContainer(nomeContainer);
  return container.getBlobClient(nomeArquivo).exists();
}

// Apaga um blob. Se ele ja nao existir, nao e erro: devolve false em vez de
// lancar excecao. Usado para remover o avatar antigo (e a miniatura dele)
// quando o cliente troca de foto. deleteSnapshots 'include' remove
// snapshots, se houver. Quem chama decide o que fazer se der erro.
async function apagarArquivo(nomeContainer, nomeArquivo) {
  const container = clienteContainer(nomeContainer);
  const resposta = await container
    .getBlobClient(nomeArquivo)
    .deleteIfExists({ deleteSnapshots: 'include' });
  return resposta.succeeded;
}

// Usado pelo health check (src/routes/health.js): uma chamada leve que so
// da certo se a Storage Account estiver alcancavel e a credencial valer.
async function verificarConexao() {
  await clienteContainer(CONTAINERS.COMPROVANTES).exists();
}

module.exports = {
  CONTAINERS,
  criarServiceClient,
  modoAutenticacao,
  garantirContainers,
  verificarConexao,
  subirArquivo,
  anexarLog,
  baixarArquivo,
  arquivoExiste,
  apagarArquivo,
};
