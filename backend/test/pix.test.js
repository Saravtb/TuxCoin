// Chaves Pix: cadastro das chaves, consulta de destinatario e transferencia por chave.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { Pool, Client } = require('pg');
const { Navegador } = require('./helpers/navegador');
const { dadosValidos } = require('./helpers/dadosPessoais');
const dp = require('../src/dadosPessoais');

const ADMIN = process.env.TEST_ADMIN_URL;
const APP = process.env.TEST_APP_URL || ADMIN;
const pular = ADMIN ? false : 'defina TEST_ADMIN_URL para rodar os testes de banco';
const SENHA = 'cafe-com-leite-quente-77';
let admin; let servidor; let appPool; let L; let tesouraria; let pix;

test('normalizar: cada tipo aceita o formato certo e recusa o resto', () => {
  const p = require('../src/pixChave');
  assert.equal(p.normalizar('cpf', '529.982.247-25'), '52998224725');
  assert.equal(p.normalizar('cpf', '52998224724'), null);
  assert.equal(p.normalizar('email', ' Maria@Exemplo.COM '), 'maria@exemplo.com');
  assert.equal(p.normalizar('email', 'nao-e-email'), null);
  assert.equal(p.normalizar('telefone', '+55 (11) 91234-5678'), '11912345678');
  assert.equal(p.normalizar('telefone', '1131234567'), null);
  const u = crypto.randomUUID();
  assert.equal(p.normalizar('aleatoria', u.toUpperCase()), u);
  assert.equal(p.normalizar('aleatoria', 'abc'), null);
  assert.equal(p.normalizar('outro', 'x'), null);
  assert.equal(p.normalizar('cpf', 123), null);
});

test.before(async () => {
  if (!ADMIN) return;
  process.env.NODE_ENV = 'test';
  process.env.LOGIN_MAX_FALHAS = '1000';
  process.env.CADASTRO_MAX_POR_HORA = '1000';
  process.env.JWT_SECRET = crypto.randomBytes(48).toString('hex');
  process.env.DATABASE_URL = APP;
  process.env.DATABASE_ADMIN_URL = ADMIN;
  const { migrar } = require('../db/migrar');
  const c = new Client({ connectionString: ADMIN }); await c.connect(); await migrar(c); await c.end();
  admin = new Pool({ connectionString: ADMIN, max: 4 });
  appPool = require('../src/db').pool;
  L = require('../src/ledger');
  pix = require('../src/pixChave');
  tesouraria = Number((await admin.query(`SELECT id FROM contas WHERE tipo='sistema' AND nome='Tesouraria'`)).rows[0].id);
  const app = require('../server');
  await new Promise((ok) => { servidor = app.listen(0, '127.0.0.1', ok); });
  Navegador.base = `http://127.0.0.1:${servidor.address().port}`;
});
test.after(async () => { if (!ADMIN) return; await new Promise((ok) => servidor.close(ok)); await appPool.end(); await admin.end(); });

// Conta criada pelo cadastro (com CPF e celular), sem a exigencia de MFA, ja logada.
async function conta({ saldo = 0, extra = {} } = {}) {
  const email = `p${crypto.randomUUID()}@tuxcoin.test`;
  const nav0 = new Navegador();
  const r = await nav0.req('POST', '/api/cadastro', { csrf: false, corpo: { email, aceiteTermos: true } });
  // Celular proprio por conta (o celular tambem e chave unica entre contas).
  const dados = dadosValidos({ telefone: `(11) 9${String(crypto.randomInt(0, 1e8)).padStart(8, '0')}`, ...extra });
  const c = await nav0.req('POST', '/api/cadastro/concluir', {
    csrf: false, corpo: { email, codigo: r.json.codigoDemo, nome: 'Pessoa Teste', senha: SENHA, aceiteTermos: true, ...dados } });
  assert.equal(c.status, 201);
  const { rows: [cli] } = await admin.query('UPDATE clientes SET mfa_obrigatorio = false WHERE email = $1 RETURNING id', [email]);
  const { rows: [k] } = await admin.query(`SELECT id FROM contas WHERE cliente_id = $1 AND tipo = 'corrente'`, [cli.id]);
  if (saldo) {
    await L.moverSaldo({ origemContaId: tesouraria, destinoContaId: Number(k.id), valorCentavos: saldo, tipo: 'saldo_inicial' },
      { pool: appPool, interno: true, auditoria: async () => {} });
  }
  const nav = new Navegador();
  assert.equal((await nav.login(email, SENHA)).status, 200);
  return { id: cli.id, email, nav, dados, conta: Number(k.id) };
}
const criar = (c, tipo) => c.nav.req('POST', '/api/pix/chaves', { corpo: { tipo } });
const saldoDe = async (conta) => Number((await admin.query('SELECT saldo_centavos FROM contas WHERE id=$1', [conta])).rows[0].saldo_centavos);
const idem = () => ({ 'Idempotency-Key': crypto.randomBytes(12).toString('hex') });
const resolver = (c, tipo, chave) => c.nav.req('GET', `/api/pix/resolver?tipo=${tipo}&chave=${encodeURIComponent(chave)}`);

