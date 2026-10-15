const test = require('node:test');
const assert = require('node:assert');
const { sanitizar } = require('../src/sanitizar');

// registrarAuditoria sem Postgres nem Azure: src/db e src/blob sao trocados no
// cache do require por versoes falsas que guardam o que receberam.
const gravado = { pg: [], blob: [] };
const falhas = { pg: null, blob: null };
function falso(caminho, exports) {
  const arquivo = require.resolve(caminho);
  require.cache[arquivo] = { id: arquivo, filename: arquivo, loaded: true, exports };
}
falso('../src/db', { pool: { query: async (sql, params) => {
  if (falhas.pg) throw falhas.pg;
  gravado.pg.push(params);
} } });
falso('../src/blob', { anexarLog: async (linha) => {
  if (falhas.blob) throw falhas.blob;
  gravado.blob.push(linha);
} });
const { registrarAuditoria, LIMITE_DETALHES } = require('../src/auditoria');

function limpar() {
  gravado.pg.length = 0; gravado.blob.length = 0;
  falhas.pg = null; falhas.blob = null;
}

test('redige senha, token, codigo e segredos pelo nome da chave', () => {
  const r = sanitizar({ senha: 'abc', token: 'x', codigoRecuperacao: '123', jwtSecret: 's', sessaoId: 5 });
  assert.strictEqual(r.senha, '[REDIGIDO]');
  assert.strictEqual(r.token, '[REDIGIDO]');
  assert.strictEqual(r.codigoRecuperacao, '[REDIGIDO]');
  assert.strictEqual(r.jwtSecret, '[REDIGIDO]');
  assert.strictEqual(r.sessaoId, 5);
});

test('mascara e-mail', () => {
  assert.strictEqual(sanitizar({ email: 'sara@tuxcoin.test' }).email, 's***@tuxcoin.test');
});

test('limpa JWT e connection string escondidos em texto livre', () => {
  const jwt = 'eyJhbGciOi.eyJzdWIiOjF9.assinatura123';
  const r = sanitizar({ erro: `falhou com ${jwt} e postgresql://u:SenhaSecreta@host/db` });
  assert.ok(!r.erro.includes('eyJhbGciOi'));
  assert.ok(!r.erro.includes('SenhaSecreta'));
});

test('preserva dados normais e trata aninhados', () => {
  const r = sanitizar({ valorCentavos: 1500, destinoId: 2, extra: { password: 'x', ok: true } });
  assert.strictEqual(r.valorCentavos, 1500);
  assert.strictEqual(r.extra.password, '[REDIGIDO]');
  assert.strictEqual(r.extra.ok, true);
});

test('codigo de erro da recusa de mover saldo continua legivel na auditoria', () => {
  // Qualquer chave que contenha "codigo" e redigida (pode ser codigo de MFA).
  // O motivo da recusa usa a chave "motivo", que o filtro deixa passar.
  const r = sanitizar({ motivo: 'SALDO_INSUFICIENTE', tipo: 'guardar', valorCentavos: 100 });
  assert.strictEqual(r.motivo, 'SALDO_INSUFICIENTE');
  assert.strictEqual(sanitizar({ codigo: 'SALDO_INSUFICIENTE' }).codigo, '[REDIGIDO]');
});

test('mascara emails dentro de mensagens de auditoria', () => {
  const resultado = sanitizar({
    mensagem: 'Contato: teste@exemplo.com'
  });

  assert.strictEqual(
    resultado.mensagem,
    'Contato: t***@exemplo.com'
  );
});

// --- Correcao 1: teto de tamanho dos detalhes --------------------------------

test('detalhes enormes sao truncados antes de ir pro Postgres e pro Blob', async () => {
  limpar();
  // Texto com espacos: uma sequencia longa sem espaco ja seria redigida como token.
  const motivos = Array.from({ length: 50 }, (_, i) => `motivo ${i} ${'palavra '.repeat(60)}`);
  await registrarAuditoria({ clienteId: 1, acao: 'login_negado_risco', detalhes: { motivos }, ip: '1.2.3.4' });

  const noPg = gravado.pg[0][2];
  const noBlob = JSON.parse(gravado.blob[0]).detalhes;
  assert.ok(noPg.length < LIMITE_DETALHES + 200, `Postgres recebeu ${noPg.length} caracteres`);
  assert.strictEqual(JSON.parse(noPg).truncado, true);
  assert.ok(JSON.parse(noPg).tamanhoOriginal > LIMITE_DETALHES);
  assert.strictEqual(noBlob.truncado, true);
  assert.ok(gravado.blob[0].length < LIMITE_DETALHES + 400, `Blob recebeu ${gravado.blob[0].length} caracteres`);
});

