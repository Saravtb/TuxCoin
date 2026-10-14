// Chaves Pix da conta logada e consulta de destinatario.
//   GET    /api/pix/chaves              -> minhas chaves
//   POST   /api/pix/chaves { tipo }     -> cadastra (cpf | email | telefone | aleatoria)
//   DELETE /api/pix/chaves/:id          -> remove
//   GET    /api/pix/resolver?tipo=&chave= -> { nome } de quem tem a chave
// Uma chave de cada tipo, no maximo. CPF e celular saem dos dados do cadastro
// (a conta precisa tê-los preenchido); e-mail e o da conta; a aleatoria e um
// UUID gerado aqui. Quem consulta so ve o NOME, nunca CPF, e-mail ou celular.
const express = require('express');
const crypto = require('crypto');
const { pool } = require('../db');
const { exigirAutenticacao } = require('../auth');
const { registrarAuditoria } = require('../auditoria');
const { limitarSensiveis, limitarBuscaPix } = require('../rateLimit');
const cpfCifra = require('../cpfCifra');
const dp = require('../dadosPessoais');
const pix = require('../pixChave');

const router = express.Router();

function disponivel(res) {
  let ok = false;
  try { ok = cpfCifra.disponivel(); } catch { ok = false; }
  if (!ok) res.status(503).json({ erro: 'As chaves Pix estão indisponíveis no momento.' });
  return ok;
}

router.get('/chaves', exigirAutenticacao, async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT p.id, p.tipo, p.valor_aleatoria, p.criada_em, c.email, c.telefone, c.cpf_final
         FROM chaves_pix p JOIN clientes c ON c.id = p.cliente_id
        WHERE p.cliente_id = $1 ORDER BY p.id`, [req.cliente.id]);
    const exibir = (r) => {
      if (r.tipo === 'cpf') return dp.mascararCpf(r.cpf_final);
      if (r.tipo === 'email') return r.email;
      if (r.tipo === 'telefone') return pix.mascararTelefone(r.telefone);
      return r.valor_aleatoria;
    };
    return res.json({ chaves: rows.map((r) => ({ id: Number(r.id), tipo: r.tipo, exibicao: exibir(r), criadaEm: r.criada_em })) });
  } catch (err) {
    console.error('Erro ao listar chaves Pix:', err.message);
    return res.status(500).json({ erro: 'Não foi possível listar as chaves.' });
  }
});

router.post('/chaves', exigirAutenticacao, limitarSensiveis, async (req, res) => {
  const tipo = (req.body || {}).tipo;
  if (!pix.TIPOS.includes(tipo)) return res.status(400).json({ erro: 'Escolha o tipo da chave.' });
  if (!disponivel(res)) return undefined;
  try {
    const { rows: [c] } = await pool.query(
      'SELECT email, telefone, cpf_cifrado FROM clientes WHERE id = $1', [req.cliente.id]);
    let valor = null;
    if (tipo === 'cpf') {
      if (!c.cpf_cifrado) return res.status(400).json({ erro: 'Preencha seus dados pessoais para usar o CPF como chave.', codigo: 'DADOS_INCOMPLETOS' });
      valor = cpfCifra.decifrar(c.cpf_cifrado, req.cliente.id);
    } else if (tipo === 'telefone') {
      if (!c.telefone) return res.status(400).json({ erro: 'Preencha seus dados pessoais para usar o celular como chave.', codigo: 'DADOS_INCOMPLETOS' });
      valor = c.telefone;
    } else if (tipo === 'email') {
      valor = c.email;
    } else {
      valor = crypto.randomUUID();
    }
    const normal = pix.normalizar(tipo, valor);
    if (!normal) return res.status(400).json({ erro: 'Não foi possível criar esta chave.' });
    let r;
    try {
      r = await pool.query(
        `INSERT INTO chaves_pix (cliente_id, tipo, valor_hash, valor_aleatoria) VALUES ($1, $2, $3, $4) RETURNING id`,
        [req.cliente.id, tipo, pix.hashar(tipo, normal), tipo === 'aleatoria' ? normal : null]);
    } catch (err) {
      if (err.code === '23505') {
        // Ou voce ja tem uma chave desse tipo, ou outra conta ja usa este valor
        // (ex.: o mesmo celular). A mensagem nao diz qual, para nao revelar o dono.
        await registrarAuditoria({ clienteId: req.cliente.id, acao: 'pix_chave_recusada', detalhes: { tipo }, ip: req.ip });
        return res.status(409).json({ erro: 'Não foi possível cadastrar esta chave. Você pode já ter uma deste tipo.', codigo: 'CHAVE_INDISPONIVEL' });
      }
      throw err;
    }
    await registrarAuditoria({ clienteId: req.cliente.id, acao: 'pix_chave_criada', detalhes: { tipo }, ip: req.ip });
    return res.status(201).json({ id: Number(r.rows[0].id), tipo });
  } catch (err) {
    console.error('Erro ao criar chave Pix:', err.message);
    return res.status(500).json({ erro: 'Não foi possível cadastrar a chave.' });
  }
});

router.delete('/chaves/:id', exigirAutenticacao, limitarSensiveis, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) return res.status(404).json({ erro: 'Chave não encontrada.' });
  try {
    const r = await pool.query('DELETE FROM chaves_pix WHERE id = $1 AND cliente_id = $2 RETURNING tipo', [id, req.cliente.id]);
    if (!r.rowCount) return res.status(404).json({ erro: 'Chave não encontrada.' });
    await registrarAuditoria({ clienteId: req.cliente.id, acao: 'pix_chave_removida', detalhes: { tipo: r.rows[0].tipo }, ip: req.ip });
    return res.json({ mensagem: 'Chave removida.' });
  } catch (err) {
    console.error('Erro ao remover chave Pix:', err.message);
    return res.status(500).json({ erro: 'Não foi possível remover a chave.' });
  }
});

router.get('/resolver', exigirAutenticacao, limitarBuscaPix, async (req, res) => {
  const tipo = req.query.tipo;
  const normal = pix.TIPOS.includes(tipo) ? pix.normalizar(tipo, req.query.chave) : null;
  if (!normal) return res.status(400).json({ erro: 'Informe o tipo e uma chave válida.' });
  if (!disponivel(res)) return undefined;
  try {
    const { rows: [d] } = await pool.query(
      `SELECT c.id, c.nome FROM chaves_pix p JOIN clientes c ON c.id = p.cliente_id
        WHERE p.valor_hash = $1 AND c.senha_hash <> '!removida'`, [pix.hashar(tipo, normal)]);
    if (!d) return res.status(404).json({ erro: 'Chave não encontrada.' });
    if (d.id === req.cliente.id) return res.status(400).json({ erro: 'Você não pode transferir para si mesmo.' });
    return res.json({ nome: d.nome });
  } catch (err) {
    console.error('Erro ao consultar chave Pix:', err.message);
    return res.status(500).json({ erro: 'Não foi possível consultar a chave.' });
  }
});

module.exports = router;
