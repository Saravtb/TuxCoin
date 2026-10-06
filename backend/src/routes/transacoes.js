const express = require('express');
const { pool } = require('../db');
const { exigirAutenticacao, assinarTokenMidia } = require('../auth');
const { registrarAuditoria } = require('../auditoria');
const { gerarComprovantePDF } = require('../comprovante');
const blob = require('../blob');
const { limitarTransferencias } = require('../rateLimit');

const router = express.Router();

const LIMITE_PADRAO = 20;
const LIMITE_MAXIMO = 100;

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
        `SELECT t.id, t.tipo, t.valor_centavos, t.saldo_apos_centavos, t.descricao, t.comprovante_url, t.criado_em,
                c.email AS email_destino
         FROM transacoes t
         LEFT JOIN clientes c ON c.id = t.cliente_destino_id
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

// Transferencia entre dois clientes da propria plataforma (Pix simulado).
// Gera o comprovante em PDF de forma sincrona, ja no retorno desta
// chamada, como decidido pela equipe.
router.post('/transferir', exigirAutenticacao, limitarTransferencias, async (req, res) => {
  const { emailDestino, valorCentavos, descricao } = req.body || {};
  const valor = paraInteiro(valorCentavos);
  if (!emailDestino || !Number.isFinite(valor) || valor <= 0) {
    return res.status(400).json({ erro: 'Informe emailDestino e valorCentavos (> 0).' });
  }

  const client = await pool.connect();
  let transacaoOrigem;
  let origem;
  let destino;
  try {
    await client.query('BEGIN');

    const origemRes = await client.query('SELECT * FROM clientes WHERE id = $1 FOR UPDATE', [
      req.cliente.id,
    ]);
    origem = origemRes.rows[0];

    const destinoRes = await client.query(
      'SELECT * FROM clientes WHERE email = $1 FOR UPDATE',
      [emailDestino]
    );
    destino = destinoRes.rows[0];

    if (!destino) {
      await client.query('ROLLBACK');
      return res.status(404).json({ erro: 'Cliente de destino nao encontrado.' });
    }
    if (destino.id === origem.id) {
      await client.query('ROLLBACK');
      return res.status(400).json({ erro: 'Nao e possivel transferir para si mesmo.' });
    }

    const saldoOrigemAtual = paraInteiro(origem.saldo_centavos);
    const saldoDestinoAtual = paraInteiro(destino.saldo_centavos);

    if (saldoOrigemAtual < valor) {
      await client.query('ROLLBACK');
      return res.status(400).json({ erro: 'Saldo insuficiente.' });
    }

    const novoSaldoOrigem = saldoOrigemAtual - valor;
    const novoSaldoDestino = saldoDestinoAtual + valor;

    await client.query('UPDATE clientes SET saldo_centavos = $1 WHERE id = $2', [
      novoSaldoOrigem,
      origem.id,
    ]);
    await client.query('UPDATE clientes SET saldo_centavos = $1 WHERE id = $2', [
      novoSaldoDestino,
      destino.id,
    ]);

    const origemTxRes = await client.query(
      `INSERT INTO transacoes (cliente_id, cliente_destino_id, tipo, valor_centavos, saldo_apos_centavos, descricao)
       VALUES ($1, $2, 'transferencia_enviada', $3, $4, $5)
       RETURNING *`,
      [origem.id, destino.id, valor, novoSaldoOrigem, descricao || `Transferencia para ${destino.nome}`]
    );
    transacaoOrigem = origemTxRes.rows[0];

    await client.query(
      `INSERT INTO transacoes (cliente_id, cliente_destino_id, tipo, valor_centavos, saldo_apos_centavos, descricao)
       VALUES ($1, $2, 'transferencia_recebida', $3, $4, $5)`,
      [destino.id, origem.id, valor, novoSaldoDestino, descricao || `Transferencia de ${origem.nome}`]
    );

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    console.error(err);
    return res.status(500).json({ erro: 'Erro ao processar transferencia.' });
  } finally {
    client.release();
  }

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
    detalhes: { transacaoId: transacaoOrigem.id, destinoId: destino.id, valorCentavos: valor },
    ip: req.ip,
  });

  res.status(201).json({
    saldo_centavos: paraInteiro(origem.saldo_centavos) - valor,
    transacaoId: transacaoOrigem.id,
    comprovante_url_temporaria: comprovanteUrlTemporaria,
  });
});

module.exports = router;
