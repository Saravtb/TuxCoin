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
const { conferirSenha, conferirSenhaNo } = require('../reautenticacao');
const { exigirStepUp } = require('../contratos/stepup');
const trocaDispositivo = require('../trocaDispositivo');
const mfaServico = require('../mfa/servico');
const { lerFingerprint } = require('../fingerprint');
const { faixaDoLogin, atinge } = require('../risco/faixas');
const { aplicarRigorDoLogin } = require('../risco/rigorLogin');
const CFG_RISCO = require('../risco/config');
const cifraMfa = require('../mfa/cifra');
const mfaObrigatorio = require('../mfa/obrigatorio');
const { exigirProva } = require('../provaTrabalho');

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

// Depois que a senha (e, se houver, o segundo fator) esta certa: avalia o
// risco, abre a sessao e responde com os cookies.
async function concluirLogin(req, res, cliente, { fator = null } = {}) {
  const avaliacao = await risco.avaliar(await contextoDaRequisicao(req, { momento: 'login', clienteId: cliente.id }));
  if (avaliacao.decisao === 'negar') {
    await registrarAuditoria({
      clienteId: cliente.id, acao: 'login_negado_risco', detalhes: { motivos: avaliacao.motivos }, ip: req.ip,
    });
    return res.status(403).json({ erro: 'Acesso nao autorizado. Tente novamente mais tarde.' });
  }
  // Imposicao: faixa alta ou muito alta avisa o dono e atrasa a resposta.
  let rigor = null;
  if (risco.modoAtual('login') === 'imposicao') {
    rigor = await aplicarRigorDoLogin({ clienteId: cliente.id, motivos: avaliacao.motivos, pontos: avaliacao.pontos });
    // Conta sem segundo fator entrando com risco alto: sessao restrita (so as
    // rotas do MFA e o logout) ate ativar o MFA. Falha aqui nao derruba o login.
    if (rigor.rigor && !fator) {
      try {
        if (await mfaObrigatorio.exigirPorRisco(cliente.id)) {
          await registrarAuditoria({
            clienteId: cliente.id, acao: 'conta_mfa_obrigatorio_por_risco', detalhes: { faixa: rigor.faixa }, ip: req.ip,
          });
          await notificacoes.enviar(cliente.id, {
            tipo: 'mfa_obrigatorio_por_risco',
            titulo: 'Ative a verificação em duas etapas',
            corpo: 'Houve um acesso incomum na sua conta. Para continuar usando o app, ative a verificação em duas etapas.',
          });
        }
      } catch (err) {
        console.error('Falha ao exigir MFA por risco:', err.message);
      }
    }
  }

  let s;
  try {
    s = await sessao.criarSessao({
      clienteId: cliente.id,
      cookieDispositivo: sessao.lerCookie(req, COOKIES.DISPOSITIVO),
      ip: req.ip,
      userAgent: req.get('User-Agent'),
      fingerprint: lerFingerprint(req),
    });
  } catch (err) {
    if (err instanceof ErroSessao && err.codigo === 'LIMITE_DISPOSITIVOS') {
      await registrarAuditoria({ clienteId: cliente.id, acao: 'login_bloqueado_limite_dispositivos', ip: req.ip });
      await notificacoes.enviar(cliente.id, {
        tipo: 'login_bloqueado',
        titulo: 'Tentativa de acesso em um dispositivo novo bloqueada',
        corpo: 'Sua conta já está no limite de dispositivos. Se não foi você, troque a senha.',
      });
      // Limite cheio. Quem acabou de provar senha E segundo fator (fator != null)
      // pode escolher um dispositivo para encerrar e entrar neste. Quem so tem a
      // senha continua bloqueado e nao ve a lista (senao a senha sozinha bastaria
      // para mapear e derrubar os aparelhos do dono).
      const corpo = { erro: err.message, codigo: err.codigo };
      if (fator) {
        const t = await trocaDispositivo.criar(cliente.id);
        const lista = await sessao.listarDispositivos(cliente.id, null);
        corpo.troca = t.token;
        corpo.expiraEmSegundos = t.expiraEmSegundos;
        corpo.dispositivos = lista.map((d) => ({ id: d.id, nome: d.nome, ultimoUsoEm: d.ultimoUsoEm, faixaIp: d.faixaIp }));
        corpo.erro = 'Sua conta está no limite de dispositivos. Escolha um para encerrar e entrar neste.';
      }
      return res.status(err.status).json(corpo);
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
    detalhes: { sessaoId: s.sessaoId, dispositivoNovo: s.novoDispositivo, risco: avaliacao.decisaoSombra, ...(rigor && rigor.rigor ? { rigor: rigor.faixa } : {}), ...(fator ? { fator } : {}) },
    ip: req.ip,
  });
  return respostaSessao(res, cliente, s);
}

