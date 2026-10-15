// Limites de requisicao das rotas sensiveis (login e transferencia). O
// limite de upload de avatar continua em src/avatar.js.
const rateLimit = require('express-rate-limit');
const { emDesenvolvimento } = require('./ambiente');

// Os testes automatizados fazem muitos logins do mesmo IP; so em
// desenvolvimento o teto de falhas pode ser aumentado por LOGIN_MAX_FALHAS.
// Em producao o valor e sempre 10.
const MAX_FALHAS_LOGIN = emDesenvolvimento() && Number(process.env.LOGIN_MAX_FALHAS) > 0
  ? Number(process.env.LOGIN_MAX_FALHAS) : 10;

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
  max: MAX_FALHAS_LOGIN,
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

// Acoes sensiveis que pedem a senha de novo (encerrar dispositivos): so as
// tentativas que falham contam, por cliente autenticado.
const limitarSensiveis = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  keyGenerator: (req) => (req.cliente ? String(req.cliente.id) : ipDoCliente(req)),
  message: { erro: 'Muitas tentativas. Tente novamente mais tarde.' },
});

// Cadastro: 5 pedidos de codigo por IP por hora (criacao de contas em massa e
// envio de e-mails para terceiros). Em desenvolvimento os testes podem subir
// o teto com CADASTRO_MAX_POR_HORA; em producao e sempre 5.
const MAX_CADASTRO = emDesenvolvimento() && Number(process.env.CADASTRO_MAX_POR_HORA) > 0
  ? Number(process.env.CADASTRO_MAX_POR_HORA) : 5;
const limitarCadastro = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: MAX_CADASTRO,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: ipDoCliente,
  message: { erro: 'Muitas tentativas de cadastro. Tente novamente mais tarde.' },
});

// Conclusao do cadastro: cada e-mail ja tem o proprio limite de 5 tentativas
// de codigo; este e o teto por IP para quem tenta varios e-mails.
const limitarConclusao = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: emDesenvolvimento() && Number(process.env.CADASTRO_MAX_POR_HORA) > 0 ? Number(process.env.CADASTRO_MAX_POR_HORA) : 20,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: ipDoCliente,
  message: { erro: 'Muitas tentativas. Tente novamente mais tarde.' },
});

// Esqueci minha senha: pedidos de codigo por IP por hora (e-mails para
// terceiros e sondagem de contas). Mesmo teto e mesma variavel de teste do cadastro.
const limitarRecuperacao = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: MAX_CADASTRO,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: ipDoCliente,
  message: { erro: 'Muitas tentativas. Tente novamente mais tarde.' },
});

// Consulta de chave Pix (resolver destinatario): por cliente, conta toda
// chamada, para frear a tentativa de varrer CPFs e celulares.
const limitarBuscaPix = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => (req.cliente ? String(req.cliente.id) : ipDoCliente(req)),
  message: { erro: 'Muitas consultas de chave. Tente novamente em alguns minutos.' },
});

// Consulta de CEP (publica): por IP, conta toda chamada, para a rota nao
// virar um proxy gratis para os servicos de CEP.
const limitarCep = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: ipDoCliente,
  message: { erro: 'Muitas consultas de CEP. Tente novamente em alguns minutos.' },
});

module.exports = { limitarCep, limitarBuscaPix, limitarLogin, limitarTransferencias, limitarSensiveis, limitarCadastro, limitarConclusao, limitarRecuperacao };
