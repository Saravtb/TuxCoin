// Contrato do motor de risco (roadmap 4.3).
//
// avaliar(contexto) -> { decisao: 'permitir' | 'stepup' | 'negar', decisaoSombra,
//                        pontos, motivos: [nomes dos sinais], modo }
//
// A implementacao esta em src/risco/. Quem chama so conhece este contrato.
// Contexto (campos opcionais):
//   { momento: 'login' | 'acao', acao, clienteId, sessaoId, ip, userAgent,
//     cookieDispositivo, geo, valorCentavos, destinoContaId }
// Use contextoDaRequisicao(req) (src/risco/contexto.js) para montar o que vem
// da requisicao.
//
// MODO (variavel RISCO_MODO): observacao (padrao) ou imposicao. Ver
// src/risco/modo.js.
const { DECISOES, modoAtual } = require('../risco/modo');
const { avaliar } = require('../risco/motor');

module.exports = { avaliar, DECISOES, modoAtual };
