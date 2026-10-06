// Limites de requisicao das rotas sensiveis (login e transferencia). O
// limite de upload de avatar continua em src/avatar.js.
const rateLimit = require('express-rate-limit');

// No App Service o X-Forwarded-For chega como "ip:porta", entao req.ip
// tambem vem com a porta. Sem tirar, cada conexao nova do mesmo cliente
// viraria uma chave diferente e o limite nunca seria atingido.
function ipDoCliente(req) {
  return String(req.ip || '').replace(/^(\d{1,3}(?:\.\d{1,3}){3}):\d+$/, '$1');
}

// Forca bruta no login: so as tentativas que FALHAM contam, entao quem
// acerta a senha nao e penalizado por usar o app normalmente.
const limitarLogin = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  keyGenerator: ipDoCliente,
  message: { erro: 'Muitas tentativas de login. Tente novamente mais tarde.' },
});

// Por cliente autenticado (precisa vir depois de exigirAutenticacao).
const limitarTransferencias = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => (req.cliente ? String(req.cliente.id) : ipDoCliente(req)),
  message: { erro: 'Muitas transferencias em pouco tempo. Tente novamente mais tarde.' },
});

module.exports = { limitarLogin, limitarTransferencias };
