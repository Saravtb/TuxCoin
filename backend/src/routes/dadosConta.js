// Dados pessoais da conta logada.
//   GET  /api/conta/dados  -> { preenchidos, cpfMascarado, dataNascimento, telefone, endereco }
//   POST /api/conta/dados  -> preenche UMA vez (contas sem CPF). Mesmo corpo do cadastro.
// O CPF nao e devolvido em claro nem pode ser trocado por aqui.
const express = require('express');
const { pool } = require('../db');
const { exigirAutenticacao } = require('../auth');
const { registrarAuditoria } = require('../auditoria');
const { limitarSensiveis } = require('../rateLimit');
const cpfCifra = require('../cpfCifra');
const dp = require('../dadosPessoais');
const dadosCliente = require('../dadosCliente');
const { conferirSenha } = require('../reautenticacao');

const router = express.Router();
const MSG_CPF = 'Não foi possível usar esse CPF. Confira o número ou use outro.';

router.get('/', exigirAutenticacao, async (req, res) => {
  try {
    const { rows: [c] } = await pool.query(
      `SELECT cpf_final, data_nascimento::text AS nascimento, telefone, cep, logradouro, numero_endereco,
              complemento, bairro, cidade, uf FROM clientes WHERE id = $1`, [req.cliente.id]);
    if (!c || !c.cpf_final) return res.json({ preenchidos: false });
    return res.json({
      preenchidos: true, cpfMascarado: dp.mascararCpf(c.cpf_final), dataNascimento: c.nascimento, telefone: c.telefone,
      endereco: { cep: c.cep, logradouro: c.logradouro, numero: c.numero_endereco, complemento: c.complemento,
        bairro: c.bairro, cidade: c.cidade, uf: c.uf },
    });
  } catch (err) {
    console.error('Erro ao ler dados pessoais:', err.message);
    return res.status(500).json({ erro: 'Não foi possível ler os dados.' });
  }
});

router.post('/', exigirAutenticacao, limitarSensiveis, async (req, res) => {
  const b = req.body || {};
  const cpf = dp.normalizarCpf(b.cpf);
  // Mesma mensagem para CPF invalido e CPF ja usado (sem oraculo de CPF).
  if (!cpf) return res.status(400).json({ erro: MSG_CPF });
  const nascimento = dp.normalizarNascimento(b.dataNascimento);
  if (!nascimento) return res.status(400).json({ erro: 'Informe uma data de nascimento válida. É preciso ter 18 anos ou mais.' });
  const telefone = dp.normalizarTelefone(b.telefone);
  if (!telefone) return res.status(400).json({ erro: 'Informe um celular válido com DDD.' });
  const { endereco, erro } = dp.validarEndereco(b);
  if (erro) return res.status(400).json({ erro });
  try {
    if (!cpfCifra.disponivel()) return res.status(503).json({ erro: 'Indisponível no momento.' });
  } catch { return res.status(503).json({ erro: 'Indisponível no momento.' }); }

  const cx = await pool.connect();
  try {
    await cx.query('BEGIN');
    const { rows: [c] } = await cx.query('SELECT cpf_hash FROM clientes WHERE id = $1 FOR UPDATE', [req.cliente.id]);
    if (!c || c.cpf_hash) {
      await cx.query('ROLLBACK');
      return res.status(409).json({ erro: 'Os dados desta conta já foram preenchidos.', codigo: 'DADOS_JA_PREENCHIDOS' });
    }
    const cpfHash = cpfCifra.hashar(cpf);
    const { rows: [uso] } = await cx.query('SELECT 1 FROM clientes WHERE cpf_hash = $1', [cpfHash]);
    if (uso) {
      await cx.query('ROLLBACK');
      await registrarAuditoria({ clienteId: req.cliente.id, acao: 'dados_cpf_recusado', ip: req.ip });
      return res.status(400).json({ erro: MSG_CPF });
    }
    await dadosCliente.gravar(cx, req.cliente.id, { cpf, cpfHash, nascimento, telefone, endereco });
    await cx.query('COMMIT');
    await registrarAuditoria({ clienteId: req.cliente.id, acao: 'dados_pessoais_preenchidos', ip: req.ip });
    return res.status(201).json({ mensagem: 'Dados salvos.' });
  } catch (err) {
    try { await cx.query('ROLLBACK'); } catch { /* ignora */ }
    if (err.code === '23505') return res.status(400).json({ erro: MSG_CPF });
    console.error('Erro ao salvar dados pessoais:', err.message);
    return res.status(500).json({ erro: 'Não foi possível salvar os dados.' });
  } finally {
    cx.release();
  }
});

// Altera so celular e endereco, com a senha de novo. CPF e data de nascimento
// nao mudam por aqui (ficam como no cadastro; mudar exige fora do app). Trocar o
// celular tira a chave Pix de celular, porque ela era do numero antigo.
router.put('/', exigirAutenticacao, limitarSensiveis, conferirSenha, async (req, res) => {
  const b = req.body || {};
  const telefone = dp.normalizarTelefone(b.telefone);
  if (!telefone) return res.status(400).json({ erro: 'Informe um celular válido com DDD.' });
  const { endereco, erro } = dp.validarEndereco(b);
  if (erro) return res.status(400).json({ erro });

  const cx = await pool.connect();
  try {
    await cx.query('BEGIN');
    const { rows: [c] } = await cx.query('SELECT cpf_hash, telefone FROM clientes WHERE id = $1 FOR UPDATE', [req.cliente.id]);
    if (!c || !c.cpf_hash) {
      await cx.query('ROLLBACK');
      return res.status(409).json({ erro: 'Preencha seus dados antes de alterá-los.', codigo: 'DADOS_NAO_PREENCHIDOS' });
    }
    await cx.query(
      `UPDATE clientes SET telefone = $2, cep = $3, logradouro = $4, numero_endereco = $5, complemento = $6,
              bairro = $7, cidade = $8, uf = $9 WHERE id = $1`,
      [req.cliente.id, telefone, endereco.cep, endereco.logradouro, endereco.numero, endereco.complemento,
        endereco.bairro, endereco.cidade, endereco.uf]);
    let chaveRemovida = false;
    if (c.telefone !== telefone) {
      const r = await cx.query("DELETE FROM chaves_pix WHERE cliente_id = $1 AND tipo = 'telefone'", [req.cliente.id]);
      chaveRemovida = r.rowCount > 0;
    }
    await cx.query('COMMIT');
    await registrarAuditoria({
      clienteId: req.cliente.id, acao: 'dados_pessoais_atualizados',
      detalhes: { celular_alterado: c.telefone !== telefone, chave_pix_celular_removida: chaveRemovida }, ip: req.ip,
    });
    return res.json({ mensagem: 'Dados atualizados.', chavePixCelularRemovida: chaveRemovida });
  } catch (err) {
    try { await cx.query('ROLLBACK'); } catch { /* ignora */ }
    console.error('Erro ao atualizar dados pessoais:', err.message);
    return res.status(500).json({ erro: 'Não foi possível atualizar os dados.' });
  } finally {
    cx.release();
  }
});

module.exports = router;
