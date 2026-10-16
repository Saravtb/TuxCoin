// Correcoes da revisao de seguranca de 15/10/2026 (WB-36 a WB-40): extrato sem
// e-mail alheio, CPF sem oraculo, avatar contra imagem-bomba e sem vazar erro
// interno, comprovante com id invalido.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const sharp = require('sharp');
const { Pool, Client } = require('pg');
const { Navegador } = require('./helpers/navegador');
const { chaveEmail } = require('./helpers/pix');
const { dadosValidos } = require('./helpers/dadosPessoais');

const ADMIN = process.env.TEST_ADMIN_URL;
const APP = process.env.TEST_APP_URL || ADMIN;
const pular = ADMIN ? false : 'defina TEST_ADMIN_URL para rodar os testes de banco';
const SENHA = 'senha-forte-de-teste-123';
let admin; let servidor; let appPool; let L; let tesouraria;

async function cliente(saldo) {
  const email = `x${crypto.randomUUID()}@tuxcoin.test`;
  const { rows: [c] } = await admin.query(
    `INSERT INTO clientes (nome, email, senha_hash) VALUES ('Teste', $1, $2) RETURNING id`, [email, await bcrypt.hash(SENHA, 4)]);
  const { rows: [k] } = await admin.query(
    `INSERT INTO contas (cliente_id, tipo, nome) VALUES ($1, 'corrente', 'C') RETURNING id`, [c.id]);
  if (saldo) {
    await L.moverSaldo({ origemContaId: tesouraria, destinoContaId: Number(k.id), valorCentavos: saldo, tipo: 'saldo_inicial' },
      { pool: appPool, interno: true, auditoria: async () => {} });
  }
  await chaveEmail(admin, c.id, email);
  return { id: c.id, email };
}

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
  tesouraria = Number((await admin.query(`SELECT id FROM contas WHERE tipo='sistema' AND nome='Tesouraria'`)).rows[0].id);
  const app = require('../server');
  await new Promise((ok) => { servidor = app.listen(0, '127.0.0.1', ok); });
  Navegador.base = `http://127.0.0.1:${servidor.address().port}`;
});
test.after(async () => { if (!ADMIN) return; await new Promise((ok) => servidor.close(ok)); await appPool.end(); await admin.end(); });

test('extrato nao devolve o e-mail da outra ponta', { skip: pular }, async () => {
  const a = await cliente(10000); const b = await cliente(0);
  const nav = new Navegador(); await nav.login(a.email);
  const t = await nav.req('POST', '/api/transacoes/transferir', {
    corpo: { tipoChave: 'email', chave: b.email, valorCentavos: 500 }, headers: { 'Idempotency-Key': crypto.randomBytes(12).toString('hex') } });
  assert.equal(t.status, 201);
  const r = await nav.req('GET', '/api/transacoes');
  assert.equal(r.status, 200);
  assert.ok(r.json.itens.length >= 1);
  assert.ok(r.json.itens.every((i) => !('email_destino' in i)));
  assert.ok(!JSON.stringify(r.json).includes(b.email));
});

test('comprovante com id invalido responde 404, nao 500', { skip: pular }, async () => {
  const a = await cliente(0);
  const nav = new Navegador(); await nav.login(a.email);
  for (const id of ['abc', '1e9999', '-1', '1.5', '99999999999999999999', '%27%20OR%201%3D1']) {
    const r = await nav.req('GET', `/api/transacoes/${id}/comprovante`);
    assert.equal(r.status, 404, `id ${id}`);
  }
});

test('cadastro: CPF invalido e CPF ja usado dao a mesma resposta', { skip: pular }, async () => {
  const nav = new Navegador();
  const dados = dadosValidos();
  // CPF ja usado: cria um cliente com ele.
  const cpfCifra = require('../src/cpfCifra');
  const dp = require('../src/dadosPessoais');
  const normal = dp.normalizarCpf(dados.cpf);
  const dono = await cliente(0);
  await admin.query('UPDATE clientes SET cpf_hash = $1 WHERE id = $2', [cpfCifra.hashar(normal), dono.id]);

  const email = `c${crypto.randomUUID()}@tuxcoin.test`;
  const pedido = await nav.req('POST', '/api/cadastro', { csrf: false, corpo: { email, aceiteTermos: true } });
  const codigo = pedido.json.codigoDemo;
  const base = { email, codigo, nome: 'Maria Souza', senha: 'cafe-com-leite-quente-77', aceiteTermos: true, ...dados };
  const usado = await nav.req('POST', '/api/cadastro/concluir', { csrf: false, corpo: base });
  const invalido = await nav.req('POST', '/api/cadastro/concluir', { csrf: false, corpo: { ...base, cpf: '111.111.111-11' } });
  assert.equal(usado.status, 400);
  assert.equal(invalido.status, 400);
  assert.deepEqual(usado.json, invalido.json);
  assert.match(usado.json.erro, /Não foi possível usar esse CPF/);
});

