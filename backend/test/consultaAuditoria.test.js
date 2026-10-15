const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { consultarAuditoria, validarFiltrosConsulta, CONSULTA } = require('../src/auditoria');
const { lerOpcoes, formatarRegistro, resumirFiltros } = require('../db/consultarAuditoria');

const AGORA = new Date('2026-10-15T12:00:00Z');
const DIA_MS = 24 * 60 * 60 * 1000;

// Banco falso: guarda o SQL e os parametros e devolve as linhas pedidas.
function bancoFalso(linhas = []) {
  const chamadas = [];
  return { chamadas, query: async (sql, params) => { chamadas.push({ sql, params }); return { rows: linhas }; } };
}
function linha(id) {
  return { id, cliente_id: 3, acao: 'login', detalhes: { sessaoId: id }, ip: '1.2.3.4', criado_em: new Date(AGORA - id * 1000) };
}

// --- validarFiltrosConsulta ----------------------------------------------------

test('padrao: ultimos 7 dias e 50 registros', () => {
  const f = validarFiltrosConsulta({}, AGORA);
  assert.equal(f.ate.getTime(), AGORA.getTime());
  assert.equal(f.ate - f.de, 7 * DIA_MS);
  assert.equal(f.limite, CONSULTA.LIMITE_PADRAO);
  assert.equal(f.clienteId, undefined);
});

test('aceita filtros validos, inclusive vindos como texto da linha de comando', () => {
  const f = validarFiltrosConsulta({
    clienteId: '3', acao: 'login_falhou', ip: '2001:db8::1', cursor: '120', limite: '200',
    de: '2026-10-01T00:00:00Z', ate: '2026-10-15T00:00:00Z',
  }, AGORA);
  assert.equal(f.clienteId, 3);
  assert.equal(f.acao, 'login_falhou');
  assert.equal(f.ip, '2001:db8::1');
  assert.equal(f.cursor, 120);
  assert.equal(f.limite, 200);
});

test('recusa limite fora de 1..200', () => {
  for (const limite of ['0', '201', '-5', '10.5', 'abc']) {
    assert.throws(() => validarFiltrosConsulta({ limite }, AGORA), /limite/, limite);
  }
});

test('recusa cliente, cursor e ip invalidos', () => {
  for (const clienteId of ['0', '-1', 'abc', '1e3', true]) {
    assert.throws(() => validarFiltrosConsulta({ clienteId }, AGORA), /clienteId/, String(clienteId));
  }
  assert.throws(() => validarFiltrosConsulta({ cursor: 'x' }, AGORA), /cursor/);
  assert.throws(() => validarFiltrosConsulta({ ip: '999.1.1.1' }, AGORA), /ip/);
});

test('acao fora do formato e recusada, inclusive tentativa de SQL', () => {
  for (const acao of ["login' OR 1=1 --", 'Login', 'login;drop', 'a'.repeat(61)]) {
    assert.throws(() => validarFiltrosConsulta({ acao }, AGORA), /acao/, acao);
  }
});

test('periodo: de antes de ate, no maximo 90 dias, datas validas', () => {
  assert.throws(() => validarFiltrosConsulta({ de: '2026-10-15', ate: '2026-10-01' }, AGORA), /anterior/);
  assert.throws(() => validarFiltrosConsulta({ de: '2026-01-01', ate: '2026-10-01' }, AGORA), /90 dias/);
  assert.throws(() => validarFiltrosConsulta({ de: 'ontem' }, AGORA), /de precisa/);
  const f = validarFiltrosConsulta({ de: '2026-07-17T12:00:00Z' }, AGORA); // exatamente 90 dias
  assert.equal(f.ate - f.de, 90 * DIA_MS);
});

test('junta todos os problemas numa mensagem so', () => {
  assert.throws(() => validarFiltrosConsulta({ clienteId: 'x', limite: '0' }, AGORA), /clienteId.*limite/);
});

// --- consultarAuditoria (SQL montado) -------------------------------------------

