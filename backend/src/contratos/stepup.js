// Contrato do step-up (roadmap 4.3): token curto preso a sessao e a acao,
// exigido em acoes sensiveis.
//
// exigirStepUp(acao) devolve um middleware Express. A implementacao padrao
// da Fase 0 NAO tem como validar o segundo fator, entao falha fechado:
//   - em desenvolvimento (NODE_ENV=development ou test): libera, para
//     permitir desenvolver as rotas antes do MFA existir;
//   - caso contrario (inclusive NODE_ENV ausente): responde 403 STEPUP_INDISPONIVEL.
// Assim, ligar uma rota sensivel a este middleware antes do MFA estar pronto
// nunca abre uma brecha em producao.
const { emDesenvolvimento } = require('../ambiente');
function exigirStepUp(acao) {
  if (!acao || typeof acao !== 'string') {
    throw new Error('exigirStepUp precisa do nome da acao');
  }
  return function stepUp(req, res, next) {
    if (emDesenvolvimento()) return next();
    return res.status(403).json({ erro: 'Confirmacao adicional indisponivel.', codigo: 'STEPUP_INDISPONIVEL', acao });
  };
}

module.exports = { exigirStepUp };
