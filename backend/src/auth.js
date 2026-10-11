const crypto = require('crypto');
const jwt = require('jsonwebtoken');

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

function assinarToken(cliente) {
  return jwt.sign({ id: cliente.id, nome: cliente.nome, email: cliente.email }, SECRET, {
    algorithm: ALG,
    issuer: ISSUER,
    audience: AUD_SESSAO,
    expiresIn: '8h',
  });
}

// Middleware: exige um token valido e garante que o cliente so acesse os
// proprios dados. Esta e a "autorizacao no servidor da aplicacao" pedida no
// enunciado (em vez de RBAC do Azure, que e so para os 5 operadores).
function exigirAutenticacao(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) {
    return res.status(401).json({ erro: 'Token ausente. Faca login novamente.' });
  }
  try {
    req.cliente = jwt.verify(token, SECRET, {
      algorithms: [ALG],
      issuer: ISSUER,
      audience: AUD_SESSAO,
    });
    next();
  } catch (err) {
    return res.status(401).json({ erro: 'Token invalido ou expirado.' });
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

module.exports = { assinarToken, exigirAutenticacao, assinarTokenMidia, verificarTokenMidia };