test('cria as quatro chaves, lista com mascara e nada fica em claro no banco', { skip: pular }, async () => {
  const c = await conta({ extra: { telefone: '(11) 91234-5678' } });
  for (const t of ['cpf', 'email', 'telefone', 'aleatoria']) assert.equal((await criar(c, t)).status, 201, t);
  const l = await c.nav.req('GET', '/api/pix/chaves');
  assert.equal(l.status, 200);
  const por = Object.fromEntries(l.json.chaves.map((x) => [x.tipo, x.exibicao]));
  assert.equal(por.cpf, `***.***.***-${c.dados.cpf.slice(9)}`);
  assert.equal(por.email, c.email);
  assert.match(por.telefone, /^\(11\) \*{5}-5678$/);
  assert.match(por.aleatoria, /^[0-9a-f-]{36}$/);
  const { rows } = await admin.query('SELECT * FROM chaves_pix WHERE cliente_id = $1', [c.id]);
  assert.equal(rows.length, 4);
  const bruto = JSON.stringify(rows);
  for (const segredo of [c.dados.cpf, '11912345678', c.email]) assert.ok(!bruto.includes(segredo), `em claro: ${segredo}`);
  // o hash da chave Pix nao e o cpf_hash do cadastro
  const { rows: [cl] } = await admin.query('SELECT cpf_hash FROM clientes WHERE id = $1', [c.id]);
  assert.ok(!rows.some((r) => r.valor_hash === cl.cpf_hash));
  assert.equal((await admin.query(`SELECT 1 FROM logs_auditoria WHERE cliente_id = $1 AND acao = 'pix_chave_criada'`, [c.id])).rowCount, 4);
});

test('uma chave por tipo; tipo invalido e CPF sem dados preenchidos', { skip: pular }, async () => {
  const c = await conta();
  assert.equal((await criar(c, 'email')).status, 201);
  const dup = await criar(c, 'email');
  assert.equal(dup.status, 409); assert.equal(dup.json.codigo, 'CHAVE_INDISPONIVEL');
  assert.equal((await criar(c, 'cnpj')).status, 400);
  // conta antiga, sem CPF nem celular
  const email = `a${crypto.randomUUID()}@tuxcoin.test`;
  const bcrypt = require('bcryptjs');
  const { rows: [v] } = await admin.query(`INSERT INTO clientes (nome, email, senha_hash) VALUES ('Antiga', $1, $2) RETURNING id`, [email, await bcrypt.hash(SENHA, 4)]);
  await admin.query(`INSERT INTO contas (cliente_id, tipo, nome) VALUES ($1, 'corrente', 'C')`, [v.id]);
  const nav = new Navegador(); await nav.login(email, SENHA);
  for (const t of ['cpf', 'telefone']) {
    const r = await nav.req('POST', '/api/pix/chaves', { corpo: { tipo: t } });
    assert.equal(r.status, 400, t); assert.equal(r.json.codigo, 'DADOS_INCOMPLETOS');
  }
  assert.equal((await nav.req('POST', '/api/pix/chaves', { corpo: { tipo: 'email' } })).status, 201);
});

test('o mesmo celular em outra conta nao vira chave (mensagem generica)', { skip: pular }, async () => {
  const a = await conta({ extra: { telefone: '(21) 98888-7777' } });
  const b = await conta({ extra: { telefone: '(21) 98888-7777' } });
  assert.equal((await criar(a, 'telefone')).status, 201);
  const r = await criar(b, 'telefone');
  assert.equal(r.status, 409);
  assert.equal(r.json.codigo, 'CHAVE_INDISPONIVEL');
  assert.ok(!JSON.stringify(r.json).includes(a.email));
});

