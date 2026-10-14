// Sessoes, dispositivos e refresh tokens (roadmap 4.2).
//
// - Sessao = linha em `sessoes`; o id dela e o `jti` do token de acesso, e
//   cada requisicao confere no banco se ela segue ativa (encerramento
//   imediato, ao contrario de um JWT puro).
// - Dispositivo = cookie HttpOnly aleatorio (so o hash fica no banco). IP e
//   navegador sao sinais de risco, nunca identidade.
// - Refresh token rotativo de uso unico; reuso de um token ja usado encerra
//   a sessao inteira (indicio de roubo).
// - Limite de dispositivos ativos por conta (padrao 3), contado dentro de uma
//   transacao com lock por cliente para fechar a corrida de logins
//   simultaneos.
const crypto = require('crypto');
const { pool: poolPadrao } = require('./db');
const { emProducao } = require('./ambiente');

const CFG = {
  ACESSO_MIN: 10,            // vida do token de acesso
  OCIOSO_MIN: 30,            // sem uso por tanto tempo, a sessao expira
  ABSOLUTO_H: 8,             // maximo absoluto da sessao
  MAX_DISPOSITIVOS: 3,
  DISPOSITIVO_DIAS: 90,      // sem uso por tanto tempo, o dispositivo deixa de contar
  REFRESH_TOLERANCIA_S: 10,  // duas abas renovando juntas
};

const PREFIXO = emProducao() ? '__Host-' : '';
const COOKIES = {
  ACESSO: `${PREFIXO}tc_acesso`,
  REFRESH: `${PREFIXO}tc_refresh`,
  DISPOSITIVO: `${PREFIXO}tc_dispositivo`,
};

const sha256 = (v) => crypto.createHash('sha256').update(v).digest('hex');
const aleatorio = () => crypto.randomBytes(32).toString('base64url');

class ErroSessao extends Error {
  constructor(codigo, mensagem, status = 401) {
    super(mensagem);
    this.codigo = codigo;
    this.status = status;
  }
}

// ---- cookies --------------------------------------------------------------

function lerCookie(req, nome) {
  const bruto = req.headers.cookie;
  if (!bruto) return null;
  for (const parte of bruto.split(';')) {
    const i = parte.indexOf('=');
    if (i < 0) continue;
    if (parte.slice(0, i).trim() === nome) {
      try { return decodeURIComponent(parte.slice(i + 1).trim()); } catch { return null; }
    }
  }
  return null;
}

// __Host- exige Secure, Path=/ e nenhum Domain. Em producao o prefixo vale e
// os caminhos ficam em "/"; em desenvolvimento (http) o prefixo e dispensado
// e os caminhos podem ser mais estreitos.
function opcoesCookie({ maxAgeMs, path }) {
  return {
    httpOnly: true,
    secure: emProducao(),
    sameSite: 'strict',
    path: emProducao() ? '/' : path,
    maxAge: maxAgeMs,
  };
}

function definirCookiesSessao(res, { acesso, refresh, refreshExpiraEm }) {
  res.cookie(COOKIES.ACESSO, acesso, opcoesCookie({ maxAgeMs: CFG.ACESSO_MIN * 60 * 1000, path: '/api' }));
  res.cookie(COOKIES.REFRESH, refresh,
    opcoesCookie({ maxAgeMs: Math.max(1000, refreshExpiraEm - Date.now()), path: '/api/auth' }));
}

function limparCookiesSessao(res) {
  res.clearCookie(COOKIES.ACESSO, { ...opcoesCookie({ path: '/api' }), maxAge: undefined });
  res.clearCookie(COOKIES.REFRESH, { ...opcoesCookie({ path: '/api/auth' }), maxAge: undefined });
}

function definirCookieDispositivo(res, valor) {
  res.cookie(COOKIES.DISPOSITIVO, valor,
    opcoesCookie({ maxAgeMs: 400 * 24 * 3600 * 1000, path: '/api/auth' }));
}

// ---- sinais (so faixa e hash, por LGPD) -------------------------------------

