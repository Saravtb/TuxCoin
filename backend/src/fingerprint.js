// Impressao digital do navegador (roadmap 4.3). O front calcula um SHA-256 de
// atributos estaveis e envia no cabecalho X-Fingerprint durante o login. O
// servidor so aceita o formato esperado e trata o valor como SINAL fraco:
// e facil de forjar e muda com atualizacao, entao nunca identifica ninguem.
const FORMATO = /^[0-9a-f]{64}$/;

function lerFingerprint(req) {
  const v = req.get('X-Fingerprint');
  return typeof v === 'string' && FORMATO.test(v) ? v : null;
}

module.exports = { lerFingerprint };
