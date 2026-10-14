// Monta, a partir da requisicao, o que o motor de risco precisa saber.
const { lerCookie, COOKIES } = require('../sessao');
const { lerFingerprint } = require('../fingerprint');
const { lerComportamento } = require('../comportamento');

async function contextoDaRequisicao(req, extra = {}) {
  const { geo } = require('../contratos');
  let local = null;
  try { local = await geo.localizar(req.ip, req); } catch { local = null; }
  return {
    ip: req.ip,
    userAgent: req.get('User-Agent'),
    cookieDispositivo: lerCookie(req, COOKIES.DISPOSITIVO),
    fingerprint: lerFingerprint(req),
    comportamento: lerComportamento(req),
    sessaoId: req.cliente ? req.cliente.sessaoId : undefined,
    geo: local,
    ...extra,
  };
}

module.exports = { contextoDaRequisicao };
