// Middleware: a acao so existe para quem tem o segundo fator ATIVO, em qualquer
// ambiente (o step-up em desenvolvimento libera conta sem MFA; este nao). Vem
// depois de exigirAutenticacao. Usado em acoes irreversiveis ou que mexem na
// porta de recuperacao da conta (trocar e-mail, encerrar a conta).
const mfaServico = require('./servico');

function exigirMfaAtivo(mensagem) {
  return async function mfaAtivo(req, res, next) {
    try {
      if (await mfaServico.ativoParaLogin(req.cliente.id)) return next();
      return res.status(403).json({ erro: mensagem, codigo: 'MFA_NECESSARIO' });
    } catch (err) {
      console.error('Erro ao conferir o MFA:', err.message);
      return res.status(403).json({ erro: 'Confirmação adicional indisponível.', codigo: 'STEPUP_INDISPONIVEL' });
    }
  };
}

module.exports = { exigirMfaAtivo };
