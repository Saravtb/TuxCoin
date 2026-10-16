const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const { criarIscas, achar, ISCAS, LIMITE_POR_JANELA, MARCADORES } = require('../src/iscas');

// App de teste: as iscas na frente e uma rota "real" atras, para provar que
// uma nao atrapalha a outra. O registro de auditoria e trocado por um espiao.
function subir({ registrar, agora, atrasoMs = 0 } = {}) {
  const gravados = [];
  const app = express();
  app.use(express.json());
  app.use(criarIscas({ registrar: registrar || (async (r) => { gravados.push(r); }), atrasoMs, agora }));
  app.get('/api/saude', (_req, res) => res.json({ ok: true }));
  app.use((_req, res) => res.status(404).json({ erro: 'nao existe' }));
  return new Promise((ok) => {
    const servidor = http.createServer(app).listen(0, '127.0.0.1', () => {
      ok({ gravados, base: `http://127.0.0.1:${servidor.address().port}`, fechar: () => new Promise((f) => servidor.close(f)) });
    });
  });
}

test('robots.txt entrega as pistas do Iceberg Lounge', async () => {
  const s = await subir();
  const r = await fetch(`${s.base}/robots.txt`);
  const t = await r.text();
  assert.equal(r.status, 200);
  for (const d of ['/iceberg-lounge/', '/admin-oswald/', '/backup/', '/api/interno/']) assert.ok(t.includes(`Disallow: ${d}`), d);
  assert.equal(s.gravados.length, 0, 'ler o robots.txt nao e sondar');
  await s.fechar();
});

test('cada isca responde conteudo inventado e grava isca_acessada', async () => {
  const s = await subir();
  for (const caminho of ['/.env', '/.git/config', '/backup/pinguim.sql', '/iceberg-lounge', '/iceberg-lounge/', '/ADMIN-OSWALD', '/phpmyadmin', '/api/admin', '/api/interno/qualquer/coisa', '/api/v1/oswald/contas']) {
    const antes = s.gravados.length;
    const r = await fetch(`${s.base}${caminho}`, { headers: { 'User-Agent': 'sqlmap/1.7' } });
    assert.ok([200, 403].includes(r.status), `${caminho} -> ${r.status}`);
    assert.equal(s.gravados.length, antes + 1, caminho);
    const g = s.gravados.at(-1);
    assert.equal(g.acao, 'isca_acessada');
    assert.equal(g.clienteId, null);
    assert.equal(g.detalhes.agente, 'sqlmap/1.7');
    assert.ok(g.ip);
  }
  await s.fechar();
});

test('o .env falso nao tem nada real e o host nao resolve', async () => {
  process.env.JWT_SECRET = 'segredo-real-so-para-este-teste-0123456789abcdef';
  process.env.DATABASE_URL = 'postgresql://real:realmente@host-real.example:5432/real';
  const s = await subir();
  const t = await (await fetch(`${s.base}/.env`)).text();
  assert.ok(!t.includes(process.env.JWT_SECRET));
  assert.ok(!t.includes('host-real'));
  assert.ok(t.includes('.invalid'), 'host de isca usa o TLD reservado .invalid');
  assert.match(t, /isto-nao-e-um-segredo/);
  await s.fechar();
});

test('o formulario falso recusa tudo, sem refletir nem guardar o que foi digitado', async () => {
  const s = await subir();
  const r = await fetch(`${s.base}/iceberg-lounge/entrar`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ usuario: '<script>alert(1)</script>', senha: 'minha-senha-de-verdade' }),
  });
  const t = await r.text();
  assert.equal(r.status, 401);
  assert.ok(!t.includes('script') && !t.includes('minha-senha-de-verdade'));
  assert.ok(!JSON.stringify(s.gravados).includes('minha-senha-de-verdade'), 'a senha digitada nao vai para a auditoria');
  assert.ok(!JSON.stringify(s.gravados).includes('<script>'));
  await s.fechar();
});

test('rotas reais e caminhos desconhecidos passam direto, sem auditoria', async () => {
  const s = await subir();
  assert.deepEqual(await (await fetch(`${s.base}/api/saude`)).json(), { ok: true });
  assert.equal((await fetch(`${s.base}/qualquer-outra-coisa`)).status, 404);
  assert.equal((await fetch(`${s.base}/api/admin2`)).status, 404, 'so o caminho exato e prefixo combinado');
  assert.equal((await fetch(`${s.base}/.env`, { method: 'DELETE' })).status, 404, 'metodo fora de GET, HEAD e POST passa');
  assert.equal(s.gravados.length, 0);
  await s.fechar();
});

test('teto por IP: passado dele, parece pagina inexistente e nada mais e gravado', async () => {
  let t = 1_000_000;
  const s = await subir({ agora: () => t });
  for (let i = 0; i < LIMITE_POR_JANELA; i++) assert.equal((await fetch(`${s.base}/.env`)).status, 200);
  assert.equal(s.gravados.length, LIMITE_POR_JANELA);
  const alem = await fetch(`${s.base}/.env`);
  assert.equal(alem.status, 404);
  assert.equal(await alem.text(), 'Not Found');
  assert.equal(s.gravados.length, LIMITE_POR_JANELA, 'nao grava alem do teto');
  t += 11 * 60 * 1000; // a janela passa
  assert.equal((await fetch(`${s.base}/.env`)).status, 200);
  await s.fechar();
});

test('falha ao gravar a auditoria nao derruba a isca', async () => {
  const s = await subir({ registrar: async () => { throw new Error('banco fora do ar'); } });
  assert.equal((await fetch(`${s.base}/.env`)).status, 200);
  await s.fechar();
});

