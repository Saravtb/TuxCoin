// Esqueci minha senha. Dois passos, sem sessao:
//   POST /api/recuperar-senha          { email }  -> 202 sempre igual; manda codigo por e-mail se a conta existe
//   POST /api/recuperar-senha/concluir { email, codigo, novaSenha, mfaCodigo? | mfaRecuperacao? }
//
// Regras:
// - NUNCA ha modo demonstracao: o codigo so existe no e-mail. Sem provedor de
//   e-mail, o fluxo responde 503 (falha fechado).
// - Anti-enumeracao: o passo 1 responde igual para conta que existe e que nao
//   existe (mesma mensagem, mesmo piso de tempo, mesmas consultas), e o e-mail
//   e enviado depois da resposta.
// - Quem tem segundo fator precisa dele tambem: o e-mail sozinho nao redefine
//   senha de conta com MFA (senao a caixa de e-mail passaria por cima do MFA).
// - Ao concluir: todas as sessoes caem e o dono recebe uma notificacao. O
//   cliente NAO entra sozinho: volta ao login e passa pelo fluxo normal.
const express = require('express');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { pool } = require('../db');
const { registrarAuditoria } = require('../auditoria');
const { limitarRecuperacao, limitarConclusao } = require('../rateLimit');
const { normalizarEmail, emailValido } = require('../email');
const { validarSenhaNova } = require('../senha');
const emailProvider = require('../contratos/emailProvider');
const { notificacoes } = require('../contratos');
const sessao = require('../sessao');
const mfaServico = require('../mfa/servico');

const router = express.Router();

const VALIDADE_MIN = 10;
const MAX_TENTATIVAS = 5;
const MAX_ENVIOS_HORA = 3;
const INTERVALO_REENVIO_S = 30;
const PISO_MS = 150;

const MSG_GERAL = 'Se o e-mail estiver cadastrado, enviamos um código para redefinir a senha.';
const MSG_CODIGO = 'Código inválido ou expirado. Peça um novo código.';

