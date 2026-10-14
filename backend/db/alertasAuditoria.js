// Alertas de login com falhas repetidas, lidos da auditoria (somente leitura):
//   npm run auditoria:alertas                    -> ultimos 15 min, 3+ falhas
//   npm run auditoria:alertas -- --minutos 60    -> janela maior
//   npm run auditoria:alertas -- --min 5         -> so quem passou de 5 falhas
//
// Mostra, por cliente e por IP, quem errou a senha varias vezes na janela.
// Nao altera nada no banco. E-mails saem mascarados. Rodar com o usuario
// administrador, como os outros relatorios.

const MINUTOS_PADRAO = 15;
const MIN_PADRAO = 3;

function lerNumero(argv, nome, padrao, { minimo, maximo }) {
  const i = argv.indexOf(nome);
  if (i === -1) return padrao;
  const n = Number(argv[i + 1]);
  if (!Number.isInteger(n) || n < minimo || n > maximo) {
    throw new Error(`${nome} precisa ser um inteiro entre ${minimo} e ${maximo}`);
  }
  return n;
}

function lerOpcoes(argv) {
  return {
    minutos: lerNumero(argv, '--minutos', MINUTOS_PADRAO, { minimo: 1, maximo: 1440 }),
    min: lerNumero(argv, '--min', MIN_PADRAO, { minimo: 2, maximo: 1000 }),
  };
}

function mascararEmail(email) {
  const s = String(email || '');
  const i = s.indexOf('@');
  return i < 1 ? '(desconhecido)' : `${s[0]}***${s.slice(i)}`;
}

function hora(data) {
  return new Date(data).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
}

async function main() {
  const { minutos, min } = lerOpcoes(process.argv.slice(2));
  require('dotenv').config();
  const { Client } = require('pg');
  const { configCliente } = require('./migrar');

  const c = new Client(configCliente());
  await c.connect();
  try {
    const porCliente = await c.query(
      `SELECT l.cliente_id,
              (SELECT email FROM clientes WHERE id = l.cliente_id) AS email,
              count(*)::int AS falhas,
              count(DISTINCT l.ip)::int AS ips,
              max(l.criado_em) AS ultima
         FROM logs_auditoria l
        WHERE l.acao = 'login_falhou' AND l.cliente_id IS NOT NULL
          AND l.criado_em > now() - make_interval(mins => $1)
        GROUP BY l.cliente_id
       HAVING count(*) >= $2
        ORDER BY falhas DESC`, [minutos, min]);

    const porIp = await c.query(
      `SELECT ip,
              count(*)::int AS falhas,
              count(DISTINCT detalhes->>'email')::int AS emails,
              max(criado_em) AS ultima
         FROM logs_auditoria
        WHERE acao = 'login_falhou'
          AND criado_em > now() - make_interval(mins => $1)
        GROUP BY ip
       HAVING count(*) >= $2
        ORDER BY falhas DESC`, [minutos, min]);

    console.log(`Falhas de login, ultimos ${minutos} min (alerta a partir de ${min} falhas)\n`);
    if (!porCliente.rows.length && !porIp.rows.length) {
      console.log('Nenhum alerta.');
      return;
    }
    for (const r of porCliente.rows) {
      console.log(`ALERTA cliente ${mascararEmail(r.email)}: ${r.falhas} falhas, ${r.ips} IP(s), ultima ${hora(r.ultima)}`);
    }
    for (const r of porIp.rows) {
      console.log(`ALERTA ip ${r.ip || '(sem ip)'}: ${r.falhas} falhas, ${r.emails} e-mail(s) distinto(s) no log, ultima ${hora(r.ultima)}`);
    }
  } finally {
    await c.end();
  }
}

if (require.main === module) {
  main().catch((e) => { console.error(e.message); process.exitCode = 1; });
}

module.exports = { lerOpcoes, mascararEmail };
