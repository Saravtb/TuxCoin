// Segundo fator TOTP: cadastro, conferencia, codigos de recuperacao e o
// desafio entre a senha e o codigo no login.
//
// Regras que seguram o resto:
// - O segredo so passa a valer depois do primeiro codigo correto.
// - Cada tentativa de conferir trava a linha da conta (FOR UPDATE). Assim o
//   contador de erros e o "ultimo passo aceito" nao correm risco de disputa:
//   dois pedidos simultaneos com o mesmo codigo nao passam os dois.
// - 5 erros seguidos abrem um atraso que dobra a cada erro (30 s, 1 min, 2
//   min... ate 15 min). Nao e bloqueio definitivo, para a pessoa certa nao
//   perder a conta por culpa de quem so tem a senha dela.
// - Sem chave de cifra valida (producao), nada disso funciona: falha fechado.
const crypto = require('crypto');
const { pool: poolPadrao } = require('../db');
const totp = require('./totp');
const cifra = require('./cifra');

class ErroMfa extends Error {
  constructor(codigo, mensagem, status = 400, extra = {}) {
    super(mensagem);
    this.codigo = codigo;
    this.status = status;
    Object.assign(this, extra);
  }
}

const FALHAS_ATE_ATRASO = 5;
const ATRASO_BASE_S = 30;
const ATRASO_MAX_S = 15 * 60;
const DESAFIO_MIN = 5;
const DESAFIO_TENTATIVAS = 5;
const QTD_CODIGOS = 10;
const TROCA_MIN = 10; // quanto tempo o segredo novo espera a confirmacao

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

// ---- codigos de recuperacao ----------------------------------------------------
// 12 caracteres sem letras que se confundem (0/o, 1/l/i), cerca de 60 bits.
const ALFABETO_REC = 'abcdefghjkmnpqrstuvwxyz23456789';

function gerarCodigoRecuperacao() {
  let s = '';
  for (let i = 0; i < 12; i++) s += ALFABETO_REC[crypto.randomInt(ALFABETO_REC.length)];
  return `${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8)}`;
}

const normalizarRecuperacao = (t) => String(t == null ? '' : t).toLowerCase().replace(/[^a-z0-9]/g, '');
const hmacRec = (chave, norm) => crypto.createHmac('sha256', chave).update(norm).digest('hex');

function hashesParaConferir(norm) {
  return cifra.chavesDeRecuperacao().map(({ chave }) => hmacRec(chave, norm));
}

function hashParaGravar(norm) {
  const atual = cifra.versaoAtual();
  const k = cifra.chavesDeRecuperacao().find((x) => x.versao === atual);
  return hmacRec(k.chave, norm);
}

async function gravarCodigos(c, clienteId) {
  await c.query('DELETE FROM mfa_codigos_recuperacao WHERE cliente_id = $1', [clienteId]);
  const codigos = Array.from({ length: QTD_CODIGOS }, gerarCodigoRecuperacao);
  for (const cod of codigos) {
    await c.query(
      'INSERT INTO mfa_codigos_recuperacao (cliente_id, codigo_hash) VALUES ($1, $2)',
      [clienteId, hashParaGravar(normalizarRecuperacao(cod))]);
  }
  return codigos;
}

// ---- estado -----------------------------------------------------------------------

async function estado(clienteId, pool = poolPadrao) {
  const { rows: [l] } = await pool.query(
    'SELECT ativo, ativado_em FROM mfa_totp WHERE cliente_id = $1', [clienteId]);
  if (!l) return { configurado: false, ativo: false, ativadoEm: null, codigosRestantes: 0 };
  let codigosRestantes = 0;
  if (l.ativo) {
    const { rows: [n] } = await pool.query(
      'SELECT count(*)::int AS n FROM mfa_codigos_recuperacao WHERE cliente_id = $1 AND usado_em IS NULL', [clienteId]);
    codigosRestantes = n.n;
  }
  return { configurado: true, ativo: l.ativo, ativadoEm: l.ativado_em, codigosRestantes };
}

