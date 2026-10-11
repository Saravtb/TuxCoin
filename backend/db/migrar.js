// Aplica o schema base e as migracoes de db/migrations em ordem.
// Uso: npm run migrar
// Roda com o usuario ADMIN do banco (DATABASE_ADMIN_URL). Se a variavel nao
// existir, cai em DATABASE_URL (ambiente local, onde e o mesmo usuario).
// O app em producao nao deve ter direito de DDL (WB-19).
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Client } = require('pg');

const DIR = path.join(__dirname, 'migrations');

function configCliente() {
  const url = process.env.DATABASE_ADMIN_URL || process.env.DATABASE_URL;
  if (!url) throw new Error('Defina DATABASE_ADMIN_URL (ou DATABASE_URL).');
  return {
    connectionString: url,
    ssl: url.includes('sslmode=require') ? { rejectUnauthorized: false } : false,
  };
}

async function migrar(cliente) {
  // Trava para duas execucoes simultaneas nao se atropelarem.
  await cliente.query('SELECT pg_advisory_lock(7283001)');
  try {
    // O schema base e idempotente (CREATE TABLE IF NOT EXISTS).
    await cliente.query(fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8'));

    await cliente.query(`CREATE TABLE IF NOT EXISTS schema_migracoes (
      nome        VARCHAR(120) PRIMARY KEY,
      checksum    CHAR(64) NOT NULL,
      aplicada_em TIMESTAMPTZ NOT NULL DEFAULT now()
    )`);

    const arquivos = fs.readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort();
    const aplicadas = [];
    for (const nome of arquivos) {
      const sql = fs.readFileSync(path.join(DIR, nome), 'utf8');
      const checksum = crypto.createHash('sha256').update(sql).digest('hex');
      const { rows } = await cliente.query(
        'SELECT checksum FROM schema_migracoes WHERE nome = $1', [nome]);
      if (rows[0]) {
        if (rows[0].checksum !== checksum) {
          throw new Error(`Migracao ${nome} foi alterada depois de aplicada. Crie uma nova migracao em vez de editar.`);
        }
        continue;
      }
      await cliente.query('BEGIN');
      try {
        await cliente.query(sql);
        await cliente.query(
          'INSERT INTO schema_migracoes (nome, checksum) VALUES ($1, $2)', [nome, checksum]);
        await cliente.query('COMMIT');
        aplicadas.push(nome);
      } catch (err) {
        await cliente.query('ROLLBACK');
        throw new Error(`Falha em ${nome}: ${err.message}`);
      }
    }
    return aplicadas;
  } finally {
    await cliente.query('SELECT pg_advisory_unlock(7283001)');
  }
}

module.exports = { migrar, configCliente };

if (require.main === module) {
  (async () => {
    const cliente = new Client(configCliente());
    await cliente.connect();
    try {
      const aplicadas = await migrar(cliente);
      console.log(aplicadas.length
        ? `Migracoes aplicadas: ${aplicadas.join(', ')}`
        : 'Nada a aplicar: banco ja esta atualizado.');
    } catch (err) {
      console.error(err.message);
      process.exitCode = 1;
    } finally {
      await cliente.end();
    }
  })();
}