router.post('/login', exigirProva(), limitarLogin, async (req, res) => {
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

    // Segundo fator: com a senha certa e TOTP ativo, ainda nao ha sessao. O
    // cliente recebe um desafio de uso unico (5 minutos, 5 tentativas) e so
    // abre a sessao em /login/mfa. Sem chave de cifra, quem tem TOTP nao entra:
    // nunca cai para "so senha".
    if (await mfaServico.ativoParaLogin(cliente.id)) {
      if (!cifraMfa.disponivel()) {
        await registrarAuditoria({ clienteId: cliente.id, acao: 'login_mfa_indisponivel', ip: req.ip });
        return res.status(503).json({ erro: 'Segundo fator indisponivel no momento.', codigo: 'MFA_INDISPONIVEL' });
      }
      const d = await mfaServico.criarDesafio(cliente.id);
      await registrarAuditoria({ clienteId: cliente.id, acao: 'login_senha_ok_mfa_pendente', ip: req.ip });
      return res.json({ mfaNecessario: true, desafio: d.token, expiraEmSegundos: d.expiraEmSegundos });
    }

    return await concluirLogin(req, res, cliente);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ erro: 'Erro ao autenticar.' });
  }
});

// Segunda etapa do login: o desafio da primeira etapa mais o codigo do app
// autenticador ou um codigo de recuperacao.
router.post('/login/mfa', limitarLogin, async (req, res) => {
  const { desafio, codigo, recuperacao } = req.body || {};
  try {
    const d = await mfaServico.buscarDesafio(desafio);
    if (!d) {
      return res.status(401).json({ erro: 'Desafio invalido ou expirado. Entre novamente.', codigo: 'DESAFIO_INVALIDO' });
    }
    // Login em imposicao: em faixa alta o codigo de recuperacao nao vale, so o
    // do aplicativo. A previa nao grava evento e roda ANTES de conferir, entao
    // o codigo de recuperacao nao e gasto. Conta como uma tentativa do desafio,
    // para ninguem usar a recusa para sondar o risco sem limite. Erro da previa
    // tambem recusa (falha fechada).
    if (typeof recuperacao === 'string' && recuperacao.trim() && risco.modoAtual('login') === 'imposicao') {
      let recusar = true;
      try {
        const previa = await risco.avaliar(
          await contextoDaRequisicao(req, { momento: 'login', clienteId: d.clienteId }), { simular: true });
        recusar = atinge(faixaDoLogin(previa.motivos, previa.pontos), CFG_RISCO.RECUPERACAO_RECUSADA_A_PARTIR);
      } catch (err) {
        console.error('Falha na previa de risco da recuperacao:', err.message);
      }
      if (recusar) {
        await mfaServico.falhaNoDesafio(d.id);
        await registrarAuditoria({ clienteId: d.clienteId, acao: 'login_recuperacao_recusada_risco', ip: req.ip });
        return res.status(403).json({
          erro: 'Neste acesso, use o código do aplicativo autenticador.', codigo: 'RECUPERACAO_INDISPONIVEL',
        });
      }
    }
    let r;
    try {
      // O desafio e consumido na mesma transacao que confere o codigo: se a
      // conferencia passar mas o desafio ja tiver sido usado, nada fica gasto.
      r = await mfaServico.conferir(d.clienteId, { codigo, recuperacao }, { ativo: true }, async (c) => {
        if (!(await mfaServico.consumirDesafio(d.id, c))) {
          throw new mfaServico.ErroMfa('DESAFIO_INVALIDO', 'Desafio invalido ou expirado. Entre novamente.', 401);
        }
      });
    } catch (err) {
      if (!(err instanceof mfaServico.ErroMfa)) throw err;
      if (err.codigo === 'CODIGO_INVALIDO') {
        await mfaServico.falhaNoDesafio(d.id);
        await registrarAuditoria({ clienteId: d.clienteId, acao: 'login_mfa_falhou', detalhes: { falhas: err.falhas }, ip: req.ip });
        if (err.esperarSegundos > 0) {
          await notificacoes.enviar(d.clienteId, {
            tipo: 'mfa_bloqueado',
            titulo: 'Várias tentativas erradas do segundo fator',
            corpo: 'Alguém digitou o código errado várias vezes depois da sua senha. Se não foi você, troque a senha.',
          });
        }
      }
      const corpo = { erro: err.message, codigo: err.codigo };
      if (err.esperarSegundos > 0) corpo.esperarSegundos = err.esperarSegundos;
      return res.status(err.status).json(corpo);
    }

    const { rows } = await pool.query('SELECT * FROM clientes WHERE id = $1', [d.clienteId]);
    if (!rows[0]) return res.status(401).json({ erro: 'Desafio invalido ou expirado. Entre novamente.', codigo: 'DESAFIO_INVALIDO' });
    if (r.metodo === 'recuperacao') {
      const { codigosRestantes } = await mfaServico.estado(d.clienteId);
      await registrarAuditoria({ clienteId: d.clienteId, acao: 'mfa_recuperacao_usada', detalhes: { restantes: codigosRestantes }, ip: req.ip });
      await notificacoes.enviar(d.clienteId, {
        tipo: 'mfa_recuperacao_usada',
        titulo: 'Um código de recuperação foi usado',
        corpo: `Restam ${codigosRestantes} códigos. Se não foi você, troque a senha e gere códigos novos.`,
      });
    }
    return await concluirLogin(req, res, rows[0], { fator: r.metodo });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ erro: 'Erro ao autenticar.' });
  }
});

