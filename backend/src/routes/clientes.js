const express = require('express');
const multer = require('multer');
const { pool } = require('../db');
const { exigirAutenticacao, assinarTokenMidia } = require('../auth');
const { registrarAuditoria } = require('../auditoria');
const blob = require('../blob');
const {
  upload,
  limitarUploadsAvatar,
  validarEReencodarImagem,
  nomeMiniatura,
} = require('../avatar');

const router = express.Router();

// Nome gerado pelo servidor em avatar.js: <uuid v4>.webp. Usado como trava
// antes de apagar qualquer coisa: so removemos blobs que tenham exatamente
// esse formato, mesmo que o valor guardado no banco venha estranho.
const PADRAO_NOME_AVATAR = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.webp$/i;

// Monta a URL (proxy do backend) de um arquivo do container avatars.
function urlAvatar(clienteId, nomeArquivo) {
  const token = assinarTokenMidia({
    clienteId,
    container: blob.CONTAINERS.AVATARS,
    arquivo: nomeArquivo,
  });
  return `/api/media/${token}`;
}

// URL da miniatura. Avatares antigos (enviados antes da miniatura existir)
// nao tem o arquivo -thumb: nesse caso, cai para a imagem principal, entao
// o frontend sempre recebe uma URL que funciona.
async function urlMiniatura(clienteId, nomeAvatar) {
  try {
    const thumb = nomeMiniatura(nomeAvatar);
    if (await blob.arquivoExiste(blob.CONTAINERS.AVATARS, thumb)) {
      return urlAvatar(clienteId, thumb);
    }
  } catch (err) {
    console.error('Falha ao checar miniatura do avatar:', err);
  }
  return urlAvatar(clienteId, nomeAvatar);
}

// Remove do container "avatars" o avatar antigo e a miniatura dele.
// Nunca lanca erro: a troca de foto ja deu certo para o cliente, entao uma
// falha na limpeza so e registrada na auditoria (e o blob fica orfao).
async function limparAvatarAntigo({ clienteId, avatarAntigo, ip }) {
  if (!avatarAntigo || !PADRAO_NOME_AVATAR.test(avatarAntigo)) return;
  try {
    await blob.apagarArquivo(blob.CONTAINERS.AVATARS, avatarAntigo);
    await blob.apagarArquivo(blob.CONTAINERS.AVATARS, nomeMiniatura(avatarAntigo));
    await registrarAuditoria({
      clienteId,
      acao: 'avatar_antigo_removido',
      detalhes: { arquivo: avatarAntigo },
      ip,
    });
  } catch (err) {
    console.error('Falha ao limpar avatar antigo:', err);
    try {
      await registrarAuditoria({
        clienteId,
        acao: 'avatar_limpeza_falhou',
        detalhes: { arquivo: avatarAntigo },
        ip,
      });
    } catch (e) {
      console.error('Falha ao registrar auditoria da limpeza:', e);
    }
  }
}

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
    let avatarThumbUrlTemporaria = null;
    if (cliente.avatar_url) {
      avatarUrlTemporaria = urlAvatar(req.cliente.id, cliente.avatar_url);
      avatarThumbUrlTemporaria = await urlMiniatura(req.cliente.id, cliente.avatar_url);
    }

    res.json({
      ...cliente,
      avatar_url_temporaria: avatarUrlTemporaria,
      avatar_thumb_url_temporaria: avatarThumbUrlTemporaria,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ erro: 'Erro ao buscar cliente.' });
  }
});

// Upload/atualizacao do avatar. So o proprio cliente autenticado pode
// enviar o seu avatar (autorizacao pelo id do token, nunca por um id
// vindo do corpo da requisicao) - ver docs/divisao-equipe.md para o
// racional completo das validacoes de seguranca abaixo.
//
// Ordem das operacoes (importa): 1) sobe o novo, 2) atualiza o banco,
// 3) so entao apaga o antigo. Assim, se algo falhar no meio, o cliente
// nunca fica sem avatar.
router.post(
  '/me/avatar',
  exigirAutenticacao,
  limitarUploadsAvatar,
  upload.single('avatar'),
  async (req, res) => {
    if (!req.file) {
      return res.status(400).json({ erro: 'Envie um arquivo de imagem no campo "avatar".' });
    }

    let nomeArquivo = null;
    const nomesSubidos = []; // para desfazer se algo falhar antes do banco
    let bancoAtualizado = false;

    try {
      const imagem = await validarEReencodarImagem(req.file.buffer);
      nomeArquivo = imagem.nomeArquivo;

      await blob.subirArquivo(
        blob.CONTAINERS.AVATARS,
        nomeArquivo,
        imagem.buffer,
        imagem.contentType
      );
      nomesSubidos.push(nomeArquivo);

      await blob.subirArquivo(
        blob.CONTAINERS.AVATARS,
        imagem.nomeMiniatura,
        imagem.bufferMiniatura,
        imagem.contentType
      );
      nomesSubidos.push(imagem.nomeMiniatura);

      // Troca o avatar e devolve o antigo na mesma instrucao. O FOR UPDATE
      // trava a linha do cliente, entao dois uploads simultaneos nao leem o
      // mesmo "antigo" e nao deixam arquivo orfao por corrida.
      const { rows } = await pool.query(
        `UPDATE clientes c
            SET avatar_url = $1
           FROM (SELECT avatar_url FROM clientes WHERE id = $2 FOR UPDATE) antigo
          WHERE c.id = $2
        RETURNING antigo.avatar_url AS avatar_antigo`,
        [nomeArquivo, req.cliente.id]
      );
      bancoAtualizado = true;
      const avatarAntigo = rows[0] ? rows[0].avatar_antigo : null;

      await registrarAuditoria({
        clienteId: req.cliente.id,
        acao: 'avatar_atualizado',
        detalhes: { arquivo: nomeArquivo },
        ip: req.ip,
      });

      // Limpeza do avatar anterior: nunca derruba a resposta.
      await limparAvatarAntigo({
        clienteId: req.cliente.id,
        avatarAntigo,
        ip: req.ip,
      });

      res.json({
        avatar_url_temporaria: urlAvatar(req.cliente.id, nomeArquivo),
        avatar_thumb_url_temporaria: urlAvatar(req.cliente.id, imagem.nomeMiniatura),
      });
    } catch (err) {
      console.error(err);

      // Se algum arquivo novo subiu mas o banco nao foi atualizado, ele
      // ficou orfao: tenta remover para nao acumular lixo no Storage.
      if (!bancoAtualizado) {
        for (const nome of nomesSubidos) {
          try {
            await blob.apagarArquivo(blob.CONTAINERS.AVATARS, nome);
          } catch (e) {
            console.error('Falha ao remover avatar orfao:', e);
          }
        }
      }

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