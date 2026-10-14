// Troca de e-mail da conta, dentro de uma sessao aberta (Configuracoes).
//   POST /api/conta/email           { novoEmail, senha }  + X-StepUp-Token -> 202; manda codigo ao NOVO endereco
//   POST /api/conta/email/confirmar { codigo }                             -> troca o e-mail
//
// Regras (o e-mail e a porta de recuperacao da conta, entao trocar e uma acao sensivel):
// - So quem tem MFA ativo. Pede a senha e o codigo do autenticador (step-up
//   'trocar_email') ANTES de mandar o codigo ao novo endereco.
// - O novo endereco prova posse com um codigo de 6 digitos (so o HMAC fica no
//   banco, vale 10 min, 5 tentativas, 3 envios por hora, 30 s entre envios).
// - O pedido responde igual para e-mail livre e em uso (nao revela quem tem
//   conta); se estiver em uso, nada e enviado. A troca confere a unicidade de
//   novo na hora de gravar.
// - Ao trocar: as OUTRAS sessoes caem (esta continua), o endereco ANTIGO e a
//   propria conta recebem um aviso, e fica registro de auditoria.
// - Nunca ha modo demonstracao: sem provedor de e-mail, 503.
const express = require('express');
const crypto = require('crypto');
const { pool } = require('../db');
const { exigirAutenticacao } = require('../auth');
const { registrarAuditoria } = require('../auditoria');
const { limitarSensiveis } = require('../rateLimit');
const { conferirSenha } = require('../reautenticacao');
const { exigirStepUp } = require('../contratos/stepup');
const { normalizarEmail, emailValido } = require('../email');
const emailProvider = require('../contratos/emailProvider');
const { notificacoes } = require('../contratos');
const sessao = require('../sessao');
const mfaServico = require('../mfa/servico');

const router = express.Router();

const VALIDADE_MIN = 10;
const MAX_TENTATIVAS = 5;
const MAX_ENVIOS_HORA = 3;
const INTERVALO_REENVIO_S = 30;

const MSG_PEDIDO = 'Se o endereço puder ser usado, enviamos um código para ele. Confira também o spam.';
const MSG_CODIGO = 'Código inválido ou expirado. Peça um novo código.';

const CHAVE = crypto.createHmac('sha256', process.env.JWT_SECRET || '').update('tuxcoin:troca-email').digest();
// O hash amarra o codigo ao cliente E ao endereco: o codigo de um pedido nao vale para outro.
const hashCodigo = (clienteId, novoEmail, codigo) =>
  crypto.createHmac('sha256', CHAVE).update(`${clienteId}:${novoEmail}:${codigo}`).digest('hex');
