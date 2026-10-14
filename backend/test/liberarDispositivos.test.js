// Ferramenta que libera dispositivos (db/liberarDispositivos.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { Client } = require('pg');

const ADMIN = process.env.TEST_ADMIN_URL;
const pular = ADMIN ? false : 'defina TEST_ADMIN_URL para rodar os testes de banco';
let c; let liberar;

test.before(async () => {
  if (!ADMIN) return;
  process.env.DATABASE_ADMIN_URL = ADMIN;
  const { migrar } = require('../db/migrar');
  c = new Client({ connectionString: ADMIN }); await c.connect(); await migrar(c);
  ({ liberar } = require('../db/liberarDispositivos'));
});
test.after(async () => { if (c) await c.end(); });

async function conta({ obrigatorio = false, mfaAtivo = false, devices = 3, removida = false } = {}) {
  const email = `d${crypto.randomUUID()}@tuxcoin.test`;
  const { rows: [cli] } = await c.query(
    `INSERT INTO clientes (nome, email, senha_hash, mfa_obrigatorio) VALUES ('Teste Disp', $1, $2, $3) RETURNING id`,
    [email, removida ? '!removida' : 'hash', obrigatorio]);
  if (mfaAtivo) await c.query(`INSERT INTO mfa_totp (cliente_id, segredo_cifrado, ativo) VALUES ($1, 'x', true)`, [cli.id]);
  const ids = [];
  for (let i = 0; i < devices; i += 1) {
    const { rows: [d] } = await c.query(
      `INSERT INTO dispositivos (cliente_id, cookie_hash, nome_exibicao) VALUES ($1, $2, 'Navegador') RETURNING id`,
      [cli.id, crypto.randomBytes(32).toString('hex')]);
    ids.push(d.id);
    await c.query(
      `INSERT INTO sessoes (cliente_id, dispositivo_id, expira_absoluta_em) VALUES ($1, $2, now() + interval '8 hours')`,
      [cli.id, d.id]);
  }
  return { id: cli.id, email, ids };
}
const ativos = async (id) => (await c.query(
  'SELECT count(*)::int AS n FROM dispositivos WHERE cliente_id = $1 AND revogado_em IS NULL', [id])).rows[0].n;
const sessoesAbertas = async (id) => (await c.query(
  'SELECT count(*)::int AS n FROM sessoes WHERE cliente_id = $1 AND encerrada_em IS NULL', [id])).rows[0].n;

test('exige e-mail ou --mfa-pendente', { skip: pular }, async () => {
  await assert.rejects(() => liberar(c, {}), /Informe um e-mail/);
});

test('simulacao nao grava nada', { skip: pular }, async () => {
  const a = await conta();
  const r = await liberar(c, { email: a.email, confirmar: false });
  assert.equal(r.aplicado, false);
  assert.deepEqual(r.contas.map((x) => x.dispositivos), [3]);
  assert.equal(await ativos(a.id), 3);
  assert.equal(await sessoesAbertas(a.id), 3);
});

test('confirmar revoga os dispositivos, encerra as sessoes e audita', { skip: pular }, async () => {
  const a = await conta();
  const r = await liberar(c, { email: a.email, confirmar: true });
  assert.equal(r.aplicado, true);
  assert.equal(await ativos(a.id), 0);
  assert.equal(await sessoesAbertas(a.id), 0);
  const { rows: [m] } = await c.query(
    `SELECT motivo_encerramento FROM sessoes WHERE cliente_id = $1 LIMIT 1`, [a.id]);
  assert.equal(m.motivo_encerramento, 'dispositivo_revogado');
  const { rows: log } = await c.query(
    `SELECT detalhes FROM logs_auditoria WHERE cliente_id = $1 AND acao = 'dispositivos_liberados_por_admin'`, [a.id]);
  assert.equal(log.length, 1);
  assert.equal(log[0].detalhes.dispositivos, 3);
});

test('nao mexe em outra conta nem em conta removida', { skip: pular }, async () => {
  const a = await conta();
  const outra = await conta();
  const removida = await conta({ removida: true });
  await liberar(c, { email: a.email, confirmar: true });
  assert.equal(await ativos(outra.id), 3);
  const r = await liberar(c, { email: removida.email, confirmar: true });
  assert.equal(r.contas.length, 0);
  assert.equal(await ativos(removida.id), 3);
});

test('--mfa-pendente pega so quem exige MFA e ainda nao o ativou', { skip: pular }, async () => {
  const pendente = await conta({ obrigatorio: true });
  const ativo = await conta({ obrigatorio: true, mfaAtivo: true });
  const comum = await conta();
  const r = await liberar(c, { mfaPendente: true, confirmar: true });
  const ids = r.contas.map((x) => x.id);
  assert.ok(ids.includes(pendente.id));
  assert.ok(!ids.includes(ativo.id) && !ids.includes(comum.id));
  assert.equal(await ativos(pendente.id), 0);
  assert.equal(await ativos(ativo.id), 3);
  assert.equal(await ativos(comum.id), 3);
});

test('repetir nao duplica a auditoria', { skip: pular }, async () => {
  const a = await conta();
  await liberar(c, { email: a.email, confirmar: true });
  const r = await liberar(c, { email: a.email, confirmar: true });
  assert.equal(r.contas.length, 0);
  const { rows: [n] } = await c.query(
    `SELECT count(*)::int AS n FROM logs_auditoria WHERE cliente_id = $1 AND acao = 'dispositivos_liberados_por_admin'`, [a.id]);
  assert.equal(n.n, 1);
});
