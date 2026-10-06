const express = require('express');
const { pool } = require('../db');
const { exigirAutenticacao, assinarTokenMidia } = require('../auth');
const { registrarAuditoria } = require('../auditoria');
const { gerarComprovantePDF } = require('../comprovante');
const blob = require('../blob');

const router = express.Router();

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
router.get('/', exigirAutenticacao, async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT t.id, t.tipo, t.valor_centavos, t.saldo_apos_centavos, t.descricao, t.comprovante_url, t.criado_em,
              c.email AS email_destino
       FROM transacoes t
       LEFT JOIN clientes c ON c.id = t.cliente_destino_id
       WHERE t.cliente_id = $1
       ORDER BY t.criado_em DESC`,
      [req.cliente.id]
    );
    res.json(rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ erro: 'Erro ao buscar extrato.' });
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
router.post('/transferir', exigirAutenticacao, async (req, res) => {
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
