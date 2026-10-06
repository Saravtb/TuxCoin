const express = require('express');
const { verificarTokenMidia } = require('../auth');
const blob = require('../blob');

const router = express.Router();

// Serve arquivos privados do Blob Storage (avatar, comprovante) atraves do
// backend. O navegador do cliente NUNCA fala direto com a Storage Account
// - ela ficou 100% privada de proposito (acesso publico desabilitado, so
// Private Endpoint dentro da VNet - ver docs/divisao-equipe.md). Quem
// alcanca a Storage Account e o proprio App Service, pela VNet
// Integration, e essa rota faz o proxy do conteudo pro cliente.
//
// O token e um JWT de curta duracao (15 min), escopado para um unico
// arquivo (ver assinarTokenMidia em src/auth.js) - a autorizacao (quem
// pode pedir aquele arquivo) ja foi decidida no momento em que o token foi
// emitido, em /api/clientes/me, /api/clientes/me/avatar e
// /api/transacoes/:id/comprovante, que so geram o token depois de
// confirmar que o arquivo pertence ao cliente autenticado.
router.get('/:token', async (req, res) => {
  let payload;
  try {
    payload = verificarTokenMidia(req.params.token);
  } catch (err) {
    return res.status(401).json({ erro: 'Link expirado ou invalido. Recarregue a pagina.' });
  }

  try {
    const arquivo = await blob.baixarArquivo(payload.container, payload.arquivo);
    if (!arquivo || !arquivo.stream) {
      return res.status(404).json({ erro: 'Arquivo nao encontrado.' });
    }
    res.setHeader('Content-Type', arquivo.contentType);
    // Nunca cacheado por proxies/CDNs intermediarios - o token e de uso
    // pessoal e de curta duracao.
    res.setHeader('Cache-Control', 'private, max-age=0, no-store');
    arquivo.stream.pipe(res);
  } catch (err) {
    console.error('Erro ao servir midia:', err.message);
    res.status(404).json({ erro: 'Arquivo nao encontrado.' });
  }
});

module.exports = router;