const CHAVE = crypto.createHmac('sha256', process.env.JWT_SECRET || '').update('tuxcoin:redefinicao-senha').digest();
const hashCodigo = (clienteId, codigo) => crypto.createHmac('sha256', CHAVE).update(`${clienteId}:${codigo}`).digest('hex');
const gerarCodigo = () => String(crypto.randomInt(0, 1000000)).padStart(6, '0');
const dormir = (ms) => new Promise((ok) => setTimeout(ok, ms));
function iguais(a, b) {
  const x = Buffer.from(a); const y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
const mascarar = (email) => { const [l, d] = email.split('@'); return `${l.slice(0, 1)}***@${d}`; };

async function comPiso(inicio) {
  const falta = PISO_MS - (Date.now() - inicio);
  if (falta > 0) await dormir(falta);
}

// Passo 1. Devolve true se emitiu codigo (e disparou o e-mail).
async function emitir(email, ip) {
  const { rows: [cli] } = await pool.query('SELECT id FROM clientes WHERE email = $1', [email]);
  if (!cli) {
    // Mesmas idas ao banco do ramo da conta que existe, para o tempo nao denunciar.
    await pool.query('SELECT 1 FROM redefinicoes_senha WHERE cliente_id = $1', [-1]);
    await pool.query('UPDATE redefinicoes_senha SET tentativas = tentativas WHERE cliente_id = $1', [-1]);
    await registrarAuditoria({ acao: 'redefinicao_email_desconhecido', detalhes: { email: mascarar(email) }, ip });
    return false;
  }
  const { rows: [p] } = await pool.query('SELECT * FROM redefinicoes_senha WHERE cliente_id = $1', [cli.id]);
  const codigo = gerarCodigo();
  const hash = hashCodigo(cli.id, codigo);
  if (p) {
    const idadeS = (Date.now() - new Date(p.ultimo_envio_em).getTime()) / 1000;
    const janelaNova = Date.now() - new Date(p.janela_envios_em).getTime() > 3600 * 1000;
    if (idadeS < INTERVALO_REENVIO_S || (!janelaNova && p.envios >= MAX_ENVIOS_HORA)) {
      // Limite por conta: nao reenvia e nao troca o codigo que ainda vale.
      await registrarAuditoria({ clienteId: cli.id, acao: 'redefinicao_limite', ip });
      return false;
    }
    await pool.query(
      `UPDATE redefinicoes_senha
          SET codigo_hash = $2, tentativas = 0, expira_em = now() + $3::int * interval '1 minute',
              ultimo_envio_em = now(),
              envios = CASE WHEN $4 THEN 1 ELSE envios + 1 END,
              janela_envios_em = CASE WHEN $4 THEN now() ELSE janela_envios_em END
        WHERE cliente_id = $1`,
      [cli.id, hash, VALIDADE_MIN, janelaNova]);
  } else {
    await pool.query(
      `INSERT INTO redefinicoes_senha (cliente_id, codigo_hash, expira_em)
       VALUES ($1, $2, now() + $3::int * interval '1 minute')`, [cli.id, hash, VALIDADE_MIN]);
  }
  await registrarAuditoria({ clienteId: cli.id, acao: 'redefinicao_solicitada', ip });
  // Depois da resposta e sem esperar: o tempo da entrega nao pode denunciar a conta.
  emailProvider.enviarCodigo(email, codigo, { finalidade: 'redefinicao', validadeMin: VALIDADE_MIN })
    .catch((err) => console.error('Falha ao enviar e-mail de redefinicao:', err.message));
  return true;
}

router.post('/', limitarRecuperacao, async (req, res) => {
  const email = normalizarEmail((req.body || {}).email);
  if (!emailValido(email)) return res.status(400).json({ erro: 'Informe um e-mail válido.' });
  if (!emailProvider.disponivel()) {
    return res.status(503).json({ erro: 'A recuperação de senha está indisponível no momento.', codigo: 'RECUPERACAO_INDISPONIVEL' });
  }
  const inicio = Date.now();
  try {
    await emitir(email, req.ip);
    await comPiso(inicio);
    return res.status(202).json({ mensagem: MSG_GERAL, expiraEmMinutos: VALIDADE_MIN });
  } catch (err) {
    console.error('Erro na recuperacao de senha:', err.message);
    return res.status(500).json({ erro: 'Não foi possível processar o pedido.' });
  }
});

// Aplica a nova senha de forma atomica com o consumo do codigo. `c` e a
// conexao da transacao (a do banco, ou a do MFA quando ha segundo fator).
async function aplicar(c, cliente, codigoHash, hashNovo, ip) {
  const gasto = await c.query(
    `DELETE FROM redefinicoes_senha
      WHERE cliente_id = $1 AND codigo_hash = $2 AND expira_em > now() RETURNING 1`, [cliente.id, codigoHash]);
  if (!gasto.rowCount) {
    const e = new Error('codigo ja usado'); e.codigoReset = 'CODIGO'; throw e;
  }
  await c.query('UPDATE clientes SET senha_hash = $2 WHERE id = $1', [cliente.id, hashNovo]);
  const encerradas = await sessao.encerrarSessoesDoCliente(cliente.id, 'redefinicao_senha', {}, c);
  return { encerradas };
}

router.post('/concluir', limitarConclusao, async (req, res) => {
  const inicio = Date.now();
  const recusar = async (status, corpo) => { await comPiso(inicio); return res.status(status).json(corpo); };
  const { email: bruto, codigo, novaSenha, mfaCodigo, mfaRecuperacao } = req.body || {};
  const email = normalizarEmail(bruto);
  if (!emailValido(email) || typeof codigo !== 'string' || !/^\d{6}$/.test(codigo)) {
    return recusar(400, { erro: MSG_CODIGO });
  }
  if (typeof novaSenha !== 'string') return recusar(400, { erro: 'Informe a nova senha.' });
  const problema = validarSenhaNova(novaSenha, { email });
  if (problema) return recusar(400, { erro: problema, codigo: 'SENHA_FRACA' });
  if (!emailProvider.disponivel()) {
    return res.status(503).json({ erro: 'A recuperação de senha está indisponível no momento.', codigo: 'RECUPERACAO_INDISPONIVEL' });
  }

  try {
    // 1) Confere o codigo (sem gasta-lo) e conta tentativa errada.
    const cx = await pool.connect();
    let cliente; let hashCod;
    try {
      await cx.query('BEGIN');
      const { rows: [cli] } = await cx.query('SELECT id, senha_hash FROM clientes WHERE email = $1', [email]);
      const { rows: [p] } = cli
        ? await cx.query('SELECT * FROM redefinicoes_senha WHERE cliente_id = $1 FOR UPDATE', [cli.id])
        : { rows: [] };
      const valido = cli && p && new Date(p.expira_em) > new Date() && p.tentativas < MAX_TENTATIVAS;
      if (!valido) { await cx.query('ROLLBACK'); return recusar(400, { erro: MSG_CODIGO }); }
      hashCod = hashCodigo(cli.id, codigo);
      if (!iguais(p.codigo_hash, hashCod)) {
        await cx.query('UPDATE redefinicoes_senha SET tentativas = tentativas + 1 WHERE cliente_id = $1', [cli.id]);
        await cx.query('COMMIT');
        await registrarAuditoria({ clienteId: cli.id, acao: 'redefinicao_codigo_errado', ip: req.ip });
        return recusar(400, { erro: MSG_CODIGO });
      }
      await cx.query('COMMIT');
      cliente = cli;
    } catch (err) {
      await cx.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      cx.release();
    }

    // 2) O e-mail provou posse. A nova senha nao pode ser a atual.
    if (await bcrypt.compare(novaSenha, cliente.senha_hash)) {
      return res.status(400).json({ erro: 'A nova senha precisa ser diferente da atual.', codigo: 'SENHA_IGUAL' });
    }
    const hashNovo = await bcrypt.hash(novaSenha, 10);

    // 3) Segundo fator: quem tem MFA ativo precisa dele. O codigo do e-mail
    // continua valendo ate o fator ser dado (nao e gasto aqui).
    let metodo = null; let r;
    if (await mfaServico.ativoParaLogin(cliente.id)) {
      const temFator = (typeof mfaCodigo === 'string' && mfaCodigo.trim()) || (typeof mfaRecuperacao === 'string' && mfaRecuperacao.trim());
      if (!temFator) {
        return res.status(400).json({ erro: 'Informe também o código do aplicativo autenticador.', codigo: 'MFA_NECESSARIO' });
      }
      const f = await mfaServico.conferir(cliente.id, { codigo: mfaCodigo, recuperacao: mfaRecuperacao }, { ativo: true },
        (c) => aplicar(c, cliente, hashCod, hashNovo, req.ip));
      metodo = f.metodo; r = f;
    } else {
      const c = await pool.connect();
      try {
        await c.query('BEGIN');
        r = await aplicar(c, cliente, hashCod, hashNovo, req.ip);
        await c.query('COMMIT');
      } catch (err) {
        await c.query('ROLLBACK').catch(() => {});
        throw err;
      } finally {
        c.release();
      }
    }

    await registrarAuditoria({
      clienteId: cliente.id, acao: 'senha_redefinida', detalhes: { sessoesEncerradas: r.encerradas, mfa: metodo }, ip: req.ip,
    });
    await notificacoes.enviar(cliente.id, {
      tipo: 'senha_alterada',
      titulo: 'Sua senha foi redefinida',
      corpo: 'Todos os dispositivos foram desconectados. Se não foi você, entre em contato com o suporte.',
    });
    return res.json({ ok: true, mensagem: 'Senha redefinida. Entre com a nova senha.' });
  } catch (err) {
    if (err instanceof mfaServico.ErroMfa) {
      const corpo = { erro: err.message, codigo: err.codigo };
      if (err.esperarSegundos > 0) corpo.esperarSegundos = err.esperarSegundos;
      return res.status(err.status).json(corpo);
    }
    if (err && err.codigoReset === 'CODIGO') return recusar(400, { erro: MSG_CODIGO });
    console.error('Erro ao redefinir senha:', err.message);
    return res.status(500).json({ erro: 'Não foi possível redefinir a senha.' });
  }
});

module.exports = router;
