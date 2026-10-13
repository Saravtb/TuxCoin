// Troca de dispositivo (limite de 3 cheio). So quem provou senha E segundo
// fator recebe o token; ele vale uma vez, por 5 minutos, para UM cliente.
// Quem so tem a senha nunca chega aqui: o limite continua bloqueando, sem
// revelar a lista de dispositivos.
const crypto = require('crypto');
const { pool: poolPadrao } = require('./db');

const VALIDADE_MIN = 5;
const sha256 = (v) => crypto.createHash('sha256').update(v).digest('hex');

async function criar(clienteId, pool = poolPadrao) {
  await pool.query(`DELETE FROM troca_dispositivo WHERE cliente_id = $1 AND (usado_em IS NOT NULL OR expira_em < now())`, [clienteId]);
  const token = crypto.randomBytes(32).toString('base64url');
  await pool.query(
    `INSERT INTO troca_dispositivo (cliente_id, token_hash, expira_em)
     VALUES ($1, $2, now() + make_interval(mins => $3))`, [clienteId, sha256(token), VALIDADE_MIN]);
  return { token, expiraEmSegundos: VALIDADE_MIN * 60 };
}

// Le sem gastar: serve para validar o pedido antes de mexer em dispositivos.
async function buscar(token, pool = poolPadrao) {
  if (typeof token !== 'string' || token.length < 20 || token.length > 100) return null;
  const { rows: [t] } = await pool.query(
    `SELECT id, cliente_id FROM troca_dispositivo
      WHERE token_hash = $1 AND usado_em IS NULL AND expira_em > now()`, [sha256(token)]);
  return t ? { id: t.id, clienteId: t.cliente_id } : null;
}

// Uso unico: so um pedido consegue marcar o token.
async function consumir(id, pool = poolPadrao) {
  const r = await pool.query(
    'UPDATE troca_dispositivo SET usado_em = now() WHERE id = $1 AND usado_em IS NULL AND expira_em > now() RETURNING id', [id]);
  return r.rowCount > 0;
}

module.exports = { VALIDADE_MIN, criar, buscar, consumir };
