// Testes do livro-razao contra um Postgres de verdade.
// Rodam so se TEST_ADMIN_URL estiver definida (use um banco descartavel):
//   TEST_ADMIN_URL=postgresql://postgres:tuxcoin@localhost:5433/tuxcoin_teste
//   TEST_APP_URL=...  (opcional: usuario tuxcoin_app, prova que o minimo basta)
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { Pool, Client } = require('pg');

const ADMIN = process.env.TEST_ADMIN_URL;
const APP = process.env.TEST_APP_URL || ADMIN;
const pular = ADMIN ? false : 'defina TEST_ADMIN_URL para rodar os testes de banco';

let admin; let app; let L; let opts;
const semAuditoria = async () => {};

async function novoCliente() {
  const email = `t${crypto.randomUUID()}@tuxcoin.test`;
  const { rows: [c] } = await admin.query(
    `INSERT INTO clientes (nome, email, senha_hash) VALUES ('Teste', $1, 'x') RETURNING id`, [email]);
  const { rows: [conta] } = await admin.query(
    `INSERT INTO contas (cliente_id, tipo, nome) VALUES ($1, 'corrente', 'Conta') RETURNING id`, [c.id]);
  return { clienteId: c.id, contaId: Number(conta.id) };
}

let tesouraria;

test.before(async () => {
  if (!ADMIN) return;
  const { migrar, configCliente } = require('../db/migrar');
  const c = new Client({ connectionString: ADMIN });
  await c.connect();
  process.env.DATABASE_ADMIN_URL = ADMIN;
  await migrar(c);
  await c.end();
  admin = new Pool({ connectionString: ADMIN, max: 5 });
  app = new Pool({ connectionString: APP, max: 20 });
  L = require('../src/ledger');
  opts = { pool: app, auditoria: semAuditoria };
  const { rows } = await admin.query(`SELECT id FROM contas WHERE tipo='sistema' AND nome='Tesouraria'`);
  tesouraria = Number(rows[0].id);
  void configCliente;
});
test.after(async () => { if (admin) { await admin.end(); await app.end(); } });

// Os saldos criados com saldo_centavos > 0 no INSERT acima nao teriam lancamento;
// por isso novoCliente cria a conta com saldo 0 e credita pela tesouraria.
async function criar(saldo) {
  const r = await novoCliente(0);
  if (saldo > 0) {
    await L.moverSaldo({ origemContaId: tesouraria, destinoContaId: r.contaId, valorCentavos: saldo,
      tipo: 'saldo_inicial' }, { ...opts, interno: true });
  }
  return r;
}
const saldo = async (contaId) => Number((await admin.query('SELECT saldo_centavos FROM contas WHERE id=$1', [contaId])).rows[0].saldo_centavos);
const chave = () => crypto.randomBytes(12).toString('hex');
const mover = (a, b, valor, extra = {}) => L.moverSaldo({
  origemContaId: a.contaId, destinoContaId: b.contaId, valorCentavos: valor,
  tipo: 'transferencia', clienteId: a.clienteId, chaveIdempotencia: chave(), ...extra }, opts);

test('transferencia basica move saldo e grava dois lancamentos', { skip: pular }, async () => {
  const a = await criar(10000); const b = await criar(0);
  const r = await mover(a, b, 2500);
  assert.equal(r.repetida, false);
  assert.equal(await saldo(a.contaId), 7500);
  assert.equal(await saldo(b.contaId), 2500);
  const { rows } = await admin.query('SELECT sentido FROM lancamentos WHERE operacao_id=$1 ORDER BY sentido', [r.operacaoId]);
  assert.deepEqual(rows.map((x) => x.sentido), ['C', 'D']);
});

test('saldo insuficiente nao altera nada', { skip: pular }, async () => {
  const a = await criar(1000); const b = await criar(0);
  await assert.rejects(mover(a, b, 1001), { codigo: 'SALDO_INSUFICIENTE' });
  assert.equal(await saldo(a.contaId), 1000);
  assert.equal(await saldo(b.contaId), 0);
});

