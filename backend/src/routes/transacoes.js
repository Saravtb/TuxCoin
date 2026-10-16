const express = require('express');
const pixChave = require('../pixChave');
const { pool } = require('../db');
const { exigirAutenticacao, assinarTokenMidia } = require('../auth');
const { registrarAuditoria } = require('../auditoria');
const { gerarComprovantePDF } = require('../comprovante');
const blob = require('../blob');
const { limitarTransferencias } = require('../rateLimit');
const { moverSaldo, ErroMover } = require('../ledger');
const { contextoDaRequisicao } = require('../risco/contexto');
const mfaServico = require('../mfa/servico');
const stepupServico = require('../mfa/stepup');
const { notificacoes } = require('../contratos');

const router = express.Router();

const LIMITE_PADRAO = 20;
const LIMITE_MAXIMO = 100;

function formatarReais(centavos) {
  return (centavos / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

// "transferencias" = enviadas + recebidas (o extrato do front nao mostra
// deposito). Lista branca: o valor da query nunca vai direto pro SQL.
const FILTROS_TIPO = {
  deposito: ['deposito'],
  transferencia_enviada: ['transferencia_enviada'],
  transferencia_recebida: ['transferencia_recebida'],
  transferencias: ['transferencia_enviada', 'transferencia_recebida'],
};

// Le o ?desde= (data ISO) da query. undefined = sem filtro; null = invalido.
function lerDesde(valor) {
  if (valor === undefined || valor === '') return undefined;
  const data = new Date(String(valor));
  return Number.isNaN(data.getTime()) ? null : data;
}

// O driver "pg" retorna colunas BIGINT como string (para nao perder
// precisao em numeros grandes). Isso quebra "+" (vira concatenacao de
// texto) e comparacoes "<" (viram comparacao lexicografica). Por isso toda
// leitura de saldo/valor do banco passa por este helper antes de qualquer
// conta ou comparacao.
function paraInteiro(valor) {
  const n = Number(valor);
  return Number.isFinite(n) ? Math.trunc(n) : NaN;
}

// Extrato: sempre filtrado por req.cliente.id (nunca por um id vindo do
// corpo/query da requisicao). E aqui que o "historico isolado por cliente"
// pedido no enunciado e garantido.
//
// Paginado: ?pagina= (a partir de 1) e ?limite= (padrao 20, maximo 100).
// Filtros opcionais: ?tipo= (ver FILTROS_TIPO) e ?desde= (data ISO).
router.get('/', exigirAutenticacao, async (req, res) => {
  const pagina = Math.max(1, parseInt(req.query.pagina, 10) || 1);
  const limite = Math.min(LIMITE_MAXIMO, Math.max(1, parseInt(req.query.limite, 10) || LIMITE_PADRAO));

  const condicoes = ['t.cliente_id = $1'];
  const params = [req.cliente.id];

  if (req.query.tipo !== undefined) {
    const tipos = FILTROS_TIPO[req.query.tipo];
    if (!tipos) return res.status(400).json({ erro: 'Filtro de tipo invalido.' });
    params.push(tipos);
    condicoes.push(`t.tipo = ANY($${params.length})`);
  }

  const desde = lerDesde(req.query.desde);
  if (desde === null) return res.status(400).json({ erro: 'Data "desde" invalida.' });
  if (desde) {
    params.push(desde);
    condicoes.push(`t.criado_em >= $${params.length}`);
  }

  const where = condicoes.join(' AND ');
  try {
    const [itens, contagem] = await Promise.all([
      pool.query(
        `SELECT t.id, t.tipo, t.valor_centavos, t.saldo_apos_centavos, t.descricao, t.comprovante_url, t.criado_em
         FROM transacoes t
         WHERE ${where}
         ORDER BY t.criado_em DESC, t.id DESC
         LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, limite, (pagina - 1) * limite]
      ),
      pool.query(`SELECT COUNT(*) AS total FROM transacoes t WHERE ${where}`, params),
    ]);
    res.json({
      itens: itens.rows,
      pagina,
      limite,
      total: paraInteiro(contagem.rows[0].total),
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ erro: 'Erro ao buscar extrato.' });
  }
});

// Totais do periodo, calculados no banco. Com o extrato paginado o front
// nao tem mais todas as transacoes em maos pra somar sozinho.
router.get('/resumo', exigirAutenticacao, async (req, res) => {
  const desde = lerDesde(req.query.desde);
  if (desde === null) return res.status(400).json({ erro: 'Data "desde" invalida.' });

  const params = [req.cliente.id];
  let filtroData = '';
  if (desde) {
    params.push(desde);
    filtroData = 'AND criado_em >= $2';
  }

  try {
    const { rows } = await pool.query(
      `SELECT COUNT(*) AS quantidade,
              COALESCE(SUM(valor_centavos) FILTER (WHERE tipo = 'transferencia_enviada'), 0) AS enviado,
              COALESCE(SUM(valor_centavos) FILTER (WHERE tipo = 'transferencia_recebida'), 0) AS recebido
       FROM transacoes
       WHERE cliente_id = $1 ${filtroData}`,
      params
    );
    res.json({
      quantidade: paraInteiro(rows[0].quantidade),
      enviado_centavos: paraInteiro(rows[0].enviado),
      recebido_centavos: paraInteiro(rows[0].recebido),
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ erro: 'Erro ao buscar resumo.' });
  }
});

// Reemite o link de download do comprovante de uma transacao ja feita
// (o mesmo PDF gerado na hora da transferencia). Continua isolado por
// cliente: so quem participou da transacao pode pedir o link.
router.get('/:id/comprovante', exigirAutenticacao, async (req, res) => {
  // id nao numerico vira 404 aqui, em vez de erro do banco (500).
  if (!/^[0-9]{1,15}$/.test(req.params.id)) {
    return res.status(404).json({ erro: 'Comprovante nao encontrado.' });
  }
  try {
    const { rows } = await pool.query(
      'SELECT * FROM transacoes WHERE id = $1 AND cliente_id = $2',
      [req.params.id, req.cliente.id]
    );
    const transacao = rows[0];
    if (!transacao || !transacao.comprovante_url) {
      return res.status(404).json({ erro: 'Comprovante nao encontrado.' });
    }
    const token = assinarTokenMidia({
      clienteId: req.cliente.id,
      container: blob.CONTAINERS.COMPROVANTES,
      arquivo: transacao.comprovante_url,
    });
    res.json({ url: `/api/media/${token}` });
  } catch (err) {
    console.error(err);
    res.status(500).json({ erro: 'Erro ao gerar link do comprovante.' });
  }
});

// Texto livre aparece no extrato de OUTRA pessoa (WB-12): so texto simples,
// sem caracteres de controle, com tamanho maximo.
function limparDescricao(valor) {
  if (valor === undefined || valor === null || valor === '') return { ok: true, texto: null };
  if (typeof valor !== 'string') return { ok: false };
  const texto = valor.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (texto.length > 140) return { ok: false };
  return { ok: true, texto: texto || null };
}

const HTTP_POR_CODIGO = {
  VALOR_INVALIDO: [400, 'Informe um valor valido.'],
  LIMITE_OPERACAO: [400, 'Valor acima do limite por transferencia.'],
  LIMITE_DIARIO: [400, 'Limite diario de transferencias atingido.'],
  SALDO_INSUFICIENTE: [400, 'Saldo insuficiente.'],
  CHAVE_INVALIDA: [400, 'Requisicao sem chave de idempotencia valida. Recarregue a pagina e tente de novo.'],
  IDEMPOTENCIA_CONFLITO: [409, 'Esta tentativa ja foi usada com outros dados. Recarregue a pagina.'],
  CONTA_INVALIDA: [404, 'Cliente de destino nao encontrado.'],
  STEPUP_NECESSARIO: [403, 'Confirmacao adicional necessaria.'],
  RISCO_NEGADO: [403, 'Operacao nao autorizada.'],
};

// Transferencia entre dois clientes da propria plataforma (Pix simulado).
// O dinheiro so se move por moverSaldo (livro-razao, idempotencia, limites).
// O cabecalho Idempotency-Key identifica UMA intencao do usuario: repetir a
// chamada (clique duplo, nova tentativa apos timeout) nao transfere de novo.
// Gera o comprovante em PDF de forma sincrona, ja no retorno desta chamada.
router.post('/transferir', exigirAutenticacao, limitarTransferencias, async (req, res) => {
  const { valorCentavos, descricao } = req.body || {};
  // O destinatario se acha SO por chave Pix (tipoChave + chave), nunca por e-mail solto.
  const { tipoChave, chave: chaveBruta } = req.body || {};
  const chavePix = pixChave.TIPOS.includes(tipoChave) ? pixChave.normalizar(tipoChave, chaveBruta) : null;
  if (!chavePix || !Number.isSafeInteger(valorCentavos) || valorCentavos <= 0) {
    return res.status(400).json({ erro: 'Informe tipoChave, chave e valorCentavos (inteiro > 0).' });
  }
  const desc = limparDescricao(descricao);
  if (!desc.ok) return res.status(400).json({ erro: 'Descricao invalida (texto de ate 140 caracteres).' });

  const chave = req.get('Idempotency-Key');

  let origem;
  let destino;
  let contaOrigem;
  let contaDestino;
  try {
    const hashChave = pixChave.hashar(tipoChave, chavePix);
    const [o, d] = await Promise.all([
      pool.query(
        `SELECT c.*, k.id AS conta_id FROM clientes c
           JOIN contas k ON k.cliente_id = c.id AND k.tipo = 'corrente' WHERE c.id = $1`, [req.cliente.id]),
      pool.query(
        `SELECT c.*, k.id AS conta_id FROM chaves_pix p
           JOIN clientes c ON c.id = p.cliente_id
           JOIN contas k ON k.cliente_id = c.id AND k.tipo = 'corrente'
          WHERE p.valor_hash = $1`, [hashChave]),
    ]);
    origem = o.rows[0];
    destino = d.rows[0];
  } catch (err) {
    console.error(err);
    return res.status(500).json({ erro: 'Erro ao processar transferencia.' });
  }
  if (!origem) return res.status(404).json({ erro: 'Cliente de origem sem conta.' });
  // Conta encerrada (anonimizada) nao recebe: responde como se nao existisse.
  if (!destino || destino.senha_hash === '!removida') return res.status(404).json({ erro: 'Cliente de destino nao encontrado.' });
  if (destino.id === origem.id) {
    return res.status(400).json({ erro: 'Nao e possivel transferir para si mesmo.' });
  }
  contaOrigem = Number(origem.conta_id);
  contaDestino = Number(destino.conta_id);

  // Token de step-up (cabecalho X-StepUp-Token): uso unico, preso a esta sessao
  // e a esta acao. Se vier, e consumido aqui; o motor so o usa quando decidir
  // pedir confirmacao.
  let stepupConfirmado = false;
  const tokenStepUp = req.get('X-StepUp-Token');
  if (tokenStepUp) {
    try {
      stepupConfirmado = await stepupServico.consumir(tokenStepUp, {
        clienteId: req.cliente.id, sessaoId: req.cliente.sessaoId, acao: 'transferencia' });
    } catch (err) {
      console.error(err);
      return res.status(403).json({ erro: 'Confirmacao adicional indisponivel.', codigo: 'STEPUP_INDISPONIVEL' });
    }
    if (!stepupConfirmado) {
      return res.status(403).json({ erro: 'Confirmacao vencida ou invalida. Confirme de novo.', codigo: 'STEPUP_INVALIDO', acao: 'transferencia' });
    }
  }

  let resultado;
  try {
    resultado = await moverSaldo({
      origemContaId: contaOrigem,
      destinoContaId: contaDestino,
      valorCentavos,
      tipo: 'transferencia',
      clienteId: origem.id,
      chaveIdempotencia: chave,
    }, {
      ip: req.ip,
      stepupConfirmado,
      contextoRisco: await contextoDaRequisicao(req),
      // As duas linhas do extrato entram na mesma transacao do dinheiro.
      dentroDaTransacao: async (c, { operacaoId, saldoOrigemApos, saldoDestinoApos }) => {
        const enviada = await c.query(
          `INSERT INTO transacoes (cliente_id, cliente_destino_id, tipo, valor_centavos, saldo_apos_centavos, descricao, operacao_id)
           VALUES ($1, $2, 'transferencia_enviada', $3, $4, $5, $6) RETURNING *`,
          [origem.id, destino.id, valorCentavos, saldoOrigemApos, desc.texto || `Transferencia para ${destino.nome}`, operacaoId]);
        await c.query(
          `INSERT INTO transacoes (cliente_id, cliente_destino_id, tipo, valor_centavos, saldo_apos_centavos, descricao, operacao_id)
           VALUES ($1, $2, 'transferencia_recebida', $3, $4, $5, $6)`,
          [destino.id, origem.id, valorCentavos, saldoDestinoApos, desc.texto || `Transferencia de ${origem.nome}`, operacaoId]);
        return { transacaoOrigem: enviada.rows[0] };
      },
    });
  } catch (err) {
    if (err instanceof ErroMover && err.codigo === 'STEPUP_NECESSARIO') {
      // O motor pediu confirmacao. Quem tem MFA recebe o pedido do codigo; quem
      // nao tem, a orientacao de ativar (o MFA e o que destrava esta acao).
      let comMfa = false;
      try { comMfa = await mfaServico.ativoParaLogin(req.cliente.id); } catch { comMfa = false; }
      if (comMfa) {
        return res.status(403).json({ erro: 'Confirme com o codigo do seu aplicativo.', codigo: 'STEPUP_REQUERIDO', acao: 'transferencia' });
      }
      return res.status(403).json({
        erro: 'Para esta transferencia, ative a verificacao em duas etapas em Configuracoes.',
        codigo: 'MFA_NECESSARIO', acao: 'transferencia' });
    }
    if (err instanceof ErroMover && HTTP_POR_CODIGO[err.codigo]) {
      const [status, erro] = HTTP_POR_CODIGO[err.codigo];
      return res.status(status).json({ erro });
    }
    console.error(err);
    return res.status(500).json({ erro: 'Erro ao processar transferencia.' });
  }

  // Repeticao da mesma tentativa: devolve o resultado ja gravado, sem
  // gerar outro comprovante nem outra auditoria de transferencia.
  if (resultado.repetida) {
    const { rows } = await pool.query(
      `SELECT id, comprovante_url FROM transacoes
        WHERE operacao_id = $1 AND cliente_id = $2 AND tipo = 'transferencia_enviada'`,
      [resultado.operacaoId, origem.id]);
    const tx = rows[0];
    let url = null;
    if (tx && tx.comprovante_url) {
      url = `/api/media/${assinarTokenMidia({
        clienteId: origem.id, container: blob.CONTAINERS.COMPROVANTES, arquivo: tx.comprovante_url })}`;
    }
    return res.status(200).json({
      saldo_centavos: resultado.saldoOrigemApos,
      transacaoId: tx ? tx.id : null,
      comprovante_url_temporaria: url,
      repetida: true,
    });
  }

  const transacaoOrigem = resultado.extra.transacaoOrigem;

  // Comprovante e gerado depois do commit: se a geracao/upload falhar, a
  // transferencia em si ja esta valida e persistida (nao vale a pena
  // desfazer uma transferencia por causa do PDF).
  let comprovanteUrlTemporaria = null;
  try {
    const pdfBuffer = await gerarComprovantePDF({ transacao: transacaoOrigem, origem, destino });
    const nomeArquivo = `comprovante-${transacaoOrigem.id}.pdf`;
    await blob.subirArquivo(blob.CONTAINERS.COMPROVANTES, nomeArquivo, pdfBuffer, 'application/pdf');
    await pool.query('UPDATE transacoes SET comprovante_url = $1 WHERE id = $2', [
      nomeArquivo,
      transacaoOrigem.id,
    ]);
    const tokenComprovante = assinarTokenMidia({
      clienteId: origem.id,
      container: blob.CONTAINERS.COMPROVANTES,
      arquivo: nomeArquivo,
    });
    comprovanteUrlTemporaria = `/api/media/${tokenComprovante}`;
  } catch (err) {
    console.error('Falha ao gerar/subir comprovante:', err.message);
  }

  await registrarAuditoria({
    clienteId: origem.id,
    acao: 'transferencia',
    detalhes: { transacaoId: transacaoOrigem.id, operacaoId: resultado.operacaoId, destinoId: destino.id, valorCentavos },
    ip: req.ip,
  });

  // Avisa as duas pontas na central de notificacoes. enviar() nunca derruba a
  // requisicao: se falhar, a transferencia ja esta valida.
  const valorTexto = formatarReais(valorCentavos);
  await notificacoes.enviar(origem.id, {
    tipo: 'transferencia_enviada',
    titulo: `Transferência enviada: ${valorTexto}`,
    corpo: `Você enviou ${valorTexto} para ${destino.nome}.`,
  });
  await notificacoes.enviar(destino.id, {
    tipo: 'transferencia_recebida',
    titulo: `Transferência recebida: ${valorTexto}`,
    corpo: `Você recebeu ${valorTexto} de ${origem.nome}.`,
  });

  res.status(201).json({
    saldo_centavos: resultado.saldoOrigemApos,
    transacaoId: transacaoOrigem.id,
    comprovante_url_temporaria: comprovanteUrlTemporaria,
  });
});

module.exports = router;
