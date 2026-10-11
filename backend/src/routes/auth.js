const express = require('express');
const bcrypt = require('bcryptjs');
const { pool } = require('../db');
const { assinarToken, exigirAutenticacao, csrfDaSessao } = require('../auth');
const { registrarAuditoria } = require('../auditoria');
const { limitarLogin, limitarSensiveis } = require('../rateLimit');
const { risco, notificacoes } = require('../contratos');
const sessao = require('../sessao');
const { validarSenhaNova } = require('../senha');
const { contextoDaRequisicao } = require('../risco/contexto');
const { normalizarEmail } = require('../email');

const router = express.Router();
const { COOKIES, ErroSessao } = sessao;

// Hash de uma senha qualquer, usado quando o e-mail nao existe, para o
// tempo de resposta nao revelar se a conta existe (WB-06).
const HASH_FALSO = bcrypt.hashSync('senha-que-nunca-sera-usada', 10);

function respostaSessao(res, cliente, s, status = 200) {
  sessao.definirCookiesSessao(res, {
    acesso: assinarToken(cliente, s.sessaoId),
    refresh: s.refresh,
    refreshExpiraEm: s.refreshExpiraEm,
  });
  return res.status(status).json({
    cliente: { id: cliente.id, nome: cliente.nome, email: cliente.email },
    csrfToken: csrfDaSessao(s.sessaoId),
  });
}

router.post('/login', limitarLogin, async (req, res) => {
  const { email: emailBruto, senha } = req.body || {};
  const email = typeof emailBruto === 'string' ? normalizarEmail(emailBruto) : emailBruto;
  if (typeof email !== 'string' || typeof senha !== 'string' || !email || !senha) {
    return res.status(400).json({ erro: 'Informe email e senha.' });
  }
  try {
    const { rows } = await pool.query('SELECT * FROM clientes WHERE email = $1', [email]);
    const cliente = rows[0];
    const ok = await bcrypt.compare(senha, cliente ? cliente.senha_hash : HASH_FALSO);
    if (!cliente || !ok) {
      await registrarAuditoria({
        clienteId: cliente ? cliente.id : null, acao: 'login_falhou', detalhes: { email }, ip: req.ip,
      });
      return res.status(401).json({ erro: 'Credenciais invalidas.' });
    }

    const avaliacao = await risco.avaliar(await contextoDaRequisicao(req, { momento: 'login', clienteId: cliente.id }));
    if (avaliacao.decisao === 'negar') {
      await registrarAuditoria({
        clienteId: cliente.id, acao: 'login_negado_risco', detalhes: { motivos: avaliacao.motivos }, ip: req.ip,
      });
      return res.status(403).json({ erro: 'Acesso nao autorizado. Tente novamente mais tarde.' });
    }

    let s;
    try {
      s = await sessao.criarSessao({
        clienteId: cliente.id,
        cookieDispositivo: sessao.lerCookie(req, COOKIES.DISPOSITIVO),
        ip: req.ip,
        userAgent: req.get('User-Agent'),
      });
    } catch (err) {
      if (err instanceof ErroSessao && err.codigo === 'LIMITE_DISPOSITIVOS') {
        await registrarAuditoria({ clienteId: cliente.id, acao: 'login_bloqueado_limite_dispositivos', ip: req.ip });
        await notificacoes.enviar(cliente.id, {
          tipo: 'login_bloqueado',
          titulo: 'Tentativa de acesso em um dispositivo novo bloqueada',
          corpo: 'Sua conta já está no limite de dispositivos. Se não foi você, troque a senha.',
        });
        return res.status(err.status).json({ erro: err.message, codigo: err.codigo });
      }
      throw err;
    }

    if (s.novoDispositivo) {
      sessao.definirCookieDispositivo(res, s.cookieDispositivo);
      await notificacoes.enviar(cliente.id, {
        tipo: 'dispositivo_novo',
        titulo: 'Novo dispositivo conectado',
        corpo: `${sessao.nomeDoDispositivo(req.get('User-Agent'))}. Se não foi você, encerre o dispositivo e troque a senha.`,
      });
    }
    await registrarAuditoria({
      clienteId: cliente.id, acao: 'login',
      detalhes: { sessaoId: s.sessaoId, dispositivoNovo: s.novoDispositivo, risco: avaliacao.decisaoSombra },
      ip: req.ip,
    });
    return respostaSessao(res, cliente, s);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ erro: 'Erro ao autenticar.' });
  }
});

