// Gerenciamento do segundo fator (TOTP), sempre dentro de uma sessao aberta.
// A etapa do codigo no LOGIN fica em routes/auth.js (/login/mfa).
//
// Cada acao que muda a protecao da conta pede a senha de novo e, quando o MFA
// ja esta ativo, tambem um segundo fator. Isso e o que o step-up vai cobrir de
// ponta a ponta no PR seguinte; ate la, estas rotas ja nao dependem de sessao
// roubada sozinha.
const express = require('express');
const { exigirAutenticacao } = require('../auth');
const { registrarAuditoria } = require('../auditoria');
const { limitarSensiveis } = require('../rateLimit');
const { notificacoes } = require('../contratos');
const { conferirSenha } = require('../reautenticacao');
const sessao = require('../sessao');
const mfa = require('../mfa/servico');
const stepup = require('../mfa/stepup');
const mfaObrigatorio = require('../mfa/obrigatorio');

const router = express.Router();
router.use(exigirAutenticacao);

function responderErro(res, err) {
  if (err instanceof mfa.ErroMfa) {
    const corpo = { erro: err.message, codigo: err.codigo };
    if (err.esperarSegundos > 0) corpo.esperarSegundos = err.esperarSegundos;
    return res.status(err.status).json(corpo);
  }
  console.error(err);
  return res.status(500).json({ erro: 'Erro ao processar o segundo fator.' });
}

const fatorDoCorpo = (req) => ({ codigo: (req.body || {}).codigo, recuperacao: (req.body || {}).recuperacao });

router.get('/', async (req, res) => {
  try {
    res.json(await mfa.estado(req.cliente.id));
  } catch (err) {
    responderErro(res, err);
  }
});

// Passo 1: gera um segredo novo (ainda nao vale) e devolve o que o app
// autenticador precisa. So aparece aqui, uma vez.
router.post('/iniciar', limitarSensiveis, conferirSenha, async (req, res) => {
  try {
    const r = await mfa.iniciar(req.cliente.id, req.cliente.email);
    await registrarAuditoria({ clienteId: req.cliente.id, acao: 'mfa_iniciado', ip: req.ip });
    res.json({ segredo: r.segredo, uri: r.uri });
  } catch (err) {
    responderErro(res, err);
  }
});

// Passo 2: o primeiro codigo correto ativa o segundo fator e entrega os
// codigos de recuperacao, que nao voltam a ser mostrados.
router.post('/ativar', limitarSensiveis, async (req, res) => {
  try {
    const codigosRecuperacao = await mfa.ativar(req.cliente.id, (req.body || {}).codigo);
    await registrarAuditoria({ clienteId: req.cliente.id, acao: 'mfa_ativado', ip: req.ip });
    await notificacoes.enviar(req.cliente.id, {
      tipo: 'mfa_ativado',
      titulo: 'Segundo fator ativado',
      corpo: 'Daqui em diante, o login pede o código do seu app autenticador. Guarde os códigos de recuperação.',
    });
    res.json({ ok: true, codigosRecuperacao });
  } catch (err) {
    if (err instanceof mfa.ErroMfa && err.codigo === 'CODIGO_INVALIDO') {
      await registrarAuditoria({ clienteId: req.cliente.id, acao: 'mfa_ativacao_falhou', ip: req.ip });
    }
    responderErro(res, err);
  }
});

// Trocar o aplicativo autenticador sem desligar o segundo fator (celular novo,
// outro aplicativo). Serve tambem para conta com MFA obrigatorio, que nao pode
// desativar. Passo 1: senha mais o fator ATUAL (codigo do app antigo ou codigo
// de recuperacao). O segredo novo so passa a valer no passo 2.
router.post('/trocar/iniciar', limitarSensiveis, conferirSenha, async (req, res) => {
  try {
    const r = await mfa.trocarIniciar(req.cliente.id, req.cliente.email, fatorDoCorpo(req));
    await registrarAuditoria({ clienteId: req.cliente.id, acao: 'mfa_troca_iniciada', ip: req.ip });
    res.json({ segredo: r.segredo, uri: r.uri });
  } catch (err) {
    if (err instanceof mfa.ErroMfa && err.codigo === 'CODIGO_INVALIDO') {
      await registrarAuditoria({ clienteId: req.cliente.id, acao: 'mfa_troca_falhou', ip: req.ip });
    }
    responderErro(res, err);
  }
});

