// Protecao do CPF no banco. O CPF nunca fica em claro:
//  - cpf_cifrado: AES-256-GCM, com a versao da chave no texto e o id do cliente
//    como dado associado (o texto de uma conta nao serve em outra);
//  - cpf_hash: HMAC-SHA256 so para garantir um CPF por conta. Como o CPF tem
//    poucas combinacoes, o hash usa chave secreta (sem ela nao da para testar
//    palpites). A chave do hash deriva da MENOR versao (v1), que por isso nunca
//    pode sair do Key Vault: trocar a chave de cifra nao muda o hash;
//  - cpf_final: os 2 ultimos digitos, so para mostrar mascarado.
// Chaves: DADOS_CPF_CHAVE_V1, _V2... (32 bytes em base64; segredo do Key Vault
// dados-cpf-chave-v1). DADOS_CPF_CHAVE_ATUAL escolhe a que cifra dados novos.
// Em producao, sem chave o cadastro fica indisponivel (falha fechado). So em
// desenvolvimento/teste uma chave e derivada do JWT_SECRET.
const crypto = require('crypto');
const { emDesenvolvimento } = require('./ambiente');

function carregarChaves() {
  const chaves = new Map();
  for (const [nome, valor] of Object.entries(process.env)) {
    const m = /^DADOS_CPF_CHAVE_V(\d+)$/.exec(nome);
    if (!m || !valor) continue;
    const buf = Buffer.from(valor, 'base64');
    if (buf.length !== 32) { console.error(`${nome} ignorada: precisa ter 32 bytes em base64.`); continue; }
    chaves.set(Number(m[1]), buf);
  }
  if (!chaves.size && emDesenvolvimento() && process.env.JWT_SECRET) {
    chaves.set(1, crypto.createHmac('sha256', process.env.JWT_SECRET).update('tuxcoin:cpf:dev').digest());
  }
  return chaves;
}

function versaoAtual(chaves) {
  const pedida = Number(String(process.env.DADOS_CPF_CHAVE_ATUAL || '').replace(/^v/i, ''));
  if (pedida && chaves.has(pedida)) return pedida;
  return Math.max(...chaves.keys());
}

function disponivel() {
  const c = carregarChaves();
  return c.size > 0 && c.has(Math.min(...c.keys())) && c.has(versaoAtual(c));
}

const aad = (id) => Buffer.from(`tuxcoin:cpf:${id}`);

function cifrar(cpf, clienteId) {
  const chaves = carregarChaves();
  if (!chaves.size) throw new Error('CPF_SEM_CHAVE');
  const v = versaoAtual(chaves);
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', chaves.get(v), iv);
  c.setAAD(aad(clienteId));
  const ct = Buffer.concat([c.update(cpf, 'utf8'), c.final()]);
  return [`v${v}`, iv.toString('base64url'), c.getAuthTag().toString('base64url'), ct.toString('base64url')].join('.');
}

function decifrar(texto, clienteId) {
  const [v, iv, tag, ct] = String(texto).split('.');
  const chave = carregarChaves().get(Number(String(v).slice(1)));
  if (!chave || !iv || !tag || !ct) throw new Error('CPF_SEM_CHAVE');
  const d = crypto.createDecipheriv('aes-256-gcm', chave, Buffer.from(iv, 'base64url'));
  d.setAAD(aad(clienteId));
  d.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([d.update(Buffer.from(ct, 'base64url')), d.final()]).toString('utf8');
}

function hashar(cpf) {
  const chaves = carregarChaves();
  if (!chaves.size) throw new Error('CPF_SEM_CHAVE');
  const base = chaves.get(Math.min(...chaves.keys()));
  const k = crypto.createHmac('sha256', base).update('tuxcoin:cpf:hash').digest();
  return crypto.createHmac('sha256', k).update(cpf).digest('hex');
}

// Hash das chaves Pix (cpf, email, telefone, aleatoria), com rotulo proprio:
// o hash de uma chave Pix nunca e igual ao cpf_hash, mesmo para o mesmo CPF.
function hasharChavePix(tipo, valor) {
  const chaves = carregarChaves();
  if (!chaves.size) throw new Error('CPF_SEM_CHAVE');
  const base = chaves.get(Math.min(...chaves.keys()));
  const k = crypto.createHmac('sha256', base).update('tuxcoin:pix:hash').digest();
  return crypto.createHmac('sha256', k).update(`${tipo}:${valor}`).digest('hex');
}

module.exports = { disponivel, cifrar, decifrar, hashar, hasharChavePix };
