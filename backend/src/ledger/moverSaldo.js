// Unica funcao que move dinheiro (roadmap 4.4). Nenhuma rota altera saldo
// por conta propria.
//
// O que ela garante, nesta ordem:
//  1. valida valor (inteiro positivo, com teto), tipo e chave de idempotencia;
//  2. se a chave de idempotencia ja tem resultado, devolve ele; senao consulta
//     o motor de risco (modo observacao nao bloqueia);
//  3. abre UMA transacao; registra a operacao (idempotencia resolvida pelo
//     indice unico do banco, mesmo com pedidos simultaneos);
//  4. trava as duas contas em ORDEM DE ID (sem deadlock em transferencias
//     cruzadas);
//  5. confere dono da conta de origem, saldo e limite diario;
//  6. grava os dois lancamentos (debito e credito) e atualiza os saldos;
//  7. registra a auditoria depois do commit.
// Correcao de erro e feita por estorno (lancamento contrario), nunca por
// UPDATE ou DELETE.
const crypto = require('crypto');
const { pool: poolPadrao } = require('../db');
const cfg = require('./config');
const { ErroMover } = require('./erros');

const inteiro = (v) => Number(v); // o pg devolve BIGINT como string

function validar({ origemContaId, destinoContaId, valorCentavos, tipo, chaveIdempotencia, clienteId }) {
  if (!Number.isSafeInteger(valorCentavos) || valorCentavos <= 0) {
    throw new ErroMover('VALOR_INVALIDO', 'Valor invalido.');
  }
  if (valorCentavos > cfg.LIMITE_OPERACAO_CENTAVOS) {
    throw new ErroMover('LIMITE_OPERACAO', 'Valor acima do limite por operacao.');
  }
  if (!Number.isSafeInteger(origemContaId) || !Number.isSafeInteger(destinoContaId)) {
    throw new ErroMover('CONTA_INVALIDA', 'Conta invalida.');
  }
  if (origemContaId === destinoContaId) {
    throw new ErroMover('CONTA_INVALIDA', 'Origem e destino nao podem ser a mesma conta.');
  }
  if (!cfg.TIPOS.includes(tipo)) {
    throw new ErroMover('TIPO_INVALIDO', 'Tipo de operacao invalido.');
  }
  if (clienteId != null && !cfg.CHAVE_IDEMPOTENCIA.test(chaveIdempotencia || '')) {
    throw new ErroMover('CHAVE_INVALIDA', 'Chave de idempotencia ausente ou invalida.');
  }
}

function hashRequisicao({ origemContaId, destinoContaId, valorCentavos, tipo }) {
  return crypto.createHash('sha256')
    .update(JSON.stringify([origemContaId, destinoContaId, valorCentavos, tipo]))
    .digest('hex');
}

async function auditar(opts, evento) {
  try {
    const registrar = opts.auditoria || require('../auditoria').registrarAuditoria;
    await registrar(evento);
  } catch (err) {
    console.error('Falha ao auditar mover saldo:', err.message);
  }
}

