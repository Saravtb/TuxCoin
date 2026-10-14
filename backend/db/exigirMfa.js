// Exige o segundo fator (MFA) das contas que ainda nao o tem, tipicamente as
// contas antigas (seed e criadas antes do cadastro com MFA obrigatorio).
//   npm run mfa:exigir                          (simulacao: lista quem seria afetado)
//   npm run mfa:exigir -- --confirmar           (aplica em todas as contas elegiveis)
//   npm run mfa:exigir -- <email> [--confirmar] (so uma conta)
//
// Efeito: clientes.mfa_obrigatorio = true. No proximo login a sessao fica
// restrita (so as rotas do MFA e o logout) ate a pessoa ativar o autenticador,
// o mesmo comportamento das contas novas (src/mfa/obrigatorio.js). A conta que
// ja exige ou ja tem MFA ativo nao muda, e conta removida (anonimizada) e
// ignorada. So aperta, nunca afrouxa. Cada conta alterada ganha um registro de
// auditoria e um aviso em Notificacoes. Rodar com o administrador.
require('dotenv').config();
const { Client } = require('pg');
const { configCliente, explicarErro } = require('./migrar');
const { normalizarEmail } = require('../src/email');

function mascarar(email) {
  const [l, d] = String(email).split('@');
  return `${(l || '').slice(0, 1)}***@${d || ''}`;
}

const AVISO = {
  tipo: 'mfa_obrigatorio_por_admin',
  titulo: 'Ative a verificação em duas etapas',
  corpo: 'A verificação em duas etapas agora é obrigatória. No próximo acesso, ative o aplicativo autenticador para continuar usando o app.',
};

// Devolve { aplicado, contas: [{ id, email }] } com o e-mail mascarado. Com
// confirmar=false nada e gravado (a transacao e desfeita).
async function exigir(c, { email = null, confirmar = false } = {}) {
  await c.query('BEGIN');
  try {
    let candidatos;
    try {
      ({ rows: candidatos } = await c.query(
        `SELECT c.id, c.email
           FROM clientes c
          WHERE c.mfa_obrigatorio = false
            AND c.senha_hash <> '!removida'
            AND NOT EXISTS (SELECT 1 FROM mfa_totp t WHERE t.cliente_id = c.id AND t.ativo)
            AND ($1::text IS NULL OR c.email = $1)
          ORDER BY c.id
          FOR UPDATE OF c`, [email]));
    } catch (err) {
      if (err.code === '42703' || err.code === '42P01') {
        throw new Error('A coluna mfa_obrigatorio ou a tabela mfa_totp nao existe. Rode npm run migrar antes.');
      }
      throw err;
    }
    const ids = candidatos.map((r) => r.id);
    if (ids.length) {
      await c.query('UPDATE clientes SET mfa_obrigatorio = true WHERE id = ANY($1::int[])', [ids]);
      await c.query(
        `INSERT INTO logs_auditoria (cliente_id, acao, detalhes)
         SELECT x, 'conta_mfa_obrigatorio_por_admin', '{"origem":"script"}'::jsonb FROM unnest($1::int[]) AS x`, [ids]);
      await c.query(
        `INSERT INTO notificacoes (cliente_id, tipo, titulo, corpo)
         SELECT x, $2, $3, $4 FROM unnest($1::int[]) AS x`, [ids, AVISO.tipo, AVISO.titulo, AVISO.corpo]);
    }
    if (!confirmar) { await c.query('ROLLBACK'); } else { await c.query('COMMIT'); }
    return { aplicado: confirmar && ids.length > 0, contas: candidatos.map((r) => ({ id: r.id, email: mascarar(r.email) })) };
  } catch (err) {
    await c.query('ROLLBACK').catch(() => {});
    throw err;
  }
}

module.exports = { exigir, mascarar };

if (require.main === module) {
  const args = process.argv.slice(2);
  const confirmar = args.includes('--confirmar');
  const alvo = args.find((a) => !a.startsWith('--'));
  const email = alvo ? normalizarEmail(alvo) : null;
  if (alvo && !email) { console.error('E-mail invalido. Uso: npm run mfa:exigir -- [email] [--confirmar]'); process.exit(1); }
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
      const r = await exigir(c, { email, confirmar });
      if (!r.contas.length) {
        console.log(email
          ? 'Nada a fazer: a conta nao existe, ja exige MFA ou ja tem MFA ativo.'
          : 'Nada a fazer: todas as contas ja exigem MFA ou ja tem MFA ativo.');
        return;
      }
      console.log(`${confirmar ? 'Passaram a exigir MFA' : 'Passariam a exigir MFA (simulacao)'}: ${r.contas.length}`);
      for (const x of r.contas) console.log(`  #${x.id} ${x.email}`);
      if (!confirmar) console.log('Nada foi gravado. Use --confirmar para aplicar.');
      else console.log('Se alguma conta bateu o limite de dispositivos, libere com: npm run dispositivos:liberar -- --mfa-pendente');
    } catch (err) {
      console.error(explicarErro(err));
      process.exitCode = 1;
    } finally {
      await c.end();
    }
  })();
}