test('resolver devolve so o nome; chave inexistente, propria e invalida', { skip: pular }, async () => {
  const a = await conta(); const b = await conta();
  await criar(b, 'cpf'); await criar(b, 'telefone');
  const r = await resolver(a, 'cpf', b.dados.cpf);
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { nome: 'Pessoa Teste' });
  assert.equal((await resolver(a, 'telefone', `+55 ${b.dados.telefone}`)).status, 200);
  assert.equal((await resolver(a, 'cpf', dp.gerarCpf())).status, 404);
  assert.equal((await resolver(a, 'email', b.email)).status, 404, 'b nao cadastrou chave de e-mail');
  assert.equal((await resolver(a, 'cpf', '123')).status, 400);
  assert.equal((await resolver(a, 'x', 'y')).status, 400);
  await criar(a, 'cpf');
  assert.equal((await resolver(a, 'cpf', a.dados.cpf)).status, 400, 'nao transfere para si');
  assert.equal((await new Navegador().req('GET', '/api/pix/resolver?tipo=cpf&chave=1')).status, 401);
});

test('resolver tem limite por conta', { skip: pular }, async () => {
  const a = await conta();
  let ultimo;
  for (let i = 0; i < 22; i += 1) ultimo = await resolver(a, 'cpf', dp.gerarCpf());
  assert.equal(ultimo.status, 429);
});

test('transfere por CPF, por celular e por chave aleatoria; o dinheiro anda uma vez', { skip: pular }, async () => {
  const a = await conta({ saldo: 10000 }); const b = await conta();
  await criar(b, 'cpf'); await criar(b, 'telefone'); await criar(b, 'aleatoria');
  const aleatoria = (await b.nav.req('GET', '/api/pix/chaves')).json.chaves.find((x) => x.tipo === 'aleatoria').exibicao;
  const t = (tipoChave, chave, k = idem()) => a.nav.req('POST', '/api/transacoes/transferir', { corpo: { tipoChave, chave, valorCentavos: 1000 }, headers: k });
  assert.equal((await t('cpf', b.dados.cpf)).status, 201);
  assert.equal((await t('telefone', b.dados.telefone)).status, 201);
  const k = idem();
  assert.equal((await t('aleatoria', aleatoria, k)).status, 201);
  assert.equal((await t('aleatoria', aleatoria, k)).status, 200, 'repeticao nao move de novo');
  assert.equal(await saldoDe(a.conta), 7000);
  assert.equal(await saldoDe(b.conta), 3000);
  assert.deepEqual((await L.reconciliar(admin)).divergencias, []);
});

test('transferencia por e-mail solto nao existe mais; sem chave de e-mail, 404', { skip: pular }, async () => {
  const a = await conta({ saldo: 5000 }); const b = await conta();
  const antigo = await a.nav.req('POST', '/api/transacoes/transferir', { corpo: { emailDestino: b.email, valorCentavos: 100 }, headers: idem() });
  assert.equal(antigo.status, 400);
  const semChave = await a.nav.req('POST', '/api/transacoes/transferir', { corpo: { tipoChave: 'email', chave: b.email, valorCentavos: 100 }, headers: idem() });
  assert.equal(semChave.status, 404);
  assert.equal((await a.nav.req('GET', `/api/clientes/buscar?email=${encodeURIComponent(b.email)}`)).status, 404, 'rota de busca por e-mail removida');
  assert.equal(await saldoDe(a.conta), 5000);
  await criar(b, 'email');
  assert.equal((await a.nav.req('POST', '/api/transacoes/transferir', { corpo: { tipoChave: 'email', chave: b.email, valorCentavos: 100 }, headers: idem() })).status, 201);
});

test('remover chave: so o dono; depois ninguem mais a encontra', { skip: pular }, async () => {
  const a = await conta(); const b = await conta();
  const id = (await criar(b, 'cpf')).json.id;
  assert.equal((await a.nav.req('DELETE', `/api/pix/chaves/${id}`)).status, 404, 'outra conta nao remove');
  assert.equal((await resolver(a, 'cpf', b.dados.cpf)).status, 200);
  assert.equal((await b.nav.req('DELETE', `/api/pix/chaves/${id}`)).status, 200);
  assert.equal((await resolver(a, 'cpf', b.dados.cpf)).status, 404);
  assert.equal((await b.nav.req('DELETE', '/api/pix/chaves/abc')).status, 404);
});

test('encerrar a conta apaga as chaves e libera o celular para outra conta', { skip: pular }, async () => {
  const a = await conta({ extra: { telefone: '(31) 97777-6666' } });
  await criar(a, 'telefone'); await criar(a, 'aleatoria');
  await require('../src/contaEncerramento').encerrar(a.id, appPool);
  assert.equal((await admin.query('SELECT 1 FROM chaves_pix WHERE cliente_id = $1', [a.id])).rowCount, 0);
  const b = await conta({ extra: { telefone: '(31) 97777-6666' } });
  assert.equal((await criar(b, 'telefone')).status, 201);
});