// opts (para testes e integracao): pool, risco, auditoria, ip, interno.
//   interno: true libera a checagem de dono da origem (rendimento, saldo
//   inicial, estorno), nunca vindo de requisicao do cliente.
async function moverSaldo(args, opts = {}) {
  const pool = opts.pool || poolPadrao;
  const risco = opts.risco || require('../contratos/risco');
  const { origemContaId, destinoContaId, valorCentavos, tipo, clienteId = null,
    chaveIdempotencia = null, operacaoOriginalId = null } = args;

  try {
    validar(args);
    if (tipo === 'estorno' && (!opts.interno || !operacaoOriginalId)) {
      throw new ErroMover('TIPO_INVALIDO', 'Estorno so e feito pelo sistema, a partir de uma operacao.');
    }

    // Repeticao de uma tentativa que ja deu certo (clique duplo, nova tentativa
    // depois de um timeout): devolve o resultado gravado ANTES de consultar o
    // risco. Senao o proprio historico da operacao (ex.: valor perto do limite)
    // poderia pedir confirmacao ou negar a repeticao, e a pessoa acharia que a
    // transferencia falhou quando o dinheiro ja saiu.
    if (clienteId != null && chaveIdempotencia) {
      const { rows: [anterior] } = await pool.query(
        `SELECT estado, hash_requisicao, resposta FROM operacoes
          WHERE cliente_id = $1 AND chave_idempotencia = $2`, [clienteId, chaveIdempotencia]);
      if (anterior) {
        if (anterior.hash_requisicao !== hashRequisicao(args)) {
          throw new ErroMover('IDEMPOTENCIA_CONFLITO', 'Esta chave ja foi usada com outros dados.');
        }
        if (anterior.estado === 'concluida' && anterior.resposta) {
          return { ...anterior.resposta, repetida: true };
        }
      }
    }

    const avaliacao = await risco.avaliar({
      momento: 'acao', acao: tipo, clienteId, valorCentavos, ip: opts.ip,
      origemContaId, destinoContaId, ...opts.contextoRisco,
    });
    if (avaliacao.decisao === 'negar') {
      throw new ErroMover('RISCO_NEGADO', 'Operacao nao autorizada.', { motivos: avaliacao.motivos });
    }
    // opts.stepupConfirmado: a rota ja consumiu um token de step-up valido para
    // esta acao. Vale so para 'stepup'; 'negar' continua negando.
    if (avaliacao.decisao === 'stepup' && !opts.stepupConfirmado) {
      throw new ErroMover('STEPUP_NECESSARIO', 'Confirmacao adicional necessaria.', { motivos: avaliacao.motivos });
    }

    const hash = hashRequisicao(args);
    const c = await pool.connect();
    let resultado;
    let extra;
    try {
      await c.query('BEGIN');

      // Idempotencia: o indice unico decide quem chegou primeiro.
      const ins = await c.query(
        `INSERT INTO operacoes (cliente_id, tipo, chave_idempotencia, hash_requisicao, operacao_original_id)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (cliente_id, chave_idempotencia) WHERE chave_idempotencia IS NOT NULL
         DO NOTHING RETURNING id`,
        [clienteId, tipo, chaveIdempotencia, hash, operacaoOriginalId]);

      if (!ins.rows[0]) {
        const ex = await c.query(
          `SELECT id, estado, hash_requisicao, resposta FROM operacoes
           WHERE cliente_id = $1 AND chave_idempotencia = $2`, [clienteId, chaveIdempotencia]);
        await c.query('ROLLBACK');
        const op = ex.rows[0];
        if (op.hash_requisicao !== hash) {
          throw new ErroMover('IDEMPOTENCIA_CONFLITO', 'Esta chave ja foi usada com outros dados.');
        }
        return { ...op.resposta, repetida: true };
      }
      const operacaoId = ins.rows[0].id;

      // Trava em ordem de id.
      const ids = [origemContaId, destinoContaId].sort((a, b) => a - b);
      const { rows: contas } = await c.query(
        `SELECT id, cliente_id, tipo, saldo_centavos FROM contas
         WHERE id = ANY($1) ORDER BY id FOR UPDATE`, [ids]);
      const origem = contas.find((x) => x.id == origemContaId);
      const destino = contas.find((x) => x.id == destinoContaId);
      if (!origem || !destino) throw new ErroMover('CONTA_INVALIDA', 'Conta nao encontrada.');

      // Conta de cliente encerrado nao recebe nada. O encerramento trava as contas
      // e so segue com saldo zero; esta checagem, feita depois de travar, fecha a
      // janela de uma transferencia que chegasse no mesmo instante.
      if (destino.cliente_id != null) {
        const { rowCount } = await c.query(
          `SELECT 1 FROM clientes WHERE id = $1 AND senha_hash = '!removida'`, [destino.cliente_id]);
        if (rowCount) throw new ErroMover('CONTA_INVALIDA', 'Conta nao encontrada.');
      }

      if (!opts.interno && (clienteId == null || origem.cliente_id !== clienteId)) {
        throw new ErroMover('CONTA_INVALIDA', 'Conta nao encontrada.'); // mesma resposta: nao revela existencia
      }

      const saldoOrigem = inteiro(origem.saldo_centavos);
      if (origem.tipo !== 'sistema' && saldoOrigem < valorCentavos) {
        throw new ErroMover('SALDO_INSUFICIENTE', 'Saldo insuficiente.');
      }

      if (cfg.TIPOS_COM_LIMITE.includes(tipo) && !opts.interno && clienteId != null) {
        const { rows: [{ total }] } = await c.query(
          `SELECT COALESCE(SUM(l.valor_centavos), 0) AS total
             FROM lancamentos l
             JOIN operacoes o ON o.id = l.operacao_id
             JOIN contas k ON k.id = l.conta_id
            WHERE k.cliente_id = $1 AND l.sentido = 'D' AND o.estado = 'concluida'
              AND o.tipo = ANY($2)
              AND (l.criado_em AT TIME ZONE $3)::date = (now() AT TIME ZONE $3)::date`,
          [clienteId, cfg.TIPOS_COM_LIMITE, cfg.FUSO_DIA]);
        if (inteiro(total) + valorCentavos > cfg.LIMITE_DIARIO_CENTAVOS) {
          throw new ErroMover('LIMITE_DIARIO', 'Limite diario atingido.');
        }
      }

      const novoOrigem = saldoOrigem - valorCentavos;
      const novoDestino = inteiro(destino.saldo_centavos) + valorCentavos;
      await c.query('UPDATE contas SET saldo_centavos = $1 WHERE id = $2', [novoOrigem, origem.id]);
      await c.query('UPDATE contas SET saldo_centavos = $1 WHERE id = $2', [novoDestino, destino.id]);
      await c.query(
        `INSERT INTO lancamentos (operacao_id, conta_id, sentido, valor_centavos, saldo_apos_centavos)
         VALUES ($1, $2, 'D', $3, $4), ($1, $5, 'C', $3, $6)`,
        [operacaoId, origem.id, valorCentavos, novoOrigem, destino.id, novoDestino]);

      if (tipo === 'estorno') {
        const marcou = await c.query(
          `UPDATE operacoes SET estado = 'estornada', atualizada_em = now()
            WHERE id = $1 AND estado = 'concluida'`, [operacaoOriginalId]);
        if (marcou.rowCount !== 1) {
          throw new ErroMover('ESTORNO_INVALIDO', 'Operacao original nao pode ser estornada.');
        }
      }

      resultado = { operacaoId, valorCentavos, tipo, saldoOrigemApos: novoOrigem };
      // Gancho para gravar dados da propria funcionalidade (ex.: linhas do
      // extrato) na MESMA transacao do dinheiro: ou tudo vale, ou nada.
      if (opts.dentroDaTransacao) {
        extra = await opts.dentroDaTransacao(c, { operacaoId, origem, destino, saldoOrigemApos: novoOrigem, saldoDestinoApos: novoDestino });
      }
      await c.query(
        `UPDATE operacoes SET estado = 'concluida', resposta = $2, atualizada_em = now() WHERE id = $1`,
        [operacaoId, JSON.stringify(resultado)]);
      await c.query('COMMIT');
    } catch (err) {
      await c.query('ROLLBACK').catch(() => {});
      if (err.code === '23505' && tipo === 'estorno') {
        throw new ErroMover('ESTORNO_INVALIDO', 'Operacao ja foi estornada.');
      }
      throw err;
    } finally {
      c.release();
    }

    await auditar(opts, {
      clienteId, acao: 'mover_saldo',
      detalhes: { operacaoId: resultado.operacaoId, tipo, valorCentavos, origemContaId, destinoContaId },
      ip: opts.ip || null,
    });
    return { ...resultado, repetida: false, extra };
  } catch (err) {
    if (err instanceof ErroMover) {
      await auditar(opts, {
        clienteId, acao: 'mover_saldo_recusado',
        detalhes: { motivo: err.codigo, tipo, valorCentavos },
        ip: opts.ip || null,
      });
    }
    throw err;
  }
}

module.exports = { moverSaldo };