// Troca de dispositivo: com o limite cheio, o token recebido depois de senha e
// segundo fator encerra UM dispositivo escolhido e abre a sessao neste.
router.post('/login/trocar-dispositivo', limitarLogin, async (req, res) => {
  const { troca, dispositivoId } = req.body || {};
  try {
    const t = await trocaDispositivo.buscar(troca);
    if (!t) return res.status(401).json({ erro: 'A troca expirou. Entre novamente.', codigo: 'TROCA_INVALIDA' });
    if (typeof dispositivoId !== 'string' || !UUID.test(dispositivoId)) {
      return res.status(400).json({ erro: 'Escolha um dispositivo.', codigo: 'DISPOSITIVO_INVALIDO' });
    }
    // So dispositivos desta conta e que contam no limite; a lista e a mesma que o
    // cliente viu. Confere antes de gastar o token, para um engano nao queimar a troca.
    const lista = await sessao.listarDispositivos(t.clienteId, null);
    if (!lista.some((d) => d.id === dispositivoId)) {
      return res.status(404).json({ erro: 'Dispositivo nao encontrado.', codigo: 'DISPOSITIVO_INVALIDO' });
    }
    if (!(await trocaDispositivo.consumir(t.id))) {
      return res.status(401).json({ erro: 'A troca expirou. Entre novamente.', codigo: 'TROCA_INVALIDA' });
    }
    if (!(await sessao.revogarDispositivo(t.clienteId, dispositivoId))) {
      return res.status(409).json({ erro: 'Esse dispositivo ja foi encerrado. Entre novamente.', codigo: 'TROCA_INVALIDA' });
    }
    const { rows } = await pool.query('SELECT * FROM clientes WHERE id = $1', [t.clienteId]);
    if (!rows[0]) return res.status(401).json({ erro: 'A troca expirou. Entre novamente.', codigo: 'TROCA_INVALIDA' });
    await registrarAuditoria({
      clienteId: t.clienteId, acao: 'dispositivo_trocado', detalhes: { dispositivoEncerrado: dispositivoId }, ip: req.ip,
    });
    await notificacoes.enviar(t.clienteId, {
      tipo: 'dispositivo_trocado',
      titulo: 'Um dispositivo foi encerrado para entrar em outro',
      corpo: `${sessao.nomeDoDispositivo(req.get('User-Agent'))} entrou depois de você confirmar com o segundo fator. Se não foi você, troque a senha.`,
    });
    return await concluirLogin(req, res, rows[0], { fator: 'troca_dispositivo' });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ erro: 'Erro ao trocar o dispositivo.' });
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
    mfaConfiguracaoPendente: req.cliente.mfaPendente === true,
    dadosPendentes: req.cliente.dadosPendentes === true,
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
// de novo (reautenticacao, src/reautenticacao.js).

router.get('/dispositivos', exigirAutenticacao, async (req, res) => {
  try {
    res.json({ itens: await sessao.listarDispositivos(req.cliente.id, req.cliente.sessaoId) });
  } catch (err) {
    console.error(err);
    res.status(500).json({ erro: 'Erro ao listar dispositivos.' });
  }
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

router.delete('/dispositivos/:id', exigirAutenticacao, limitarSensiveis, conferirSenha, exigirStepUp('revogar_dispositivo'), async (req, res) => {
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

router.post('/sessoes/encerrar-outras', exigirAutenticacao, limitarSensiveis, conferirSenha, exigirStepUp('encerrar_outras'), async (req, res) => {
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
router.post('/senha', exigirAutenticacao, limitarSensiveis, conferirSenhaNo('senhaAtual'), exigirStepUp('trocar_senha', { semMfa: 'senha' }), async (req, res) => {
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
