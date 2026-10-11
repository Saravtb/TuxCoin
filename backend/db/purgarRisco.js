// Retencao de 90 dias dos eventos de risco (LGPD, roadmap 4.3):
//   npm run risco:purgar
// O usuario da aplicacao nao tem DELETE em eventos_risco; rodar com o
// administrador, de tempos em tempos.
require('dotenv').config();
const { Client } = require('pg');
const { configCliente } = require('./migrar');

async function main() {
  const c = new Client(configCliente());
  await c.connect();
  try {
    const r = await c.query(`DELETE FROM eventos_risco WHERE criado_em < now() - interval '90 days'`);
    console.log(`Eventos de risco apagados: ${r.rowCount}`);
  } finally {
    await c.end();
  }
}

main().catch((e) => { console.error(e.message); process.exitCode = 1; });
