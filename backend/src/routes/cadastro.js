const express = require('express');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { pool } = require('../db');
const { registrarAuditoria } = require('../auditoria');
const { limitarCadastro, limitarConclusao } = require('../rateLimit');
const { normalizarEmail, emailValido } = require('../email');
const { validarSenhaNova } = require('../senha');
const { cadastroDemo } = require('../ambiente');
const emailProvider = require('../contratos/emailProvider');
const cpfCifra = require('../cpfCifra');
const dp = require('../dadosPessoais');

const router = express.Router();

const VALIDADE_MIN = 10;
const MAX_TENTATIVAS = 5;
const MAX_ENVIOS_HORA = 3;
const INTERVALO_REENVIO_S = 30;

// Chave propria do cadastro, derivada do JWT_SECRET (como a de midia).
const CHAVE = crypto.createHmac('sha256', process.env.JWT_SECRET || '').update('tuxcoin:cadastro').digest();

function hashCodigo(email, codigo) {
  return crypto.createHmac('sha256', CHAVE).update(`${email}:${codigo}`).digest('hex');
}

function gerarCodigo() {
  return String(crypto.randomInt(0, 1000000)).padStart(6, '0');
}

function iguais(a, b) {
  const x = Buffer.from(a); const y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

// Para a auditoria: nunca o e-mail inteiro (ex.: "a***@gmail.com").
function mascarar(email) {
  const [local, dominio] = email.split('@');
  return `${local.slice(0, 1)}***@${dominio}`;
}

const MSG_GERAL = 'Se o e-mail puder ser cadastrado, enviamos um código de verificação.';
const MSG_CPF = 'Não foi possível usar esse CPF. Confira o número ou entre na sua conta, se já tiver uma.';
const MSG_CODIGO = 'Código inválido ou expirado. Peça um novo código.';

// Resposta unica do passo 1 e do reenvio. Em modo demonstracao ela traz o
// codigo na tela (sem provedor de e-mail real); para e-mail ja cadastrado
// traz um codigo falso, entao a resposta nao revela se a conta existe.
function resposta(res, codigo) {
  const corpo = { mensagem: MSG_GERAL, expiraEmMinutos: VALIDADE_MIN };
  if (cadastroDemo()) { corpo.demo = true; corpo.codigoDemo = codigo; }
  return res.status(202).json(corpo);
}

async function emitirCodigo(email, ip, { reenvio }) {
  const { rows: [existente] } = await pool.query('SELECT 1 FROM clientes WHERE email = $1', [email]);
  if (existente) {
    // Mesmas idas ao banco do ramo do e-mail novo (uma leitura e uma escrita
    // sem efeito), para o tempo nao denunciar que a conta existe.
    await pool.query('SELECT 1 FROM cadastros_pendentes WHERE email = $1', [email]);
    await pool.query('UPDATE cadastros_pendentes SET tentativas = tentativas WHERE email = $1', [email]);
    await registrarAuditoria({ acao: 'cadastro_email_existente', detalhes: { email: mascarar(email) }, ip });
    return { codigo: gerarCodigo(), enviado: false };
  }
  const codigo = gerarCodigo();
  const hash = hashCodigo(email, codigo);
  const { rows: [p] } = await pool.query('SELECT * FROM cadastros_pendentes WHERE email = $1', [email]);
  if (p) {
    const idadeS = (Date.now() - new Date(p.ultimo_envio_em).getTime()) / 1000;
    const janelaNova = Date.now() - new Date(p.janela_envios_em).getTime() > 3600 * 1000;
    if (idadeS < INTERVALO_REENVIO_S || (!janelaNova && p.envios >= MAX_ENVIOS_HORA)) {
      // Limite por e-mail: nao reenvia e nao troca o codigo valido.
      return { codigo: gerarCodigo(), enviado: false };
    }
    await pool.query(
      `UPDATE cadastros_pendentes
          SET codigo_hash = $2, tentativas = 0, expira_em = now() + $3::int * interval '1 minute',
              ultimo_envio_em = now(),
              envios = CASE WHEN $4 THEN 1 ELSE envios + 1 END,
              janela_envios_em = CASE WHEN $4 THEN now() ELSE janela_envios_em END
        WHERE email = $1`,
      [email, hash, VALIDADE_MIN, janelaNova]);
  } else {
    await pool.query(
      `INSERT INTO cadastros_pendentes (email, codigo_hash, expira_em)
       VALUES ($1, $2, now() + $3::int * interval '1 minute')`,
      [email, hash, VALIDADE_MIN]);
  }
  // Depois da resposta e sem esperar: com provedor real, o tempo da entrega
  // denunciaria que o e-mail e novo (WB-30). Falha de envio vai so para o log;
  // quem nao receber pede o reenvio.
  if (!cadastroDemo()) {
    emailProvider.enviarCodigo(email, codigo, { finalidade: 'cadastro', validadeMin: VALIDADE_MIN })
      .catch((err) => console.error('Falha ao enviar e-mail de cadastro:', err.message));
  }
  await registrarAuditoria({
    acao: reenvio ? 'cadastro_codigo_reenviado' : 'cadastro_codigo_enviado',
    detalhes: { email: mascarar(email) }, ip,
  });
  return { codigo, enviado: true };
}

// Disponivel? Sem modo demo e sem provedor de e-mail, o cadastro fica fechado.
function indisponivel() {
  // Sem a chave do CPF nao ha como guardar o dado com seguranca: fecha.
  try {
    if (!cpfCifra.disponivel()) return true;
  } catch { return true; }
  if (cadastroDemo()) return false;
  try {
    return !emailProvider.disponivel();
  } catch { return true; }
}

// Piso de tempo da emissao do codigo: e-mail novo, e-mail existente e reenvio
// barrado respondem depois do mesmo intervalo minimo, o que esconde diferencas
// de alguns milissegundos entre os ramos (WB-30). Validacao de formato nao
// depende do e-mail existir e responde na hora.
const PISO_MS = 150;
const dormir = (ms) => new Promise((ok) => setTimeout(ok, ms));

async function passo1(req, res, reenvio) {
  const { email: bruto, aceiteTermos } = req.body || {};
  const email = normalizarEmail(bruto);
  if (!emailValido(email)) return res.status(400).json({ erro: 'Informe um e-mail válido.' });
  if (!reenvio && aceiteTermos !== true) {
    return res.status(400).json({ erro: 'É preciso aceitar os termos para continuar.' });
  }
  if (indisponivel()) {
    return res.status(503).json({ erro: 'O cadastro está indisponível no momento.' });
  }
  const inicio = Date.now();
  try {
    const { codigo } = await emitirCodigo(email, req.ip, { reenvio });
    const falta = PISO_MS - (Date.now() - inicio);
    if (falta > 0) await dormir(falta);
    return resposta(res, codigo);
  } catch (err) {
    console.error('Erro no cadastro:', err.message);
    return res.status(500).json({ erro: 'Não foi possível processar o cadastro.' });
  }
}

router.post('/', limitarCadastro, (req, res) => passo1(req, res, false));
router.post('/reenviar', limitarCadastro, (req, res) => passo1(req, res, true));

router.post('/concluir', limitarConclusao, async (req, res) => {
  const { email: bruto, codigo, nome: nomeBruto, senha, aceiteTermos } = req.body || {};
  const corpo = req.body || {};
  const email = normalizarEmail(bruto);
  const nome = typeof nomeBruto === 'string' ? nomeBruto.trim().replace(/\s+/g, ' ') : '';
  if (!emailValido(email) || typeof codigo !== 'string' || !/^\d{6}$/.test(codigo)) {
    return res.status(400).json({ erro: MSG_CODIGO });
  }
  if (nome.length < 2 || nome.length > 100 || /[<>]/.test(nome)) {
    return res.status(400).json({ erro: 'Informe seu nome (2 a 100 caracteres).' });
  }
  if (typeof senha !== 'string') return res.status(400).json({ erro: 'Informe a senha.' });
  const problema = validarSenhaNova(senha, { email, nome });
  if (problema) return res.status(400).json({ erro: problema });
  if (aceiteTermos !== true) return res.status(400).json({ erro: 'É preciso aceitar os termos para continuar.' });
  const cpf = dp.normalizarCpf(corpo.cpf);
  if (!cpf) return res.status(400).json({ erro: 'Informe um CPF válido.' });
  const nascimento = dp.normalizarNascimento(corpo.dataNascimento);
  if (!nascimento) return res.status(400).json({ erro: 'Informe uma data de nascimento válida. É preciso ter 18 anos ou mais.' });
  const telefone = dp.normalizarTelefone(corpo.telefone);
  if (!telefone) return res.status(400).json({ erro: 'Informe um celular válido com DDD.' });
  const { endereco, erro: erroEndereco } = dp.validarEndereco(corpo);
  if (erroEndereco) return res.status(400).json({ erro: erroEndereco });
  if (indisponivel()) return res.status(503).json({ erro: 'O cadastro está indisponível no momento.' });

  const cx = await pool.connect();
  try {
    await cx.query('BEGIN');
    const { rows: [p] } = await cx.query('SELECT * FROM cadastros_pendentes WHERE email = $1 FOR UPDATE', [email]);
    const valido = p && new Date(p.expira_em) > new Date() && p.tentativas < MAX_TENTATIVAS;
    if (!valido) {
      await cx.query('ROLLBACK');
      return res.status(400).json({ erro: MSG_CODIGO });
    }
    if (!iguais(p.codigo_hash, hashCodigo(email, codigo))) {
      await cx.query('UPDATE cadastros_pendentes SET tentativas = tentativas + 1 WHERE email = $1', [email]);
      await cx.query('COMMIT');
      await registrarAuditoria({ acao: 'cadastro_codigo_errado', detalhes: { email: mascarar(email) }, ip: req.ip });
      return res.status(400).json({ erro: MSG_CODIGO });
    }
    const cpfHash = cpfCifra.hashar(cpf);
    const { rows: [cpfEmUso] } = await cx.query('SELECT 1 FROM clientes WHERE cpf_hash = $1', [cpfHash]);
    if (cpfEmUso) {
      // Mesma mensagem de qualquer dado recusado: nao confirma que o CPF ja
      // tem conta. O codigo continua valendo para corrigir e tentar de novo.
      await cx.query('ROLLBACK');
      await registrarAuditoria({ acao: 'cadastro_cpf_recusado', detalhes: { email: mascarar(email) }, ip: req.ip });
      return res.status(400).json({ erro: MSG_CPF });
    }
    const hash = await bcrypt.hash(senha, 10);
    const { rows: [cliente] } = await cx.query(
      `INSERT INTO clientes (nome, email, senha_hash, aceite_termos_em, mfa_obrigatorio) VALUES ($1, $2, $3, now(), true)
       ON CONFLICT (email) DO NOTHING RETURNING id`, [nome, email, hash]);
    if (!cliente) {
      await cx.query('DELETE FROM cadastros_pendentes WHERE email = $1', [email]);
      await cx.query('COMMIT');
      return res.status(400).json({ erro: MSG_CODIGO });
    }
    await cx.query(
      `UPDATE clientes SET cpf_cifrado = $2, cpf_hash = $3, cpf_final = $4, data_nascimento = $5, telefone = $6,
              cep = $7, logradouro = $8, numero_endereco = $9, complemento = $10, bairro = $11, cidade = $12, uf = $13
        WHERE id = $1`,
      [cliente.id, cpfCifra.cifrar(cpf, cliente.id), cpfHash, cpf.slice(9), nascimento, telefone,
        endereco.cep, endereco.logradouro, endereco.numero, endereco.complemento, endereco.bairro, endereco.cidade, endereco.uf]);
    // Saldo zero: conta corrente sem lancamento nenhum no livro-razao.
    await cx.query(`INSERT INTO contas (cliente_id, tipo, nome) VALUES ($1, 'corrente', 'Conta corrente')`, [cliente.id]);
    await cx.query('DELETE FROM cadastros_pendentes WHERE email = $1', [email]);
    await cx.query('COMMIT');
    await registrarAuditoria({
      clienteId: cliente.id, acao: 'cadastro_concluido', detalhes: { email: mascarar(email) }, ip: req.ip,
    });
    return res.status(201).json({ mensagem: 'Conta criada. Entre com seu e-mail e senha.' });
  } catch (err) {
    try { await cx.query('ROLLBACK'); } catch { /* ignora */ }
    // Dois cadastros ao mesmo tempo com o mesmo CPF: o indice unico barra o segundo.
    if (err.code === '23505') return res.status(400).json({ erro: MSG_CPF });
    console.error('Erro ao concluir cadastro:', err.message);
    return res.status(500).json({ erro: 'Não foi possível concluir o cadastro.' });
  } finally {
    cx.release();
  }
});

module.exports = router;