// ---- alterar celular e endereco ---------------------------------------------------

const alterar = (c, corpo) => c.nav.req('PUT', '/api/conta/dados', { corpo });
const contato = (extra = {}) => ({ senha: SENHA, telefone: '(41) 99999-1111', cep: '80010-000', logradouro: 'Rua Nova', numero: '77',
  complemento: '', bairro: 'Centro', cidade: 'Curitiba', uf: 'PR', ...extra });

test('alterar dados: exige senha; muda so celular e endereco; CPF e nascimento ficam', { skip: pular }, async () => {
  const c = await conta();
  assert.equal((await alterar(c, { ...contato(), senha: undefined })).status, 400);
  assert.equal((await alterar(c, contato({ senha: 'errada-errada-errada' }))).status, 403);
  const novoTel = `(41) 9${String(crypto.randomInt(0, 1e8)).padStart(8, '0')}`;
  const ok = await alterar(c, contato({ telefone: novoTel, cpf: dp.gerarCpf(), dataNascimento: '2000-01-01' }));
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  const d = (await c.nav.req('GET', '/api/conta/dados')).json;
  assert.equal(d.telefone, novoTel.replace(/\D/g, ''));
  assert.equal(d.endereco.cidade, 'Curitiba'); assert.equal(d.endereco.uf, 'PR'); assert.equal(d.endereco.cep, '80010000');
  assert.equal(d.cpfMascarado, `***.***.***-${c.dados.cpf.slice(9)}`, 'CPF intacto');
  assert.equal(d.dataNascimento, '1990-05-17', 'nascimento intacto');
  const { rows: [l] } = await admin.query(`SELECT detalhes FROM logs_auditoria WHERE cliente_id = $1 AND acao = 'dados_pessoais_atualizados'`, [c.id]);
  assert.equal(l.detalhes.celular_alterado, true);
  assert.ok(!JSON.stringify(l.detalhes).includes('99999'), 'a auditoria nao guarda o numero');
});

test('alterar dados: validacao e conta sem dados preenchidos', { skip: pular }, async () => {
  const c = await conta();
  for (const ruim of [{ telefone: '123' }, { cep: '1' }, { uf: 'ZZ' }, { cidade: '' }, { logradouro: '<b>' }]) {
    assert.equal((await alterar(c, contato(ruim))).status, 400, JSON.stringify(ruim));
  }
  const email = `n${crypto.randomUUID()}@tuxcoin.test`;
  const bcrypt = require('bcryptjs');
  const { rows: [v] } = await admin.query(`INSERT INTO clientes (nome, email, senha_hash) VALUES ('Sem dados', $1, $2) RETURNING id`, [email, await bcrypt.hash(SENHA, 4)]);
  await admin.query(`INSERT INTO contas (cliente_id, tipo, nome) VALUES ($1, 'corrente', 'C')`, [v.id]);
  const nav = new Navegador(); await nav.login(email, SENHA);
  const r = await nav.req('PUT', '/api/conta/dados', { corpo: contato() });
  assert.equal(r.status, 409); assert.equal(r.json.codigo, 'DADOS_NAO_PREENCHIDOS');
  assert.equal((await new Navegador().req('PUT', '/api/conta/dados', { corpo: contato(), csrf: false })).status, 401);
});

test('trocar o celular remove a chave Pix de celular; mantendo o numero, ela fica', { skip: pular }, async () => {
  const c = await conta(); await criar(c, 'telefone'); await criar(c, 'cpf');
  const tem = async (t) => (await admin.query('SELECT 1 FROM chaves_pix WHERE cliente_id = $1 AND tipo = $2', [c.id, t])).rowCount;
  const mesmo = await alterar(c, contato({ telefone: c.dados.telefone }));
  assert.equal(mesmo.status, 200); assert.equal(mesmo.json.chavePixCelularRemovida, false);
  assert.equal(await tem('telefone'), 1, 'mesmo numero: a chave fica');
  const outro = await alterar(c, contato({ telefone: `(41) 9${String(crypto.randomInt(0, 1e8)).padStart(8, '0')}` }));
  assert.equal(outro.json.chavePixCelularRemovida, true);
  assert.equal(await tem('telefone'), 0, 'numero novo: a chave antiga sai');
  assert.equal(await tem('cpf'), 1, 'as outras chaves ficam');
});
