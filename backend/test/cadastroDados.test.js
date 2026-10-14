// Dados pessoais do cadastro: validacao pura (sempre roda) e gravacao segura
// do CPF no banco (cifrado, hash para unicidade, apagado no encerramento).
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
let admin; let servidor; let appPool; let nav;

test('CPF: aceita valido (com ou sem mascara) e recusa o resto', () => {
  assert.equal(dp.normalizarCpf('529.982.247-25'), '52998224725');
  assert.equal(dp.normalizarCpf('52998224725'), '52998224725');
  assert.equal(dp.normalizarCpf('529.982.247-24'), null);   // digito errado
  assert.equal(dp.normalizarCpf('11111111111'), null);      // sequencia repetida
  assert.equal(dp.normalizarCpf('123'), null);
  assert.equal(dp.normalizarCpf(52998224725), null);        // so texto
  assert.equal(dp.normalizarCpf(undefined), null);
});

test('CPF gerado e sempre valido', () => {
  for (let i = 0; i < 200; i += 1) assert.ok(dp.normalizarCpf(dp.gerarCpf()));
});

test('nascimento: data real, 18 a 120 anos', () => {
  const hoje = new Date(Date.UTC(2026, 9, 14));
  assert.equal(dp.normalizarNascimento('2008-10-14', hoje), '2008-10-14');  // faz 18 hoje
  assert.equal(dp.normalizarNascimento('2008-10-15', hoje), null);          // faltam 1 dia
  assert.equal(dp.normalizarNascimento('1990-02-30', hoje), null);          // dia inexistente
  assert.equal(dp.normalizarNascimento('1900-01-01', hoje), null);          // velho demais
  assert.equal(dp.normalizarNascimento('14/10/1990', hoje), null);
  assert.equal(dp.normalizarNascimento(null, hoje), null);
});

test('celular e CEP: normalizam e recusam formatos errados', () => {
  assert.equal(dp.normalizarTelefone('(11) 91234-5678'), '11912345678');
  assert.equal(dp.normalizarTelefone('+55 11 91234-5678'), '11912345678');
  assert.equal(dp.normalizarTelefone('1131234567'), null);      // fixo
  assert.equal(dp.normalizarTelefone('00912345678'), null);     // DDD 00
  assert.equal(dp.normalizarCep('01310-100'), '01310100');
  assert.equal(dp.normalizarCep('0131010'), null);
  assert.equal(dp.normalizarCep('00000-000'), null);
});

test('endereco: campos obrigatorios, UF real, sem marcas HTML', () => {
  const ok = dp.validarEndereco(dadosValidos());
  assert.equal(ok.endereco.cep, '01310100');
  assert.equal(ok.endereco.uf, 'SP');
  assert.equal(dp.validarEndereco(dadosValidos({ uf: 'XX' })).erro !== undefined, true);
  assert.equal(dp.validarEndereco(dadosValidos({ logradouro: '<b>x</b>' })).erro !== undefined, true);
  assert.equal(dp.validarEndereco(dadosValidos({ cidade: '' })).erro !== undefined, true);
  assert.equal(dp.validarEndereco(dadosValidos({ complemento: '' })).endereco.complemento, null);
});

test('chave do CPF: sem chave em producao fica indisponivel; cifra nao serve em outra conta', () => {
  const guarda = { ...process.env };
  try {
    process.env.NODE_ENV = 'production';
    delete process.env.DADOS_CPF_CHAVE_V1;
    const fresco = () => { delete require.cache[require.resolve('../src/cpfCifra')]; return require('../src/cpfCifra'); };
    assert.equal(fresco().disponivel(), false);
    process.env.NODE_ENV = 'test';
    process.env.JWT_SECRET = 'x'.repeat(40);
    const c = fresco();
    assert.equal(c.disponivel(), true);
    const t = c.cifrar('52998224725', 7);
    assert.ok(!t.includes('52998224725'));
    assert.equal(c.decifrar(t, 7), '52998224725');
    assert.throws(() => c.decifrar(t, 8));
    assert.equal(c.hashar('52998224725'), c.hashar('52998224725'));
    assert.notEqual(c.hashar('52998224725'), c.hashar('52998224726'));
  } finally {
    process.env.NODE_ENV = guarda.NODE_ENV; process.env.JWT_SECRET = guarda.JWT_SECRET;
    delete require.cache[require.resolve('../src/cpfCifra')];
  }
});

