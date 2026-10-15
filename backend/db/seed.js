// Popula o banco com os 5 clientes ficticios e um deposito inicial de cada.
// Uso: npm run seed  (depois de ter DATABASE_URL configurado)
require('dotenv').config();
const { emProducao } = require('../src/ambiente');

// Os clientes abaixo tem senha fraca e publica (WB-01). Em producao (inclusive
// com NODE_ENV nao definido, como no App Service) o seed se recusa a rodar, para
// nao recriar essas contas por engano num banco novo. Uso consciente e raro:
// SEED_PERMITIR_PRODUCAO=sim.
if (emProducao() && process.env.SEED_PERMITIR_PRODUCAO !== 'sim') {
  console.error('Seed recusado: este ambiente nao e de desenvolvimento (NODE_ENV=development).');
  console.error('As contas do seed tem senha fraca e conhecida. Para rodar mesmo assim, defina SEED_PERMITIR_PRODUCAO=sim.');
  process.exit(1);
}
const bcrypt = require('bcryptjs');
const { pool } = require('../src/db');
const { moverSaldo } = require('../src/ledger');
const { migrar } = require('./migrar');

const CLIENTES = [
  { nome: 'Sara Antunes', email: 'sara@tuxcoin.test', senha: 'tuxcoin123' },
  { nome: 'Giovanni', email: 'giovanni@tuxcoin.test', senha: 'tuxcoin123' },
  { nome: 'Yasmin', email: 'yasmin@tuxcoin.test', senha: 'tuxcoin123' },
  { nome: 'Luiz', email: 'luiz@tuxcoin.test', senha: 'tuxcoin123' },
  { nome: 'Laura', email: 'laura@tuxcoin.test', senha: 'tuxcoin123' },
];

async function main() {
  // Schema base e migracoes (idempotentes) antes de popular.
  const admin = await pool.connect();
  try { await migrar(admin); } finally { admin.release(); }

  const { rows: [tes] } = await pool.query(
    `SELECT id FROM contas WHERE tipo = 'sistema' AND nome = 'Tesouraria'`);
  const depositoInicial = 100000; // R$ 1.000,00 de saldo inicial para demonstracao

  try {
    for (const c of CLIENTES) {
      const hash = await bcrypt.hash(c.senha, 10);
      const res = await pool.query(
        `INSERT INTO clientes (nome, email, senha_hash) VALUES ($1, $2, $3)
         ON CONFLICT (email) DO NOTHING RETURNING id`, [c.nome, c.email, hash]);
      if (!res.rows[0]) continue; // ja existia: nao mexe em saldo
      const clienteId = res.rows[0].id;
      const { rows: [conta] } = await pool.query(
        `INSERT INTO contas (cliente_id, tipo, nome) VALUES ($1, 'corrente', 'Conta corrente') RETURNING id`,
        [clienteId]);
      // Saldo inicial pelo caminho oficial: tesouraria -> conta, no livro-razao.
      const r = await moverSaldo({
        origemContaId: Number(tes.id), destinoContaId: Number(conta.id),
        valorCentavos: depositoInicial, tipo: 'saldo_inicial',
      }, {
        interno: true,
        auditoria: async () => {},
        dentroDaTransacao: async (cx, { operacaoId, saldoDestinoApos }) => {
          await cx.query(
            `INSERT INTO transacoes (cliente_id, tipo, valor_centavos, saldo_apos_centavos, descricao, operacao_id)
             VALUES ($1, 'deposito', $2, $3, 'Deposito inicial de boas-vindas', $4)`,
            [clienteId, depositoInicial, saldoDestinoApos, operacaoId]);
        },
      });
      void r;
    }
    console.log('Seed concluido: 5 clientes prontos.');
    console.log('Login de teste: sara@tuxcoin.test / tuxcoin123 (e assim para os demais).');
  } catch (err) {
    console.error('Erro no seed:', err);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

main();
