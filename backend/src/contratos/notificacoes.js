// Contrato de notificacoes (roadmap 4.7).
//
// enviar(clienteId, { tipo, titulo, corpo }) grava na central de
// notificacoes. O envio por e-mail entra depois, via emailProvider. Nunca
// derruba a requisicao principal: falha de notificacao so vai para o log.
// O texto mostra o motivo do evento, nunca pontuacao de risco ou limites.
const { pool } = require('../db');

async function enviar(clienteId, { tipo, titulo, corpo = null } = {}) {
  if (!Number.isInteger(clienteId) || !tipo || !titulo) {
    throw new Error('notificacoes.enviar: clienteId, tipo e titulo sao obrigatorios');
  }
  try {
    await pool.query(
      `INSERT INTO notificacoes (cliente_id, tipo, titulo, corpo) VALUES ($1, $2, $3, $4)`,
      [clienteId, String(tipo).slice(0, 40), String(titulo).slice(0, 120),
        corpo == null ? null : String(corpo).slice(0, 400)]
    );
    return true;
  } catch (err) {
    console.error('Falha ao gravar notificacao:', err.message);
    return false;
  }
}

module.exports = { enviar };