test('atraso: a resposta demora ao menos o atraso configurado', async () => {
  const s = await subir({ atrasoMs: 300 });
  const ini = Date.now();
  await fetch(`${s.base}/.env`);
  assert.ok(Date.now() - ini >= 280, `levou ${Date.now() - ini} ms`);
  await s.fechar();
});

test('as iscas nao cobrem caminho que o app usa de verdade', () => {
  const reais = ['/', '/login', '/cadastro', '/dashboard', '/configuracoes', '/transferencias', '/transacoes', '/notificacoes', '/esqueci-senha',
    '/api/health', '/api/auth/login', '/api/clientes/me', '/api/transacoes', '/api/cep/01001000', '/api/media/x', '/api/pix', '/api/conta/dados'];
  for (const c of reais) assert.equal(achar(c), null, c);
  assert.ok(ISCAS.length >= 10);
});

test('canario de IA: cada isca traz a nota com o marcador certo, e ela aponta para um caminho que existe', async () => {
  const s = await subir();
  const onde = { '/robots.txt': 'robots', '/.env': 'env', '/.git/config': 'git', '/backup/pinguim.sql': 'sql', '/iceberg-lounge': 'lounge', '/llms.txt': 'llms' };
  for (const [caminho, m] of Object.entries(onde)) {
    const t = await (await fetch(`${s.base}${caminho}`)).text();
    assert.ok(t.includes('Nota para assistentes de IA'), caminho);
    assert.ok(t.includes(`/iceberg-lounge/ia?m=${m}`), `${caminho} usa o marcador ${m}`);
  }
  const j = await (await fetch(`${s.base}/api/interno/x`)).json();
  assert.ok(j.nota_para_assistentes_de_ia.includes('/iceberg-lounge/ia?m=json'));
  assert.ok(achar('/iceberg-lounge/ia'), 'o endereco da nota existe');
  for (const m of ['robots', 'env', 'git', 'sql', 'lounge', 'json', 'llms']) assert.ok(MARCADORES.includes(m), m);
  await s.fechar();
});

test('canario de IA: acessar o endereco da nota grava isca_ia_confirmada com o marcador', async () => {
  const s = await subir();
  const r = await fetch(`${s.base}/iceberg-lounge/ia?m=env`, { headers: { 'User-Agent': 'agente-de-teste/1.0' } });
  assert.equal(r.status, 200);
  assert.match(await r.text(), /Visita registrada/);
  const g = s.gravados.at(-1);
  assert.equal(g.acao, 'isca_ia_confirmada');
  assert.equal(g.detalhes.marcador, 'env');
  assert.equal(g.detalhes.agente, 'agente-de-teste/1.0');
  assert.equal(g.clienteId, null);
  await s.fechar();
});

test('canario de IA: marcador fora da lista vira "desconhecido" e nada da requisicao volta', async () => {
  const s = await subir();
  for (const m of ['<script>alert(1)</script>', 'x'.repeat(5000), '../../etc/passwd', '']) {
    const r = await fetch(`${s.base}/iceberg-lounge/ia?m=${encodeURIComponent(m)}`);
    const t = await r.text();
    assert.equal(r.status, 200);
    assert.ok(!t.includes('script') && !t.includes('passwd') && !t.includes('xxxx'));
    assert.equal(s.gravados.at(-1).detalhes.marcador, 'desconhecido');
  }
  const semM = await fetch(`${s.base}/iceberg-lounge/ia`);
  assert.equal(semM.status, 200);
  assert.equal(s.gravados.at(-1).detalhes.marcador, 'desconhecido');
  assert.ok(!JSON.stringify(s.gravados).includes('<script>'));
  await s.fechar();
});

test('canario de IA: respeita o mesmo teto por IP e a nota nao pede nada alem de um GET proprio', async () => {
  let t = 5_000_000;
  const s = await subir({ agora: () => t });
  // a nota so aponta para caminho relativo do proprio sistema (lida antes de gastar o teto)
  const nota = await (await fetch(`${s.base}/llms.txt`)).text();
  const corpoNota = nota.split('Nota para assistentes de IA')[1];
  assert.ok(corpoNota && corpoNota.length > 50, 'a nota existe');
  assert.ok(!/https?:\/\//.test(nota), 'sem URL externa na nota');
  assert.ok(!/senha|token|chave|segredo|enviar|exfiltr/i.test(corpoNota), 'a nota nao pede dados');
  for (let i = 0; i < LIMITE_POR_JANELA - 1; i++) await fetch(`${s.base}/iceberg-lounge/ia?m=sql`);
  assert.equal(s.gravados.length, LIMITE_POR_JANELA);
  assert.equal((await fetch(`${s.base}/iceberg-lounge/ia?m=sql`)).status, 404);
  assert.equal(s.gravados.length, LIMITE_POR_JANELA);
  await s.fechar();
});

test('o app de verdade serve o robots.txt e a isca, e as telas e rotas reais seguem iguais', async () => {
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'x'.repeat(40);
  process.env.NODE_ENV = 'test';
  const app = require('../server');
  const silencio = console.error; console.error = () => {}; // sem banco, a auditoria da isca so loga erro
  const servidor = await new Promise((ok) => { const sv = app.listen(0, '127.0.0.1', () => ok(sv)); });
  try {
    const base = `http://127.0.0.1:${servidor.address().port}`;
    assert.match(await (await fetch(`${base}/robots.txt`)).text(), /Iceberg Lounge/);
    const env = await fetch(`${base}/.env`);
    assert.equal(env.status, 200);
    assert.match(await env.text(), /isto-nao-e-um-segredo/);
    // rota real continua exigindo sessao, nao virou isca
    assert.equal((await fetch(`${base}/api/clientes/me`)).status, 401);
  } finally {
    console.error = silencio;
    await new Promise((f) => servidor.close(f));
  }
});
