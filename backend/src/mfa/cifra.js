// Cifra do segredo TOTP guardado no banco: AES-256-GCM, com a versao da chave
// junto do texto cifrado e o id do cliente como dado associado, para o texto
// cifrado de uma conta nao servir em outra.
//
// Chaves: variaveis MFA_CHAVE_V1, MFA_CHAVE_V2... (32 bytes em base64), vindas
// do Key Vault (segredo dados-mfa-chave-v1). MFA_CHAVE_ATUAL escolhe qual
// cifra os dados novos; por padrao e a de maior numero. As antigas continuam
// valendo para decifrar, o que permite trocar a chave sem derrubar ninguem.
//
// Em producao, sem chave valida o MFA fica INDISPONIVEL e quem tem MFA ativo
// nao consegue entrar (falha fechado, nunca cai para "so senha"). So em
// desenvolvimento, sem chave, uma chave de teste e derivada do JWT_SECRET.
const crypto = require('crypto');
const { emDesenvolvimento } = require('../ambiente');

function carregarChaves() {
  const chaves = new Map();
  for (const [nome, valor] of Object.entries(process.env)) {
    const m = /^MFA_CHAVE_V(\d+)$/.exec(nome);
    if (!m || !valor) continue;
    const buf = Buffer.from(valor, 'base64');
    if (buf.length !== 32) {
      console.error(`${nome} ignorada: precisa ter 32 bytes em base64.`);
      continue;
    }
    chaves.set(`v${m[1]}`, buf);
  }
  if (!chaves.size && emDesenvolvimento() && process.env.JWT_SECRET) {
    chaves.set('dev', crypto.createHmac('sha256', process.env.JWT_SECRET).update('tuxcoin:mfa:dev').digest());
  }
  return chaves;
}

function versaoAtual(chaves) {
  const pedida = process.env.MFA_CHAVE_ATUAL;
  if (pedida && chaves.has(pedida)) return pedida;
  const ordenadas = [...chaves.keys()].sort((a, b) => parseInt(a.slice(1), 10) - parseInt(b.slice(1), 10));
  return ordenadas[ordenadas.length - 1] || null;
}

function disponivel() {
  const chaves = carregarChaves();
  return chaves.size > 0 && versaoAtual(chaves) !== null;
}

const aad = (clienteId) => Buffer.from(`tuxcoin:mfa:${clienteId}`);

function cifrar(dados, clienteId) {
  const chaves = carregarChaves();
  const versao = versaoAtual(chaves);
  if (!versao) throw new Error('MFA_SEM_CHAVE');
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', chaves.get(versao), iv);
  c.setAAD(aad(clienteId));
  const ct = Buffer.concat([c.update(dados), c.final()]);
  return [versao, iv.toString('base64url'), c.getAuthTag().toString('base64url'), ct.toString('base64url')].join('.');
}

function decifrar(texto, clienteId) {
  const [versao, iv, tag, ct] = String(texto).split('.');
  const chave = carregarChaves().get(versao);
  if (!chave || !iv || !tag || !ct) throw new Error('MFA_SEM_CHAVE');
  const d = crypto.createDecipheriv('aes-256-gcm', chave, Buffer.from(iv, 'base64url'));
  d.setAAD(aad(clienteId));
  d.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([d.update(Buffer.from(ct, 'base64url')), d.final()]);
}

// Chave para o HMAC dos codigos de recuperacao, uma por versao de chave. Ao
// conferir um codigo, tentam-se todas, entao trocar a chave nao invalida os
// codigos ja emitidos.
function chavesDeRecuperacao() {
  return [...carregarChaves().entries()].map(([versao, chave]) => ({
    versao, chave: crypto.createHmac('sha256', chave).update('tuxcoin:mfa:recuperacao').digest(),
  }));
}

module.exports = { disponivel, cifrar, decifrar, chavesDeRecuperacao, versaoAtual: () => versaoAtual(carregarChaves()) };
