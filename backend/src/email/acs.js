// Envio de e-mail pelo Azure Communication Services (Email), sem dependencia
// nova: um POST com assinatura HMAC-SHA256, como descrito na documentacao de
// autenticacao do servico.
//
// Configuracao (App Settings; a conexao vai por referencia do Key Vault):
//   EMAIL_PROVIDER=acs
//   ACS_EMAIL_CONNECTION_STRING  "endpoint=https://<recurso>.communication.azure.com/;accesskey=<chave base64>"
//   ACS_EMAIL_REMETENTE          endereco do dominio gerenciado, ex.: DoNotReply@<guid>.azurecomm.net
//   ACS_EMAIL_API_VERSION        opcional, padrao 2023-03-31
const crypto = require('crypto');

const API_VERSION_PADRAO = '2023-03-31';
const TIMEOUT_MS = 10000;

function lerConexao(texto) {
  const partes = {};
  for (const par of String(texto || '').split(';')) {
    const i = par.indexOf('=');
    if (i > 0) partes[par.slice(0, i).trim().toLowerCase()] = par.slice(i + 1).trim();
  }
  let endpoint;
  try { endpoint = new URL(partes.endpoint); } catch { return null; }
  if (endpoint.protocol !== 'https:' || !partes.accesskey) return null;
  return { host: endpoint.host, origem: endpoint.origin, chave: partes.accesskey };
}

function configurado(env = process.env) {
  return Boolean(lerConexao(env.ACS_EMAIL_CONNECTION_STRING) && /^[^\s@]+@[^\s@]+$/.test(env.ACS_EMAIL_REMETENTE || ''));
}

// Cabecalhos de autenticacao: StringToSign = POST \n caminho+query \n data;host;hash
function assinar({ host, chave }, caminhoEQuery, corpo, agora = new Date()) {
  const data = agora.toUTCString(); // RFC 1123, sempre em ingles
  const hash = crypto.createHash('sha256').update(corpo, 'utf8').digest('base64');
  const aAssinar = `POST\n${caminhoEQuery}\n${data};${host};${hash}`;
  const assinatura = crypto.createHmac('sha256', Buffer.from(chave, 'base64')).update(aAssinar, 'utf8').digest('base64');
  return {
    'x-ms-date': data,
    'x-ms-content-sha256': hash,
    Authorization: `HMAC-SHA256 SignedHeaders=x-ms-date;host;x-ms-content-sha256&Signature=${assinatura}`,
  };
}

function mascarar(email) {
  const [l, d] = String(email).split('@');
  return `${(l || '').slice(0, 1)}***@${d || ''}`;
}

// Envia uma mensagem. Lanca erro (sem o corpo da mensagem nem a chave) se o
// servico recusar, ficar fora do ar ou demorar mais de 10 s.
async function enviar({ para, assunto, texto, html }, { env = process.env, fetchImpl = fetch, agora = () => new Date() } = {}) {
  const conexao = lerConexao(env.ACS_EMAIL_CONNECTION_STRING);
  const remetente = env.ACS_EMAIL_REMETENTE;
  if (!conexao || !remetente) throw new Error('ACS Email nao configurado (ACS_EMAIL_CONNECTION_STRING e ACS_EMAIL_REMETENTE).');
  const caminho = `/emails:send?api-version=${env.ACS_EMAIL_API_VERSION || API_VERSION_PADRAO}`;
  const corpo = JSON.stringify({
    senderAddress: remetente,
    content: { subject: assunto, plainText: texto, ...(html ? { html } : {}) },
    recipients: { to: [{ address: para }] },
    userEngagementTrackingDisabled: true,
  });
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    const res = await fetchImpl(conexao.origem + caminho, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', host: conexao.host, ...assinar(conexao, caminho, corpo, agora()) },
      body: corpo,
      signal: ctl.signal,
    });
    if (res.status !== 202 && res.status !== 200) {
      let codigo = '';
      try { const j = await res.json(); codigo = j && j.error ? `${j.error.code || ''}: ${j.error.message || ''}` : ''; } catch { /* sem corpo */ }
      throw new Error(`ACS Email recusou o envio (HTTP ${res.status}${codigo ? `, ${codigo}` : ''}).`);
    }
    return { enviado: true, simulado: false };
  } catch (err) {
    if (err.name === 'AbortError') throw new Error('ACS Email nao respondeu em 10 s.');
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { enviar, configurado, lerConexao, assinar, mascarar };