function faixaIp(ip) {
  const v = String(ip || '').replace(/^::ffff:/, '').replace(/:\d+$/, (m) => (/^\d/.test(ip) ? '' : m));
  const m4 = v.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.\d{1,3}$/);
  if (m4) return `${m4[1]}.${m4[2]}.${m4[3]}.0/24`;
  if (v.includes(':')) return `${v.split(':').slice(0, 4).join(':')}::/64`;
  return null;
}

function nomeDoDispositivo(userAgent) {
  const ua = String(userAgent || '');
  const nav = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox'
    : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Navegador';
  const so = /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS'
    : /Mac OS/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : 'sistema desconhecido';
  return `${nav} em ${so}`;
}

// ---- criar sessao (login) -----------------------------------------------------

// Resolve o dispositivo (cookie conhecido ou novo, respeitando o limite),
// encerra a sessao anterior desse dispositivo e cria a nova, com o primeiro
// refresh token. Tudo numa transacao, com lock por cliente.
async function criarSessao({ clienteId, cookieDispositivo, ip, userAgent, fingerprint = null }, pool = poolPadrao) {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    await c.query('SELECT pg_advisory_xact_lock($1)', [clienteId]);

    let dispositivoId = null;
    let novoDispositivo = false;
    let valorCookie = cookieDispositivo;

    if (cookieDispositivo) {
      const { rows } = await c.query(
        `SELECT id FROM dispositivos
          WHERE cookie_hash = $1 AND cliente_id = $2 AND revogado_em IS NULL`,
        [sha256(cookieDispositivo), clienteId]);
      if (rows[0]) dispositivoId = rows[0].id;
    }

    if (!dispositivoId) {
      const { rows: [{ ativos }] } = await c.query(
        `SELECT COUNT(*) AS ativos FROM dispositivos
          WHERE cliente_id = $1 AND revogado_em IS NULL
            AND ultimo_uso_em > now() - make_interval(days => $2)`,
        [clienteId, CFG.DISPOSITIVO_DIAS]);
      if (Number(ativos) >= CFG.MAX_DISPOSITIVOS) {
        await c.query('ROLLBACK');
        throw new ErroSessao('LIMITE_DISPOSITIVOS',
          'Limite de dispositivos atingido. Entre em um dispositivo ja conhecido e encerre um deles.', 403);
      }
      valorCookie = aleatorio();
      const { rows: [d] } = await c.query(
        `INSERT INTO dispositivos (cliente_id, cookie_hash, nome_exibicao, fingerprint_hash)
         VALUES ($1, $2, $3, $4) RETURNING id`,
        [clienteId, sha256(valorCookie), nomeDoDispositivo(userAgent), fingerprint]);
      dispositivoId = d.id;
      novoDispositivo = true;
    } else {
      // A impressao acompanha o navegador: depois de um login completo, a
      // mais recente vira a referencia (o sinal dispara uma vez por mudanca).
      await c.query(
        'UPDATE dispositivos SET ultimo_uso_em = now(), fingerprint_hash = COALESCE($2, fingerprint_hash) WHERE id = $1',
        [dispositivoId, fingerprint]);
    }

    // Uma sessao ativa por dispositivo: a anterior, se houver, e substituida.
    await c.query(
      `UPDATE sessoes SET encerrada_em = now(), motivo_encerramento = 'substituida'
        WHERE dispositivo_id = $1 AND encerrada_em IS NULL`, [dispositivoId]);

    const { rows: [s] } = await c.query(
      `INSERT INTO sessoes (cliente_id, dispositivo_id, expira_absoluta_em, ip_faixa, agente_hash)
       VALUES ($1, $2, now() + make_interval(hours => $3), $4, $5)
       RETURNING id, expira_absoluta_em`,
      [clienteId, dispositivoId, CFG.ABSOLUTO_H, faixaIp(ip), sha256(String(userAgent || ''))]);

    const refresh = aleatorio();
    await c.query(
      `INSERT INTO refresh_tokens (sessao_id, token_hash, expira_em) VALUES ($1, $2, $3)`,
      [s.id, sha256(refresh), s.expira_absoluta_em]);

    await c.query('COMMIT');
    return {
      sessaoId: s.id, dispositivoId, novoDispositivo,
      cookieDispositivo: valorCookie, refresh,
      refreshExpiraEm: new Date(s.expira_absoluta_em).getTime(),
    };
  } catch (err) {
    await c.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    c.release();
  }
}