test('valores invalidos: zero, negativo, decimal, texto, acima do teto', { skip: pular }, async () => {
  const a = await criar(1000); const b = await criar(0);
  for (const v of [0, -5, 10.5, '100', NaN, 500001]) {
    await assert.rejects(mover(a, b, v), (e) => ['VALOR_INVALIDO', 'LIMITE_OPERACAO'].includes(e.codigo), String(v));
  }
});

test('nao move dinheiro de conta de outro cliente', { skip: pular }, async () => {
  const a = await criar(5000); const b = await criar(0); const intruso = await criar(0);
  await assert.rejects(
    L.moverSaldo({ origemContaId: a.contaId, destinoContaId: intruso.contaId, valorCentavos: 100,
      tipo: 'transferencia', clienteId: intruso.clienteId, chaveIdempotencia: chave() }, opts),
    { codigo: 'CONTA_INVALIDA' });
  assert.equal(await saldo(a.contaId), 5000);
  void b;
});

test('origem igual ao destino e recusada', { skip: pular }, async () => {
  const a = await criar(1000);
  await assert.rejects(mover(a, a, 100), { codigo: 'CONTA_INVALIDA' });
});

test('idempotencia: repetir a mesma chave nao move de novo', { skip: pular }, async () => {
  const a = await criar(10000); const b = await criar(0);
  const k = chave();
  const r1 = await mover(a, b, 1000, { chaveIdempotencia: k });
  const r2 = await mover(a, b, 1000, { chaveIdempotencia: k });
  assert.equal(r2.repetida, true);
  assert.equal(r2.operacaoId, r1.operacaoId);
  assert.equal(await saldo(b.contaId), 1000);
});

test('idempotencia: repeticao devolve o resultado mesmo que o risco agora negue ou peca step-up', { skip: pular }, async () => {
  const a = await criar(10000); const b = await criar(0);
  const k = chave();
  const r1 = await mover(a, b, 1000, { chaveIdempotencia: k });
  let consultas = 0;
  for (const decisao of ['negar', 'stepup']) {
    const risco = { avaliar: async () => { consultas += 1; return { decisao, motivos: ['teste'] }; } };
    const r2 = await L.moverSaldo({ origemContaId: a.contaId, destinoContaId: b.contaId, valorCentavos: 1000,
      tipo: 'transferencia', clienteId: a.clienteId, chaveIdempotencia: k }, { ...opts, risco });
    assert.equal(r2.repetida, true);
    assert.equal(r2.operacaoId, r1.operacaoId);
  }
  assert.equal(consultas, 0, 'a repeticao nao consulta o risco');
  assert.equal(await saldo(b.contaId), 1000);
  // O atalho nao abre brecha: chave nova continua passando pelo risco, e a mesma
  // chave com outros dados continua sendo conflito.
  const negar = { ...opts, risco: { avaliar: async () => ({ decisao: 'negar', motivos: ['teste'] }) } };
  await assert.rejects(L.moverSaldo({ origemContaId: a.contaId, destinoContaId: b.contaId, valorCentavos: 1000,
    tipo: 'transferencia', clienteId: a.clienteId, chaveIdempotencia: chave() }, negar), { codigo: 'RISCO_NEGADO' });
  await assert.rejects(L.moverSaldo({ origemContaId: a.contaId, destinoContaId: b.contaId, valorCentavos: 2000,
    tipo: 'transferencia', clienteId: a.clienteId, chaveIdempotencia: k }, negar), { codigo: 'IDEMPOTENCIA_CONFLITO' });
  assert.equal(await saldo(b.contaId), 1000);
});

test('idempotencia: mesma chave com dados diferentes e erro', { skip: pular }, async () => {
  const a = await criar(10000); const b = await criar(0);
  const k = chave();
  await mover(a, b, 1000, { chaveIdempotencia: k });
  await assert.rejects(mover(a, b, 2000, { chaveIdempotencia: k }), { codigo: 'IDEMPOTENCIA_CONFLITO' });
  assert.equal(await saldo(b.contaId), 1000);
});

