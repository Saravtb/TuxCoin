// Decisoes possiveis e modo de operacao do motor (variavel RISCO_MODO).
//   observacao (padrao): calcula e registra, mas a decisao devolvida e sempre
//                        'permitir'; a que teria sido tomada vai em decisaoSombra.
//   imposicao: devolve a decisao real.
const DECISOES = Object.freeze({ PERMITIR: 'permitir', STEPUP: 'stepup', NEGAR: 'negar' });

function modoAtual() {
  return process.env.RISCO_MODO === 'imposicao' ? 'imposicao' : 'observacao';
}

module.exports = { DECISOES, modoAtual };
