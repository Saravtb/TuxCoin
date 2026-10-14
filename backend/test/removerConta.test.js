// Ferramenta de remocao de contas de teste (db/removerConta.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { Client } = require('pg');

const ADMIN = process.env.TEST_ADMIN_URL;
const pular = ADMIN ? false : 'defina TEST_ADMIN_URL para rodar os testes de banco';
let c; let remover;

test.before(async () => {
  if (!ADMIN) return;
  process.env.DATABASE_ADMIN_URL = ADMIN;
  const { migrar } = require('../db/migrar');
  c = new Client({ connectionString: ADMIN }); await c.connect(); await migrar(c);
  ({ remover } = require('../db/removerConta'));
  // Reproduz a producao: logs_auditoria e append-only no banco. So vale para as
  // linhas marcadas por este teste, para nao atrapalhar os outros arquivos.
  await c.query(`CREATE OR REPLACE FUNCTION teste_log_append_only() RETURNS trigger AS $$
    BEGIN RAISE EXCEPTION 'logs_auditoria e append-only (% bloqueado)', TG_OP; END; $$ LANGUAGE plpgsql`);
  await c.query('DROP TRIGGER IF EXISTS teste_log_append_only ON logs_auditoria');
  await c.query(`CREATE TRIGGER teste_log_append_only BEFORE UPDATE OR DELETE ON logs_auditoria
    FOR EACH ROW WHEN (OLD.detalhes ->> 'append_only_teste' = 'true') EXECUTE FUNCTION teste_log_append_only()`);
});
test.after(async () => {
  if (!c) return;
  await c.query('DROP TRIGGER IF EXISTS teste_log_append_only ON logs_auditoria');
  await c.end();
});

async function conta({ termos = true } = {}) {
  const email = `r${crypto.randomUUID()}@tuxcoin.test`;
  const { rows: [cli] } = await c.query(
    `INSERT INTO clientes (nome, email, senha_hash, aceite_termos_em) VALUES ('Teste Remover', $1, $2, $3) RETURNING id`,
    [email, await bcrypt.hash('x', 4), termos ? new Date() : null]);
  const { rows: [k] } = await c.query(`INSERT INTO contas (cliente_id, tipo, nome) VALUES ($1, 'corrente', 'C') RETURNING id`, [cli.id]);
  await c.query(`INSERT INTO notificacoes (cliente_id, tipo, titulo, corpo) VALUES ($1, 'teste', 'a', 'b')`, [cli.id]);
  await c.query(`INSERT INTO logs_auditoria (cliente_id, acao, detalhes) VALUES ($1, 'login', '{"append_only_teste": true}')`, [cli.id]);
  return { email, id: cli.id, contaId: k.id };
}

test('simulacao nao apaga nada', { skip: pular }, async () => {
  const a = await conta();
  const r = await remover(c, a.email, false);
  assert.equal(r.aplicado, false);
  assert.equal((await c.query('SELECT 1 FROM clientes WHERE id = $1', [a.id])).rowCount, 1);
  assert.equal((await c.query('SELECT 1 FROM contas WHERE id = $1', [a.contaId])).rowCount, 1);
});

test('confirmar anonimiza o cliente, apaga o resto e preserva a auditoria', { skip: pular }, async () => {
  const a = await conta();
  const r = await remover(c, a.email, true);
  assert.equal(r.aplicado, true);
  for (const [t, col] of [['contas', 'cliente_id'], ['notificacoes', 'cliente_id']]) {
    assert.equal((await c.query(`SELECT 1 FROM ${t} WHERE ${col} = $1`, [a.id])).rowCount, 0, t);
  }
  const { rows: [cli] } = await c.query('SELECT nome, email, senha_hash FROM clientes WHERE id = $1', [a.id]);
  assert.equal(cli.nome, 'Conta removida');
  assert.notEqual(cli.email, a.email);
  assert.equal(cli.senha_hash, '!removida');
  // A linha antiga da auditoria continua apontando para o cliente.
  assert.equal((await c.query(`SELECT 1 FROM logs_auditoria WHERE cliente_id = $1 AND acao = 'login'`, [a.id])).rowCount, 1);
  const { rows } = await c.query(`SELECT detalhes FROM logs_auditoria WHERE acao = 'conta_removida' AND cliente_id = $1`, [a.id]);
  assert.equal(rows.length, 1);
  assert.ok(!JSON.stringify(rows[0].detalhes).includes(a.email), 'e-mail nao fica inteiro no log');
  // O e-mail original fica livre e a conta nao entra mais.
  assert.equal((await c.query('SELECT 1 FROM clientes WHERE email = $1', [a.email])).rowCount, 0);
});

test('recusa conta sem aceite de termos (seed)', { skip: pular }, async () => {
  const a = await conta({ termos: false });
  await assert.rejects(remover(c, a.email, true), /aceite de termos/);
  assert.equal((await c.query('SELECT 1 FROM clientes WHERE id = $1', [a.id])).rowCount, 1);
});

test('recusa conta com movimentacao no livro-razao', { skip: pular }, async () => {
  const a = await conta();
  await c.query(`INSERT INTO operacoes (cliente_id, tipo, estado) VALUES ($1, 'transferencia', 'concluida')`, [a.id]);
  await assert.rejects(remover(c, a.email, true), /movimentacao/);
  assert.equal((await c.query('SELECT 1 FROM clientes WHERE id = $1', [a.id])).rowCount, 1);
});

test('cliente inexistente', { skip: pular }, async () => {
  await assert.rejects(remover(c, 'nao-existe@tuxcoin.test', true), /nao encontrado/);
});

test('apaga tambem os dados pessoais e libera o CPF', { skip: pular }, async () => {
  const a = await conta();
  const hash = crypto.randomBytes(32).toString('hex');
  await c.query(
    `UPDATE clientes SET cpf_cifrado = 'v1.x.y.z', cpf_hash = $2, cpf_final = '25', data_nascimento = '1990-05-17',
            telefone = '11912345678', cep = '01310100', logradouro = 'Rua', numero_endereco = '1', bairro = 'B',
            cidade = 'C', uf = 'SP', dados_obrigatorios = true WHERE id = $1`, [a.id, hash]);
  await c.query(`INSERT INTO chaves_pix (cliente_id, tipo, valor_hash) VALUES ($1, 'aleatoria', $2)`, [a.id, crypto.randomBytes(32).toString('hex')]);
  await remover(c, a.email, true);
  assert.equal((await c.query('SELECT 1 FROM chaves_pix WHERE cliente_id = $1', [a.id])).rowCount, 0, 'chaves Pix apagadas');
  const { rows: [l] } = await c.query('SELECT * FROM clientes WHERE id = $1', [a.id]);
  for (const k of ['cpf_cifrado', 'cpf_hash', 'cpf_final', 'data_nascimento', 'telefone', 'cep', 'logradouro',
    'numero_endereco', 'complemento', 'bairro', 'cidade', 'uf']) assert.equal(l[k], null, k);
  assert.equal(l.dados_obrigatorios, false);
  // o CPF pode ser usado de novo
  const b = await conta();
  await c.query('UPDATE clientes SET cpf_hash = $2 WHERE id = $1', [b.id, hash]);
});
