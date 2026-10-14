// Chave Pix de e-mail para as contas dos testes de transferencia (a rota acha o
// destinatario so por chave). Precisa do JWT_SECRET ja definido pelo teste.
async function chaveEmail(db, clienteId, email) {
  const { normalizar, hashar } = require('../../src/pixChave');
  await db.query('INSERT INTO chaves_pix (cliente_id, tipo, valor_hash) VALUES ($1, $2, $3)',
    [clienteId, 'email', hashar('email', normalizar('email', email))]);
}

module.exports = { chaveEmail };
