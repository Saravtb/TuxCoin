// Cliente do ACS Email: assinatura, corpo, erros e escolha do provedor, sem rede.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const acs = require('../src/email/acs');

const CHAVE = crypto.randomBytes(32).toString('base64');
const ENV = {
  ACS_EMAIL_CONNECTION_STRING: `endpoint=https://meu-recurso.communication.azure.com/;accesskey=${CHAVE}`,
  ACS_EMAIL_REMETENTE: 'DoNotReply@abc123.azurecomm.net',
};
const AGORA = new Date(Date.UTC(2026, 9, 14, 14, 5, 9)); // Wed, 14 Oct 2026 14:05:09 GMT

function fetchFalso(status = 202, corpo = {}) {
  const chamadas = [];
  const f = async (url, opcoes) => { chamadas.push({ url, ...opcoes }); return { status, json: async () => corpo }; };
  f.chamadas = chamadas;
  return f;
}

test('lerConexao: aceita o formato do Portal e recusa o resto', () => {
  const c = acs.lerConexao(ENV.ACS_EMAIL_CONNECTION_STRING);
  assert.equal(c.host, 'meu-recurso.communication.azure.com');
  assert.equal(c.origem, 'https://meu-recurso.communication.azure.com');
  assert.equal(c.chave, CHAVE);
  for (const ruim of [undefined, '', 'lixo', 'endpoint=http://x.com/;accesskey=abc', `endpoint=https://x.com/;`, 'accesskey=abc']) {
    assert.equal(acs.lerConexao(ruim), null, String(ruim));
  }
});

test('configurado exige conexao valida e remetente com formato de e-mail', () => {
  assert.equal(acs.configurado(ENV), true);
  assert.equal(acs.configurado({ ...ENV, ACS_EMAIL_REMETENTE: '' }), false);
  assert.equal(acs.configurado({ ...ENV, ACS_EMAIL_REMETENTE: 'sem-arroba' }), false);
  assert.equal(acs.configurado({ ACS_EMAIL_REMETENTE: ENV.ACS_EMAIL_REMETENTE }), false);
});

test('assinatura: StringToSign = POST, caminho e query, data;host;hash (conferida de forma independente)', () => {
  const corpo = '{"a":1}';
  const h = acs.assinar({ host: 'meu-recurso.communication.azure.com', chave: CHAVE }, '/emails:send?api-version=2023-03-31', corpo, AGORA);
  assert.equal(h['x-ms-date'], 'Wed, 14 Oct 2026 14:05:09 GMT');
  const hash = crypto.createHash('sha256').update(corpo).digest('base64');
  assert.equal(h['x-ms-content-sha256'], hash);
  const esperada = crypto.createHmac('sha256', Buffer.from(CHAVE, 'base64'))
    .update(`POST\n/emails:send?api-version=2023-03-31\nWed, 14 Oct 2026 14:05:09 GMT;meu-recurso.communication.azure.com;${hash}`).digest('base64');
  assert.equal(h.Authorization, `HMAC-SHA256 SignedHeaders=x-ms-date;host;x-ms-content-sha256&Signature=${esperada}`);
});

test('enviar: URL, cabecalhos, corpo e sem rastreamento de abertura', async () => {
  const f = fetchFalso();
  const r = await acs.enviar({ para: 'ana@exemplo.com', assunto: 'Oi', texto: 'texto', html: '<p>oi</p>' }, { env: ENV, fetchImpl: f, agora: () => AGORA });
  assert.deepEqual(r, { enviado: true, simulado: false });
  const c = f.chamadas[0];
  assert.equal(c.url, 'https://meu-recurso.communication.azure.com/emails:send?api-version=2023-03-31');
  assert.equal(c.method, 'POST');
  assert.equal(c.headers.host, 'meu-recurso.communication.azure.com');
  assert.match(c.headers.Authorization, /^HMAC-SHA256 SignedHeaders=x-ms-date;host;x-ms-content-sha256&Signature=/);
  const corpo = JSON.parse(c.body);
  assert.equal(corpo.senderAddress, ENV.ACS_EMAIL_REMETENTE);
  assert.deepEqual(corpo.recipients, { to: [{ address: 'ana@exemplo.com' }] });
  assert.deepEqual(corpo.content, { subject: 'Oi', plainText: 'texto', html: '<p>oi</p>' });
  assert.equal(corpo.userEngagementTrackingDisabled, true);
  assert.ok(!JSON.stringify(c).includes(CHAVE), 'a chave nunca vai na requisicao');
});

test('enviar: versao da API configuravel; erro do servico vira excecao sem vazar a chave', async () => {
  const f = fetchFalso(202);
  await acs.enviar({ para: 'a@b.co', assunto: 'x', texto: 'y' }, { env: { ...ENV, ACS_EMAIL_API_VERSION: '2025-09-01' }, fetchImpl: f });
  assert.match(f.chamadas[0].url, /api-version=2025-09-01$/);
  const ruim = fetchFalso(401, { error: { code: 'Unauthorized', message: 'assinatura invalida' } });
  await assert.rejects(acs.enviar({ para: 'a@b.co', assunto: 'x', texto: 'y' }, { env: ENV, fetchImpl: ruim }),
    (e) => /HTTP 401/.test(e.message) && /Unauthorized/.test(e.message) && !e.message.includes(CHAVE));
  await assert.rejects(acs.enviar({ para: 'a@b.co', assunto: 'x', texto: 'y' }, { env: {}, fetchImpl: f }), /nao configurado/);
});

test('mascarar nunca mostra o e-mail inteiro', () => {
  assert.equal(acs.mascarar('maria@exemplo.com'), 'm***@exemplo.com');
});

test('provedor: acs so vale configurado; mensagem leva o codigo no texto e no html, nunca no assunto', () => {
  const provedor = require('../src/contratos/emailProvider');
  const antes = { ...process.env };
  try {
    process.env.EMAIL_PROVIDER = 'acs';
    delete process.env.ACS_EMAIL_CONNECTION_STRING; delete process.env.ACS_EMAIL_REMETENTE;
    assert.equal(provedor.disponivel(), false, 'acs sem configuracao fecha o fluxo');
    Object.assign(process.env, ENV);
    assert.equal(provedor.disponivel(), true);
  } finally {
    for (const k of ['EMAIL_PROVIDER', 'ACS_EMAIL_CONNECTION_STRING', 'ACS_EMAIL_REMETENTE']) {
      if (antes[k] === undefined) delete process.env[k]; else process.env[k] = antes[k];
    }
  }
  const c = provedor.montarMensagem('123456', { finalidade: 'cadastro', validadeMin: 10 });
  const r = provedor.montarMensagem('654321', { finalidade: 'redefinicao', validadeMin: 15 });
  assert.match(c.texto, /123456/); assert.match(c.html, /123456/); assert.doesNotMatch(c.assunto, /\d{6}/);
  assert.match(r.texto, /654321/); assert.match(r.texto, /15 minutos/); assert.match(r.assunto, /redefinir/);
  assert.doesNotMatch(c.texto + r.texto, /—/, 'sem travessao');
});
