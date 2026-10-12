// TOTP (RFC 6238) com HMAC-SHA1, 6 digitos e passo de 30 segundos: o formato
// que Google Authenticator, Microsoft Authenticator, Authy e 1Password aceitam.
// Sem dependencia externa: sao poucas linhas e cada uma e testada com os
// vetores da propria RFC.
const crypto = require('crypto');

const PASSO_S = 30;
const DIGITOS = 6;
const ALFABETO = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function base32Encode(buf) {
  let bits = 0; let valor = 0; let saida = '';
  for (const byte of buf) {
    valor = (valor << 8) | byte; bits += 8;
    while (bits >= 5) { saida += ALFABETO[(valor >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) saida += ALFABETO[(valor << (5 - bits)) & 31];
  return saida;
}

function base32Decode(texto) {
  const limpo = String(texto).toUpperCase().replace(/[\s=-]/g, '');
  let bits = 0; let valor = 0; const saida = [];
  for (const ch of limpo) {
    const i = ALFABETO.indexOf(ch);
    if (i < 0) throw new Error('Base32 invalido.');
    valor = (valor << 5) | i; bits += 5;
    if (bits >= 8) { saida.push((valor >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(saida);
}

// 160 bits, o tamanho recomendado para HMAC-SHA1 (RFC 4226, secao 4).
function gerarSegredo() {
  return crypto.randomBytes(20);
}

function hotp(segredo, contador, digitos = DIGITOS) {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(contador));
  const h = crypto.createHmac('sha1', segredo).update(msg).digest();
  const o = h[h.length - 1] & 15;
  const num = ((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(num % 10 ** digitos).padStart(digitos, '0');
}

function passoDe(agoraMs = Date.now()) {
  return Math.floor(agoraMs / 1000 / PASSO_S);
}

// Confere o codigo na janela de um passo para cada lado (tolera relogio um
// pouco fora). Devolve o passo que bateu, ou null. `ultimoPasso` e o ultimo
// passo ja aceito para esta conta: qualquer passo igual ou anterior e recusado,
// entao o mesmo codigo nao vale duas vezes. Percorre a janela inteira e compara
// em tempo constante, sem sair no primeiro acerto.
function verificar(segredo, codigo, { agora = Date.now(), janela = 1, ultimoPasso = null } = {}) {
  const texto = String(codigo == null ? '' : codigo).replace(/\s/g, '');
  if (!/^\d{6}$/.test(texto)) return null;
  const alvo = Buffer.from(texto);
  const centro = passoDe(agora);
  let achado = null;
  for (let p = centro - janela; p <= centro + janela; p++) {
    const esperado = Buffer.from(hotp(segredo, p));
    const bate = crypto.timingSafeEqual(alvo, esperado);
    if (bate && (ultimoPasso == null || p > ultimoPasso) && (achado == null || p > achado)) achado = p;
  }
  return achado;
}

function uriOtpauth({ segredo, conta, emissor = 'TuxCoin' }) {
  // Dois pontos literais entre emissor e conta, como nos exemplos dos apps.
  const rotulo = `${encodeURIComponent(emissor)}:${encodeURIComponent(conta)}`;
  const params = new URLSearchParams({
    secret: base32Encode(segredo), issuer: emissor, algorithm: 'SHA1', digits: String(DIGITOS), period: String(PASSO_S),
  });
  return `otpauth://totp/${rotulo}?${params}`;
}

module.exports = { PASSO_S, DIGITOS, base32Encode, base32Decode, gerarSegredo, hotp, passoDe, verificar, uriOtpauth };
