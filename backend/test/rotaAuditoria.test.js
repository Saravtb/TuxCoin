// Rota GET /api/auditoria sem Postgres nem Azure: src/db, src/blob, src/auth e
// src/contratos sao trocados no cache do require por versoes falsas. A
// consulta e a gravacao da auditoria rodam de verdade sobre o banco falso.
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

const banco = { selects: [], inserts: [], linhas: [], falha: null };
const stepupPedidos = [];
function falso(caminho, exports) {
  const arquivo = require.resolve(caminho);
  require.cache[arquivo] = { id: arquivo, filename: arquivo, loaded: true, exports };
}
falso('../src/db', { pool: { query: async (sql, params) => {
  if (/^\s*INSERT INTO logs_auditoria/.test(sql)) { banco.inserts.push(params); return { rows: [] }; }
  banco.selects.push({ sql, params });
  if (banco.falha) throw banco.falha;
  return { rows: banco.linhas };
} } });
falso('../src/blob', { anexarLog: async () => {} });
falso('../src/retencaoAuditoria', { INTERVALO_MS: Infinity, expurgarAntigos: async () => ({ removidos: 0, dias: 180 }) });
// Sessao falsa: o id do cliente vem no cabecalho X-Teste-Cliente.
falso('../src/auth', { exigirAutenticacao: (req, res, next) => {
  const id = req.get('X-Teste-Cliente');
  if (!id) return res.status(401).json({ erro: 'Nao autenticado.' });
  req.cliente = { id: Number(id), sessaoId: `s${id}` };
  return next();
} });
// Step-up falso: so passa com X-StepUp-Token: ok.
falso('../src/contratos', { stepup: { exigirStepUp: (acao) => {
  stepupPedidos.push(acao);
  return (req, res, next) => (req.get('X-StepUp-Token') === 'ok'
    ? next() : res.status(403).json({ erro: 'Confirme.', codigo: 'STEPUP_REQUERIDO', acao }));
} } });
const rotas = require('../src/routes/auditoria');

let servidor; let base;
test.before(async () => {
  process.env.AUDITORES_IDS = '7, 8,9,10';
  const app = express();
  app.use('/api/auditoria', rotas);
  await new Promise((ok) => { servidor = app.listen(0, '127.0.0.1', ok); });
  base = `http://127.0.0.1:${servidor.address().port}/api/auditoria`;
});
test.after(() => new Promise((ok) => servidor.close(ok)));
test.beforeEach(() => { banco.selects.length = 0; banco.inserts.length = 0; banco.linhas = []; banco.falha = null; });

async function pedir(clienteId, { query = '', token = 'ok' } = {}) {
  const headers = {};
  if (clienteId) headers['X-Teste-Cliente'] = String(clienteId);
  if (token) headers['X-StepUp-Token'] = token;
  const r = await fetch(`${base}/${query}`, { headers });
  return { status: r.status, headers: r.headers, json: await r.json() };
}

test('sem sessao: 401', async () => {
  assert.equal((await pedir(null)).status, 401);
});

test('quem nao esta em AUDITORES_IDS recebe 404, mesmo com step-up', async () => {
  const r = await pedir(3);
  assert.equal(r.status, 404);
  assert.deepEqual(r.json, { erro: 'Nao encontrado.' });
  assert.equal(banco.selects.length, 0);
  assert.equal(banco.inserts.length, 0);
});

test('AUDITORES_IDS vazio ou ausente: ninguem e auditor', async (t) => {
  const antes = process.env.AUDITORES_IDS;
  t.after(() => { process.env.AUDITORES_IDS = antes; });
  process.env.AUDITORES_IDS = '';
  assert.equal((await pedir(7)).status, 404);
  delete process.env.AUDITORES_IDS;
  assert.equal((await pedir(7)).status, 404);
  process.env.AUDITORES_IDS = ' , ';
  assert.equal((await pedir(7)).status, 404);
});

