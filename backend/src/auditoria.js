const { pool } = require('./db');
const blob = require('./blob');

// Registra uma acao de auditoria em dois lugares, como decidido pela
// equipe: tabela logs_auditoria no Postgres (consulta rapida pela app) e
// arquivo em texto no container "logs-auditoria" do Blob (fonte
// somente-leitura para a Laura, que so tem acesso de leitura ali).
//
// Nunca deixa uma falha de log derrubar a requisicao principal: auditoria e
// importante, mas nao pode ser motivo de indisponibilidade do banco.

const { sanitizar } = require('./sanitizar');

async function registrarAuditoria({ clienteId = null, acao, detalhes = {}, ip = null }) {
  const detalhesSeguros = sanitizar(detalhes);

  try {
    await pool.query(
      `INSERT INTO logs_auditoria (cliente_id, acao, detalhes, ip) VALUES ($1, $2, $3, $4)`,
      [clienteId, acao, JSON.stringify(detalhesSeguros), ip]
    );
  } catch (err) {
    console.error('Falha ao gravar auditoria no Postgres:', err.message);
  }

  try {
    const linha = JSON.stringify({
      timestamp: new Date().toISOString(),
      clienteId,
      acao,
      detalhes: detalhesSeguros,
      ip,
    });
    await blob.anexarLog(linha);
  } catch (err) {
    console.error('Falha ao gravar auditoria no Blob Storage:', err.message);
  }
}

module.exports = { registrarAuditoria, sanitizar };
