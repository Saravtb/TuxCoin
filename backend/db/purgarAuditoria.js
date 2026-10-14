// Retencao dos logs de auditoria no Postgres:
//   npm run auditoria:purgar                 -> SIMULA (so conta, nao apaga)
//   npm run auditoria:purgar -- --confirmar  -> apaga de verdade
//   npm run auditoria:purgar -- --dias 180   -> muda o prazo (padrao: 90)
//
// O usuario da aplicacao (tuxcoin_app) so tem SELECT e INSERT em
// logs_auditoria, de proposito: o log e append-only. Por isso este script
// roda com o administrador, igual ao risco:purgar, de tempos em tempos.
// Obs.: nao mexe no espelho do Blob; la a retencao e uma regra de ciclo de
// vida configurada no Azure (container logs-auditoria).

const PRAZO_PADRAO_DIAS = 90;
const PRAZO_MINIMO_DIAS = 30; // trava contra apagar logs recentes por engano

function lerOpcoes(argv) {
  const confirmar = argv.includes('--confirmar');
  let dias = PRAZO_PADRAO_DIAS;
  const i = argv.indexOf('--dias');
  if (i !== -1) dias = Number(argv[i + 1]);
  if (!Number.isInteger(dias) || dias < PRAZO_MINIMO_DIAS) {
    throw new Error(`--dias precisa ser um numero inteiro >= ${PRAZO_MINIMO_DIAS}`);
  }
  return { confirmar, dias };
}

async function main() {
  const { confirmar, dias } = lerOpcoes(process.argv.slice(2));
  require('dotenv').config();
  const { Client } = require('pg');
  const { configCliente } = require('./migrar');

  const c = new Client(configCliente());
  await c.connect();
  try {
    const where = `criado_em < now() - make_interval(days => $1)`;
    const { rows } = await c.query(`SELECT count(*)::int AS n FROM logs_auditoria WHERE ${where}`, [dias]);
    console.log(`Logs de auditoria com mais de ${dias} dias: ${rows[0].n}`);
    if (!confirmar) {
      console.log('Simulacao: nada foi apagado. Use --confirmar para apagar.');
      return;
    }
    const r = await c.query(`DELETE FROM logs_auditoria WHERE ${where}`, [dias]);
    console.log(`Logs de auditoria apagados: ${r.rowCount}`);
  } finally {
    await c.end();
  }
}

if (require.main === module) {
  main().catch((e) => { console.error(e.message); process.exitCode = 1; });
}

module.exports = { lerOpcoes };
