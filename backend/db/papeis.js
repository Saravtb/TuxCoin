// Cria (ou atualiza) o usuario de banco da aplicacao com o minimo de
// privilegios (roadmap 4.4, WB-19). Rodar com o usuario ADMIN, depois de
// npm run migrar:
//   TUXCOIN_APP_DB_PASSWORD='...' npm run papeis
// O usuario da aplicacao nao cria nem altera tabelas e, em lancamentos, so
// le e insere. A senha vem do ambiente (em producao, do Key Vault) e nunca
// fica no repositorio.
require('dotenv').config();
const { Client } = require('pg');
const { configCliente } = require('./migrar');

const PAPEL = 'tuxcoin_app';

const PRIVILEGIOS = [
  ['clientes', 'SELECT, INSERT, UPDATE'],
  ['transacoes', 'SELECT, INSERT'],
  ['logs_auditoria', 'SELECT, INSERT'],
  ['dispositivos', 'SELECT, INSERT, UPDATE'],
  ['sessoes', 'SELECT, INSERT, UPDATE'],
  ['refresh_tokens', 'SELECT, INSERT, UPDATE'],
  ['notificacoes', 'SELECT, INSERT, UPDATE'],
  ['contas', 'SELECT, INSERT, UPDATE'],
  ['operacoes', 'SELECT, INSERT, UPDATE'],
  ['lancamentos', 'SELECT, INSERT'],
  ['eventos_risco', 'SELECT, INSERT'],
  ['cadastros_pendentes', 'SELECT, INSERT, UPDATE, DELETE'],
  ['mfa_totp', 'SELECT, INSERT, UPDATE, DELETE'],
  ['mfa_codigos_recuperacao', 'SELECT, INSERT, UPDATE, DELETE'],
  ['mfa_desafios', 'SELECT, INSERT, UPDATE, DELETE'],
  ['mfa_stepup', 'SELECT, INSERT, UPDATE, DELETE'],
  ['troca_dispositivo', 'SELECT, INSERT, UPDATE, DELETE'],
  ['provas_usadas', 'SELECT, INSERT, DELETE'],
  ['redefinicoes_senha', 'SELECT, INSERT, UPDATE, DELETE'],
  ['trocas_email', 'SELECT, INSERT, UPDATE, DELETE'],
  ['chaves_pix', 'SELECT, INSERT, DELETE'],
];

// Permissoes por coluna. O link do comprovante so existe depois do commit da
// transferencia (o PDF e gerado depois), entao a transacao e gravada sem ele e
// atualizada em seguida. O app pode mexer so nessa coluna: valor, partes e
// data da transacao continuam imutaveis para ele.
const PRIVILEGIOS_COLUNA = [
  ['transacoes', 'comprovante_url', 'UPDATE'],
];

async function main() {
  const senha = process.env.TUXCOIN_APP_DB_PASSWORD;
  if (!senha || senha.length < 20) {
    throw new Error('Defina TUXCOIN_APP_DB_PASSWORD com pelo menos 20 caracteres.');
  }
  const cliente = new Client(configCliente());
  await cliente.connect();
  try {
    await cliente.query('BEGIN');
    const existe = await cliente.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [PAPEL]);
    // Criar aceita os atributos de seguranca. Alterar um papel existente nao
    // pode citar SUPERUSER (nem NOSUPERUSER): o Postgres exige superusuario so
    // por o atributo aparecer no comando, e o Azure nao da superusuario a
    // ninguem. O papel ja nasce sem esses atributos, entao basta a senha.
    const atributos = existe.rowCount ? '' : ' NOSUPERUSER NOCREATEDB NOCREATEROLE';
    const verbo = existe.rowCount ? 'ALTER ROLE' : 'CREATE ROLE';
    const { rows } = await cliente.query(
      `SELECT format('${verbo} %I LOGIN PASSWORD %L${atributos}', $1::text, $2::text) AS q`,
      [PAPEL, senha]);
    await cliente.query(rows[0].q);
    const { rows: [papel] } = await cliente.query(
      'SELECT rolsuper, rolcreatedb, rolcreaterole FROM pg_roles WHERE rolname = $1', [PAPEL]);
    if (papel.rolsuper || papel.rolcreatedb || papel.rolcreaterole) {
      throw new Error(`O papel ${PAPEL} existe com atributos a mais (superuser, createdb ou createrole). Corrija antes de seguir.`);
    }

    const { rows: [{ banco }] } = await cliente.query('SELECT current_database() AS banco');
    await cliente.query(`REVOKE ALL ON DATABASE "${banco}" FROM ${PAPEL}`);
    await cliente.query(`GRANT CONNECT ON DATABASE "${banco}" TO ${PAPEL}`);
    await cliente.query(`REVOKE CREATE ON SCHEMA public FROM ${PAPEL}`);
    await cliente.query(`GRANT USAGE ON SCHEMA public TO ${PAPEL}`);
    await cliente.query(`REVOKE ALL ON ALL TABLES IN SCHEMA public FROM ${PAPEL}`);
    for (const [tabela, privs] of PRIVILEGIOS) {
      await cliente.query(`GRANT ${privs} ON ${tabela} TO ${PAPEL}`);
    }
    for (const [tabela, coluna, priv] of PRIVILEGIOS_COLUNA) {
      await cliente.query(`GRANT ${priv} (${coluna}) ON ${tabela} TO ${PAPEL}`);
    }
    await cliente.query(`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${PAPEL}`);
    await cliente.query('COMMIT');
    console.log(`Usuario ${PAPEL} pronto (${existe.rowCount ? 'atualizado' : 'criado'}).`);
  } catch (err) {
    await cliente.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    await cliente.end();
  }
}

main().catch((err) => { console.error(err.message); process.exitCode = 1; });
