const jwt = require('jsonwebtoken');

const SECRET = process.env.JWT_SECRET || 'dev-secret-troque-isso';

function assinarToken(cliente) {
  return jwt.sign({ id: cliente.id, nome: cliente.nome, email: cliente.email }, SECRET, {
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
    req.cliente = jwt.verify(token, SECRET);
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
  return jwt.sign({ tipo: 'midia', clienteId, container, arquivo }, SECRET, {
    expiresIn: `${minutos}m`,
  });
}

function verificarTokenMidia(token) {
  const payload = jwt.verify(token, SECRET);
  if (payload.tipo !== 'midia') {
    throw new Error('Token nao e um token de midia valido.');
  }
  return payload;
}

module.exports = { assinarToken, exigirAutenticacao, assinarTokenMidia, verificarTokenMidia };
