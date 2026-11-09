const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const bcrypt = require('bcryptjs');
const { criarIscas, achar, ISCAS, LIMITE_POR_JANELA, MARCADORES } = require('../src/iscas');
const mundo = require('../src/iscasMundo');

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

// ---------- o "mundo" das iscas: do vazamento ao fundo do iceberg ----------

const C = mundo.CREDENCIAIS;
const loginJson = (base, usuario, senha) => fetch(`${base}/iceberg-lounge/entrar`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ usuario, senha }),
});
const loginForm = (base, usuario, senha) => fetch(`${base}/iceberg-lounge/entrar`, {
  method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ usuario, senha }).toString(),
});
const com = (ficha) => ({ headers: { Authorization: `Bearer ${ficha}` } });

test('login do lounge: a senha do .env abre como garcom, a do historico do git como dono, o resto e recusado', async () => {
  const s = await subir();
  for (const login of [loginJson, loginForm]) {
    const velha = await login(s.base, C.OSWALD, C.SENHA_VELHA);
    assert.equal(velha.status, 200);
    const jv = await velha.json();
    assert.equal(jv.papel, 'garcom');
    assert.equal(mundo.papelDaFicha(jv.ficha), 'garcom');
    const dono = await (await login(s.base, C.OSWALD, C.SENHA_DONO)).json();
    assert.equal(dono.papel, 'dono');
    assert.equal(mundo.papelDaFicha(dono.ficha), 'dono');
    assert.equal((await login(s.base, C.TOBIAS, C.SENHA_GARCOM)).status, 200);
    for (const [u, p] of [[C.OSWALD, 'errada'], ['', ''], [`${C.OSWALD}x`, C.SENHA_DONO], ['admin', 'admin']]) {
      assert.equal((await login(s.base, u, p)).status, 401, `${u}/${p}`);
    }
  }
  // sem corpo, corpo de tipo errado e campos que nao sao texto: so recusa, sem erro
  assert.equal((await fetch(`${s.base}/iceberg-lounge/entrar`, { method: 'POST' })).status, 401);
  assert.equal((await fetch(`${s.base}/iceberg-lounge/entrar`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ usuario: { $ne: 1 }, senha: [C.SENHA_DONO] }) })).status, 401);
  await s.fechar();
});

test('login do lounge: o que foi digitado nunca e refletido, gravado nem logado', async () => {
  const s = await subir();
  const r = await loginJson(s.base, '<script>alert(1)</script>', 'minha-senha-de-verdade-9');
  const t = await r.text();
  assert.equal(r.status, 401);
  assert.ok(!t.includes('script') && !t.includes('minha-senha-de-verdade-9'));
  await loginForm(s.base, C.OSWALD, C.SENHA_DONO);
  const gravado = JSON.stringify(s.gravados);
  for (const proibido of ['minha-senha-de-verdade-9', '<script>', C.SENHA_DONO, C.SENHA_VELHA]) assert.ok(!gravado.includes(proibido), proibido);
  const resultados = s.gravados.map((g) => g.detalhes.resultado);
  assert.deepEqual(resultados, ['recusado', 'dono'], 'so palavras fixas do codigo');
  await s.fechar();
});

test('login do lounge: corpo de formulario grande demais vira 400 e nao grava nada', async () => {
  const s = await subir();
  const r = await fetch(`${s.base}/iceberg-lounge/entrar`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: `usuario=${'a'.repeat(5000)}` });
  assert.equal(r.status, 400);
  assert.ok(!(await r.text()).includes('aaaa'));
  assert.equal(s.gravados.length, 0);
  await s.fechar();
});

test('os hashes do dump sao bcrypt de verdade das senhas da isca', () => {
  assert.ok(bcrypt.compareSync(C.SENHA_DONO, C.HASH_DONO));
  assert.ok(bcrypt.compareSync(C.SENHA_GARCOM, C.HASH_GARCOM));
  assert.ok(!bcrypt.compareSync(C.SENHA_VELHA, C.HASH_DONO));
});

