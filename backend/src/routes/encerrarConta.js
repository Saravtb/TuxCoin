// Encerrar a conta, dentro de uma sessao aberta (Configuracoes > Encerrar conta).
//   POST /api/conta/encerrar { senha, confirmacao: 'ENCERRAR' }  + X-StepUp-Token (acao encerrar_conta)
//
// Acao irreversivel: so com MFA ativo, senha, codigo do autenticador e a palavra
// ENCERRAR digitada. Exige saldo zero. O cliente e anonimizado (ver
// src/contaEncerramento.js), todas as sessoes caem (inclusive esta) e o e-mail
// da conta recebe um aviso. Sem provedor de e-mail o encerramento continua
// valendo: o aviso e so um extra.
const express = require('express');
const { exigirAutenticacao } = require('../auth');
const { registrarAuditoria } = require('../auditoria');
const { limitarSensiveis } = require('../rateLimit');
const { conferirSenha } = require('../reautenticacao');
const { exigirStepUp } = require('../contratos/stepup');
const { exigirMfaAtivo } = require('../mfa/exigirAtivo');
const emailProvider = require('../contratos/emailProvider');
const sessao = require('../sessao');
const { encerrar, ErroEncerramento } = require('../contaEncerramento');

const router = express.Router();
const PALAVRA = 'ENCERRAR';
const mascarar = (email) => { const [l, d] = String(email).split('@'); return `${l.slice(0, 1)}***@${d}`; };

router.post('/', exigirAutenticacao, limitarSensiveis,
  exigirMfaAtivo('Para encerrar a conta, ative a verificação em duas etapas.'),
  (req, res, next) => {
    // Confere a palavra ANTES de gastar o codigo do autenticador (step-up).
    if (typeof (req.body || {}).confirmacao === 'string' && req.body.confirmacao.trim() === PALAVRA) return next();
    return res.status(400).json({ erro: `Digite ${PALAVRA} para confirmar.`, codigo: 'CONFIRMACAO_INVALIDA' });
  },
  conferirSenha, exigirStepUp('encerrar_conta'),
  async (req, res) => {
    const clienteId = req.cliente.id;
    try {
      const { emailAntigo } = await encerrar(clienteId);
      await registrarAuditoria({ clienteId, acao: 'conta_encerrada', detalhes: { email: mascarar(emailAntigo) }, ip: req.ip });
      sessao.limparCookiesSessao(res);
      if (emailProvider.disponivel()) {
        emailProvider.enviarAviso(emailAntigo, {
          assunto: 'Sua conta TuxCoin foi encerrada',
          texto: 'Sua conta TuxCoin foi encerrada e seus dados pessoais foram anonimizados.\n\nSe não foi você, entre em contato com o suporte.',
        }).catch((err) => console.error('Falha ao avisar o encerramento da conta:', err.message));
      }
      return res.json({ ok: true });
    } catch (err) {
      if (err instanceof ErroEncerramento) {
        const corpo = { erro: err.message, codigo: err.codigo };
        if (err.saldoCentavos !== undefined) corpo.saldoCentavos = err.saldoCentavos;
        return res.status(err.status).json(corpo);
      }
      console.error('Erro ao encerrar a conta:', err.message);
      return res.status(500).json({ erro: 'Não foi possível encerrar a conta.' });
    }
  });

module.exports = router;
