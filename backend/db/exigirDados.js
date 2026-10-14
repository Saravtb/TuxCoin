// Obriga as contas sem dados pessoais (CPF) a preenche-los no proximo acesso.
//   npm run dados:exigir                          (simulacao: lista quem seria afetado)
//   npm run dados:exigir -- --confirmar           (aplica em todas as contas elegiveis)
//   npm run dados:exigir -- <email> [--confirmar] (so uma conta)
//
// Efeito: clientes.dados_obrigatorios = true. Enquanto a conta nao tiver CPF
// gravado, a sessao so alcanca a tela de dados, o MFA e o logout (mesmo desenho
// do MFA obrigatorio). Conta que ja tem CPF, que ja esta marcada ou que foi
// encerrada e ignorada. Cada conta alterada ganha auditoria e um aviso em
// Notificacoes. Rodar com o administrador, depois da migracao 015.
require('dotenv').config();
const { Client } = require('pg');
const { configCliente, explicarErro } = require('./migrar');
const { normalizarEmail } = require('../src/email');
const { mascarar } = require('./exigirMfa');

const AVISO = {
  tipo: 'dados_obrigatorios_por_admin',
  titulo: 'Complete seus dados',
  corpo: 'Para continuar usando o app, informe CPF, data de nascimento, celular e endereço no próximo acesso.',
};

async function exigir(c, { email = null, confirmar = false } = {}) {
  await c.query('BEGIN');
  try {
    let candidatos;
    try {
      ({ rows: candidatos } = await c.query(
        `SELECT id, email FROM clientes
          WHERE dados_obrigatorios = false AND cpf_hash IS NULL AND senha_hash <> '!removida'
            AND ($1::text IS NULL OR email = $1)
          ORDER BY id FOR UPDATE`, [email]));
    } catch (err) {
      if (err.code === '42703') throw new Error('As colunas de dados pessoais nao existem. Rode npm run migrar antes.');
      throw err;
    }
    const ids = candidatos.map((r) => r.id);
    if (ids.length) {
      await c.query('UPDATE clientes SET dados_obrigatorios = true WHERE id = ANY($1::int[])', [ids]);
      await c.query(
        `INSERT INTO logs_auditoria (cliente_id, acao, detalhes)
         SELECT x, 'conta_dados_obrigatorios_por_admin', '{"origem":"script"}'::jsonb FROM unnest($1::int[]) AS x`, [ids]);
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

module.exports = { exigir };

if (require.main === module) {
  const args = process.argv.slice(2);
  const confirmar = args.includes('--confirmar');
  const alvo = args.find((a) => !a.startsWith('--'));
  const email = alvo ? normalizarEmail(alvo) : null;
  if (alvo && !email) { console.error('E-mail invalido. Uso: npm run dados:exigir -- [email] [--confirmar]'); process.exit(1); }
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
        console.log(email ? 'Nada a fazer: a conta nao existe, ja tem CPF ou ja esta marcada.' : 'Nada a fazer: todas as contas ja tem CPF ou ja estao marcadas.');
        return;
      }
      console.log(`${confirmar ? 'Passaram a exigir os dados' : 'Passariam a exigir os dados (simulacao)'}: ${r.contas.length}`);
      for (const x of r.contas) console.log(`  #${x.id} ${x.email}`);
      if (!confirmar) console.log('Nada foi gravado. Use --confirmar para aplicar.');
    } catch (err) {
      console.error(explicarErro(err));
      process.exitCode = 1;
    } finally {
      await c.end();
    }
  })();
}