// Usado no login. Se a tabela ainda nao existe (deploy feito antes da
// migracao), ninguem tem MFA, entao o login segue so com a senha. Qualquer
// outro erro (permissao, banco fora) NAO e engolido: o login falha.
async function ativoParaLogin(clienteId, pool = poolPadrao) {
  try {
    const { rows: [l] } = await pool.query('SELECT ativo FROM mfa_totp WHERE cliente_id = $1', [clienteId]);
    return !!(l && l.ativo);
  } catch (err) {
    if (err.code === '42P01') {
      console.warn('Tabela mfa_totp ainda nao existe (rode npm run migrar). Login so com senha.');
      return false;
    }
    throw err;
  }
}

// ---- cadastro do app autenticador ---------------------------------------------

async function iniciar(clienteId, email, pool = poolPadrao) {
  if (!cifra.disponivel()) {
    throw new ErroMfa('MFA_INDISPONIVEL', 'Segundo fator indisponivel no momento.', 503);
  }
  const segredo = totp.gerarSegredo();
  const r = await pool.query(
    `INSERT INTO mfa_totp (cliente_id, segredo_cifrado) VALUES ($1, $2)
     ON CONFLICT (cliente_id) DO UPDATE
       SET segredo_cifrado = EXCLUDED.segredo_cifrado, criado_em = now(),
           ultimo_passo = NULL, tentativas_falhas = 0, bloqueado_ate = NULL
     WHERE mfa_totp.ativo = false`,
    [clienteId, cifra.cifrar(segredo, clienteId)]);
  if (!r.rowCount) throw new ErroMfa('MFA_JA_ATIVO', 'O segundo fator ja esta ativo.', 409);
  return { segredo: totp.base32Encode(segredo), uri: totp.uriOtpauth({ segredo, conta: email }) };
}

// ---- conferir um segundo fator (codigo do app ou codigo de recuperacao) -------
// Conta uma falha e abre o atraso progressivo. Roda dentro da transacao de
// quem chama (a linha da conta ja esta travada).
async function registrarFalha(c, clienteId, falhasAntes) {
  const falhas = Math.min(falhasAntes + 1, 30);
  const atraso = falhas >= FALHAS_ATE_ATRASO
    ? Math.min(ATRASO_BASE_S * 2 ** (falhas - FALHAS_ATE_ATRASO), ATRASO_MAX_S) : 0;
  await c.query(
    `UPDATE mfa_totp SET tentativas_falhas = $2,
            bloqueado_ate = CASE WHEN $3::int > 0 THEN now() + make_interval(secs => $3::int) ELSE NULL END
      WHERE cliente_id = $1`, [clienteId, falhas, atraso]);
  return { falhas, atraso };
}

// `ativo` diz em que estado a conta precisa estar: true para login e acoes
// sensiveis, false para o primeiro codigo, que ativa. `depois` roda na mesma
// transacao quando o fator esta certo.
async function conferir(clienteId, entrada, { ativo = true } = {}, depois = null, pool = poolPadrao) {
  if (!cifra.disponivel()) {
    throw new ErroMfa('MFA_INDISPONIVEL', 'Segundo fator indisponivel no momento.', 503);
  }
  const { codigo, recuperacao } = entrada || {};
  const c = await pool.connect();
  let falha = null;
  let resultado = null;
  let metodo = null;
  try {
    await c.query('BEGIN');
    const { rows: [l] } = await c.query(
      `SELECT *, GREATEST(0, CEIL(EXTRACT(EPOCH FROM (bloqueado_ate - now()))))::int AS espera_s
         FROM mfa_totp WHERE cliente_id = $1 FOR UPDATE`, [clienteId]);
    if (!l || l.ativo !== ativo) {
      throw new ErroMfa(ativo ? 'MFA_NAO_ATIVO' : 'MFA_JA_ATIVO',
        ativo ? 'O segundo fator nao esta ativo.' : 'O segundo fator ja esta ativo.', 409);
    }
    if (l.bloqueado_ate && l.espera_s > 0) {
      throw new ErroMfa('MFA_BLOQUEADO', 'Muitas tentativas. Aguarde um pouco para tentar de novo.', 429,
        { esperarSegundos: l.espera_s });
    }

    if (typeof codigo === 'string' && codigo.trim()) {
      let segredo;
      try { segredo = cifra.decifrar(l.segredo_cifrado, clienteId); } catch {
        throw new ErroMfa('MFA_INDISPONIVEL', 'Segundo fator indisponivel no momento.', 503);
      }
      const passo = totp.verificar(segredo, codigo, { ultimoPasso: l.ultimo_passo == null ? null : Number(l.ultimo_passo) });
      if (passo != null) {
        metodo = 'totp';
        await c.query('UPDATE mfa_totp SET ultimo_passo = $2 WHERE cliente_id = $1', [clienteId, passo]);
      }
    } else if (ativo && typeof recuperacao === 'string' && recuperacao.trim()) {
      const norm = normalizarRecuperacao(recuperacao);
      if (norm.length === 12) {
        const r = await c.query(
          `UPDATE mfa_codigos_recuperacao SET usado_em = now()
            WHERE cliente_id = $1 AND usado_em IS NULL AND codigo_hash = ANY($2) RETURNING id`,
          [clienteId, hashesParaConferir(norm)]);
        if (r.rowCount) metodo = 'recuperacao';
      }
    }

    if (!metodo) {
      const { falhas, atraso } = await registrarFalha(c, clienteId, l.tentativas_falhas);
      await c.query('COMMIT');
      falha = new ErroMfa('CODIGO_INVALIDO', 'Codigo invalido.', 401, { esperarSegundos: atraso, falhas });
    } else {
      await c.query('UPDATE mfa_totp SET tentativas_falhas = 0, bloqueado_ate = NULL WHERE cliente_id = $1', [clienteId]);
      resultado = depois ? await depois(c, { metodo }) : null;
      await c.query('COMMIT');
    }
  } catch (err) {
    await c.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    c.release();
  }
  if (falha) throw falha;
  return { metodo, ...(resultado || {}) };
}

