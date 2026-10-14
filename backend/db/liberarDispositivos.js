// Libera os dispositivos de contas que bateram o limite (3) e nao tem saida pela
// interface (conta sem MFA nao recebe a lista de dispositivos no login).
//   npm run dispositivos:liberar -- <email> [--confirmar]
//   npm run dispositivos:liberar -- --mfa-pendente [--confirmar]
// --mfa-pendente: todas as contas que exigem MFA e ainda nao o ativaram (o caso
// de depois do npm run mfa:exigir). Sem --confirmar so lista e nao grava.
//
// Efeito: revoga os dispositivos ativos e encerra as sessoes deles, como a tela
// de Configuracoes faz. No proximo login a pessoa entra como dispositivo novo,
// que e registrado normalmente (o motor de risco ve "dispositivo novo" naquele
// acesso). Grava a auditoria dispositivos_liberados_por_admin. Nao mexe em
// senha, MFA nem saldo. Rodar com o administrador.
require('dotenv').config();
const { Client } = require('pg');
const { configCliente, explicarErro } = require('./migrar');
const { normalizarEmail } = require('../src/email');
const { mascarar } = require('./exigirMfa');

// Devolve { aplicado, contas: [{ id, email, dispositivos }] } (e-mail mascarado).
async function liberar(c, { email = null, mfaPendente = false, confirmar = false } = {}) {
  if (!email && !mfaPendente) throw new Error('Informe um e-mail ou --mfa-pendente.');
  await c.query('BEGIN');
  try {
    const { rows: alvos } = await c.query(
      `SELECT c.id, c.email,
              (SELECT count(*)::int FROM dispositivos d WHERE d.cliente_id = c.id AND d.revogado_em IS NULL) AS ativos
         FROM clientes c
        WHERE c.senha_hash <> '!removida'
          AND ($1::text IS NULL OR c.email = $1)
          AND ($2::boolean = false OR (c.mfa_obrigatorio
               AND NOT EXISTS (SELECT 1 FROM mfa_totp t WHERE t.cliente_id = c.id AND t.ativo)))
        ORDER BY c.id
        FOR UPDATE OF c`, [email, mfaPendente]);
    const contas = alvos.filter((a) => a.ativos > 0);
    for (const a of contas) {
      await c.query(
        `UPDATE sessoes SET encerrada_em = now(), motivo_encerramento = 'dispositivo_revogado'
          WHERE cliente_id = $1 AND encerrada_em IS NULL`, [a.id]);
      await c.query('UPDATE dispositivos SET revogado_em = now() WHERE cliente_id = $1 AND revogado_em IS NULL', [a.id]);
      await c.query(
        `INSERT INTO logs_auditoria (cliente_id, acao, detalhes) VALUES ($1, 'dispositivos_liberados_por_admin', $2)`,
        [a.id, JSON.stringify({ origem: 'script', dispositivos: a.ativos })]);
    }
    if (confirmar) await c.query('COMMIT'); else await c.query('ROLLBACK');
    return {
      aplicado: confirmar && contas.length > 0,
      contas: contas.map((a) => ({ id: a.id, email: mascarar(a.email), dispositivos: a.ativos })),
    };
  } catch (err) {
    await c.query('ROLLBACK').catch(() => {});
    throw err;
  }
}

module.exports = { liberar };

if (require.main === module) {
  const args = process.argv.slice(2);
  const confirmar = args.includes('--confirmar');
  const mfaPendente = args.includes('--mfa-pendente');
  const alvo = args.find((a) => !a.startsWith('--'));
  const email = alvo ? normalizarEmail(alvo) : null;
  if (!email && !mfaPendente) {
    console.error('Uso: npm run dispositivos:liberar -- <email> | --mfa-pendente [--confirmar]');
    process.exit(1);
  }
  (async () => {
    let c;
    try {
      c = new Client(configCliente());
      await c.connect();
    } catch (err) {
      console.error(explicarErro(err));
      process.exitCode = 1;
      return;
    }
    try {
      const r = await liberar(c, { email, mfaPendente, confirmar });
      if (!r.contas.length) { console.log('Nada a fazer: nenhuma conta elegivel com dispositivo ativo.'); return; }
      console.log(`${confirmar ? 'Dispositivos liberados' : 'Seriam liberados (simulacao)'} em ${r.contas.length} conta(s):`);
      for (const x of r.contas) console.log(`  #${x.id} ${x.email}: ${x.dispositivos} dispositivo(s)`);
      if (!confirmar) console.log('Nada foi gravado. Use --confirmar para aplicar.');
    } catch (err) {
      console.error(explicarErro(err));
      process.exitCode = 1;
    } finally {
      await c.end();
    }
  })();
}
