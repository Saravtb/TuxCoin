// Reautenticacao por senha para acoes sensiveis dentro de uma sessao aberta
// (encerrar dispositivos, mexer no segundo fator). Precisa vir depois de
// exigirAutenticacao. Quando houver step-up de ponta a ponta, ele soma a esta
// conferencia, nao a substitui.
const bcrypt = require('bcryptjs');
const { pool } = require('./db');
const { registrarAuditoria } = require('./auditoria');

async function conferirSenha(req, res, next) {
  const { senha } = req.body || {};
  if (typeof senha !== 'string' || !senha) {
    return res.status(400).json({ erro: 'Confirme sua senha.' });
  }
  try {
    const { rows } = await pool.query('SELECT senha_hash FROM clientes WHERE id = $1', [req.cliente.id]);
    const ok = rows[0] && (await bcrypt.compare(senha, rows[0].senha_hash));
    if (!ok) {
      await registrarAuditoria({ clienteId: req.cliente.id, acao: 'reautenticacao_falhou', ip: req.ip });
      return res.status(403).json({ erro: 'Senha incorreta.', codigo: 'SENHA_INCORRETA' });
    }
    return next();
  } catch (err) {
    console.error(err);
    return res.status(500).json({ erro: 'Erro ao confirmar a senha.' });
  }
}

module.exports = { conferirSenha };