test('detalhes de tamanho normal sao gravados sem mudanca', async () => {
  limpar();
  const detalhes = { transacaoId: 7, destinoId: 2, valorCentavos: 1500 };
  await registrarAuditoria({ clienteId: 1, acao: 'transferencia', detalhes, ip: '1.2.3.4' });
  assert.deepStrictEqual(JSON.parse(gravado.pg[0][2]), detalhes);
  assert.deepStrictEqual(JSON.parse(gravado.blob[0]).detalhes, detalhes);
});

test('login falho com e-mail de 90 KB grava poucos caracteres', async () => {
  limpar();
  await registrarAuditoria({ acao: 'login_falhou', detalhes: { email: `a@${'x'.repeat(90000)}` }, ip: '1.2.3.4' });
  assert.deepStrictEqual(JSON.parse(gravado.pg[0][2]), { email: '[REDIGIDO]' });
  assert.ok(gravado.blob[0].length < 200);
});

// --- Correcao 2: mensagem de erro no console tambem e filtrada ----------------

test('erro do Postgres e do Blob vai pro console sem segredo e nao derruba a requisicao', async (t) => {
  limpar();
  const saida = [];
  t.mock.method(console, 'error', (...args) => saida.push(args.join(' ')));
  falhas.pg = new Error('conexao recusada: postgresql://tuxcoin_app:SenhaDoBanco@db.postgres.azure.com/tuxcoin');
  falhas.blob = new Error('403 DefaultEndpointsProtocol=https;AccountName=tux;AccountKey=ChaveDaConta123==;EndpointSuffix=x');

  await registrarAuditoria({ clienteId: 1, acao: 'login', detalhes: {}, ip: '1.2.3.4' });

  assert.strictEqual(saida.length, 2);
  const tudo = saida.join('\n');
  assert.ok(!tudo.includes('SenhaDoBanco'), tudo);
  assert.ok(!tudo.includes('ChaveDaConta123'), tudo);
  assert.ok(tudo.includes('Falha ao gravar auditoria no Postgres'));
  assert.ok(tudo.includes('Falha ao gravar auditoria no Blob Storage'));
});

// --- Correcao 3: campo de e-mail so e mascarado se for e-mail valido ----------

test('senha digitada no campo de e-mail nunca aparece, nem em parte', () => {
  assert.strictEqual(sanitizar({ email: 'MinhaSenha123' }).email, '[REDIGIDO]');
  assert.strictEqual(sanitizar({ email: 'tux@coin2024!' }).email, '[REDIGIDO]');
  assert.strictEqual(sanitizar({ email: '@semlocal.com' }).email, '[REDIGIDO]');
  assert.strictEqual(sanitizar({ email: 12345 }).email, '[REDIGIDO]');
});

test('e-mail valido continua mascarado, e o ja mascarado pelas rotas nao muda', () => {
  assert.strictEqual(sanitizar({ email: 'sara@tuxcoin.test' }).email, 's***@tuxcoin.test');
  assert.strictEqual(sanitizar({ email: 's***@tuxcoin.test' }).email, 's***@tuxcoin.test');
  assert.strictEqual(sanitizar({ email: `a@${'x'.repeat(200)}.com` }).email, '[REDIGIDO]'); // passa de 160
});

// --- Correcao 4: rede de texto livre e dados pessoais por nome -----------------

test('texto livre: CPF, telefone e tokens aleatorios sao redigidos', () => {
  const crypto = require('crypto');
  const casos = [
    'CPF 123.456.789-09 ja usado',
    'CPF 12345678909 ja usado',
    'ligar para (11) 91234-5678',
    'ligar para +55 (11) 3456-7890',
    'ligar para 11 91234-5678',
    `refresh ${crypto.randomBytes(32).toString('base64url')} reusado`,
    `sal ${crypto.randomBytes(16).toString('hex')} usado`,
  ];
  for (const texto of casos) {
    const r = sanitizar({ erro: texto }).erro;
    assert.ok(r.includes('[REDIGIDO]'), `nao redigiu: ${texto} -> ${r}`);
  }
  assert.strictEqual(sanitizar({ erro: 'CPF 123.456.789-09 ja usado' }).erro, 'CPF [REDIGIDO] ja usado');
  assert.strictEqual(sanitizar({ erro: 'ligar para (11) 91234-5678' }).erro, 'ligar para [REDIGIDO]');
});