test('dados da conta: CPF invalido e CPF ja usado dao a mesma resposta', { skip: pular }, async () => {
  const cpfCifra = require('../src/cpfCifra');
  const dp = require('../src/dadosPessoais');
  const dados = dadosValidos();
  const dono = await cliente(0);
  await admin.query('UPDATE clientes SET cpf_hash = $1 WHERE id = $2', [cpfCifra.hashar(dp.normalizarCpf(dados.cpf)), dono.id]);
  const outro = await cliente(0);
  const nav = new Navegador(); await nav.login(outro.email);
  const usado = await nav.req('POST', '/api/conta/dados', { corpo: { ...dados, senha: SENHA } });
  const invalido = await nav.req('POST', '/api/conta/dados', { corpo: { ...dados, cpf: '111.111.111-11', senha: SENHA } });
  assert.equal(usado.status, 400, JSON.stringify(usado.json));
  assert.equal(invalido.status, 400);
  assert.deepEqual(usado.json, invalido.json);
  assert.match(usado.json.erro, /Não foi possível usar esse CPF/);
});

test('avatar: imagem-bomba (pixels demais) e recusada com 400, sem decodificar', { skip: pular }, async () => {
  const { validarEReencodarImagem, MAX_PIXELS_ENTRADA } = require('../src/avatar');
  const lado = Math.ceil(Math.sqrt(MAX_PIXELS_ENTRADA)) + 200;
  const bomba = await sharp({ create: { width: lado, height: lado, channels: 3, background: '#000' } }).png({ compressionLevel: 9 }).toBuffer();
  assert.ok(bomba.length < 3 * 1024 * 1024, 'cabe no limite de upload');
  await assert.rejects(validarEReencodarImagem(bomba), (e) => e.status === 400);
  // imagem normal continua passando, com principal e miniatura
  const ok = await sharp({ create: { width: 800, height: 600, channels: 3, background: '#e3a943' } }).jpeg().toBuffer();
  const r = await validarEReencodarImagem(ok);
  assert.equal((await sharp(r.buffer).metadata()).width, 512);
  assert.equal((await sharp(r.bufferMiniatura).metadata()).width, 96);
});

test('avatar: erro interno nao vaza a mensagem para o cliente', { skip: pular }, async () => {
  const blob = require('../src/blob');
  const original = blob.subirArquivo;
  blob.subirArquivo = async () => { throw new Error('DefaultEndpointsProtocol=https;AccountKey=SEGREDO-INTERNO'); };
  const silencio = console.error; console.error = () => {};
  try {
    const a = await cliente(0);
    const nav = new Navegador(); await nav.login(a.email);
    const png = await sharp({ create: { width: 64, height: 64, channels: 3, background: '#123' } }).png().toBuffer();
    const f = new FormData(); f.append('avatar', new Blob([png], { type: 'image/png' }), 'a.png');
    const res = await fetch(`${Navegador.base}/api/clientes/me/avatar`, {
      method: 'POST', body: f,
      headers: { Cookie: nav.cookiesPara('/api/clientes/me/avatar'), 'X-CSRF-Token': nav.csrf, 'User-Agent': nav.ua } });
    const texto = await res.text();
    assert.equal(res.status, 500);
    assert.ok(!texto.includes('SEGREDO-INTERNO') && !texto.includes('AccountKey'), texto);
  } finally { blob.subirArquivo = original; console.error = silencio; }
});

// A plataforma nao tem antivirus: a defesa do upload e nao guardar o que o
// cliente mandou. O arquivo e reencodado, entao carga colada no fim do PNG ou
// escondida em chunk de metadados nao chega ao Blob (WB-14).
test('avatar: EICAR e script colados na imagem nao sobrevivem ao reencode', async () => {
  const { validarEReencodarImagem } = require('../src/avatar');
  const EICAR = 'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*';
  const carga = `<?php system($_GET[0]); ?><script>alert(1)</script>${EICAR}`;
  const png = await sharp({ create: { width: 120, height: 90, channels: 3, background: '#3a8' } }).png().toBuffer();
  const jpg = await sharp(png).jpeg().toBuffer();
  const webp = await sharp(png).webp().toBuffer();
  const crc = (b) => { let r = ~0; for (const x of b) { r ^= x; for (let k = 0; k < 8; k++) r = r & 1 ? 0xedb88320 ^ (r >>> 1) : r >>> 1; } return (~r) >>> 0; };
  const chunkTexto = (() => {
    const dados = Buffer.concat([Buffer.from('tEXt'), Buffer.from(`Comment\0${EICAR}`)]);
    const len = Buffer.alloc(4); len.writeUInt32BE(dados.length - 4);
    const c = Buffer.alloc(4); c.writeUInt32BE(crc(dados));
    return Buffer.concat([len, dados, c]);
  })();
  const casos = {
    'png + carga no fim': Buffer.concat([png, Buffer.from(carga)]),
    'png com chunk tEXt': Buffer.concat([png.subarray(0, png.length - 12), chunkTexto, png.subarray(png.length - 12)]),
    'jpeg + carga no fim': Buffer.concat([jpg, Buffer.from(carga)]),
    'webp + carga no fim': Buffer.concat([webp, Buffer.from(carga)]),
  };
  for (const [nome, entrada] of Object.entries(casos)) {
    const r = await validarEReencodarImagem(entrada);
    for (const saida of [r.buffer, r.bufferMiniatura]) {
      assert.ok(!saida.includes('EICAR'), `${nome}: EICAR passou`);
      assert.ok(!saida.includes('<?php') && !saida.includes('<script'), `${nome}: script passou`);
    }
  }
  // Sem assinatura de imagem, nem chega ao reencode.
  await assert.rejects(validarEReencodarImagem(Buffer.from(EICAR)), (e) => e.status === 400);
  await assert.rejects(validarEReencodarImagem(Buffer.concat([png.subarray(0, 8), Buffer.from(EICAR)])), (e) => e.status === 400);
});