// Passo 2: o primeiro codigo certo do aplicativo novo conclui a troca. O app
// antigo deixa de valer e as outras sessoes caem, porque a protecao mudou.
router.post('/trocar/confirmar', limitarSensiveis, async (req, res) => {
  try {
    await mfa.trocarConfirmar(req.cliente.id, (req.body || {}).codigo);
    const encerradas = await sessao.encerrarSessoesDoCliente(
      req.cliente.id, 'mfa_trocado', { exceto: req.cliente.sessaoId });
    await registrarAuditoria({
      clienteId: req.cliente.id, acao: 'mfa_trocado', detalhes: { sessoesEncerradas: encerradas }, ip: req.ip,
    });
    await notificacoes.enviar(req.cliente.id, {
      tipo: 'mfa_trocado',
      titulo: 'Aplicativo autenticador trocado',
      corpo: 'O login passou a pedir o código do novo aplicativo. Os outros dispositivos foram desconectados. Se não foi você, troque a senha.',
    });
    res.json({ ok: true, encerradas });
  } catch (err) {
    if (err instanceof mfa.ErroMfa && err.codigo === 'CODIGO_INVALIDO') {
      await registrarAuditoria({ clienteId: req.cliente.id, acao: 'mfa_troca_falhou', ip: req.ip });
    }
    responderErro(res, err);
  }
});

// Desativar: senha mais um segundo fator. Encerra as outras sessoes, porque a
// protecao da conta mudou.
router.post('/desativar', limitarSensiveis, conferirSenha, async (req, res) => {
  try {
    // Conta com MFA obrigatorio nao pode voltar a ficar so com a senha.
    if (await mfaObrigatorio.obrigatorio(req.cliente.id)) {
      return res.status(403).json({
        erro: 'Esta conta exige verificação em duas etapas e ela não pode ser desativada.',
        codigo: 'MFA_OBRIGATORIO',
      });
    }
    await mfa.desativar(req.cliente.id, fatorDoCorpo(req));
    const encerradas = await sessao.encerrarSessoesDoCliente(
      req.cliente.id, 'mfa_desativado', { exceto: req.cliente.sessaoId });
    await registrarAuditoria({
      clienteId: req.cliente.id, acao: 'mfa_desativado', detalhes: { sessoesEncerradas: encerradas }, ip: req.ip,
    });
    await notificacoes.enviar(req.cliente.id, {
      tipo: 'mfa_desativado',
      titulo: 'Segundo fator desativado',
      corpo: 'O login voltou a pedir só a senha. Os outros dispositivos foram desconectados. Se não foi você, troque a senha.',
    });
    res.json({ ok: true, encerradas });
  } catch (err) {
    responderErro(res, err);
  }
});

// Step-up: troca um segundo fator correto por um token de uso unico, valido
// por 5 minutos, preso a esta sessao e a UMA acao (cabecalho X-StepUp-Token na
// chamada seguinte). Nao pede a senha: a sessao ja esta autenticada e o que
// se prova aqui e o segundo fator.
router.post('/stepup', limitarSensiveis, async (req, res) => {
  const acao = (req.body || {}).acao;
  try {
    const t = await stepup.emitir(req.cliente.id, req.cliente.sessaoId, acao, fatorDoCorpo(req));
    await registrarAuditoria({ clienteId: req.cliente.id, acao: 'stepup_emitido', detalhes: { acao }, ip: req.ip });
    res.json({ token: t.token, expiraEmSegundos: t.expiraEmSegundos });
  } catch (err) {
    if (err instanceof mfa.ErroMfa && err.codigo === 'CODIGO_INVALIDO') {
      await registrarAuditoria({ clienteId: req.cliente.id, acao: 'stepup_falhou', detalhes: { acao }, ip: req.ip });
    }
    responderErro(res, err);
  }
});

// Codigos novos: os antigos deixam de valer.
router.post('/codigos-recuperacao', limitarSensiveis, conferirSenha, async (req, res) => {
  try {
    const codigosRecuperacao = await mfa.regenerarCodigos(req.cliente.id, fatorDoCorpo(req));
    await registrarAuditoria({ clienteId: req.cliente.id, acao: 'mfa_codigos_regenerados', ip: req.ip });
    await notificacoes.enviar(req.cliente.id, {
      tipo: 'mfa_codigos_regenerados',
      titulo: 'Códigos de recuperação renovados',
      corpo: 'Os códigos antigos deixaram de valer. Se não foi você, troque a senha.',
    });
    res.json({ ok: true, codigosRecuperacao });
  } catch (err) {
    responderErro(res, err);
  }
});

module.exports = router;
