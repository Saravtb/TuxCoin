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
const { configurarSsl } = require('../src/dbSsl');

const DIR = path.join(__dirname, 'migrations');

function configCliente() {
  const url = process.env.DATABASE_ADMIN_URL || process.env.DATABASE_URL;
  if (!url) throw new Error('Defina DATABASE_ADMIN_URL (ou DATABASE_URL).');
  // Nunca mostra a URL (tem a senha). Colar varias linhas de uma vez no console
  // faz o `read` consumir a linha errada e a URL vira lixo.
  if (!/^postgres(ql)?:\/\//i.test(url)) {
    throw new Error('A URL do banco nao parece uma conexao Postgres (esperado postgresql://usuario:senha@host/banco). '
      + 'Confira DATABASE_ADMIN_URL. Se colou varias linhas de uma vez, cole uma por vez.');
  }
  return configurarSsl(url);
}

// Traduz os erros comuns de conexao e de permissao em uma frase que diz o que
// fazer. Nunca inclui a URL nem a senha.
function explicarErro(err) {
  const msg = String((err && err.message) || err);
  if ((err && err.code === '42501') || /permission denied/i.test(msg)) {
    return 'Sem permissao para alterar o banco: esta conexao nao e de administrador (o app usa o tuxcoin_app, sem DDL). '
      + 'Passe o administrador na hora: DATABASE_ADMIN_URL="$ADM" npm run migrar (docs/infra/key-vault.md, secao 6.5).';
  }
  if (err && err.code === 'ENOTFOUND') return 'Host do banco nao encontrado (DNS). Confira o endereco na URL.';
  if (err && (err.code === 'ECONNREFUSED' || err.code === 'ETIMEDOUT')) {
    return 'Nao foi possivel conectar ao banco. Confira o endereco, a porta e as regras de rede (firewall do Postgres).';
  }
  if (err && err.code === '28P01') return 'O banco recusou o usuario ou a senha da URL.';
  if (err && err.code === '3D000') return 'O banco informado na URL nao existe.';
  if (/self.signed|certificate|CERT_|unable to verify/i.test(msg)) {
    return 'O certificado TLS do banco foi recusado. Confira a URL (sslmode) ou DB_SSL_CA_FILE (WB-22).';
  }
  return msg;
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

module.exports = { migrar, configCliente, explicarErro };

if (require.main === module) {
  (async () => {
    let cliente;
    try {
      cliente = new Client(configCliente());
      await cliente.connect();
    } catch (err) {
      console.error(explicarErro(err));
      process.exitCode = 1;
      return;
    }
    try {
      const aplicadas = await migrar(cliente);
      console.log(aplicadas.length
        ? `Migracoes aplicadas: ${aplicadas.join(', ')}`
        : 'Nada a aplicar: banco ja esta atualizado.');
    } catch (err) {
      console.error(explicarErro(err));
      process.exitCode = 1;
    } finally {
      await cliente.end();
    }
  })();
}
