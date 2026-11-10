// Credito de teste em contas existentes (ex.: contas do grupo que faz o
// pentest black box), pelo caminho oficial do livro-razao.
//   npm run saldo:creditar -- <valor em reais> <email> [email ...]             (so mostra)
//   npm run saldo:creditar -- <valor em reais> <email> [email ...] --confirmar (grava)
//   --acima-do-limite: permite um credito acima do limite por operacao
//     (R$ 5.000,00), ate R$ 1.000.000,00. Vale so para este processo; o limite
//     do app no ar nao muda.
//
// Usa moverSaldo: Tesouraria -> conta corrente, tipo saldo_inicial, com os dois
// lancamentos, a linha "Credito de teste" no extrato e a auditoria mover_saldo.
// Nao mexe em senha, MFA nem sessao. Rodar de novo credita de novo.
// Valor em reais inteiros ou com virgula: 1000000, 1.000.000, 250,50.
require('dotenv').config();

const LIMITE_PADRAO = 500000;      // R$ 5.000,00, o limite por operacao do app
const TETO_SCRIPT = 100000000;     // R$ 1.000.000,00, teto deste comando

// "1.000.000" e "1000000" -> 100000000 centavos; "250,50" -> 25050.
function lerValor(texto) {
  const s = String(texto == null ? '' : texto).trim();
  if (!/^\d{1,3}(\.\d{3})*(,\d{1,2})?$|^\d+(,\d{1,2})?$/.test(s)) return null;
  const [inteiro, frac = ''] = s.replace(/\./g, '').split(',');
  return Number(inteiro) * 100 + Number(frac.padEnd(2, '0'));
}

function lerArgs(argv) {
  const confirmar = argv.includes('--confirmar');
  const acimaDoLimite = argv.includes('--acima-do-limite');
  const resto = argv.filter((a) => !a.startsWith('--'));
  const centavos = lerValor(resto.shift());
  return { centavos, emails: resto, confirmar, acimaDoLimite };
}

const fmt = (c) => 'R$ ' + (Number(c) / 100)
  .toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// Devolve { aplicado, naoEncontrados, contas: [{ clienteId, email, antes, depois, erro }] }.
async function creditar({ centavos, emails, confirmar = false, acimaDoLimite = false }, deps = {}) {
  const { normalizarEmail } = require('../src/email');
  if (!Number.isSafeInteger(centavos) || centavos <= 0) throw new Error('Valor invalido.');
  if (centavos > TETO_SCRIPT) throw new Error('Valor acima de R$ 1.000.000,00, o teto deste comando.');
  if (centavos > LIMITE_PADRAO && !acimaDoLimite) {
    throw new Error('Valor acima de R$ 5.000,00, o limite por operacao. Use --acima-do-limite.');
  }
  const lista = [...new Set((emails || []).map(normalizarEmail).filter(Boolean))];
  if (!lista.length) throw new Error('Informe pelo menos um e-mail.');

  const pool = deps.pool || require('../src/db').pool;
  const moverSaldo = deps.moverSaldo || require('../src/ledger').moverSaldo;

  const { rows: [tes] } = await pool.query(
    `SELECT id FROM contas WHERE tipo = 'sistema' AND nome = 'Tesouraria'`);
  if (!tes) throw new Error('Tesouraria nao encontrada.');

  const { rows: alvos } = await pool.query(
    `SELECT c.id AS cliente_id, c.email, k.id AS conta_id, k.saldo_centavos
       FROM clientes c JOIN contas k ON k.cliente_id = c.id AND k.tipo = 'corrente'
      WHERE c.email = ANY($1) AND c.senha_hash <> '!removida'
      ORDER BY c.id`, [lista]);
  const achados = new Set(alvos.map((a) => a.email));
  const naoEncontrados = lista.filter((e) => !achados.has(e));
  const contas = alvos.map((a) => ({
    clienteId: a.cliente_id, contaId: Number(a.conta_id), email: a.email,
    antes: Number(a.saldo_centavos), depois: null, erro: null,
  }));
  if (!confirmar) return { aplicado: false, naoEncontrados, contas };

  for (const a of contas) {
    try {
      await moverSaldo({
        origemContaId: Number(tes.id), destinoContaId: a.contaId,
        valorCentavos: centavos, tipo: 'saldo_inicial',
      }, {
        interno: true,
        pool,
        ...(deps.risco ? { risco: deps.risco } : {}),
        ...(deps.auditoria ? { auditoria: deps.auditoria } : {}),
        dentroDaTransacao: async (cx, { operacaoId, saldoDestinoApos }) => {
          await cx.query(
            `INSERT INTO transacoes (cliente_id, tipo, valor_centavos, saldo_apos_centavos, descricao, operacao_id)
             VALUES ($1, 'deposito', $2, $3, 'Credito de teste', $4)`,
            [a.clienteId, centavos, saldoDestinoApos, operacaoId]);
        },
      });
      const { rows: [n] } = await pool.query('SELECT saldo_centavos FROM contas WHERE id = $1', [a.contaId]);
      a.depois = Number(n.saldo_centavos);
    } catch (err) {
      a.erro = `${err.codigo || 'ERRO'}: ${err.message}`;
    }
  }
  return { aplicado: true, naoEncontrados, contas };
}

async function main() {
  const args = lerArgs(process.argv.slice(2));
  if (args.centavos == null || !args.emails.length) {
    console.error('Uso: npm run saldo:creditar -- <valor em reais> <email> [email ...] [--acima-do-limite] [--confirmar]');
    process.exitCode = 1; return;
  }
  // O limite do livro-razao e lido do ambiente quando o modulo carrega: tem que
  // ser definido antes do primeiro require dele, e so vale para este processo.
  if (args.acimaDoLimite) process.env.LIMITE_OPERACAO_CENTAVOS = String(TETO_SCRIPT);
  const { pool } = require('../src/db');
  try {
    const r = await creditar(args);
    for (const e of r.naoEncontrados) console.log(`NAO ENCONTRADO: ${e} (sem conta ativa)`);
    if (!r.contas.length) { process.exitCode = 1; return; }
    console.log(`\nCredito de ${fmt(args.centavos)} para ${r.contas.length} conta(s):`);
    for (const a of r.contas) {
      if (!r.aplicado) console.log(`  #${a.clienteId} ${a.email}  saldo atual ${fmt(a.antes)}`);
      else if (a.erro) { console.log(`  ERRO #${a.clienteId} ${a.email}  ${a.erro}`); process.exitCode = 1; }
      else console.log(`  OK   #${a.clienteId} ${a.email}  ${fmt(a.antes)} -> ${fmt(a.depois)}`);
    }
    if (!r.aplicado) console.log('\nNada foi gravado. Confira a lista e rode de novo com --confirmar.');
  } catch (err) {
    console.error(err.message);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

if (require.main === module) main();

module.exports = { creditar, lerArgs, lerValor, LIMITE_PADRAO, TETO_SCRIPT };