test('texto livre: valores comuns dos logs continuam legiveis', () => {
  const avatar = `${require('crypto').randomUUID()}.webp`;
  const r = sanitizar({
    arquivo: avatar,
    momento: '2026-10-15T12:34:56.789Z',
    motivo: 'SALDO_INSUFICIENTE',
    motivos: ['credential_stuffing', 'ip_faixa_nova'],
    texto: 'transferencia 1500 centavos para conta 42',
  });
  assert.strictEqual(r.arquivo, avatar);
  assert.strictEqual(r.momento, '2026-10-15T12:34:56.789Z');
  assert.strictEqual(r.motivo, 'SALDO_INSUFICIENTE');
  assert.deepStrictEqual(r.motivos, ['credential_stuffing', 'ip_faixa_nova']);
  assert.strictEqual(r.texto, 'transferencia 1500 centavos para conta 42');
});

test('dados pessoais sao redigidos pelo nome exato da chave', () => {
  const r = sanitizar({
    telefone: '(11) 91234-5678', celular: '11912345678', cep: '01310-100',
    logradouro: 'Avenida Paulista', endereco: 'Av. Paulista, 1000', numero_endereco: '1000',
    complemento: 'Apto 12', bairro: 'Bela Vista', dataNascimento: '1990-05-17', data_nascimento: '1990-05-17',
  });
  for (const [k, v] of Object.entries(r)) assert.strictEqual(v, '[REDIGIDO]', k);
});

test('chaves que so contem o nome de um dado pessoal continuam legiveis', () => {
  // dados_pessoais_atualizados grava celular_alterado (boolean): nao e o celular.
  const r = sanitizar({ celular_alterado: true, excecao: 'timeout', cidade_alterada: true });
  assert.strictEqual(r.celular_alterado, true);
  assert.strictEqual(r.excecao, 'timeout');
  assert.strictEqual(r.cidade_alterada, true);
});

// --- Correcao 5: endurecimento do filtro e validacao de ip e acao -------------

test('pwd, pass, pin, rg, uf, nome e cidade sao redigidos pelo nome exato', () => {
  const r = sanitizar({
    pwd: 'MinhaSenha', pass: 'abc', pin: 123456, rg: '12.345.678-9', uf: 'SP',
    nome: 'Sara Tux', cidade: 'São Paulo', PIN: '9999', 'Nome': 'X', NO_ME: 'Y', 'u-f': 'RJ',
  });
  for (const [k, v] of Object.entries(r)) assert.strictEqual(v, '[REDIGIDO]', k);
});

test('nomes curtos nao sao buscados por trecho', () => {
  const r = sanitizar({
    passos: 3, keyboard: 'abnt2', cargo: 'analista', buffer: 'ok', pinned: true,
    nome_arquivo: 'foto.webp', cidade_alterada: false, compass: 'norte',
  });
  assert.deepStrictEqual(r, {
    passos: 3, keyboard: 'abnt2', cargo: 'analista', buffer: 'ok', pinned: true,
    nome_arquivo: 'foto.webp', cidade_alterada: false, compass: 'norte',
  });
});

test('numero longo passa pela limpeza de CPF e telefone; numero curto nao muda', () => {
  assert.strictEqual(sanitizar({ x: 12345678901 }).x, '[REDIGIDO]');
  assert.strictEqual(sanitizar({ x: 11987654321 }).x, '[REDIGIDO]');
  assert.deepStrictEqual(sanitizar([12345678901]), ['[REDIGIDO]']);
  assert.strictEqual(sanitizar({ valorCentavos: 1500 }).valorCentavos, 1500);
  assert.strictEqual(sanitizar({ x: 1234567890 }).x, 1234567890); // 10 digitos
  assert.strictEqual(sanitizar({ x: 123456789012 }).x, 123456789012); // 12 digitos, nao e CPF
});

test('telefone com +55 colado e redigido', () => {
  for (const texto of ['+5511987654321', 'ligar +55 11 98765-4321', '+55 (11) 98765-4321', 'tel:+551134567890']) {
    const r = sanitizar({ erro: texto }).erro;
    assert.ok(!/\d{4}/.test(r), `sobrou telefone: ${texto} -> ${r}`);
    assert.ok(r.includes('[REDIGIDO]'), texto);
  }
  assert.strictEqual(sanitizar({ erro: '+5511987654321' }).erro, '[REDIGIDO]');
});

test('caracteres invisiveis de controle e de direcao de texto sao removidos', () => {
  const r = sanitizar({ arquivo: 'a@b.c‮gnp.exe' }).arquivo;
  assert.ok(!r.includes('‮'), JSON.stringify(r));
  assert.ok(!/[\p{Cc}\p{Cf}]/u.test(r));
  const cpf = sanitizar({ erro: 'CPF 123​456​789​09' }).erro;
  assert.strictEqual(cpf, 'CPF [REDIGIDO]');
  assert.strictEqual(sanitizar({ t: 'linha1\r\nlinha2\u0000\u001b[31m' }).t, 'linha1linha2[31m');
  assert.strictEqual(sanitizar({ t: 'a\tb c' }).t, 'a\tb c'); // tab e espaco ficam
  assert.strictEqual(sanitizar({ erro: new Error('falha‮txt.exe') }).erro, 'falhatxt.exe');
});