const gerarCodigo = () => String(crypto.randomInt(0, 1000000)).padStart(6, '0');
function iguais(a, b) {
  const x = Buffer.from(a); const y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
const mascarar = (email) => { const [l, d] = String(email).split('@'); return `${l.slice(0, 1)}***@${d}`; };

// A acao so existe para quem tem o segundo fator ATIVO, em qualquer ambiente
// (o step-up em desenvolvimento libera conta sem MFA; aqui nao).
async function exigirMfaAtivo(req, res, next) {
  try {
    if (await mfaServico.ativoParaLogin(req.cliente.id)) return next();
    return res.status(403).json({
      erro: 'Para trocar o e-mail, ative a verificação em duas etapas.', codigo: 'MFA_NECESSARIO',
    });
  } catch (err) {
    console.error('Erro ao conferir o MFA:', err.message);
    return res.status(403).json({ erro: 'Confirmação adicional indisponível.', codigo: 'STEPUP_INDISPONIVEL' });
  }
}

function exigirProvedor(req, res, next) {
  if (emailProvider.disponivel()) return next();
  return res.status(503).json({ erro: 'A troca de e-mail está indisponível no momento.', codigo: 'EMAIL_INDISPONIVEL' });
}

router.use(exigirAutenticacao);

router.post('/', limitarSensiveis, exigirProvedor, exigirMfaAtivo, conferirSenha, exigirStepUp('trocar_email'), async (req, res) => {
  const novo = normalizarEmail((req.body || {}).novoEmail);
  if (!emailValido(novo)) return res.status(400).json({ erro: 'Informe um e-mail válido.' });
  const clienteId = req.cliente.id;
  try {
    const { rows: [atual] } = await pool.query('SELECT email FROM clientes WHERE id = $1', [clienteId]);
    if (!atual) return res.status(404).json({ erro: 'Conta não encontrada.' });
    if (atual.email === novo) return res.status(400).json({ erro: 'Este já é o e-mail da sua conta.' });

    const { rows: [emUso] } = await pool.query('SELECT 1 FROM clientes WHERE email = $1', [novo]);
    if (emUso) {
      // Resposta igual a de um e-mail livre: nao revela quem tem conta.
      await registrarAuditoria({ clienteId, acao: 'troca_email_em_uso', detalhes: { novo: mascarar(novo) }, ip: req.ip });
      return res.status(202).json({ mensagem: MSG_PEDIDO, expiraEmMinutos: VALIDADE_MIN });
    }

    const codigo = gerarCodigo();
    const hash = hashCodigo(clienteId, novo, codigo);
    const { rows: [p] } = await pool.query('SELECT * FROM trocas_email WHERE cliente_id = $1', [clienteId]);
    if (p) {
      const idadeS = (Date.now() - new Date(p.ultimo_envio_em).getTime()) / 1000;
      const janelaNova = Date.now() - new Date(p.janela_envios_em).getTime() > 3600 * 1000;
      if (idadeS < INTERVALO_REENVIO_S || (!janelaNova && p.envios >= MAX_ENVIOS_HORA)) {
        await registrarAuditoria({ clienteId, acao: 'troca_email_limite', ip: req.ip });
        return res.status(429).json({ erro: 'Muitos pedidos de código. Aguarde um pouco e tente de novo.', codigo: 'LIMITE_ENVIOS' });
      }
      await pool.query(
        `UPDATE trocas_email
            SET novo_email = $2, codigo_hash = $3, tentativas = 0,
                expira_em = now() + $4::int * interval '1 minute', ultimo_envio_em = now(),
                envios = CASE WHEN $5 THEN 1 ELSE envios + 1 END,
                janela_envios_em = CASE WHEN $5 THEN now() ELSE janela_envios_em END
          WHERE cliente_id = $1`,
        [clienteId, novo, hash, VALIDADE_MIN, janelaNova]);
    } else {
      await pool.query(
        `INSERT INTO trocas_email (cliente_id, novo_email, codigo_hash, expira_em)
         VALUES ($1, $2, $3, now() + $4::int * interval '1 minute')`, [clienteId, novo, hash, VALIDADE_MIN]);
    }
    await registrarAuditoria({ clienteId, acao: 'troca_email_solicitada', detalhes: { novo: mascarar(novo) }, ip: req.ip });
    emailProvider.enviarCodigo(novo, codigo, { finalidade: 'troca_email', validadeMin: VALIDADE_MIN })
      .catch((err) => console.error('Falha ao enviar o codigo da troca de e-mail:', err.message));
    return res.status(202).json({ mensagem: MSG_PEDIDO, expiraEmMinutos: VALIDADE_MIN });
  } catch (err) {
    console.error('Erro ao pedir a troca de e-mail:', err.message);
    return res.status(500).json({ erro: 'Não foi possível processar o pedido.' });
  }
});

router.post('/confirmar', limitarSensiveis, exigirProvedor, exigirMfaAtivo, async (req, res) => {
  const { codigo } = req.body || {};
  if (typeof codigo !== 'string' || !/^\d{6}$/.test(codigo)) return res.status(400).json({ erro: MSG_CODIGO });
  const clienteId = req.cliente.id;
  const c = await pool.connect();
  let antigo; let novo; let encerradas;
  try {
    await c.query('BEGIN');
    const { rows: [cli] } = await c.query('SELECT email FROM clientes WHERE id = $1 FOR UPDATE', [clienteId]);
    const { rows: [p] } = await c.query('SELECT * FROM trocas_email WHERE cliente_id = $1 FOR UPDATE', [clienteId]);
    const valido = cli && p && new Date(p.expira_em) > new Date() && p.tentativas < MAX_TENTATIVAS;
    if (!valido) { await c.query('ROLLBACK'); return res.status(400).json({ erro: MSG_CODIGO }); }
    if (!iguais(p.codigo_hash, hashCodigo(clienteId, p.novo_email, codigo))) {
      await c.query('UPDATE trocas_email SET tentativas = tentativas + 1 WHERE cliente_id = $1', [clienteId]);
      await c.query('COMMIT');
      await registrarAuditoria({ clienteId, acao: 'troca_email_codigo_errado', ip: req.ip });
      return res.status(400).json({ erro: MSG_CODIGO });
    }
    antigo = cli.email; novo = p.novo_email;
    await c.query('DELETE FROM trocas_email WHERE cliente_id = $1', [clienteId]);
    try {
      await c.query('UPDATE clientes SET email = $2 WHERE id = $1', [clienteId, novo]);
    } catch (err) {
      if (err.code === '23505') {
        // Alguem ficou com o endereco entre o pedido e a confirmacao.
        await c.query('ROLLBACK');
        await registrarAuditoria({ clienteId, acao: 'troca_email_em_uso', detalhes: { novo: mascarar(novo) }, ip: req.ip });
        return res.status(400).json({ erro: 'Não foi possível usar este e-mail. Escolha outro.', codigo: 'EMAIL_INDISPONIVEL' });
      }
      throw err;
    }
    encerradas = await sessao.encerrarSessoesDoCliente(clienteId, 'troca_email', { exceto: req.cliente.sessaoId }, c);
    await c.query('COMMIT');
  } catch (err) {
    await c.query('ROLLBACK').catch(() => {});
    console.error('Erro ao confirmar a troca de e-mail:', err.message);
    return res.status(500).json({ erro: 'Não foi possível trocar o e-mail.' });
  } finally {
    c.release();
  }

  await registrarAuditoria({
    clienteId, acao: 'email_trocado', detalhes: { de: mascarar(antigo), para: mascarar(novo), sessoesEncerradas: encerradas }, ip: req.ip,
  });
  await notificacoes.enviar(clienteId, {
    tipo: 'email_alterado',
    titulo: 'O e-mail da sua conta foi alterado',
    corpo: `O novo e-mail é ${mascarar(novo)}. Se não foi você, entre em contato com o suporte.`,
  }).catch((err) => console.error('Falha ao notificar a troca de e-mail:', err.message));
  // Aviso ao endereco ANTIGO: e o que permite ao dono perceber uma troca indevida.
  emailProvider.enviarAviso(antigo, {
    assunto: 'O e-mail da sua conta TuxCoin foi alterado',
    texto: `O e-mail da sua conta TuxCoin foi trocado para ${mascarar(novo)}.\n\nSe não foi você, entre em contato com o suporte.`,
  }).catch((err) => console.error('Falha ao avisar o e-mail antigo:', err.message));
  return res.json({ ok: true, email: novo, encerradas });
});

module.exports = router;