test.before(async () => {
  if (!ADMIN) return;
  process.env.NODE_ENV = 'test';
  process.env.CADASTRO_MAX_POR_HORA = '1000';
  process.env.JWT_SECRET = crypto.randomBytes(48).toString('hex');
  process.env.DATABASE_URL = APP;
  process.env.DATABASE_ADMIN_URL = ADMIN;
  const { migrar } = require('../db/migrar');
  const c = new Client({ connectionString: ADMIN }); await c.connect(); await migrar(c); await c.end();
  admin = new Pool({ connectionString: ADMIN, max: 4 });
  appPool = require('../src/db').pool;
  const app = require('../server');
  await new Promise((ok) => { servidor = app.listen(0, '127.0.0.1', ok); });
  Navegador.base = `http://127.0.0.1:${servidor.address().port}`;
  nav = new Navegador();
});
test.after(async () => { if (!ADMIN) return; await new Promise((ok) => servidor.close(ok)); await appPool.end(); await admin.end(); });

const novoEmail = () => `d${crypto.randomUUID()}@tuxcoin.test`;
async function cadastrar(extra = {}) {
  const email = novoEmail();
  const r = await nav.req('POST', '/api/cadastro', { csrf: false, corpo: { email, aceiteTermos: true } });
  const c = await nav.req('POST', '/api/cadastro/concluir', {
    csrf: false, corpo: { email, codigo: r.json.codigoDemo, nome: 'Maria Souza', senha: SENHA, aceiteTermos: true, ...dadosValidos(), ...extra } });
  return { email, c, codigo: r.json.codigoDemo };
}

test('grava os dados e o CPF fica cifrado, nunca em claro', { skip: pular }, async () => {
  const cpf = dp.gerarCpf();
  const { email, c } = await cadastrar({ cpf: `${cpf.slice(0, 3)}.${cpf.slice(3, 6)}.${cpf.slice(6, 9)}-${cpf.slice(9)}` });
  assert.equal(c.status, 201);
  const { rows: [l] } = await admin.query('SELECT * FROM clientes WHERE email = $1', [email]);
  assert.equal(l.cpf_final, cpf.slice(9));
  assert.equal(l.telefone, '11912345678');
  assert.equal(l.cep, '01310100');
  assert.equal(l.uf, 'SP');
  assert.equal(String(l.data_nascimento.toISOString?.().slice(0, 10) ?? l.data_nascimento), '1990-05-17');
  const tudo = JSON.stringify(l);
  assert.ok(!tudo.includes(cpf), 'CPF em claro em alguma coluna');
  assert.ok(!tudo.includes(`${cpf.slice(0, 3)}.${cpf.slice(3, 6)}`));
  assert.equal(require('../src/cpfCifra').decifrar(l.cpf_cifrado, l.id), cpf);
});

test('cada campo invalido derruba o cadastro e nao cria conta', { skip: pular }, async () => {
  const ruins = [
    { cpf: '111.111.111-11' }, { cpf: undefined }, { dataNascimento: '2020-01-01' }, { dataNascimento: undefined },
    { telefone: '123' }, { telefone: undefined }, { cep: '123' }, { logradouro: '' }, { numero: '' },
    { bairro: '' }, { cidade: '' }, { uf: 'ZZ' },
  ];
  for (const r of ruins) {
    const { email, c } = await cadastrar(r);
    assert.equal(c.status, 400, JSON.stringify(r));
    assert.equal((await admin.query('SELECT 1 FROM clientes WHERE email = $1', [email])).rowCount, 0);
  }
});

test('CPF repetido: mesma resposta generica e o codigo continua valido', { skip: pular }, async () => {
  const cpf = dp.gerarCpf();
  assert.equal((await cadastrar({ cpf })).c.status, 201);
  const { email, c, codigo } = await cadastrar({ cpf });
  assert.equal(c.status, 400);
  assert.match(c.json.erro, /CPF/);
  assert.ok(!/já (tem|existe|cadastrad)/i.test(c.json.erro.replace('se já tiver', '')));
  assert.equal((await admin.query('SELECT 1 FROM clientes WHERE email = $1', [email])).rowCount, 0);
  // corrigindo o CPF com o mesmo codigo, conclui
  const certo = await nav.req('POST', '/api/cadastro/concluir', {
    csrf: false, corpo: { email, codigo, nome: 'Maria Souza', senha: SENHA, aceiteTermos: true, ...dadosValidos() } });
  assert.equal(certo.status, 201);
});

test('encerrar a conta apaga os dados pessoais e libera o CPF', { skip: pular }, async () => {
  const cpf = dp.gerarCpf();
  const { email, c } = await cadastrar({ cpf });
  assert.equal(c.status, 201);
  const { rows: [{ id }] } = await admin.query('SELECT id FROM clientes WHERE email = $1', [email]);
  await require('../src/contaEncerramento').encerrar(id, appPool);
  const { rows: [l] } = await admin.query('SELECT * FROM clientes WHERE id = $1', [id]);
  for (const k of ['cpf_cifrado', 'cpf_hash', 'cpf_final', 'data_nascimento', 'telefone', 'cep', 'logradouro',
    'numero_endereco', 'complemento', 'bairro', 'cidade', 'uf']) assert.equal(l[k], null, k);
  assert.equal((await cadastrar({ cpf })).c.status, 201);
});
