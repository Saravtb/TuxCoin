// Consulta aos logs de auditoria pela API (fase 2a). Mesmos filtros do script
// db/consultarAuditoria.js, so para quem esta em AUDITORES_IDS e sempre com
// step-up. Quem nao e auditor recebe 404, igual a uma rota que nao existe.
// Cada consulta fica registrada na propria auditoria (auditoria_consultada).
const express = require('express');
const rateLimit = require('express-rate-limit');
const { exigirAutenticacao } = require('../auth');
const {
  registrarAuditoria, consultarAuditoria, validarFiltrosConsulta, sanitizar,
} = require('../auditoria');
const { stepup } = require('../contratos');
const { resumirFiltros } = require('../../db/consultarAuditoria');

const router = express.Router();

// Ids separados por virgula. Lista vazia ou ausente: ninguem e auditor. Lida a
// cada requisicao, para valer sem reiniciar quando a Application Setting muda.
function ehAuditor(clienteId) {
  const ids = String(process.env.AUDITORES_IDS || '')
    .split(',').map((s) => s.trim()).filter(Boolean);
  return ids.includes(String(clienteId));
}

function exigirAuditor(req, res, next) {
  if (!ehAuditor(req.cliente.id)) return res.status(404).json({ erro: 'Nao encontrado.' });
  return next();
}

// Por auditor autenticado (precisa vir depois de exigirAutenticacao).
const limitarConsultaAuditoria = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => String(req.cliente.id),
  message: { erro: 'Muitas consultas a auditoria. Tente novamente mais tarde.' },
});

const FILTROS = ['clienteId', 'acao', 'ip', 'de', 'ate', 'limite', 'cursor'];

router.get('/', exigirAutenticacao, exigirAuditor, stepup.exigirStepUp('consultar_auditoria'),
  limitarConsultaAuditoria, async (req, res) => {
    const brutos = {};
    for (const nome of FILTROS) {
      // Parametro repetido (?acao=a&acao=b) chega como lista: fica de fora e o
      // validador nao recebe nada alem de texto.
      if (typeof req.query[nome] === 'string') brutos[nome] = req.query[nome];
      else if (req.query[nome] !== undefined) return res.status(400).json({ erro: `${nome} invalido.` });
    }
    const agora = new Date();
    // Valida antes para separar filtro errado (400) de falha do banco (500).
    try {
      validarFiltrosConsulta(brutos, agora);
    } catch (err) {
      return res.status(400).json({ erro: err.message });
    }
    try {
      const r = await consultarAuditoria(brutos, { agora });
      await registrarAuditoria({
        clienteId: req.cliente.id,
        acao: 'auditoria_consultada',
        detalhes: { origem: 'api', filtros: resumirFiltros(r.filtros), quantidade: r.registros.length },
        ip: req.ip,
      });
      // TODO: mascarar o ip dos registros (decisao do time pendente). Por
      // enquanto vai como esta no banco.
      res.set('Cache-Control', 'no-store');
      res.json({ registros: r.registros, proximoCursor: r.proximoCursor });
    } catch (err) {
      console.error('Erro ao consultar a auditoria:', sanitizar(String(err && err.message)).slice(0, 200));
      res.status(500).json({ erro: 'Erro ao consultar a auditoria.' });
    }
  });

module.exports = router;
