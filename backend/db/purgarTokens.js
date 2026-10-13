// Limpa tokens de uso curto que ja venceram (nenhum e usado depois de vencer):
//   npm run tokens:purgar
// Tabelas: mfa_desafios, mfa_stepup, troca_dispositivo e cadastros_pendentes.
// Apaga o que venceu ha mais de 1 dia (a folga ajuda a investigar um problema
// recente). NAO mexe em refresh_tokens nem em sessoes: o refresh ja usado serve
// para detectar reuso (REFRESH_REUSADO). Rodar com o administrador, de tempos
// em tempos; nao ha urgencia, a tabela so cresce devagar.
require('dotenv').config();
const { Client } = require('pg');
const { configCliente } = require('./migrar');

const TABELAS = ['mfa_desafios', 'mfa_stepup', 'troca_dispositivo', 'cadastros_pendentes'];

async function purgar(c) {
  const contagem = {};
  for (const t of TABELAS) {
    const r = await c.query(`DELETE FROM ${t} WHERE expira_em < now() - interval '1 day'`);
    contagem[t] = r.rowCount;
  }
  return contagem;
}

async function main() {
  const c = new Client(configCliente());
  await c.connect();
  try {
    const contagem = await purgar(c);
    for (const [t, n] of Object.entries(contagem)) console.log(`${t}: ${n} apagados`);
  } finally {
    await c.end();
  }
}

if (require.main === module) main().catch((e) => { console.error(e.message); process.exitCode = 1; });
module.exports = { purgar, TABELAS };