test('idempotencia: 15 pedidos simultaneos com a mesma chave movem uma vez', { skip: pular }, async () => {
  const a = await criar(10000); const b = await criar(0);
  const k = chave();
  const rs = await Promise.all(Array.from({ length: 15 }, () => mover(a, b, 700, { chaveIdempotencia: k })));
  assert.equal(new Set(rs.map((r) => r.operacaoId)).size, 1);
  assert.equal(rs.filter((r) => !r.repetida).length, 1);
  assert.equal(await saldo(b.contaId), 700);
});

test('chave de idempotencia obrigatoria e validada', { skip: pular }, async () => {
  const a = await criar(1000); const b = await criar(0);
  for (const k of [undefined, '', 'curta', 'tem espaco e simbolos!!']) {
    await assert.rejects(mover(a, b, 100, { chaveIdempotencia: k }), { codigo: 'CHAVE_INVALIDA' });
  }
});

test('limite diario: bloqueia o que passa de R$ 10.000 no dia', { skip: pular }, async () => {
  const a = await criar(0); const b = await criar(0);
  for (let i = 0; i < 3; i++) {
    await L.moverSaldo({ origemContaId: tesouraria, destinoContaId: a.contaId, valorCentavos: 500000,
      tipo: 'saldo_inicial' }, { ...opts, interno: true });
  }
  await mover(a, b, 500000);
  await mover(a, b, 500000);
  await assert.rejects(mover(a, b, 100), { codigo: 'LIMITE_DIARIO' });
});

test('risco negar ou pedir step-up interrompe antes de mexer em saldo', { skip: pular }, async () => {
  const a = await criar(1000); const b = await criar(0);
  const args = { origemContaId: a.contaId, destinoContaId: b.contaId, valorCentavos: 100,
    tipo: 'transferencia', clienteId: a.clienteId };
  await assert.rejects(L.moverSaldo({ ...args, chaveIdempotencia: chave() },
    { ...opts, risco: { avaliar: async () => ({ decisao: 'negar', motivos: ['teste'] }) } }), { codigo: 'RISCO_NEGADO' });
  await assert.rejects(L.moverSaldo({ ...args, chaveIdempotencia: chave() },
    { ...opts, risco: { avaliar: async () => ({ decisao: 'stepup', motivos: ['teste'] }) } }), { codigo: 'STEPUP_NECESSARIO' });
  assert.equal(await saldo(a.contaId), 1000);
});

test('estorno devolve o valor, so uma vez, e o ledger fecha', { skip: pular }, async () => {
  const a = await criar(5000); const b = await criar(0);
  const r = await mover(a, b, 1200);
  const e = await L.estornar(r.operacaoId, opts);
  assert.equal(await saldo(a.contaId), 5000);
  assert.equal(await saldo(b.contaId), 0);
  assert.equal((await admin.query('SELECT estado FROM operacoes WHERE id=$1', [r.operacaoId])).rows[0].estado, 'estornada');
  await assert.rejects(L.estornar(r.operacaoId, opts), { codigo: 'ESTORNO_INVALIDO' });
  void e;
  assert.deepEqual((await L.reconciliar(admin)).divergencias, []);
});

test('estorno nao pode ser pedido como operacao comum', { skip: pular }, async () => {
  const a = await criar(1000); const b = await criar(0);
  await assert.rejects(mover(a, b, 100, { tipo: 'estorno' }), { codigo: 'TIPO_INVALIDO' });
});

test('estorno sem saldo no destino falha e nao muda nada', { skip: pular }, async () => {
  const a = await criar(5000); const b = await criar(0); const c = await criar(0);
  const r = await mover(a, b, 1000);
  await mover(b, c, 1000);
  await assert.rejects(L.estornar(r.operacaoId, opts), { codigo: 'SALDO_INSUFICIENTE' });
  assert.equal((await admin.query('SELECT estado FROM operacoes WHERE id=$1', [r.operacaoId])).rows[0].estado, 'concluida');
});

