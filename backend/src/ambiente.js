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

// Cadastro em modo demonstracao: o codigo de verificacao volta na resposta, em
// vez de ir por e-mail (nao existe provedor de e-mail real ainda). Em
// producao so liga com CADASTRO_DEMO=1; sem isso o cadastro fica indisponivel.
function cadastroDemo() {
  return emDesenvolvimento() || process.env.CADASTRO_DEMO === '1';
}

module.exports = { emDesenvolvimento, emProducao, cadastroDemo };