test('auditor sem step-up nao passa', async () => {
  assert.deepEqual(stepupPedidos, ['consultar_auditoria']);
  const r = await pedir(8, { token: null });
  assert.equal(r.status, 403);
  assert.equal(r.json.codigo, 'STEPUP_REQUERIDO');
  assert.equal((await pedir(8, { token: 'outro' })).status, 403);
  assert.equal(banco.selects.length, 0);
  assert.equal(banco.inserts.length, 0);
});

test('filtro invalido: 400 com a mensagem, sem consultar nem registrar', async () => {
  for (const query of ['?limite=0', '?clienteId=abc', "?acao=login'%20OR%201=1", '?ip=999.1.1.1',
    '?de=2026-10-15&ate=2026-10-01', '?acao=a&acao=b']) {
    const r = await pedir(8, { query });
    assert.equal(r.status, 400, query);
    assert.match(r.json.erro, /invalido/, query);
  }
  const r = await pedir(8, { query: '?limite=0' });
  assert.match(r.json.erro, /^Filtros invalidos: limite/);
  assert.equal(banco.selects.length, 0);
  assert.equal(banco.inserts.length, 0);
});

test('devolve registros e proximoCursor e registra a consulta com o id do auditor', async () => {
  banco.linhas = [3, 2, 1].map((id) => ({
    id, cliente_id: 5, acao: 'login', detalhes: { sessaoId: id }, ip: '1.2.3.4', criado_em: new Date('2026-10-14T12:00:00Z'),
  }));
  const r = await pedir(9, { query: '?clienteId=5&acao=login&ip=1.2.3.4&limite=2&cursor=10' });
  assert.equal(r.status, 200);
  assert.deepEqual(Object.keys(r.json).sort(), ['proximoCursor', 'registros']);
  assert.deepEqual(r.json.registros.map((x) => x.id), [3, 2]);
  assert.equal(r.json.registros[0].ip, '1.2.3.4'); // ainda sem mascara (TODO na rota)
  assert.equal(r.json.proximoCursor, 2);

  assert.equal(banco.selects.length, 1);
  assert.equal(banco.inserts.length, 1);
  const [clienteId, acao, detalhes] = banco.inserts[0];
  assert.equal(clienteId, 9);
  assert.equal(acao, 'auditoria_consultada');
  const d = JSON.parse(detalhes);
  assert.equal(d.origem, 'api');
  assert.equal(d.quantidade, 2);
  assert.deepEqual({ ...d.filtros, de: undefined, ate: undefined },
    { de: undefined, ate: undefined, limite: 2, clienteId: 5, acao: 'login', ip: '1.2.3.4', cursor: 10 });
  assert.ok(!Number.isNaN(Date.parse(d.filtros.de)) && !Number.isNaN(Date.parse(d.filtros.ate)));
});

test('limite de 20 consultas por 15 minutos, por auditor', async () => {
  for (let i = 1; i <= 20; i += 1) assert.equal((await pedir(10)).status, 200, `consulta ${i}`);
  const r = await pedir(10);
  assert.equal(r.status, 429);
  assert.match(r.json.erro, /Muitas consultas/);
  // Outro auditor tem a propria cota.
  assert.equal((await pedir(7)).status, 200);
});

test('resposta de sucesso vai com Cache-Control: no-store', async () => {
  const r = await pedir(9);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('cache-control'), 'no-store');
});

test('falha do banco: 500 generico, sem o texto do erro original', async (t) => {
  const erros = t.mock.method(console, 'error', () => {});
  banco.falha = new Error('connection refused: senha=segredo host=pg-interno');
  const r = await pedir(9);
  assert.equal(r.status, 500);
  assert.deepEqual(r.json, { erro: 'Erro ao consultar a auditoria.' });
  assert.ok(!JSON.stringify(r.json).includes('segredo'));
  assert.equal(r.headers.get('cache-control'), null);
  assert.equal(banco.inserts.length, 0);
  assert.equal(erros.mock.callCount(), 1);
  assert.equal(erros.mock.calls[0].arguments[0], 'Erro ao consultar a auditoria:');
  assert.equal(typeof erros.mock.calls[0].arguments[1], 'string');
});