test('ip invalido grava null e guarda o bruto, curto e sanitizado', async () => {
  limpar();
  const ipFalso = `1.2.3.4, ${'eyJhbGciOi.eyJzdWIiOjF9.assinatura123'} ${'x'.repeat(200)}`;
  await registrarAuditoria({ clienteId: 1, acao: 'login', detalhes: { sessaoId: 9 }, ip: ipFalso });
  const [, acao, detalhesPg, ipPg] = gravado.pg[0];
  const detalhes = JSON.parse(detalhesPg);
  assert.strictEqual(ipPg, null);
  assert.strictEqual(acao, 'login');
  assert.strictEqual(detalhes.sessaoId, 9);
  assert.ok(detalhes.ipBruto.length <= 64, detalhes.ipBruto);
  assert.ok(detalhes.ipBruto.startsWith('1.2.3.4, [REDIGIDO]'), detalhes.ipBruto);
  assert.ok(!gravado.blob[0].includes('eyJhbGciOi'));
  const noBlob = JSON.parse(gravado.blob[0]);
  assert.strictEqual(noBlob.ip, null);
  assert.strictEqual(noBlob.detalhes.ipBruto, detalhes.ipBruto);
});

test('ip valido (v4 e v6) ou ausente e gravado como veio, sem ipBruto', async () => {
  for (const ip of ['1.2.3.4', '2001:db8::1', null]) {
    limpar();
    await registrarAuditoria({ clienteId: 1, acao: 'login', detalhes: {}, ip });
    assert.strictEqual(gravado.pg[0][3], ip);
    assert.deepStrictEqual(JSON.parse(gravado.pg[0][2]), {});
  }
  limpar();
  await registrarAuditoria({ clienteId: 1, acao: 'login', detalhes: {}, ip: 1234 });
  assert.strictEqual(gravado.pg[0][3], null);
  assert.strictEqual(JSON.parse(gravado.pg[0][2]).ipBruto, '1234');
});

test('acao fora do formato vira acao_invalida com o original truncado', async () => {
  limpar();
  const acaoRuim = `Login'; DROP TABLE x;-- ${'abc '.repeat(50)}`;
  await registrarAuditoria({ clienteId: 1, acao: acaoRuim, detalhes: { sessaoId: 3 }, ip: '1.2.3.4' });
  assert.strictEqual(gravado.pg.length, 1);
  assert.strictEqual(gravado.blob.length, 1);
  const [, acao, detalhesPg, ip] = gravado.pg[0];
  const detalhes = JSON.parse(detalhesPg);
  assert.strictEqual(acao, 'acao_invalida');
  assert.strictEqual(ip, '1.2.3.4');
  assert.strictEqual(detalhes.sessaoId, 3);
  assert.strictEqual(detalhes.acaoOriginal, acaoRuim.slice(0, 64));
  assert.strictEqual(JSON.parse(gravado.blob[0]).acao, 'acao_invalida');

  limpar();
  await registrarAuditoria({ clienteId: 1, detalhes: {}, ip: '1.2.3.4' });
  assert.strictEqual(gravado.pg[0][1], 'acao_invalida');
  assert.strictEqual(JSON.parse(gravado.pg[0][2]).acaoOriginal, null);

  limpar();
  await registrarAuditoria({ clienteId: 1, acao: 'login_negado_risco', detalhes: {}, ip: '1.2.3.4' });
  assert.strictEqual(gravado.pg[0][1], 'login_negado_risco');
  assert.deepStrictEqual(JSON.parse(gravado.pg[0][2]), {});
});

test('ipBruto e acaoOriginal sobrevivem ao truncamento dos detalhes', async () => {
  limpar();
  const motivos = Array.from({ length: 50 }, (_, i) => `motivo ${i} ${'palavra '.repeat(60)}`);
  await registrarAuditoria({ clienteId: 1, acao: 'X', detalhes: { motivos }, ip: 'nao-e-ip' });
  const detalhes = JSON.parse(gravado.pg[0][2]);
  assert.strictEqual(detalhes.truncado, true);
  assert.strictEqual(detalhes.ipBruto, 'nao-e-ip');
  assert.strictEqual(detalhes.acaoOriginal, 'X');
});
