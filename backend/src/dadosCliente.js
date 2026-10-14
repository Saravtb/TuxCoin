// Gravacao dos dados pessoais de uma conta (cadastro e preenchimento posterior)
// e o estado "dados pendentes" que restringe a sessao de contas antigas.
const cpfCifra = require('./cpfCifra');
const { pool: poolPadrao } = require('./db');

// q: cliente/pool com .query. d: dados ja validados (ver dadosPessoais.js).
async function gravar(q, clienteId, d) {
  await q.query(
    `UPDATE clientes SET cpf_cifrado = $2, cpf_hash = $3, cpf_final = $4, data_nascimento = $5, telefone = $6,
            cep = $7, logradouro = $8, numero_endereco = $9, complemento = $10, bairro = $11, cidade = $12, uf = $13
      WHERE id = $1`,
    [clienteId, cpfCifra.cifrar(d.cpf, clienteId), d.cpfHash, d.cpf.slice(9), d.nascimento, d.telefone,
      d.endereco.cep, d.endereco.logradouro, d.endereco.numero, d.endereco.complemento, d.endereco.bairro,
      d.endereco.cidade, d.endereco.uf]);
}

// Conta que o admin mandou completar e ainda nao completou. Tolerante a
// migracao: sem a coluna (deploy antes da 015) ninguem fica preso.
async function pendente(clienteId, pool = poolPadrao) {
  try {
    const { rows: [r] } = await pool.query(
      `SELECT dados_obrigatorios AND cpf_hash IS NULL AS pendente FROM clientes
        WHERE id = $1 AND senha_hash <> '!removida'`, [clienteId]);
    return Boolean(r && r.pendente);
  } catch (err) {
    if (err.code === '42703') return false;
    throw err;
  }
}

// Rotas liberadas enquanto os dados estao pendentes (alem do MFA, que tem o
// proprio portao): estado da sessao, logout e a propria tela de dados.
function rotaLiberada(req) {
  const caminho = ((req.baseUrl || '') + (req.path || '')).replace(/\/+$/, '');
  if (caminho === '/api/conta/dados') return true;
  return (req.method === 'GET' && caminho === '/api/auth/sessao') || (req.method === 'POST' && caminho === '/api/auth/logout');
}

module.exports = { gravar, pendente, rotaLiberada };
