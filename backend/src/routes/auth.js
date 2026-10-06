const express = require('express');
const bcrypt = require('bcryptjs');
const { pool } = require('../db');
const { assinarToken } = require('../auth');
const { registrarAuditoria } = require('../auditoria');
const { limitarLogin } = require('../rateLimit');

const router = express.Router();

router.post('/login', limitarLogin, async (req, res) => {
  const { email, senha } = req.body || {};
  if (!email || !senha) {
    return res.status(400).json({ erro: 'Informe email e senha.' });
  }
  try {
    const { rows } = await pool.query('SELECT * FROM clientes WHERE email = $1', [email]);
    const cliente = rows[0];
    if (!cliente) {
      await registrarAuditoria({ acao: 'login_falhou', detalhes: { email }, ip: req.ip });
      return res.status(401).json({ erro: 'Credenciais invalidas.' });
    }
    const ok = await bcrypt.compare(senha, cliente.senha_hash);
    if (!ok) {
      await registrarAuditoria({
        clienteId: cliente.id,
        acao: 'login_falhou',
        detalhes: { email },
        ip: req.ip,
      });
      return res.status(401).json({ erro: 'Credenciais invalidas.' });
    }

    const token = assinarToken(cliente);
    await registrarAuditoria({ clienteId: cliente.id, acao: 'login', ip: req.ip });

    res.json({
      token,
      cliente: { id: cliente.id, nome: cliente.nome, email: cliente.email },
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ erro: 'Erro ao autenticar.' });
  }
});

module.exports = router;