test('so os filtros informados entram no WHERE, sempre como parametro', async () => {
  const banco = bancoFalso();
  await consultarAuditoria({ clienteId: '3', acao: 'login_falhou' }, { pool: banco, agora: AGORA });
  const { sql, params } = banco.chamadas[0];
  assert.match(sql, /criado_em >= \$1 AND criado_em < \$2 AND cliente_id = \$3 AND acao = \$4/);
  assert.doesNotMatch(sql, /ip =|id </);
  assert.match(sql, /ORDER BY id DESC\s+LIMIT \$5/);
  assert.deepEqual(params.slice(2), [3, 'login_falhou', CONSULTA.LIMITE_PADRAO + 1]);
  assert.ok(!sql.includes('login_falhou'), 'valor do filtro nao pode estar no texto do SQL');
});

test('cursor e ip viram condicoes', async () => {
  const banco = bancoFalso();
  await consultarAuditoria({ cursor: '500', ip: '1.2.3.4', limite: '10' }, { pool: banco, agora: AGORA });
  const { sql, params } = banco.chamadas[0];
  assert.match(sql, /ip = \$3 AND id < \$4/);
  assert.deepEqual(params.slice(2), ['1.2.3.4', 500, 11]);
});

test('com mais linhas que o limite, devolve so o limite e o proximo cursor', async () => {
  const banco = bancoFalso([linha(30), linha(29), linha(28), linha(27)]);
  const r = await consultarAuditoria({ limite: '3' }, { pool: banco, agora: AGORA });
  assert.deepEqual(r.registros.map((x) => x.id), [30, 29, 28]);
  assert.equal(r.proximoCursor, 28);
  assert.deepEqual(r.registros[0], {
    id: 30, clienteId: 3, acao: 'login', detalhes: { sessaoId: 30 }, ip: '1.2.3.4',
    criadoEm: new Date(AGORA - 30000).toISOString(),
  });
});

test('na ultima pagina o proximo cursor e null', async () => {
  const r = await consultarAuditoria({ limite: '3' }, { pool: bancoFalso([linha(2), linha(1)]), agora: AGORA });
  assert.equal(r.registros.length, 2);
  assert.equal(r.proximoCursor, null);
});

test('filtro invalido nao chega ao banco', async () => {
  const banco = bancoFalso();
  await assert.rejects(consultarAuditoria({ acao: "x' OR '1'='1" }, { pool: banco, agora: AGORA }), /acao/);
  assert.equal(banco.chamadas.length, 0);
});

// --- script db/consultarAuditoria.js ---------------------------------------------

test('script: sem opcoes, deixa os padroes para a consulta', () => {
  assert.deepEqual(lerOpcoes([], AGORA), { filtros: {}, json: false });
});

test('script: le filtros, --json e --dias', () => {
  const r = lerOpcoes(['--cliente', '3', '--acao', 'login', '--ip', '1.2.3.4', '--limite', '20',
    '--cursor', '99', '--dias', '30', '--json'], AGORA);
  assert.equal(r.json, true);
  assert.deepEqual(r.filtros, {
    clienteId: '3', acao: 'login', ip: '1.2.3.4', limite: '20', cursor: '99',
    ate: AGORA, de: new Date(AGORA - 30 * DIA_MS),
  });
});

test('script: --ate inclui o dia inteiro (UTC)', () => {
  const { filtros } = lerOpcoes(['--de', '2026-10-01', '--ate', '2026-10-15'], AGORA);
  assert.equal(filtros.de.toISOString(), '2026-10-01T00:00:00.000Z');
  assert.equal(filtros.ate.toISOString(), '2026-10-16T00:00:00.000Z');
});

test('script: recusa opcao desconhecida, valor faltando, data ruim e --dias junto com --de', () => {
  assert.throws(() => lerOpcoes(['--senha', 'x']), /desconhecida/);
  assert.throws(() => lerOpcoes(['--cliente']), /precisa de um valor/);
  assert.throws(() => lerOpcoes(['--cliente', '--json']), /precisa de um valor/);
  assert.throws(() => lerOpcoes(['--de', '15/10/2026']), /AAAA-MM-DD/);
  assert.throws(() => lerOpcoes(['--de', '2026-02-30']), /AAAA-MM-DD/);
  assert.throws(() => lerOpcoes(['--dias', '7', '--de', '2026-10-01']), /nao os dois/);
  assert.throws(() => lerOpcoes(['--dias', 'sete']), /--dias/);
});

