const express = require('express');
const { pool } = require('../db');
const blob = require('../blob');

const router = express.Router();

const TIMEOUT_MS = 3000;
// A rota e publica e cada verificacao bate no Postgres e no Blob - o cache
// curto impede que alguem use o health check pra sobrecarregar os dois.
const CACHE_MS = 10 * 1000;
let cache = null;

async function verificar(nome, fn) {
  let timer;
  try {
    await Promise.race([
      fn(),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('timeout')), TIMEOUT_MS);
      }),
    ]);
    return 'ok';
  } catch (err) {
    // O motivo fica so no log do servidor - a resposta publica nao expoe
    // detalhe de infraestrutura.
    console.error(`Health check: ${nome} falhou:`, err.message);
    return 'erro';
  } finally {
    clearTimeout(timer);
  }
}

router.get('/', async (_req, res) => {
  if (!cache || Date.now() - cache.em > CACHE_MS) {
    const [postgres, blobStorage] = await Promise.all([
      verificar('postgres', () => pool.query('SELECT 1')),
      verificar('blob', () => blob.verificarConexao()),
    ]);
    cache = { em: Date.now(), postgres, blob: blobStorage };
  }

  const ok = cache.postgres === 'ok' && cache.blob === 'ok';
  res.status(ok ? 200 : 503).json({
    status: ok ? 'ok' : 'degradado',
    servico: 'tuxcoin-api',
    postgres: cache.postgres,
    blob: cache.blob,
  });
});

module.exports = router;
