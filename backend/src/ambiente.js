// Decide se o app esta em "modo desenvolvimento". Falha FECHADO: so conta
// como desenvolvimento quem declara NODE_ENV=development (ou test). O App
// Service do Azure nao define NODE_ENV sozinho, entao "nao definido" precisa
// valer como producao, senao atalhos de desenvolvimento (step-up liberado,
// geolocalizacao por cabecalho, cookies sem Secure) ficariam ligados la.
const DEV = new Set(['development', 'test']);

function emDesenvolvimento() {
  return DEV.has(process.env.NODE_ENV);
}

function emProducao() {
  return !emDesenvolvimento();
}

module.exports = { emDesenvolvimento, emProducao };