// ---- validar sessao (cada requisicao) ------------------------------------------

async function validarSessao(sessaoId, clienteId, pool = poolPadrao) {
  const { rows } = await pool.query(
    `SELECT id, dispositivo_id,
            (ultimo_uso_em < now() - interval '1 minute') AS atualizar
       FROM sessoes
      WHERE id = $1 AND cliente_id = $2 AND encerrada_em IS NULL
        AND expira_absoluta_em > now()
        AND ultimo_uso_em > now() - make_interval(mins => $3)`,
    [sessaoId, clienteId, CFG.OCIOSO_MIN]);
  const s = rows[0];
  if (!s) return null;
  if (s.atualizar) {
    await pool.query('UPDATE sessoes SET ultimo_uso_em = now() WHERE id = $1', [s.id]);
    await pool.query('UPDATE dispositivos SET ultimo_uso_em = now() WHERE id = $1', [s.dispositivo_id]);
  }
  return { sessaoId: s.id, dispositivoId: s.dispositivo_id };
}

// ---- refresh rotativo ------------------------------------------------------------

async function rotacionarRefresh(refreshRecebido, pool = poolPadrao) {
  if (!refreshRecebido) throw new ErroSessao('SEM_REFRESH', 'Sessao ausente.');
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const { rows } = await c.query(
      `SELECT r.id, r.sessao_id, r.usado_em, r.expira_em,
              (r.usado_em IS NOT NULL AND r.usado_em > now() - make_interval(secs => $2)) AS recem_usado,
              s.cliente_id, s.dispositivo_id, s.encerrada_em, s.expira_absoluta_em,
              (s.ultimo_uso_em > now() - make_interval(mins => $3)) AS ativa_ocioso
         FROM refresh_tokens r JOIN sessoes s ON s.id = r.sessao_id
        WHERE r.token_hash = $1 FOR UPDATE OF r`,
      [sha256(refreshRecebido), CFG.REFRESH_TOLERANCIA_S, CFG.OCIOSO_MIN]);
    const r = rows[0];
    if (!r) { await c.query('ROLLBACK'); throw new ErroSessao('REFRESH_INVALIDO', 'Sessao invalida.'); }

    if (r.encerrada_em) { await c.query('ROLLBACK'); throw new ErroSessao('SESSAO_ENCERRADA', 'Sessao encerrada.'); }

    if (r.usado_em) {
      if (r.recem_usado) {
        // Outra aba acabou de renovar: o cookie novo ja esta no navegador.
        await c.query('ROLLBACK');
        throw new ErroSessao('REFRESH_CONCORRENTE', 'Renovacao em andamento. Tente de novo.', 409);
      }
      // Reuso de um token antigo: trata como roubo e encerra a sessao.
      await c.query(
        `UPDATE sessoes SET encerrada_em = now(), motivo_encerramento = 'reuso_refresh'
          WHERE id = $1 AND encerrada_em IS NULL`, [r.sessao_id]);
      await c.query('COMMIT');
      const e = new ErroSessao('REFRESH_REUSADO', 'Sessao encerrada por seguranca. Entre novamente.');
      e.clienteId = r.cliente_id;
      e.sessaoId = r.sessao_id;
      throw e;
    }

    const expirou = new Date(r.expira_absoluta_em).getTime() <= Date.now() || !r.ativa_ocioso;
    if (expirou) {
      await c.query(
        `UPDATE sessoes SET encerrada_em = now(), motivo_encerramento = 'expirada'
          WHERE id = $1 AND encerrada_em IS NULL`, [r.sessao_id]);
      await c.query('COMMIT');
      throw new ErroSessao('SESSAO_EXPIRADA', 'Sessao expirada. Entre novamente.');
    }

    await c.query('UPDATE refresh_tokens SET usado_em = now() WHERE id = $1', [r.id]);
    const novo = aleatorio();
    await c.query(
      `INSERT INTO refresh_tokens (sessao_id, token_hash, expira_em) VALUES ($1, $2, $3)`,
      [r.sessao_id, sha256(novo), r.expira_absoluta_em]);
    await c.query('UPDATE sessoes SET ultimo_uso_em = now() WHERE id = $1', [r.sessao_id]);
    await c.query('UPDATE dispositivos SET ultimo_uso_em = now() WHERE id = $1', [r.dispositivo_id]);
    await c.query('COMMIT');
    return {
      sessaoId: r.sessao_id, clienteId: r.cliente_id, dispositivoId: r.dispositivo_id,
      refresh: novo, refreshExpiraEm: new Date(r.expira_absoluta_em).getTime(),
    };
  } catch (err) {
    await c.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    c.release();
  }
}