// Renova o acesso. Usa so o cookie de refresh (caminho /api/auth), que gira a
// cada uso. Se um refresh ja usado voltar a aparecer, a sessao e encerrada.
router.post('/refresh', async (req, res) => {
  try {
    const r = await sessao.rotacionarRefresh(sessao.lerCookie(req, COOKIES.REFRESH));
    const { rows } = await pool.query('SELECT id, nome, email FROM clientes WHERE id = $1', [r.clienteId]);
    if (!rows[0]) throw new ErroSessao('REFRESH_INVALIDO', 'Sessao invalida.');
    return respostaSessao(res, rows[0], r);
  } catch (err) {
    if (err instanceof ErroSessao) {
      if (err.codigo === 'REFRESH_REUSADO') {
        await registrarAuditoria({
          clienteId: err.clienteId, acao: 'refresh_reusado',
          detalhes: { sessaoId: err.sessaoId }, ip: req.ip,
        });
        await notificacoes.enviar(err.clienteId, {
          tipo: 'sessao_encerrada_seguranca',
          titulo: 'Uma sessão foi encerrada por segurança',
          corpo: 'Detectamos o uso repetido de uma credencial de sessão. Se não foi você, troque a senha.',
        });
      }
      if (err.codigo !== 'REFRESH_CONCORRENTE') sessao.limparCookiesSessao(res);
      return res.status(err.status).json({ erro: err.message, codigo: err.codigo });
    }
    console.error(err);
    return res.status(500).json({ erro: 'Erro ao renovar a sessao.' });
  }
});

// Estado da sessao (usado pelo front ao abrir a pagina): devolve o cliente e
// o token anti-CSRF, que fica so em memoria no navegador.
router.get('/sessao', exigirAutenticacao, (req, res) => {
  res.json({
    cliente: { id: req.cliente.id, nome: req.cliente.nome, email: req.cliente.email },
    csrfToken: csrfDaSessao(req.cliente.sessaoId),
  });
});

router.post('/logout', exigirAutenticacao, async (req, res) => {
  try {
    await sessao.encerrarSessao(req.cliente.sessaoId, 'logout');
    await registrarAuditoria({
      clienteId: req.cliente.id, acao: 'logout', detalhes: { sessaoId: req.cliente.sessaoId }, ip: req.ip,
    });
    sessao.limparCookiesSessao(res);
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ erro: 'Erro ao encerrar a sessao.' });
  }
});

// ---- dispositivos ------------------------------------------------------------
// Gerenciar dispositivos so de dentro de uma sessao ja aberta e com a senha
// de novo (reautenticacao). Quando o MFA existir, a senha da lugar ao step-up.
async function conferirSenha(req, res, next) {
  const { senha } = req.body || {};
  if (typeof senha !== 'string' || !senha) {
    return res.status(400).json({ erro: 'Confirme sua senha.' });
  }
  try {
    const { rows } = await pool.query('SELECT senha_hash FROM clientes WHERE id = $1', [req.cliente.id]);
    const ok = rows[0] && (await bcrypt.compare(senha, rows[0].senha_hash));
    if (!ok) {
      await registrarAuditoria({ clienteId: req.cliente.id, acao: 'reautenticacao_falhou', ip: req.ip });
      return res.status(403).json({ erro: 'Senha incorreta.', codigo: 'SENHA_INCORRETA' });
    }
    return next();
  } catch (err) {
    console.error(err);
    return res.status(500).json({ erro: 'Erro ao confirmar a senha.' });
  }
}

