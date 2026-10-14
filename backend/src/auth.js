const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const { CFG, COOKIES, lerCookie, validarSessao } = require('./sessao');
const mfaObrigatorio = require('./mfa/obrigatorio');
const dadosCliente = require('./dadosCliente');

// Sem fallback: se JWT_SECRET nao existir ou for um valor de exemplo, o app
// nao sobe. Antes, um segredo conhecido publico no repositorio deixava
// qualquer pessoa forjar um token de qualquer cliente (WB-02).
const SECRET = process.env.JWT_SECRET;
if (!SECRET || SECRET.length < 32 || /troque|dev-secret|changeme/i.test(SECRET)) {
  throw new Error(
    'JWT_SECRET ausente, curto (minimo 32 caracteres) ou com valor de exemplo. ' +
      'Gere um valor aleatorio: node -e "console.log(require(\'crypto\').randomBytes(48).toString(\'base64\'))"'
  );
}

// Chave separada para os tokens de midia, derivada do mesmo segredo: um
// token de midia (que viaja na URL) nao vale como sessao, e o contrario
// tambem nao (WB-04). Nao precisa de uma nova Application Setting.
const SECRET_MIDIA = crypto.createHmac('sha256', SECRET).update('tuxcoin:midia').digest();

const ALG = 'HS256';
const ISSUER = 'tuxcoin';
const AUD_SESSAO = 'tuxcoin:sessao';
const AUD_MIDIA = 'tuxcoin:midia';

// Token de ACESSO: curto (10 min), viaja so em cookie HttpOnly e carrega o id
// da sessao no `jti`. Quem manda de verdade e a linha em `sessoes`: se a
// sessao foi encerrada, o token deixa de valer na proxima requisicao.
function assinarToken(cliente, sessaoId) {
  return jwt.sign({ id: cliente.id, nome: cliente.nome, email: cliente.email }, SECRET, {
    algorithm: ALG,
    issuer: ISSUER,
    audience: AUD_SESSAO,
    expiresIn: `${CFG.ACESSO_MIN}m`,
    jwtid: sessaoId,
  });
}

// Token anti-CSRF preso a sessao (HMAC do jti com chave propria). O front
// guarda em memoria e manda no cabecalho X-CSRF-Token nas requisicoes que
// alteram dados; um site de terceiros nao consegue le-lo.
const SECRET_CSRF = crypto.createHmac('sha256', SECRET).update('tuxcoin:csrf').digest();

function csrfDaSessao(sessaoId) {
  return crypto.createHmac('sha256', SECRET_CSRF).update(String(sessaoId)).digest('base64url');
}

function csrfValido(req, sessaoId) {
  const enviado = req.get('X-CSRF-Token');
  if (!enviado) return false;
  const a = Buffer.from(enviado);
  const b = Buffer.from(csrfDaSessao(sessaoId));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const METODOS_SEGUROS = new Set(['GET', 'HEAD', 'OPTIONS']);

// Middleware: exige sessao ativa e garante que o cliente so acesse os
// proprios dados. Esta e a "autorizacao no servidor da aplicacao" pedida no
// enunciado (em vez de RBAC do Azure, que e so para os 5 operadores).
async function exigirAutenticacao(req, res, next) {
  const token = lerCookie(req, COOKIES.ACESSO);
  if (!token) {
    return res.status(401).json({ erro: 'Sessao ausente. Faca login novamente.', codigo: 'SEM_SESSAO' });
  }
  let payload;
  try {
    payload = jwt.verify(token, SECRET, { algorithms: [ALG], issuer: ISSUER, audience: AUD_SESSAO });
  } catch (err) {
    const expirado = err.name === 'TokenExpiredError';
    return res.status(401).json({
      erro: expirado ? 'Sessao precisa ser renovada.' : 'Sessao invalida.',
      codigo: expirado ? 'TOKEN_EXPIRADO' : 'SESSAO_INVALIDA',
    });
  }
  try {
    const sessao = payload.jti ? await validarSessao(payload.jti, payload.id) : null;
    if (!sessao) {
      return res.status(401).json({ erro: 'Sessao encerrada. Faca login novamente.', codigo: 'SESSAO_ENCERRADA' });
    }
    if (!METODOS_SEGUROS.has(req.method) && !csrfValido(req, sessao.sessaoId)) {
      return res.status(403).json({ erro: 'Requisicao recusada (verificacao CSRF).', codigo: 'CSRF' });
    }
    req.cliente = {
      id: payload.id, nome: payload.nome, email: payload.email,
      sessaoId: sessao.sessaoId, dispositivoId: sessao.dispositivoId,
    };
    // Conta que nasceu com MFA obrigatorio e ainda nao ativou: so as rotas do
    // proprio MFA, o logout e o estado da sessao.
    req.cliente.mfaPendente = await mfaObrigatorio.pendente(payload.id);
    if (req.cliente.mfaPendente && !mfaObrigatorio.rotaLiberada(req)) {
      return res.status(403).json({
        erro: 'Ative a verificação em duas etapas para continuar.',
        codigo: 'MFA_CONFIGURACAO_OBRIGATORIA',
      });
    }
    // Conta antiga que o admin mandou completar os dados pessoais: so a tela
    // de dados, o estado da sessao e o logout (o MFA pendente vem antes).
    req.cliente.dadosPendentes = await dadosCliente.pendente(payload.id);
    if (req.cliente.dadosPendentes && !dadosCliente.rotaLiberada(req) && !mfaObrigatorio.rotaLiberada(req)) {
      return res.status(403).json({
        erro: 'Complete seus dados para continuar.',
        codigo: 'DADOS_PESSOAIS_OBRIGATORIOS',
      });
    }
    return next();
  } catch (err) {
    console.error('Falha ao validar sessao:', err.message);
    return res.status(500).json({ erro: 'Erro ao validar a sessao.' });
  }
}

// Token de curta duracao (15 min por padrao) escopado para UM arquivo so,
// usado pela rota /api/media pra servir avatar/comprovante sem expor a
// Storage Account publicamente (ver src/blob.js e src/routes/media.js).
// E o analogo funcional do antigo SAS token, so que verificado pelo
// proprio backend em vez de pela Storage Account.
function assinarTokenMidia({ clienteId, container, arquivo }, minutos = 15) {
  return jwt.sign({ clienteId, container, arquivo }, SECRET_MIDIA, {
    algorithm: ALG,
    issuer: ISSUER,
    audience: AUD_MIDIA,
    expiresIn: `${minutos}m`,
  });
}

function verificarTokenMidia(token) {
  return jwt.verify(token, SECRET_MIDIA, {
    algorithms: [ALG],
    issuer: ISSUER,
    audience: AUD_MIDIA,
  });
}

module.exports = {
  assinarToken, exigirAutenticacao, csrfDaSessao, assinarTokenMidia, verificarTokenMidia,
};