async function ativar(clienteId, codigo, pool = poolPadrao) {
  const r = await conferir(clienteId, { codigo }, { ativo: false }, async (c) => {
    await c.query('UPDATE mfa_totp SET ativo = true, ativado_em = now() WHERE cliente_id = $1', [clienteId]);
    return { codigosRecuperacao: await gravarCodigos(c, clienteId) };
  }, pool);
  return r.codigosRecuperacao;
}

// ---- trocar o aplicativo autenticador (com o MFA ativo) -----------------------
// Passo 1: a pessoa prova o fator ATUAL (codigo do app antigo ou de
// recuperacao, que e o caminho de quem perdeu o celular) e recebe um segredo
// novo. Ele fica ao lado do atual e ainda nao vale para nada.
async function trocarIniciar(clienteId, email, entrada, pool = poolPadrao) {
  const segredo = totp.gerarSegredo();
  await conferir(clienteId, entrada, { ativo: true }, async (c) => {
    await c.query(
      'UPDATE mfa_totp SET segredo_novo_cifrado = $2, novo_criado_em = now() WHERE cliente_id = $1',
      [clienteId, cifra.cifrar(segredo, clienteId)]);
    return null;
  }, pool);
  return { segredo: totp.base32Encode(segredo), uri: totp.uriOtpauth({ segredo, conta: email }) };
}

// Passo 2: o primeiro codigo certo do aplicativo NOVO faz a troca. Na mesma
// transacao o segredo atual some, e os desafios de login e os tokens de
// step-up que estavam abertos deixam de valer. Os codigos de recuperacao
// continuam os mesmos (nao dependem do aplicativo).
async function trocarConfirmar(clienteId, codigo, pool = poolPadrao) {
  if (!cifra.disponivel()) {
    throw new ErroMfa('MFA_INDISPONIVEL', 'Segundo fator indisponivel no momento.', 503);
  }
  const c = await pool.connect();
  let falha = null;
  try {
    await c.query('BEGIN');
    const { rows: [l] } = await c.query(
      `SELECT *, GREATEST(0, CEIL(EXTRACT(EPOCH FROM (bloqueado_ate - now()))))::int AS espera_s,
              (novo_criado_em > now() - make_interval(mins => $2::int)) AS troca_valida
         FROM mfa_totp WHERE cliente_id = $1 FOR UPDATE`, [clienteId, TROCA_MIN]);
    if (!l || !l.ativo) throw new ErroMfa('MFA_NAO_ATIVO', 'O segundo fator nao esta ativo.', 409);
    if (!l.segredo_novo_cifrado || !l.troca_valida) {
      throw new ErroMfa('TROCA_NAO_INICIADA', 'Nao ha troca em andamento ou ela expirou. Comece de novo.', 409);
    }
    if (l.bloqueado_ate && l.espera_s > 0) {
      throw new ErroMfa('MFA_BLOQUEADO', 'Muitas tentativas. Aguarde um pouco para tentar de novo.', 429,
        { esperarSegundos: l.espera_s });
    }
    let novo;
    try { novo = cifra.decifrar(l.segredo_novo_cifrado, clienteId); } catch {
      throw new ErroMfa('MFA_INDISPONIVEL', 'Segundo fator indisponivel no momento.', 503);
    }
    const passo = typeof codigo === 'string' ? totp.verificar(novo, codigo, { ultimoPasso: null }) : null;
    if (passo == null) {
      const { falhas, atraso } = await registrarFalha(c, clienteId, l.tentativas_falhas);
      await c.query('COMMIT');
      falha = new ErroMfa('CODIGO_INVALIDO', 'Codigo invalido.', 401, { esperarSegundos: atraso, falhas });
    } else {
      await c.query(
        `UPDATE mfa_totp SET segredo_cifrado = segredo_novo_cifrado, segredo_novo_cifrado = NULL,
                novo_criado_em = NULL, ultimo_passo = $2, tentativas_falhas = 0, bloqueado_ate = NULL
          WHERE cliente_id = $1`, [clienteId, passo]);
      await c.query('DELETE FROM mfa_desafios WHERE cliente_id = $1', [clienteId]);
      await c.query('DELETE FROM mfa_stepup WHERE cliente_id = $1', [clienteId]);
      await c.query('COMMIT');
    }
  } catch (err) {
    await c.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    c.release();
  }
  if (falha) throw falha;
}