// ---- encerrar / listar / revogar ----------------------------------------------------

async function encerrarSessao(sessaoId, motivo, pool = poolPadrao) {
  await pool.query(
    `UPDATE sessoes SET encerrada_em = now(), motivo_encerramento = $2
      WHERE id = $1 AND encerrada_em IS NULL`, [sessaoId, motivo]);
}

// Encerra todas as sessoes do cliente (troca de senha, "sair de todos").
async function encerrarSessoesDoCliente(clienteId, motivo, { exceto = null } = {}, pool = poolPadrao) {
  const r = await pool.query(
    `UPDATE sessoes SET encerrada_em = now(), motivo_encerramento = $2
      WHERE cliente_id = $1 AND encerrada_em IS NULL AND ($3::uuid IS NULL OR id <> $3)`,
    [clienteId, motivo, exceto]);
  return r.rowCount;
}

async function listarDispositivos(clienteId, sessaoAtualId, pool = poolPadrao) {
  const { rows } = await pool.query(
    `SELECT d.id, d.nome_exibicao AS nome, d.criado_em, d.ultimo_uso_em,
            s.id AS sessao_id, s.ip_faixa,
            (s.id IS NOT NULL AND s.id = $2) AS atual
       FROM dispositivos d
       LEFT JOIN sessoes s ON s.dispositivo_id = d.id AND s.encerrada_em IS NULL
                          AND s.expira_absoluta_em > now()
      WHERE d.cliente_id = $1 AND d.revogado_em IS NULL
        AND d.ultimo_uso_em > now() - make_interval(days => $3)
      ORDER BY d.ultimo_uso_em DESC`,
    [clienteId, sessaoAtualId, CFG.DISPOSITIVO_DIAS]);
  return rows.map((r) => ({
    id: r.id, nome: r.nome, criadoEm: r.criado_em, ultimoUsoEm: r.ultimo_uso_em,
    faixaIp: r.ip_faixa, ativo: !!r.sessao_id, atual: r.atual,
  }));
}

// So revoga dispositivo do proprio cliente (a condicao cliente_id impede
// mexer no de outra pessoa mesmo com um id valido).
async function revogarDispositivo(clienteId, dispositivoId, pool = poolPadrao) {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const { rowCount } = await c.query(
      `UPDATE dispositivos SET revogado_em = now()
        WHERE id = $1 AND cliente_id = $2 AND revogado_em IS NULL`, [dispositivoId, clienteId]);
    if (rowCount) {
      await c.query(
        `UPDATE sessoes SET encerrada_em = now(), motivo_encerramento = 'dispositivo_revogado'
          WHERE dispositivo_id = $1 AND encerrada_em IS NULL`, [dispositivoId]);
    }
    await c.query('COMMIT');
    return rowCount === 1;
  } catch (err) {
    await c.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    c.release();
  }
}

module.exports = {
  CFG, COOKIES, ErroSessao, sha256, lerCookie,
  definirCookiesSessao, limparCookiesSessao, definirCookieDispositivo,
  faixaIp, nomeDoDispositivo,
  criarSessao, validarSessao, rotacionarRefresh,
  encerrarSessao, encerrarSessoesDoCliente, listarDispositivos, revogarDispositivo,
};