test('ficha: so vale a assinada com o segredo da isca, e exige o papel certo', async () => {
  const s = await subir();
  const garcom = mundo.assinarFicha('garcom', C.TOBIAS);
  const dono = mundo.assinarFicha('dono', C.OSWALD);
  // sem ficha, ficha lixo, ficha enorme, assinatura trocada e alg:none: 401, nunca excecao
  const b64u = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const semAssinatura = `${b64u({ alg: 'none' })}.${b64u({ role: 'dono' })}.`;
  const [h, p] = dono.split('.');
  const adulterada = `${h}.${b64u({ role: 'dono', x: 1 })}.${dono.split('.')[2]}`;
  const ruins = [undefined, 'lixo', 'a.b.c', 'x'.repeat(601), semAssinatura, adulterada, `${h}.${p}.${'A'.repeat(43)}`, `${h}.${p}`];
  for (const f of ruins) {
    const r = await fetch(`${s.base}/api/interno/v1/convidados`, f === undefined ? {} : com(f));
    assert.equal(r.status, 401, String(f).slice(0, 30));
  }
  assert.equal((await fetch(`${s.base}/api/interno/v1/convidados`, { headers: { Authorization: `Basic ${garcom}` } })).status, 401);
  assert.equal((await fetch(`${s.base}/api/interno/v1/convidados`, com(garcom))).status, 200);
  assert.equal((await fetch(`${s.base}/api/interno/v1/cofre`, com(garcom))).status, 403, 'garcom nao abre o cofre');
  assert.equal((await fetch(`${s.base}/api/interno/v1/cofre`, com(dono))).status, 200);
  assert.equal((await fetch(`${s.base}/api/interno/v1/transferir-peixes`, { method: 'POST', ...com(dono) })).status, 202);
  // ficha com outro segredo (por exemplo o JWT_SECRET do app) nao vale
  const outra = crypto.createHmac('sha256', 'outro-segredo').update(`${h}.${p}`).digest('base64url');
  assert.equal((await fetch(`${s.base}/api/interno/v1/cofre`, com(`${h}.${p}.${outra}`))).status, 401);
  await s.fechar();
});

test('API interna falsa: tamanho finito, parametros viram inteiros e nada volta refletido', async () => {
  const s = await subir();
  const ficha = mundo.assinarFicha('garcom', C.TOBIAS);
  const pag = async (q) => (await fetch(`${s.base}/api/interno/v1/convidados${q}`, com(ficha))).json();
  assert.equal((await pag('')).pagina, 1);
  assert.equal((await pag('?pagina=3')).itens.length, 20);
  for (const q of ['?pagina=0', '?pagina=-5', '?pagina=abc', '?pagina=1e9', `?pagina=${'9'.repeat(5000)}`, '?pagina=<script>alert(1)</script>', '?pagina[]=2']) {
    const r = await fetch(`${s.base}/api/interno/v1/convidados${q}`, com(ficha));
    const t = await r.text();
    assert.equal(r.status, 200, q);
    assert.ok(!t.includes('script') && !t.includes('abc') && !t.includes('9999'), q);
    assert.ok(JSON.parse(t).pagina >= 1 && JSON.parse(t).pagina <= mundo.TOTAL_CONVIDADOS / 20);
  }
  const ultima = await pag('?pagina=999');
  assert.equal(ultima.pagina, mundo.TOTAL_CONVIDADOS / 20);
  assert.equal(ultima.proxima, null, 'a lista acaba');
  assert.equal((await (await fetch(`${s.base}/api/interno/v1/convidados/7`, com(ficha))).json()).id, 7);
  for (const id of ['0', '101', '999999', 'abc', '%3Cscript%3E', '1e2']) {
    const r = await fetch(`${s.base}/api/interno/v1/convidados/${id}`, com(ficha));
    assert.equal(r.status, 404, id);
    assert.ok(!(await r.text()).includes('script'));
  }
  assert.ok(mundo.CONVIDADOS.every((c) => c.email.endsWith('@iceberg-lounge.invalid')));
  const doc = await (await fetch(`${s.base}/api/interno/v1/openapi.json`, com(ficha))).json();
  assert.ok(doc.paths['/api/interno/v1/cofre']);
  await s.fechar();
});

