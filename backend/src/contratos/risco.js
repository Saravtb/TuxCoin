// Contrato do motor de risco (roadmap 4.3).
//
// avaliar(contexto) -> { decisao: 'permitir' | 'stepup' | 'negar', motivos: [], modo }
//
// Esta e a implementacao padrao da Fase 0: permite tudo e registra que
// nenhum sinal foi avaliado. O motor real substitui este arquivo na Fase 2
// sem mudar quem chama. Contexto esperado (campos opcionais):
//   { momento: 'login' | 'acao', acao, clienteId, sessaoId, dispositivoId,
//     ip, valorCentavos, destinatarioNovo }
//
// MODO (variavel RISCO_MODO):
//   observacao (padrao): calcula e registra, mas a decisao devolvida e sempre
//                        'permitir'; a decisao que teria sido tomada vai em
//                        decisaoSombra.
//   imposicao: devolve a decisao real.
const DECISOES = Object.freeze({ PERMITIR: 'permitir', STEPUP: 'stepup', NEGAR: 'negar' });

function modoAtual() {
  return process.env.RISCO_MODO === 'imposicao' ? 'imposicao' : 'observacao';
}

async function avaliar(contexto = {}) {
  void contexto;
  const modo = modoAtual();
  return {
    decisao: DECISOES.PERMITIR,
    decisaoSombra: DECISOES.PERMITIR,
    pontos: 0,
    motivos: ['motor_nao_implementado'],
    modo,
  };
}

module.exports = { avaliar, DECISOES, modoAtual };