test('script: o que sai na tela e no registro da consulta', () => {
  const linhaTela = formatarRegistro({
    id: 7, clienteId: null, acao: 'login_falhou', ip: null,
    detalhes: { email: '[REDIGIDO]' }, criadoEm: '2026-10-15T12:00:00.000Z',
  });
  assert.equal(linhaTela, '2026-10-15T12:00:00.000Z  #7  cliente=-  login_falhou  ip=-  {"email":"[REDIGIDO]"}');
  const f = validarFiltrosConsulta({ acao: 'login' }, AGORA);
  assert.deepEqual(resumirFiltros(f), {
    de: new Date(AGORA - 7 * DIA_MS).toISOString(), ate: AGORA.toISOString(), limite: 50,
    clienteId: null, acao: 'login', ip: null, cursor: null,
  });
});

// --- Contra um Postgres de verdade (so com TEST_ADMIN_URL, banco descartavel) ----

const ADMIN = process.env.TEST_ADMIN_URL;
const pular = ADMIN ? false : 'defina TEST_ADMIN_URL para rodar os testes de banco';
let banco;

test.before(async () => {
  if (!ADMIN) return;
  const { Client, Pool } = require('pg');
  const { migrar } = require('../db/migrar');
  const c = new Client({ connectionString: ADMIN });
  await c.connect();
  process.env.DATABASE_ADMIN_URL = ADMIN;
  await migrar(c);
  await c.end();
  banco = new Pool({ connectionString: ADMIN, max: 2 });
});
test.after(async () => { if (banco) await banco.end(); });

test('banco: pagina por cursor sem repetir nem pular, e respeita os filtros', { skip: pular }, async () => {
  const acao = `teste_${crypto.randomBytes(6).toString('hex')}`;
  for (let i = 0; i < 7; i++) {
    await banco.query('INSERT INTO logs_auditoria (acao, detalhes, ip) VALUES ($1, $2, $3)',
      [acao, JSON.stringify({ i }), i % 2 ? '10.0.0.1' : '10.0.0.2']);
  }
  await banco.query(`INSERT INTO logs_auditoria (acao, ip, criado_em) VALUES ($1, '10.0.0.1', now() - interval '10 days')`, [acao]);

  const vistos = [];
  let cursor;
  let paginas = 0;
  do {
    const r = await consultarAuditoria({ acao, limite: '3', cursor }, { pool: banco });
    vistos.push(...r.registros.map((x) => x.detalhes.i));
    cursor = r.proximoCursor || undefined;
    paginas++;
  } while (cursor);
  assert.equal(paginas, 3);
  assert.deepEqual(vistos, [6, 5, 4, 3, 2, 1, 0]); // do mais novo ao mais antigo; o de 10 dias fica de fora

  const porIp = await consultarAuditoria({ acao, ip: '10.0.0.1' }, { pool: banco });
  assert.deepEqual(porIp.registros.map((x) => x.detalhes.i), [5, 3, 1]);

  const trintaDias = await consultarAuditoria(
    { acao, de: new Date(Date.now() - 30 * DIA_MS), ate: new Date(Date.now() + 1000) }, { pool: banco });
  assert.equal(trintaDias.registros.length, 8);
});

// --- Detalhes passam pelo filtro na saida ------------------------------------------

test('consulta tambem passa os detalhes pelo filtro', async () => {
  const banco = bancoFalso([{
    ...linha(1), acao: 'login_falhou', detalhes: { email: 'sara@tuxcoin.test', senha: 'abc123' },
  }]);
  const r = await consultarAuditoria({}, { pool: banco, agora: AGORA });
  assert.equal(r.registros[0].detalhes.senha, '[REDIGIDO]');
  assert.equal(r.registros[0].detalhes.email, 's***@tuxcoin.test');
});
