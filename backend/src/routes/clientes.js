const express = require('express');
const multer = require('multer');
const { pool } = require('../db');
const { exigirAutenticacao, assinarTokenMidia } = require('../auth');
const { registrarAuditoria } = require('../auditoria');
const blob = require('../blob');
const { upload, limitarUploadsAvatar, validarEReencodarImagem } = require('../avatar');

const router = express.Router();

// Busca cliente por email para pre-visualizacao antes de transferir.
// Retorna apenas nome e email (sem saldo ou dados sensiveis).
router.get('/buscar', exigirAutenticacao, async (req, res) => {
  const email = typeof req.query.email === 'string' ? req.query.email.trim().toLowerCase() : '';
  if (!email) return res.status(400).json({ erro: 'Informe o email.' });
  try {
    const { rows } = await pool.query(
      'SELECT nome, email FROM clientes WHERE email = $1',
      [email]
    );
    if (!rows[0]) return res.status(404).json({ erro: 'Cliente não encontrado.' });
    if (rows[0].email === req.cliente.email)
      return res.status(400).json({ erro: 'Você não pode transferir para si mesmo.' });
    res.json(rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ erro: 'Erro ao buscar cliente.' });
  }
});

// Retorna somente os dados do cliente autenticado - nunca uma lista geral,
// para nao vazar dados de outros clientes.
router.get('/me', exigirAutenticacao, async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT c.id, c.nome, c.email, k.saldo_centavos, c.avatar_url, c.criado_em
         FROM clientes c
         JOIN contas k ON k.cliente_id = c.id AND k.tipo = 'corrente'
        WHERE c.id = $1`,
      [req.cliente.id]
    );
    if (!rows[0]) return res.status(404).json({ erro: 'Cliente nao encontrado.' });

    const cliente = rows[0];
    let avatarUrlTemporaria = null;
    if (cliente.avatar_url) {
      const token = assinarTokenMidia({
        clienteId: req.cliente.id,
        container: blob.CONTAINERS.AVATARS,
        arquivo: cliente.avatar_url,
      });
      avatarUrlTemporaria = `/api/media/${token}`;
    }

    res.json({ ...cliente, avatar_url_temporaria: avatarUrlTemporaria });
  } catch (err) {
    console.error(err);
    res.status(500).json({ erro: 'Erro ao buscar cliente.' });
  }
});

// Upload/atualizacao do avatar. So o proprio cliente autenticado pode
// enviar o seu avatar (autorizacao pelo id do token, nunca por um id
// vindo do corpo da requisicao) - ver docs/divisao-equipe.md para o
// racional completo das validacoes de seguranca abaixo.
router.post(
  '/me/avatar',
  exigirAutenticacao,
  limitarUploadsAvatar,
  upload.single('avatar'),
  async (req, res) => {
    if (!req.file) {
      return res.status(400).json({ erro: 'Envie um arquivo de imagem no campo "avatar".' });
    }

    try {
      const { buffer, nomeArquivo, contentType } = await validarEReencodarImagem(req.file.buffer);

      await blob.subirArquivo(blob.CONTAINERS.AVATARS, nomeArquivo, buffer, contentType);

      await pool.query('UPDATE clientes SET avatar_url = $1 WHERE id = $2', [
        nomeArquivo,
        req.cliente.id,
      ]);

      await registrarAuditoria({
        clienteId: req.cliente.id,
        acao: 'avatar_atualizado',
        detalhes: { arquivo: nomeArquivo },
        ip: req.ip,
      });

      const token = assinarTokenMidia({
        clienteId: req.cliente.id,
        container: blob.CONTAINERS.AVATARS,
        arquivo: nomeArquivo,
      });
      res.json({ avatar_url_temporaria: `/api/media/${token}` });
    } catch (err) {
      console.error(err);
      res.status(err.status || 500).json({ erro: err.message || 'Erro ao processar avatar.' });
    }
  }
);

// Handler de erro dedicado para o multer (limite de tamanho, campo errado
// etc.). Sem isso, o erro cai no handler padrao do Express e vaza stack
// trace com caminhos do servidor na resposta - inaceitavel num endpoint
// de upload publico.
router.use((err, _req, res, next) => {
  if (err instanceof multer.MulterError) {
    const mensagem =
      err.code === 'LIMIT_FILE_SIZE'
        ? 'Arquivo maior que o limite permitido (3MB).'
        : 'Falha no upload do arquivo.';
    return res.status(400).json({ erro: mensagem });
  }
  next(err);
});

module.exports = router;
