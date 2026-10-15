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

// Teto dos "detalhes" ja sanitizados, em caracteres de JSON. Os detalhes de
// hoje cabem em poucas centenas; o teto so impede que um valor inesperado
// infle o Postgres e o Blob a cada requisicao. Passou disso, grava so o
// inicio, marcado como truncado.
const LIMITE_DETALHES = 2000;

function limitarTamanho(detalhes) {
  const json = JSON.stringify(detalhes);
  if (json === undefined || json.length <= LIMITE_DETALHES) return detalhes;
  return { truncado: true, tamanhoOriginal: json.length, inicio: json.slice(0, LIMITE_DETALHES) };
}

async function registrarAuditoria({ clienteId = null, acao, detalhes = {}, ip = null }) {
  const detalhesSeguros = limitarTamanho(sanitizar(detalhes));

  // A mensagem de erro tambem passa pelo filtro: um erro do pg ou do Azure
  // pode trazer string de conexao ou chave, e o console vai pro log do App
  // Service.
  try {
    await pool.query(
      `INSERT INTO logs_auditoria (cliente_id, acao, detalhes, ip) VALUES ($1, $2, $3, $4)`,
      [clienteId, acao, JSON.stringify(detalhesSeguros), ip]
    );
  } catch (err) {
    console.error('Falha ao gravar auditoria no Postgres:', sanitizar(err.message));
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
    console.error('Falha ao gravar auditoria no Blob Storage:', sanitizar(err.message));
  }
}

module.exports = { registrarAuditoria, sanitizar, LIMITE_DETALHES };