async function regenerarCodigos(clienteId, entrada, pool = poolPadrao) {
  const r = await conferir(clienteId, entrada, { ativo: true }, (c) => gravarCodigos(c, clienteId)
    .then((codigosRecuperacao) => ({ codigosRecuperacao })), pool);
  return r.codigosRecuperacao;
}

async function desativar(clienteId, entrada, pool = poolPadrao) {
  return conferir(clienteId, entrada, { ativo: true }, async (c) => {
    await c.query('DELETE FROM mfa_codigos_recuperacao WHERE cliente_id = $1', [clienteId]);
    await c.query('DELETE FROM mfa_desafios WHERE cliente_id = $1', [clienteId]);
    await c.query('DELETE FROM mfa_stepup WHERE cliente_id = $1', [clienteId]);
    await c.query('DELETE FROM mfa_totp WHERE cliente_id = $1', [clienteId]);
    return null;
  }, pool);
}

// ---- desafio do login ---------------------------------------------------------------

async function criarDesafio(clienteId, pool = poolPadrao) {
  await pool.query(`DELETE FROM mfa_desafios WHERE expira_em < now() - interval '1 day'`);
  const token = crypto.randomBytes(32).toString('base64url');
  await pool.query(
    `INSERT INTO mfa_desafios (cliente_id, token_hash, expira_em)
     VALUES ($1, $2, now() + make_interval(mins => $3))`, [clienteId, sha256(token), DESAFIO_MIN]);
  return { token, expiraEmSegundos: DESAFIO_MIN * 60 };
}

async function buscarDesafio(token, pool = poolPadrao) {
  if (typeof token !== 'string' || token.length < 20 || token.length > 100) return null;
  const { rows: [d] } = await pool.query(
    `SELECT id, cliente_id FROM mfa_desafios
      WHERE token_hash = $1 AND usado_em IS NULL AND expira_em > now() AND tentativas < $2`,
    [sha256(token), DESAFIO_TENTATIVAS]);
  return d ? { id: d.id, clienteId: d.cliente_id } : null;
}

async function falhaNoDesafio(id, pool = poolPadrao) {
  await pool.query('UPDATE mfa_desafios SET tentativas = tentativas + 1 WHERE id = $1', [id]);
}

// Uso unico: so um pedido consegue marcar o desafio como usado.
async function consumirDesafio(id, executor = poolPadrao) {
  const r = await executor.query(
    'UPDATE mfa_desafios SET usado_em = now() WHERE id = $1 AND usado_em IS NULL AND expira_em > now() RETURNING id', [id]);
  return r.rowCount > 0;
}

module.exports = {
  ErroMfa, estado, ativoParaLogin, iniciar, conferir, ativar, regenerarCodigos, desativar,
  trocarIniciar, trocarConfirmar,
  criarDesafio, buscarDesafio, falhaNoDesafio, consumirDesafio,
  normalizarRecuperacao,
};
