// Retencao dos logs de auditoria no Postgres. Apaga, em lotes, os registros
// de logs_auditoria mais antigos que o prazo (padrao 180 dias, 6 meses). O
// prazo pode ser trocado pela Application Setting AUDITORIA_RETENCAO_DIAS,
// mas nunca fica abaixo de 30 dias, para uma configuracao errada nao apagar
// tudo. O Blob (container logs-auditoria) NAO e tratado aqui: o prazo dele e
// uma regra de ciclo de vida no Azure.
const { pool } = require('./db');

const DIA_MS = 24 * 60 * 60 * 1000;
const DIAS_PADRAO = 180;
const DIAS_MINIMO = 30;
const LOTE = 5000;
// Roda no maximo uma vez por dia em cada processo da app.
const INTERVALO_MS = DIA_MS;

function diasRetencao() {
  const n = Number(process.env.AUDITORIA_RETENCAO_DIAS);
  return Number.isInteger(n) && n >= DIAS_MINIMO ? n : DIAS_PADRAO;
}

async function expurgarAntigos({ banco = pool, agora = new Date() } = {}) {
  const dias = diasRetencao();
  const corte = new Date(agora.getTime() - dias * DIA_MS);
  let removidos = 0;
  for (;;) {
    const { rowCount } = await banco.query(
      `DELETE FROM logs_auditoria
        WHERE id IN (SELECT id FROM logs_auditoria WHERE criado_em < $1 ORDER BY id LIMIT $2)`,
      [corte, LOTE]
    );
    const n = Number(rowCount) || 0;
    removidos += n;
    if (n < LOTE) break;
  }
  return { removidos, dias, corte };
}

module.exports = { expurgarAntigos, diasRetencao, INTERVALO_MS, DIAS_PADRAO, DIAS_MINIMO };
