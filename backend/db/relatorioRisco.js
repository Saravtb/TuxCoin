// Relatorio do motor de risco para calibrar os pesos no modo observacao:
//   npm run risco:relatorio            (ultimos 7 dias)
//   npm run risco:relatorio -- 30      (ultimos 30 dias)
// Mostra quantas avaliacoes cairiam em cada faixa e quais sinais mais
// disparam. Nao mostra dados de cliente. Rodar com o usuario administrador.
require('dotenv').config();
const { Client } = require('pg');
const { configCliente } = require('./migrar');
const { faixaDoLogin, FAIXAS } = require('../src/risco/faixas');

async function main() {
  const dias = Math.min(Math.max(Number.parseInt(process.argv[2], 10) || 7, 1), 90);
  const c = new Client(configCliente());
  await c.connect();
  try {
    const faixas = await c.query(
      `SELECT momento, decisao_sombra AS faixa, count(*)::int AS n
         FROM eventos_risco WHERE criado_em > now() - make_interval(days => $1)
        GROUP BY 1, 2 ORDER BY 1, 2`, [dias]);
    const sinais = await c.query(
      `SELECT m->>'sinal' AS sinal, count(*)::int AS n
         FROM eventos_risco, jsonb_array_elements(motivos) m
        WHERE criado_em > now() - make_interval(days => $1)
        GROUP BY 1 ORDER BY 2 DESC`, [dias]);
    // Logins por faixa de rigor (a que a fase 2 vai usar), com os sinais de cada uma.
    const logins = await c.query(
      `SELECT pontos, motivos FROM eventos_risco
        WHERE momento = 'login' AND criado_em > now() - make_interval(days => $1)`, [dias]);
    const porRigor = Object.fromEntries(FAIXAS.map((f) => [f, { faixa: f, n: 0, sinais: {} }]));
    for (const r of logins.rows) {
      const motivos = Array.isArray(r.motivos) ? r.motivos : [];
      const f = porRigor[faixaDoLogin(motivos, r.pontos)];
      f.n += 1;
      for (const m of motivos) if (m && m.sinal) f.sinais[m.sinal] = (f.sinais[m.sinal] || 0) + 1;
    }
    const tabelaRigor = FAIXAS.map((f) => ({
      faixa: f,
      n: porRigor[f].n,
      sinais: Object.entries(porRigor[f].sinais).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}:${v}`).join(' '),
    }));

    console.log(`Motor de risco, ultimos ${dias} dia(s)\n`);
    console.log('Avaliacoes por faixa (decisao sombra):');
    console.table(faixas.rows);
    console.log('Logins por faixa de rigor (normal, suspeito, alto, muito_alto):');
    console.table(tabelaRigor);
    console.log('Sinais que mais dispararam:');
    console.table(sinais.rows);
  } finally {
    await c.end();
  }
}

main().catch((e) => { console.error(e.message); process.exitCode = 1; });