test('concorrencia: transferencias cruzadas e em massa mantem os invariantes', { skip: pular }, async () => {
  const contas = [];
  for (let i = 0; i < 6; i++) contas.push(await criar(50000));
  const totalAntes = (await Promise.all(contas.map((c) => saldo(c.contaId)))).reduce((x, y) => x + y, 0);

  const tarefas = [];
  for (let i = 0; i < 300; i++) {
    const a = contas[i % 6]; const b = contas[(i * 5 + 1) % 6 === i % 6 ? (i + 1) % 6 : (i * 5 + 1) % 6];
    tarefas.push(mover(a, b, 100 + (i % 7) * 50).then(() => 'ok', (e) => e.codigo));
  }
  // transferencias A->B e B->A ao mesmo tempo (o caso classico de deadlock)
  const [x, y] = contas;
  for (let i = 0; i < 80; i++) {
    tarefas.push(mover(x, y, 100).then(() => 'ok', (e) => e.codigo));
    tarefas.push(mover(y, x, 100).then(() => 'ok', (e) => e.codigo));
  }
  const resultados = await Promise.all(tarefas);
  const erros = resultados.filter((r) => r !== 'ok' && r !== 'SALDO_INSUFICIENTE' && r !== 'LIMITE_DIARIO');
  assert.deepEqual(erros, [], 'nenhum erro inesperado (deadlock inclusive)');

  const saldos = await Promise.all(contas.map((c) => saldo(c.contaId)));
  assert.ok(saldos.every((s) => s >= 0), 'nenhuma conta negativa');
  assert.equal(saldos.reduce((p, q) => p + q, 0), totalAntes, 'soma total constante');
  assert.deepEqual((await L.reconciliar(admin)).divergencias, []);
});

test('corrida de gasto duplo: 20 saques de tudo, so um passa', { skip: pular }, async () => {
  const a = await criar(1000); const b = await criar(0);
  const rs = await Promise.all(Array.from({ length: 20 }, () => mover(a, b, 1000).then(() => 'ok', (e) => e.codigo)));
  assert.equal(rs.filter((r) => r === 'ok').length, 1);
  assert.equal(await saldo(a.contaId), 0);
  assert.equal(await saldo(b.contaId), 1000);
});

test('lancamentos sao imutaveis para a aplicacao', { skip: pular }, async () => {
  const a = await criar(1000); const b = await criar(0);
  await mover(a, b, 100);
  await assert.rejects(app.query('UPDATE lancamentos SET valor_centavos = 1'));
  await assert.rejects(app.query('DELETE FROM lancamentos'));
});

test('gancho dentro da transacao: se falhar, o dinheiro nao se move', { skip: pular }, async () => {
  const a = await criar(5000); const b = await criar(0);
  await mover(a, b, 1000);
  const antes = await saldo(a.contaId);
  await assert.rejects(L.moverSaldo({
    origemContaId: a.contaId, destinoContaId: b.contaId, valorCentavos: 500,
    tipo: 'transferencia', clienteId: a.clienteId, chaveIdempotencia: chave(),
  }, { ...opts, dentroDaTransacao: async () => { throw new Error('falha do extrato'); } }), /falha do extrato/);
  assert.equal(await saldo(a.contaId), antes);
  assert.deepEqual((await L.reconciliar(admin)).divergencias, []);
});

// O app grava o link do comprovante depois do commit da transferencia. O
// usuario restrito (tuxcoin_app) precisa conseguir isso, e so isso, na tabela.
test('app atualiza so comprovante_url em transacoes', { skip: pular }, async () => {
  const a = await criar(5000);
  const { rows: [t] } = await admin.query(
    `INSERT INTO transacoes (cliente_id, tipo, valor_centavos, saldo_apos_centavos)
     VALUES ($1, 'transferencia_enviada', 1000, 4000) RETURNING id`, [a.clienteId]);
  await app.query('UPDATE transacoes SET comprovante_url=$1 WHERE id=$2', ['comprovante-teste.pdf', t.id]);
  const { rows: [depois] } = await admin.query('SELECT comprovante_url FROM transacoes WHERE id=$1', [t.id]);
  assert.equal(depois.comprovante_url, 'comprovante-teste.pdf');
  if (APP !== ADMIN) {
    await assert.rejects(app.query('UPDATE transacoes SET valor_centavos=1 WHERE id=$1', [t.id]),
      { code: '42501' });
    await assert.rejects(app.query('DELETE FROM transacoes WHERE id=$1', [t.id]), { code: '42501' });
  }
});