router.get('/dispositivos', exigirAutenticacao, async (req, res) => {
  try {
    res.json({ itens: await sessao.listarDispositivos(req.cliente.id, req.cliente.sessaoId) });
  } catch (err) {
    console.error(err);
    res.status(500).json({ erro: 'Erro ao listar dispositivos.' });
  }
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

router.delete('/dispositivos/:id', exigirAutenticacao, limitarSensiveis, conferirSenha, async (req, res) => {
  const { id } = req.params;
  if (!UUID.test(id)) return res.status(404).json({ erro: 'Dispositivo nao encontrado.' });
  try {
    const atual = (await sessao.listarDispositivos(req.cliente.id, req.cliente.sessaoId)).find((d) => d.atual);
    if (atual && atual.id === id) {
      return res.status(400).json({ erro: 'Para sair deste dispositivo use "Sair".' });
    }
    const ok = await sessao.revogarDispositivo(req.cliente.id, id);
    if (!ok) return res.status(404).json({ erro: 'Dispositivo nao encontrado.' });
    await registrarAuditoria({
      clienteId: req.cliente.id, acao: 'dispositivo_revogado', detalhes: { dispositivoId: id }, ip: req.ip,
    });
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ erro: 'Erro ao encerrar o dispositivo.' });
  }
});

router.post('/sessoes/encerrar-outras', exigirAutenticacao, limitarSensiveis, conferirSenha, async (req, res) => {
  try {
    const n = await sessao.encerrarSessoesDoCliente(req.cliente.id, 'encerrar_outras', { exceto: req.cliente.sessaoId });
    await registrarAuditoria({
      clienteId: req.cliente.id, acao: 'sessoes_encerradas', detalhes: { quantidade: n }, ip: req.ip,
    });
    res.json({ ok: true, encerradas: n });
  } catch (err) {
    console.error(err);
    res.status(500).json({ erro: 'Erro ao encerrar as sessoes.' });
  }
});

// Troca de senha: pede a atual, grava o hash novo e encerra todas as OUTRAS
// sessoes na mesma transacao. A sessao de quem trocou continua aberta.
router.post('/senha', exigirAutenticacao, limitarSensiveis, async (req, res) => {
  const { senhaAtual, novaSenha } = req.body || {};
  if (typeof senhaAtual !== 'string' || !senhaAtual) {
    return res.status(400).json({ erro: 'Confirme sua senha atual.' });
  }
  const conexao = await pool.connect();
  try {
    const { rows } = await conexao.query('SELECT email, senha_hash FROM clientes WHERE id = $1', [req.cliente.id]);
    const ok = rows[0] && (await bcrypt.compare(senhaAtual, rows[0].senha_hash));
    if (!ok) {
      await registrarAuditoria({ clienteId: req.cliente.id, acao: 'troca_senha_falhou', ip: req.ip });
      return res.status(403).json({ erro: 'Senha atual incorreta.', codigo: 'SENHA_INCORRETA' });
    }
    const motivo = validarSenhaNova(novaSenha, { atual: senhaAtual, email: rows[0].email });
    if (motivo) return res.status(400).json({ erro: motivo, codigo: 'SENHA_FRACA' });

    const hash = await bcrypt.hash(novaSenha, 10);
    let encerradas;
    try {
      await conexao.query('BEGIN');
      await conexao.query('UPDATE clientes SET senha_hash = $2 WHERE id = $1', [req.cliente.id, hash]);
      encerradas = await sessao.encerrarSessoesDoCliente(
        req.cliente.id, 'troca_senha', { exceto: req.cliente.sessaoId }, conexao);
      await conexao.query('COMMIT');
    } catch (err) {
      await conexao.query('ROLLBACK').catch(() => {});
      throw err;
    }
    await registrarAuditoria({
      clienteId: req.cliente.id, acao: 'troca_senha', detalhes: { sessoesEncerradas: encerradas }, ip: req.ip,
    });
    await notificacoes.enviar(req.cliente.id, {
      tipo: 'senha_alterada',
      titulo: 'Sua senha foi alterada',
      corpo: 'Os outros dispositivos foram desconectados. Se não foi você, entre em contato com o suporte.',
    });
    return res.json({ ok: true, encerradas });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ erro: 'Erro ao trocar a senha.' });
  } finally {
    conexao.release();
  }
});

module.exports = router;