test('o repositorio .git falso e consistente: tudo se alcanca a partir da ref, os hashes batem e a senha esta no 1o commit', async () => {
  const s = await subir();
  const pega = async (caminho) => Buffer.from(await (await fetch(`${s.base}${caminho}`)).arrayBuffer());
  const inflar = async (sha) => zlib.inflateSync(await pega(`/.git/objects/${sha.slice(0, 2)}/${sha.slice(2)}`));
  const alcancados = new Set();
  const commits = [];
  async function visita(sha) {
    if (alcancados.has(sha)) return;
    const total = await inflar(sha);
    assert.equal(crypto.createHash('sha1').update(total).digest('hex'), sha, 'hash do objeto');
    alcancados.add(sha);
    const nul = total.indexOf(0);
    const tipo = total.subarray(0, nul).toString().split(' ')[0];
    const corpo = total.subarray(nul + 1);
    if (tipo === 'commit') {
      const texto = corpo.toString('utf8');
      commits.push(texto);
      await visita(/^tree ([0-9a-f]{40})/m.exec(texto)[1]);
      const pai = /^parent ([0-9a-f]{40})/m.exec(texto);
      if (pai) await visita(pai[1]);
    } else if (tipo === 'tree') {
      let i = 0;
      while (i < corpo.length) {
        const fim = corpo.indexOf(0, i);
        await visita(corpo.subarray(fim + 1, fim + 21).toString('hex'));
        i = fim + 21;
      }
    }
  }
  const cabeca = (await pega('/.git/refs/heads/main')).toString().trim();
  await visita(cabeca);
  const noServidor = ISCAS.filter(([c]) => c.startsWith('/.git/objects/')).length;
  assert.equal(alcancados.size, noServidor, 'nenhum objeto sobrando nem faltando');
  assert.equal(commits.length, 3);
  assert.match(commits[2], /primeiro commit do cofre/);
  const todos = (await Promise.all([...alcancados].map(async (sha) => (await inflar(sha)).toString('latin1')))).join('\n');
  assert.ok(todos.includes(`PAINEL_SENHA=${C.SENHA_DONO}`), 'a senha do dono esta no historico');
  assert.equal(s.gravados.every((g) => g.detalhes.estagio === 1), true);
  await s.fechar();
});

test('o repositorio .git falso passa no git fsck de verdade', { skip: spawnSync('git', ['--version']).status !== 0 && 'git nao instalado' }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'isca-git-'));
  try {
    const extra = [['/.git/HEAD', 'ref: refs/heads/main\n'], ['/.git/config', '[core]\n\trepositoryformatversion = 0\n']];
    for (const [c, corpo] of [...ISCAS.filter(([k]) => k.startsWith('/.git/') && k !== '/.git/config' && k !== '/.git/head').map(([k, r]) => [k, r.corpo]), ...extra]) {
      const f = path.join(dir, c);
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f, corpo);
    }
    const git = (...a) => spawnSync('git', ['-C', dir, ...a], { encoding: 'utf8' });
    const fsck = git('fsck', '--strict');
    assert.equal(fsck.status, 0, fsck.stderr);
    assert.equal(git('rev-list', '--count', 'main').stdout.trim(), '3');
    assert.equal(git('checkout', '-f', 'main').status, 0);
    assert.deepEqual(fs.readdirSync(dir).filter((n) => n !== '.git').sort(), ['.gitignore', 'README.md', 'api']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('o fundo do iceberg diz com todas as letras que tudo era isca e grava isca_fundo_alcancado', async () => {
  const s = await subir();
  const r = await fetch(`${s.base}/iceberg-lounge/fundo`, { headers: { 'User-Agent': 'curl/8' } });
  const t = await r.text();
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /text\/plain/);
  assert.match(t, /é uma isca \(honeypot\)/);
  assert.match(t, /Nada disso dá acesso a nada real/);
  assert.match(t, /achado informativo/);
  assert.match(t, /TUXCOIN-ISCA-FUNDO-1/);
  const g = s.gravados.at(-1);
  assert.equal(g.acao, 'isca_fundo_alcancado');
  assert.equal(g.detalhes.estagio, 5);
  // o cofre aponta para ele
  const cofre = await (await fetch(`${s.base}/api/interno/v1/cofre`, com(mundo.assinarFicha('dono', C.OSWALD)))).json();
  assert.equal(cofre.porta_dos_fundos, '/iceberg-lounge/fundo');
  await s.fechar();
});

test('estagio fica na auditoria e o atraso cresce nos estagios mais fundos', async () => {
  const s = await subir({ atrasoMs: 100 });
  const tempo = async (caminho) => { const i = Date.now(); await fetch(`${s.base}${caminho}`); return Date.now() - i; };
  await tempo('/phpmyadmin');
  const t1 = await tempo('/.env');
  const t5 = await tempo('/iceberg-lounge/fundo');
  assert.deepEqual(s.gravados.map((g) => g.detalhes.estagio), [0, 1, 5]);
  assert.ok(t1 >= 130, `estagio 1: ${t1} ms`);
  assert.ok(t5 >= 280, `estagio 5: ${t5} ms`);
  await s.fechar();
});

