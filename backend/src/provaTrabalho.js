// Prova de trabalho anti-robo no login (fase 2 da autenticacao adaptativa).
//
// Aparece so quando o IP mostra abuso (varias senhas erradas ou credential
// stuffing) e o login esta em imposicao. O servidor responde 428 com um
// desafio assinado (sal, validade, dificuldade, IP); o navegador procura um
// numero (nonce) tal que SHA-256("<sal>:<nonce>") comece com N bits zero e
// repete o login com o cabecalho X-Prova. Cada prova vale UMA tentativa
// (o sal e gravado ao usar). Segura contra script barato que nao implementa o
// desafio; nao detem quem paga por poder de computacao (limite assumido).
//
// A chave do HMAC e derivada do JWT_SECRET (finalidade propria), entao nao
// ha segredo novo para configurar.
const crypto = require('crypto');
const CFG = require('./risco/config');

const MIN_BITS = 8;
const MAX_BITS = 24;
const FORMATO = /^([0-9a-f]{32})\.(\d{9,11})\.(\d{1,2})\.([0-9a-f]{64})\.(\d{1,12})$/;

const chave = () => crypto.createHmac('sha256', process.env.JWT_SECRET || '')
  .update('tuxcoin:prova-trabalho:v1').digest();
const assinar = (sal, expira, bits, ip) => crypto.createHmac('sha256', chave())
  .update(`${sal}.${expira}.${bits}.${ip}`).digest('hex');

function zerosIniciais(buf) {
  let n = 0;
  for (const byte of buf) {
    if (byte === 0) { n += 8; continue; }
    n += Math.clz32(byte) - 24;
    break;
  }
  return n;
}

function emitir(ip, bits, cfg = CFG, agora = Date.now()) {
  const sal = crypto.randomBytes(16).toString('hex');
  const expira = Math.floor(agora / 1000) + cfg.PROVA_VALIDADE_S;
  return { sal, expira, dificuldade: bits, assinatura: assinar(sal, expira, bits, ip) };
}

// Quantos bits o login deste IP exige agora; 0 = sem prova.
async function bitsExigidos(pool, ip, cfg = CFG) {
  if (!ip) return 0;
  const { rows: [r] } = await pool.query(
    `SELECT count(*) FILTER (WHERE criado_em > now() - make_interval(mins => $2))::int AS falhas,
            count(DISTINCT detalhes->>'email') FILTER (WHERE criado_em > now() - make_interval(mins => $3))::int AS emails
       FROM logs_auditoria
      WHERE ip = $1 AND acao = 'login_falhou'
        AND criado_em > now() - make_interval(mins => GREATEST($2, $3))`,
    [ip, cfg.JANELA_FALHAS_MIN, cfg.JANELA_STUFFING_MIN]);
  const stuffing = r.emails >= cfg.EMAILS_DISTINTOS_STUFFING;
  if (!stuffing && r.falhas < cfg.FALHAS_IP) return 0;
  return stuffing || r.falhas >= cfg.PROVA_FALHAS_FORTE ? cfg.PROVA_BITS.forte : cfg.PROVA_BITS.normal;
}

// Confere formato, assinatura, validade, IP, dificuldade e o trabalho; so entao
// grava o sal (uso unico). Devolve true so se tudo passou e o sal era novo.
async function verificarEConsumir(pool, valor, ip, bitsMinimos, cfg = CFG, agora = Date.now()) {
  const m = typeof valor === 'string' ? FORMATO.exec(valor) : null;
  if (!m || !ip) return false;
  const [, sal, expiraTxt, bitsTxt, assinatura, nonce] = m;
  const expira = Number(expiraTxt); const bits = Number(bitsTxt);
  if (bits < MIN_BITS || bits > MAX_BITS || bits < bitsMinimos) return false;
  const agoraS = Math.floor(agora / 1000);
  if (expira <= agoraS || expira > agoraS + cfg.PROVA_VALIDADE_S + 5) return false;
  const esperada = Buffer.from(assinar(sal, expira, bits, ip), 'hex');
  const recebida = Buffer.from(assinatura, 'hex');
  if (esperada.length !== recebida.length || !crypto.timingSafeEqual(esperada, recebida)) return false;
  const h = crypto.createHash('sha256').update(`${sal}:${nonce}`).digest();
  if (zerosIniciais(h) < bits) return false;
  await pool.query('DELETE FROM provas_usadas WHERE expira_em < now()');
  const { rowCount } = await pool.query(
    `INSERT INTO provas_usadas (sal, expira_em) VALUES ($1, to_timestamp($2)) ON CONFLICT (sal) DO NOTHING`,
    [sal, expira]);
  return rowCount === 1;
}

// Middleware do POST /login. Fora de imposicao nao faz nada. Vem ANTES do
// limitador de login, para o 428 nao gastar a cota de falhas do IP. Falha
// fechado: erro de banco responde 503, nunca deixa passar sem prova.
function exigirProva({ pool = require('./db').pool, modo = () => require('./risco/modo').modoAtual('login'), cfg = CFG } = {}) {
  return async (req, res, next) => {
    try {
      if (modo() !== 'imposicao') return next();
      const bits = await bitsExigidos(pool, req.ip, cfg);
      if (!bits) return next();
      if (await verificarEConsumir(pool, req.get('X-Prova'), req.ip, bits, cfg)) return next();
      return res.status(428).json({
        erro: 'Confirme que você não é um robô para continuar.',
        codigo: 'PROVA_NECESSARIA',
        desafio: emitir(req.ip, bits, cfg),
      });
    } catch (err) {
      console.error('Falha na prova de trabalho:', err.message);
      return res.status(503).json({ erro: 'Tente novamente em instantes.', codigo: 'PROVA_INDISPONIVEL' });
    }
  };
}

module.exports = { emitir, bitsExigidos, verificarEConsumir, exigirProva, zerosIniciais };
