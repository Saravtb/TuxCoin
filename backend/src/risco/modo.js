// Decisoes possiveis e modo de operacao do motor.
//   observacao (padrao): calcula e registra, mas a decisao devolvida e sempre
//                        'permitir'; a que teria sido tomada vai em decisaoSombra.
//   imposicao: devolve a decisao real.
//
// O modo vem de RISCO_MODO e pode ser sobreposto por momento:
//   RISCO_MODO_LOGIN  (so o login)
//   RISCO_MODO_ACAO   (so as acoes, como a transferencia)
// Cada uma, quando definida, vale no lugar de RISCO_MODO para o seu momento.
// So o valor exato 'imposicao' liga; qualquer outro vale observacao.
const DECISOES = Object.freeze({ PERMITIR: 'permitir', STEPUP: 'stepup', NEGAR: 'negar' });

const POR_MOMENTO = Object.freeze({ login: 'RISCO_MODO_LOGIN', acao: 'RISCO_MODO_ACAO' });

function modoAtual(momento) {
  const especifica = POR_MOMENTO[momento];
  const valor = especifica && process.env[especifica] !== undefined && process.env[especifica] !== ''
    ? process.env[especifica]
    : process.env.RISCO_MODO;
  return valor === 'imposicao' ? 'imposicao' : 'observacao';
}

module.exports = { DECISOES, modoAtual };