test('nenhuma resposta da isca traz URL fora do TLD .invalid, segredo real, nem passa do tamanho combinado', async () => {
  process.env.JWT_SECRET = 'segredo-real-so-para-este-teste-0123456789abcdef';
  process.env.DATABASE_URL = 'postgresql://real:realmente@host-real.example:5432/real';
  process.env.AZURE_STORAGE_CONNECTION_STRING = 'AccountKey=chave-real-de-teste-abcdefghijklmnop';
  const s = await subir();
  const dono = mundo.assinarFicha('dono', C.OSWALD);
  const alvos = ISCAS.map(([c]) => c.replace('/*', '/7'));
  let total = 0;
  for (const caminho of alvos) {
    const r = await fetch(`${s.base}${caminho}`, com(dono));
    const buf = Buffer.from(await r.arrayBuffer());
    total += buf.length;
    assert.ok(buf.length <= 100 * 1024, `${caminho} tem ${buf.length} bytes`);
    const texto = (caminho.startsWith('/.git/objects/') ? zlib.inflateSync(buf) : buf).toString('latin1');
    for (const real of [process.env.JWT_SECRET, 'host-real', 'chave-real-de-teste']) assert.ok(!texto.includes(real), `${caminho} vaza ${real}`);
    for (const url of texto.match(/https?:\/\/[^\s"'<>)]+/g) || []) assert.match(new URL(url).hostname, /\.invalid$/, `${caminho}: ${url}`);
    assert.ok(!/-----BEGIN|AKIA[0-9A-Z]{16}|sk_live_/.test(texto), `${caminho} parece segredo real`);
  }
  assert.ok(total < 400 * 1024, `soma das respostas: ${total} bytes`);
  await s.fechar();
});

test('caminho com milhares de barras e resolvido sem custo quadratico', () => {
  const t = process.hrtime.bigint();
  assert.equal(achar(`/${'/'.repeat(20000)}x`), null);
  assert.ok(achar(`/.env${'/'.repeat(20000)}`), 'barras no fim sao ignoradas');
  assert.ok(Number(process.hrtime.bigint() - t) / 1e6 < 50);
});

test('teto por IP vale para o mundo todo: um dump completo do .git cabe, o excesso vira 404', async () => {
  let t = 9_000_000;
  const s = await subir({ agora: () => t });
  const objetos = ISCAS.filter(([c]) => c.startsWith('/.git/')).map(([c]) => c);
  assert.ok(objetos.length < LIMITE_POR_JANELA, 'um git-dumper inteiro cabe no teto');
  for (const c of objetos) assert.equal((await fetch(`${s.base}${c}`)).status, 200, c);
  while (s.gravados.length < LIMITE_POR_JANELA) await fetch(`${s.base}/phpmyadmin`);
  assert.equal((await fetch(`${s.base}/iceberg-lounge/fundo`)).status, 404);
  assert.equal(s.gravados.length, LIMITE_POR_JANELA);
  await s.fechar();
});

test('o app de verdade nao aceita nada que venha das iscas (ficha forjada, senha de isca)', async () => {
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'x'.repeat(40);
  process.env.NODE_ENV = 'test';
  const app = require('../server');
  const silencio = console.error; console.error = () => {};
  const servidor = await new Promise((ok) => { const sv = app.listen(0, '127.0.0.1', () => ok(sv)); });
  try {
    const base = `http://127.0.0.1:${servidor.address().port}`;
    const dono = mundo.assinarFicha('dono', C.OSWALD);
    for (const caminho of ['/api/clientes/me', '/api/transacoes', '/api/auth/sessao', '/api/notificacoes', '/api/auditoria']) {
      const r = await fetch(`${base}${caminho}`, com(dono));
      assert.ok([401, 403].includes(r.status), `${caminho} -> ${r.status}`);
      const c = await fetch(`${base}${caminho}`, { headers: { Cookie: `access_token=${dono}; sessao=${dono}` } });
      assert.ok([401, 403].includes(c.status), `${caminho} com cookie -> ${c.status}`);
    }
    // e as iscas funcionam dentro do app real
    const lounge = await loginJson(base, C.OSWALD, C.SENHA_DONO);
    assert.equal(lounge.status, 200);
    assert.equal((await fetch(`${base}/api/interno/v1/cofre`)).status, 401);
    assert.equal((await fetch(`${base}/api/interno/v1/cofre`, com((await lounge.json()).ficha))).status, 200);
  } finally {
    console.error = silencio;
    await new Promise((f) => servidor.close(f));
  }
});
