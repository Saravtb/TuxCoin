// MFA obrigatorio para contas novas. A conta tem clientes.mfa_obrigatorio = true
// (gravado pelo cadastro). Enquanto o segundo fator nao estiver ATIVO, a sessao
// so alcanca as rotas do proprio MFA, o logout e o estado da sessao
// (ver exigirAutenticacao em src/auth.js).
//
// Tolerante a migracao: se o deploy sair antes da 010, a coluna nao existe e
// ninguem fica preso (nada e exigido). Qualquer outro erro do banco propaga.
const { pool: poolPadrao } = require('../db');

// Rotas liberadas enquanto a configuracao esta pendente: metodo + caminho
// completo. Tudo sob /api/auth/mfa (menos desativar, tratado na propria rota).
const LIBERADAS = new Set(['GET /api/auth/sessao', 'POST /api/auth/logout']);

function rotaLiberada(req) {
  const caminho = (req.baseUrl || '') + (req.path || '');
  if (caminho.startsWith('/api/auth/mfa/') || caminho === '/api/auth/mfa') return true;
  return LIBERADAS.has(`${req.method} ${caminho}`);
}

async function pendente(clienteId, pool = poolPadrao) {
  try {
    const { rows: [r] } = await pool.query(
      `SELECT c.mfa_obrigatorio AND NOT COALESCE(t.ativo, false) AS pendente
         FROM clientes c LEFT JOIN mfa_totp t ON t.cliente_id = c.id
        WHERE c.id = $1`, [clienteId]);
    return Boolean(r && r.pendente);
  } catch (err) {
    if (err.code === '42703' || err.code === '42P01') {
      console.warn('Coluna mfa_obrigatorio ainda nao existe (rode npm run migrar). MFA nao exigido.');
      return false;
    }
    throw err;
  }
}

async function obrigatorio(clienteId, pool = poolPadrao) {
  try {
    const { rows: [r] } = await pool.query('SELECT mfa_obrigatorio FROM clientes WHERE id = $1', [clienteId]);
    return Boolean(r && r.mfa_obrigatorio);
  } catch (err) {
    if (err.code === '42703') return false;
    throw err;
  }
}

// Risco alto no login de uma conta SEM segundo fator ativo: a conta passa a
// exigir MFA (sessao restrita ate ativar). So aperta, nunca afrouxa; quem ja
// exige ou ja tem MFA ativo nao muda. Devolve true se a conta mudou agora.
async function exigirPorRisco(clienteId, pool = poolPadrao) {
  try {
    const { rowCount } = await pool.query(
      `UPDATE clientes SET mfa_obrigatorio = true
        WHERE id = $1 AND mfa_obrigatorio = false
          AND NOT EXISTS (SELECT 1 FROM mfa_totp t WHERE t.cliente_id = $1 AND t.ativo)`, [clienteId]);
    return rowCount > 0;
  } catch (err) {
    if (err.code === '42703') return false;
    throw err;
  }
}

module.exports = { pendente, obrigatorio, rotaLiberada, exigirPorRisco };
