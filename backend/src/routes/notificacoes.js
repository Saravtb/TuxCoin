// Central de notificacoes do cliente (roadmap 4.7). Cada cliente le e marca
// so as proprias: toda consulta filtra por cliente_id da sessao. O texto vem
// do servidor (contratos/notificacoes) e nunca mostra pontuacao de risco.
const express = require('express');
const { pool } = require('../db');
const { exigirAutenticacao } = require('../auth');

const router = express.Router();

const LIMITE_PADRAO = 20;
const LIMITE_MAXIMO = 50;
const ID = /^\d{1,15}$/;

function paraItem(r) {
  return {
    id: String(r.id),
    tipo: r.tipo,
    titulo: r.titulo,
    corpo: r.corpo,
    criadaEm: r.criada_em,
    lida: r.lida_em !== null,
  };
}

// Lista, da mais nova para a mais antiga. Paginacao por cursor: `antes` e o
// id da ultima notificacao ja recebida. Evita saltos se chegar uma nova
// enquanto a pessoa pagina.
router.get('/', exigirAutenticacao, async (req, res) => {
  const limite = req.query.limite === undefined ? LIMITE_PADRAO : Number(req.query.limite);
  if (!Number.isInteger(limite) || limite < 1 || limite > LIMITE_MAXIMO) {
    return res.status(400).json({ erro: `limite deve ser um inteiro de 1 a ${LIMITE_MAXIMO}.` });
  }
  const antes = req.query.antes;
  if (antes !== undefined && !ID.test(String(antes))) {
    return res.status(400).json({ erro: 'antes invalido.' });
  }
  const soNaoLidas = req.query.nao_lidas === '1';
  try {
    const { rows } = await pool.query(
      `SELECT id, tipo, titulo, corpo, criada_em, lida_em
         FROM notificacoes
        WHERE cliente_id = $1
          AND ($2::bigint IS NULL OR id < $2::bigint)
          AND (NOT $3::boolean OR lida_em IS NULL)
        ORDER BY id DESC
        LIMIT $4`,
      [req.cliente.id, antes === undefined ? null : String(antes), soNaoLidas, limite + 1]);
    const temMais = rows.length > limite;
    const itens = rows.slice(0, limite).map(paraItem);
    const { rows: [{ n }] } = await pool.query(
      'SELECT count(*)::int AS n FROM notificacoes WHERE cliente_id = $1 AND lida_em IS NULL',
      [req.cliente.id]);
    res.json({ itens, naoLidas: n, proximo: temMais ? itens[itens.length - 1].id : null });
  } catch (err) {
    console.error(err);
    res.status(500).json({ erro: 'Erro ao listar notificacoes.' });
  }
});

// So o contador (usado pelo selo do menu).
router.get('/contagem', exigirAutenticacao, async (req, res) => {
  try {
    const { rows: [{ n }] } = await pool.query(
      'SELECT count(*)::int AS n FROM notificacoes WHERE cliente_id = $1 AND lida_em IS NULL',
      [req.cliente.id]);
    res.json({ naoLidas: n });
  } catch (err) {
    console.error(err);
    res.status(500).json({ erro: 'Erro ao contar notificacoes.' });
  }
});

// Marca todas como lidas. Declarada antes de /:id/lida so por clareza.
router.post('/lidas', exigirAutenticacao, async (req, res) => {
  try {
    const r = await pool.query(
      'UPDATE notificacoes SET lida_em = now() WHERE cliente_id = $1 AND lida_em IS NULL',
      [req.cliente.id]);
    res.json({ marcadas: r.rowCount });
  } catch (err) {
    console.error(err);
    res.status(500).json({ erro: 'Erro ao marcar notificacoes.' });
  }
});

// Marca uma como lida. Repetir a chamada nao faz mal. Notificacao de outro
// cliente responde 404, igual a que nao existe.
router.post('/:id/lida', exigirAutenticacao, async (req, res) => {
  if (!ID.test(req.params.id)) return res.status(404).json({ erro: 'Notificacao nao encontrada.' });
  try {
    const r = await pool.query(
      `UPDATE notificacoes SET lida_em = COALESCE(lida_em, now())
        WHERE id = $1 AND cliente_id = $2`,
      [req.params.id, req.cliente.id]);
    if (!r.rowCount) return res.status(404).json({ erro: 'Notificacao nao encontrada.' });
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ erro: 'Erro ao marcar a notificacao.' });
  }
});

module.exports = router;
