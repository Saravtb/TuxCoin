// Popula o banco com os 5 clientes ficticios e um deposito inicial de cada.
// Uso: npm run seed  (depois de ter DATABASE_URL configurado)
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');
const { pool } = require('../src/db');

const CLIENTES = [
  { nome: 'Sara Antunes', email: 'sara@tuxcoin.test', senha: 'tuxcoin123' },
  { nome: 'Giovanni', email: 'giovanni@tuxcoin.test', senha: 'tuxcoin123' },
  { nome: 'Yasmin', email: 'yasmin@tuxcoin.test', senha: 'tuxcoin123' },
  { nome: 'Luiz', email: 'luiz@tuxcoin.test', senha: 'tuxcoin123' },
  { nome: 'Laura', email: 'laura@tuxcoin.test', senha: 'tuxcoin123' },
];

async function main() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const schema = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
    await client.query(schema);

    for (const c of CLIENTES) {
      const hash = await bcrypt.hash(c.senha, 10);
      const depositoInicial = 100000; // R$ 1.000,00 de saldo inicial para demonstracao
      const res = await client.query(
        `INSERT INTO clientes (nome, email, senha_hash, saldo_centavos)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (email) DO NOTHING
         RETURNING id`,
        [c.nome, c.email, hash, depositoInicial]
      );
      if (res.rows[0]) {
        await client.query(
          `INSERT INTO transacoes (cliente_id, tipo, valor_centavos, saldo_apos_centavos, descricao)
           VALUES ($1, 'deposito', $2, $2, 'Deposito inicial de boas-vindas')`,
          [res.rows[0].id, depositoInicial]
        );
      }
    }

    await client.query('COMMIT');
    console.log('Seed concluido: 5 clientes prontos.');
    console.log('Login de teste: sara@tuxcoin.test / tuxcoin123 (e assim para os demais).');
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Erro no seed:', err);
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end();
  }
}

main();
