// Encerramento da conta pelo proprio cliente (LGPD: direito a eliminacao).
//
// O livro-razao e a auditoria sao imutaveis, entao a conta nao some: o cliente e
// ANONIMIZADO. Nome e e-mail viram valores sem relacao com a pessoa, a senha
// deixa de funcionar, os dados pessoais de acesso (dispositivos, sessoes, MFA,
// notificacoes) sao apagados ou esvaziados, e o historico financeiro fica sem
// identificar ninguem. A pessoa pode abrir uma conta nova com o mesmo e-mail.
//
// Regras: so com saldo zero em todas as contas e sem operacao pendente. Tudo
// numa transacao, com as contas travadas, para nenhum credito chegar no meio.
// Roda com o usuario do app (sem DDL e sem DELETE onde ele nao tem): o que o app
// nao pode apagar e esvaziado por UPDATE. Eventos de risco e auditoria seguem a
// retencao propria (npm run risco:purgar apaga eventos com mais de 90 dias).
const crypto = require('crypto');
const { pool: poolPadrao } = require('./db');

class ErroEncerramento extends Error {
  constructor(codigo, mensagem, status = 400, extra = {}) {
    super(mensagem);
    this.codigo = codigo; this.status = status; Object.assign(this, extra);
  }
}

// Tabelas que o app pode apagar por completo.
const APAGAR = ['troca_dispositivo', 'redefinicoes_senha', 'trocas_email', 'chaves_pix', 'mfa_stepup',
  'mfa_codigos_recuperacao', 'mfa_desafios', 'mfa_totp'];

// Devolve { emailAntigo } (para o aviso). Lanca ErroEncerramento.
async function encerrar(clienteId, pool = poolPadrao) {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const { rows: [cli] } = await c.query('SELECT id, email, senha_hash FROM clientes WHERE id = $1 FOR UPDATE', [clienteId]);
    if (!cli) throw new ErroEncerramento('NAO_ENCONTRADA', 'Conta não encontrada.', 404);
    if (cli.senha_hash === '!removida') throw new ErroEncerramento('JA_ENCERRADA', 'Esta conta já foi encerrada.', 409);

    const { rows: contas } = await c.query('SELECT id, saldo_centavos FROM contas WHERE cliente_id = $1 ORDER BY id FOR UPDATE', [clienteId]);
    const saldo = contas.reduce((t, k) => t + Number(k.saldo_centavos), 0);
    if (saldo !== 0) {
      throw new ErroEncerramento('SALDO_NAO_ZERO',
        'Para encerrar a conta, o saldo precisa estar zerado. Transfira ou use o dinheiro antes.', 409, { saldoCentavos: saldo });
    }
    const { rowCount: pendentes } = await c.query(
      `SELECT 1 FROM operacoes WHERE cliente_id = $1 AND estado = 'pendente'`, [clienteId]);
    if (pendentes) {
      throw new ErroEncerramento('OPERACAO_PENDENTE', 'Há uma operação em andamento. Tente de novo em instantes.', 409);
    }

    // Sessoes e refresh tokens: encerra e tira o que identifica.
    await c.query(
      `UPDATE refresh_tokens SET usado_em = COALESCE(usado_em, now())
        WHERE sessao_id IN (SELECT id FROM sessoes WHERE cliente_id = $1)`, [clienteId]);
    await c.query(
      `UPDATE sessoes SET encerrada_em = COALESCE(encerrada_em, now()),
              motivo_encerramento = COALESCE(motivo_encerramento, 'conta_encerrada'),
              ip_faixa = NULL, agente_hash = NULL
        WHERE cliente_id = $1`, [clienteId]);
    await c.query(
      `UPDATE dispositivos SET revogado_em = COALESCE(revogado_em, now()), nome_exibicao = NULL, fingerprint_hash = NULL
        WHERE cliente_id = $1`, [clienteId]);
    await c.query(`UPDATE notificacoes SET titulo = 'Removida', corpo = NULL, lida_em = COALESCE(lida_em, now()) WHERE cliente_id = $1`, [clienteId]);
    for (const t of APAGAR) await c.query(`DELETE FROM ${t} WHERE cliente_id = $1`, [clienteId]);

    // O e-mail anonimizado e aleatorio e do dominio reservado .invalid: ninguem
    // consegue digita-lo para transferir ou entrar, e o original fica livre.
    const anonimo = `encerrada-${crypto.randomBytes(12).toString('hex')}@encerrada.invalid`;
    await c.query(
      `UPDATE clientes SET nome = 'Conta encerrada', email = $2, senha_hash = '!removida',
              avatar_url = NULL, mfa_obrigatorio = false,
              cpf_cifrado = NULL, cpf_hash = NULL, cpf_final = NULL, data_nascimento = NULL, telefone = NULL,
              cep = NULL, logradouro = NULL, numero_endereco = NULL, complemento = NULL, bairro = NULL,
              cidade = NULL, uf = NULL, dados_obrigatorios = false
        WHERE id = $1`, [clienteId, anonimo]);
    await c.query('COMMIT');
    return { emailAntigo: cli.email };
  } catch (err) {
    await c.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    c.release();
  }
}

module.exports = { encerrar, ErroEncerramento };
