// Contrato do step-up (roadmap 4.3): token curto preso a sessao e a acao,
// exigido em acoes sensiveis. A implementacao esta em src/mfa/stepup.js.
//
// exigirStepUp(acao, { semMfa }) devolve um middleware Express (depois de
// exigirAutenticacao). O token vem no cabecalho X-StepUp-Token e e obtido em
// POST /api/auth/mfa/stepup com o codigo do app (ou de recuperacao).
//
//   - Conta COM MFA ativo: sem token valido, 403 STEPUP_REQUERIDO (o front
//     pede o codigo e repete a chamada); token invalido, vencido, usado ou de
//     outra sessao/acao, 403 STEPUP_INVALIDO. O token vale uma vez so.
//   - Conta SEM MFA ativo:
//       semMfa: 'bloquear' (padrao) -> 403 MFA_NECESSARIO: a acao so existe
//         para quem tem o segundo fator. Em desenvolvimento (NODE_ENV
//         development ou test) libera, para dev e testes sem MFA.
//       semMfa: 'senha' -> segue (a rota ja confere a senha). Usado na troca
//         de senha, que e a saida de quem acha que a conta foi invadida.
//   - Qualquer falha de leitura do banco: fecha (nunca libera).
const { emDesenvolvimento } = require('../ambiente');

function exigirStepUp(acao, { semMfa = 'bloquear' } = {}) {
  if (!acao || typeof acao !== 'string') {
    throw new Error('exigirStepUp precisa do nome da acao');
  }
  if (!['bloquear', 'senha'].includes(semMfa)) {
    throw new Error('exigirStepUp: semMfa deve ser "bloquear" ou "senha"');
  }
  return async function stepUp(req, res, next) {
    const cliente = req && req.cliente;
    if (!cliente || !cliente.id || !cliente.sessaoId) {
      return res.status(403).json({ erro: 'Confirmacao adicional indisponivel.', codigo: 'STEPUP_INDISPONIVEL', acao });
    }
    try {
      const mfa = require('../mfa/servico');
      const stepup = require('../mfa/stepup');
      if (!(await mfa.ativoParaLogin(cliente.id))) {
        if (semMfa === 'senha' || emDesenvolvimento()) return next();
        return res.status(403).json({
          erro: 'Para esta acao, ative a verificacao em duas etapas em Configuracoes.',
          codigo: 'MFA_NECESSARIO', acao,
        });
      }
      const token = req.get('X-StepUp-Token');
      if (!token) {
        return res.status(403).json({ erro: 'Confirme com o codigo do seu aplicativo.', codigo: 'STEPUP_REQUERIDO', acao });
      }
      const ok = await stepup.consumir(token, { clienteId: cliente.id, sessaoId: cliente.sessaoId, acao });
      if (!ok) {
        return res.status(403).json({ erro: 'Confirmacao vencida ou invalida. Confirme de novo.', codigo: 'STEPUP_INVALIDO', acao });
      }
      return next();
    } catch (err) {
      console.error(err);
      return res.status(403).json({ erro: 'Confirmacao adicional indisponivel.', codigo: 'STEPUP_INDISPONIVEL', acao });
    }
  };
}

module.exports = { exigirStepUp };
