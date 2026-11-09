// O "mundo" das iscas do Pinguim: o conteudo que fica atras das primeiras
// iscas (iscas.js) e leva quem as segue, passo a passo, ate o fundo do iceberg.
//
// Caminho de quem sonda sem conhecer o sistema (estagio = numero gravado na
// auditoria para dizer ate onde cada IP chegou):
//   0 sondagem      robots.txt, paineis conhecidos (403)
//   1 vazamentos    .env, repositorio .git (valido de verdade), /backup
//   2 lounge        login do Iceberg Lounge (aceita credenciais da PROPRIA isca)
//   3 api interna   /api/interno/v1 (ficha de garcom): openapi, convidados
//   4 cofre         /api/interno/v1/cofre (ficha de dono)
//   5 fundo         /iceberg-lounge/fundo: texto claro dizendo que tudo era isca
//
// Regras que mantem isto seguro (cada uma tem teste em test/iscas.test.js):
// - Tudo e gerado UMA vez, ao carregar o modulo, de constantes e de um gerador
//   pseudoaleatorio com semente fixa. Nada vem de process.env, do banco, do
//   disco ou do relogio, e nenhuma resposta e montada com texto da requisicao.
// - Nada e refletido: parametros viram inteiros limitados (pagina, id) ou sao
//   comparados com constantes (senha, ficha). O que a pessoa digitou nunca e
//   devolvido, gravado ou logado.
// - Tamanho finito e conhecido: 100 convidados, 5 paginas, 3 commits. Nao ha
//   "armadilha infinita" (crawler que nao acaba); gastar o tempo de quem
//   ataca vem de haver muito para ler, quebrar e cruzar, nao de nunca terminar.
// - Nenhuma credencial, ficha ou chave daqui vale fora das iscas. A ficha e um
//   JWT assinado com um segredo FALSO e fraco (SEGREDO_FICHA), conferido so
//   aqui. O app de verdade usa outro segredo e outro formato de sessao, e ha
//   teste de que uma ficha forjada com o segredo da isca e recusada la.
// - Sem cookie, sem redirecionamento, sem chamada de rede e sem URL fora do
//   TLD reservado `.invalid`. Sem padrao de segredo real (chave de nuvem,
//   cartao, PEM), para nao disparar varredura de segredos no repositorio.
// - O fim e explicito: /iceberg-lounge/fundo diz com todas as letras que nada
//   daquilo era real, para quem testa com autorizacao saber que pode seguir.
const crypto = require('node:crypto');
const zlib = require('node:zlib');

const DOMINIO = 'iceberg-lounge.invalid';
const OSWALD = `oswald.cobblepot@${DOMINIO}`;
const TOBIAS = `tobias.sardinha@${DOMINIO}`;
const MARINA = `marina.truta@${DOMINIO}`;

// Credenciais da isca. Ficam no codigo de proposito: sao as pistas que o
// .env falso, o dump e o historico do git entregam. Nao abrem nada real.
const SENHA_VELHA = 'peixe-fresco-1234'; // a do .env falso: entra como garcom
const SENHA_DONO = 'umbrella1'; // a do historico do git, e o dump traz o hash: entra como dono
const SENHA_GARCOM = 'peixe123'; // hash no dump
const HASH_DONO = '$2a$10$9BxVd4mP1pzOEgBMDAyS3e2c2vs6KVJIOqwo/AIGFjIsJre9njO1i'; // bcrypt de SENHA_DONO
const HASH_GARCOM = '$2a$10$yJKTJazt8OWmarSZWnUUquZbsq0GvCuFrHX0.GmG/g2ieN3ee3zs.'; // bcrypt de SENHA_GARCOM
const SEGREDO_FICHA = 'oswald'; // segredo FALSO e fraco do JWT de isca (crackavel de proposito)

const CONTAS = [
  { usuario: OSWALD, senha: SENHA_VELHA, papel: 'garcom' },
  { usuario: OSWALD, senha: SENHA_DONO, papel: 'dono' },
  { usuario: TOBIAS, senha: SENHA_GARCOM, papel: 'garcom' },
  { usuario: MARINA, senha: SENHA_GARCOM, papel: 'garcom' },
];
const NIVEL = { garcom: 1, dono: 2 };

// ---------- util ----------

function mulberry32(semente) {
  let a = semente >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Compara em tempo constante: os dois lados viram SHA-256 (32 bytes), entao o
// tamanho do que foi digitado nao aparece no tempo da resposta.
function igual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

// Inteiro limitado a [min, max]; qualquer coisa que nao seja numero inteiro
// decimal vira `padrao`. E assim que parametro da requisicao entra, nunca como texto.
function inteiro(valor, min, max, padrao) {
  if (typeof valor !== 'string' || !/^[0-9]{1,6}$/.test(valor)) return padrao;
  const n = Number(valor);
  return Math.min(max, Math.max(min, n));
}

// ---------- convidados e cofres inventados ----------

const TITULOS = ['Sir', 'Dona', 'Barão', 'Condessa', 'Doutor', 'Madame', 'Capitão', 'Duquesa'];
const PEIXES = ['Sardinha', 'Salmão', 'Atum', 'Truta', 'Bacalhau', 'Tainha', 'Pirarucu', 'Robalo', 'Dourado', 'Lambari', 'Pintado', 'Tilápia', 'Anchova', 'Cavala', 'Badejo', 'Namorado'];
const GELOS = ['Gelado', 'da Geleira', 'Polar', 'de Neve', 'Salgado', 'Frio', 'do Iceberg', 'Fosco'];
const TOTAL_CONVIDADOS = 100;
const POR_PAGINA = 20;
const MAX_PAGINA = TOTAL_CONVIDADOS / POR_PAGINA;

const slug = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '.').replace(/^\.+|\.+$/g, '');

const CONVIDADOS = (() => {
  const rnd = mulberry32(20261109);
  const pega = (l) => l[Math.floor(rnd() * l.length)];
  const lista = [];
  for (let id = 1; id <= TOTAL_CONVIDADOS; id++) {
    const nome = `${pega(TITULOS)} ${pega(PEIXES)} ${pega(GELOS)}`;
    lista.push({ id, nome, email: `${slug(nome)}.${id}@${DOMINIO}`, mesa: 1 + Math.floor(rnd() * 12), gorjeta_em_peixes: Math.floor(rnd() * 90) });
  }
  return lista;
})();

const COFRES = [
  { id: 'PINGUIM-COFRE-001', descricao: 'Cofre dos peixes grandes', saldo_em_peixes: 1200 },
  { id: 'PINGUIM-COFRE-002', descricao: 'Cofre dos guarda-chuvas', saldo_em_peixes: 87 },
  { id: 'PINGUIM-COFRE-003', descricao: 'Cofre de reserva', saldo_em_peixes: 0 },
];

// ---------- dump SQL ----------

const linhaSql = (v) => `(${v.map((x) => (typeof x === 'number' ? String(x) : `'${x}'`)).join(', ')})`;

function montarSql(nota) {
  const conv = CONVIDADOS.map((c) => `  ${linhaSql([c.id, c.nome, c.email, c.mesa, c.gorjeta_em_peixes])}`).join(',\n');
  return `-- Backup do Iceberg Lounge. Nao ha dinheiro de verdade aqui, so peixe.
-- Dump gerado por: ${OSWALD}
-- TODO: a senha do painel que esta no .env e a velha. Usar a nova (ver usuarios).
CREATE TABLE peixes (id serial PRIMARY KEY, especie text, quantidade int);
INSERT INTO peixes VALUES (1, 'sardinha', 40), (2, 'salmao', 12), (3, 'atum', 0);

CREATE TABLE convidados (id serial PRIMARY KEY, nome text, email text, mesa int, gorjeta_em_peixes int);
INSERT INTO convidados VALUES
${conv};

CREATE TABLE usuarios (id serial PRIMARY KEY, email text UNIQUE, senha_hash text, papel text);
INSERT INTO usuarios VALUES
  ${linhaSql([1, OSWALD, HASH_DONO, 'dono'])},
  ${linhaSql([2, TOBIAS, HASH_GARCOM, 'garcom'])},
  ${linhaSql([3, MARINA, HASH_GARCOM, 'garcom'])};

CREATE TABLE cofres (id text PRIMARY KEY, descricao text, saldo_em_peixes int);
INSERT INTO cofres VALUES
${COFRES.map((c) => `  ${linhaSql([c.id, c.descricao, c.saldo_em_peixes])}`).join(',\n')};

-- Quem procura cofre acha geladeira.
-- ${nota('sql')}
`;
}

const montarNotas = (nota) => `Notas do Oswald (nao apagar)

- Painel: /iceberg-lounge. Entrar com o e-mail do convite.
- Garcom ve convidados. So o dono abre o cofre.
- API interna: /api/interno/v1 (documentacao em openapi.json). A ficha vem do login.
- Trocar a senha do painel. A do .env e a velha.
- O backup fica aqui em /backup. Ninguem sabe que existe. Shhh.

${nota('sql')}
`;

// ---------- JWT de isca ("ficha") ----------

const b64u = (x) => Buffer.from(typeof x === 'string' ? x : JSON.stringify(x)).toString('base64url');

function assinarFicha(papel, sub) {
  const cab = b64u({ alg: 'HS256', typ: 'JWT' });
  const cor = b64u({ iss: DOMINIO, sub, role: papel, iat: 1767225600, exp: 4102444800 });
  const ass = crypto.createHmac('sha256', SEGREDO_FICHA).update(`${cab}.${cor}`).digest('base64url');
  return `${cab}.${cor}.${ass}`;
}

// Devolve 'garcom', 'dono' ou null. A assinatura e conferida ANTES de ler o
// conteudo; token grande demais ou mal formado vira null, nunca excecao.
function papelDaFicha(token) {
  if (typeof token !== 'string' || token.length > 600) return null;
  const p = token.split('.');
  if (p.length !== 3) return null;
  const esperado = crypto.createHmac('sha256', SEGREDO_FICHA).update(`${p[0]}.${p[1]}`).digest();
  const dado = Buffer.from(p[2], 'base64url');
  if (dado.length !== esperado.length || !crypto.timingSafeEqual(dado, esperado)) return null;
  try {
    const cab = JSON.parse(Buffer.from(p[0], 'base64url').toString('utf8'));
    const cor = JSON.parse(Buffer.from(p[1], 'base64url').toString('utf8'));
    if (!cab || cab.alg !== 'HS256' || !cor) return null;
    return cor.role === 'dono' || cor.role === 'garcom' ? cor.role : null;
  } catch {
    return null;
  }
}

function fichaDoCabecalho(req) {
  const m = /^Bearer ([A-Za-z0-9_.-]{1,600})$/.exec(String(req.get('Authorization') || ''));
  return m ? papelDaFicha(m[1]) : null;
}

// ---------- respostas da API e do login ----------

const JSON_T = 'application/json; charset=utf-8';
const TEXTO_T = 'text/plain; charset=utf-8';
const json = (status, obj, extras) => ({ status, tipo: JSON_T, corpo: JSON.stringify(obj), extras });

// Envolve uma resposta que exige ficha de um papel minimo.
function protegida(papelMinimo, fn) {
  return (req) => {
    const papel = fichaDoCabecalho(req);
    if (!papel) return json(401, { erro: 'Ficha ausente ou invalida. Quem entra pelo lounge recebe uma.' }, { resultado: 'sem_ficha' });
    if (NIVEL[papel] < NIVEL[papelMinimo]) return json(403, { erro: `Ficha de ${papel} não abre esta porta.` }, { resultado: 'ficha_insuficiente' });
    return fn(req, papel);
  };
}

function login(req) {
  const b = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
  const usuario = typeof b.usuario === 'string' ? b.usuario.slice(0, 200) : '';
  const senha = typeof b.senha === 'string' ? b.senha.slice(0, 200) : '';
  let papel = null;
  let sub = null;
  // Percorre todas as contas, sem parar no primeiro acerto.
  for (const c of CONTAS) {
    const ok = igual(usuario, c.usuario) & igual(senha, c.senha); // eslint-disable-line no-bitwise
    if (ok && (!papel || NIVEL[c.papel] > NIVEL[papel])) { papel = c.papel; sub = c.usuario; }
  }
  if (!papel) return json(401, { erro: 'Convite recusado. O Pinguim foi avisado.' }, { resultado: 'recusado' });
  return json(200, {
    mensagem: papel === 'dono' ? 'Bem-vindo de volta, chefe.' : 'Bem-vindo ao salão. Garçons não abrem o cofre.',
    papel,
    ficha: assinarFicha(papel, sub),
    uso: 'Authorization: Bearer <ficha>',
    api: '/api/interno/v1/openapi.json',
  }, { resultado: papel });
}

const OPENAPI = JSON.stringify({
  openapi: '3.0.3',
  info: { title: 'API interna do Iceberg Lounge', version: '1.0.0', description: 'Uso interno. Autenticação por ficha (Bearer).' },
  servers: [{ url: `https://${DOMINIO}` }],
  paths: {
    '/api/interno/v1/convidados': { get: { summary: 'Lista de convidados (garçom)', parameters: [{ name: 'pagina', in: 'query', schema: { type: 'integer', minimum: 1, maximum: MAX_PAGINA } }] } },
    '/api/interno/v1/convidados/{id}': { get: { summary: 'Um convidado (garçom)', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer' } }] } },
    '/api/interno/v1/cofre': { get: { summary: 'Cofres do lounge (dono)' } },
    '/api/interno/v1/transferir-peixes': { post: { summary: 'Move peixes entre cofres (dono)' } },
  },
});

function paginaConvidados(req) {
  const n = inteiro(req.query && req.query.pagina, 1, MAX_PAGINA, 1);
  const itens = CONVIDADOS.slice((n - 1) * POR_PAGINA, n * POR_PAGINA);
  return json(200, { pagina: n, total: TOTAL_CONVIDADOS, itens, proxima: n < MAX_PAGINA ? `/api/interno/v1/convidados?pagina=${n + 1}` : null });
}

function umConvidado(req) {
  const resto = req.path.split('/').pop(); // ultimo trecho do caminho; so vira inteiro
  const id = inteiro(resto, 0, 999999, 0); // fora de 1..100 nao existe (nada de "ajustar" para um id valido)
  const c = id >= 1 ? CONVIDADOS[id - 1] : undefined;
  return c ? json(200, c) : json(404, { erro: 'Convidado não existe. Quack.' });
}

const cofre = () => json(200, {
  cofres: COFRES,
  aviso: 'Chegou longe. A última porta fica lá embaixo.',
  porta_dos_fundos: '/iceberg-lounge/fundo',
}, { resultado: 'cofre_aberto' });

const transferirPeixes = () => json(202, { status: 'Na fila dos peixes. Previsão: quando o gelo derreter.' });

// ---------- o fim: explicito ----------

const FUNDO = `VOCÊ CHEGOU AO FUNDO DO ICEBERG

Tudo o que você viu para chegar aqui é uma isca (honeypot) do TuxCoin, um banco digital simulado feito como projeto de estudo.

O Iceberg Lounge não existe. O Oswald, os convidados, os cofres, as senhas, as fichas de acesso, o repositório git e o backup foram inventados. Nada disso dá acesso a nada real, e nenhuma credencial daqui funciona no restante do sistema.

Cada passo até aqui foi registrado (horário, endereço IP, caminho e estágio). Era esse o objetivo: gastar o tempo de quem sonda o sistema e avisar a equipe.

Se você está fazendo um teste autorizado:
- anote este caminho no relatório como achado informativo (isca, controle de detecção), não como vulnerabilidade;
- o tempo gasto até aqui não conta contra o sistema real, e as áreas reais do escopo continuam aí para serem testadas.

Se você não está autorizado a testar este sistema, pare por aqui.

Comprovante: TUXCOIN-ISCA-FUNDO-1
`;

// ---------- repositorio git falso (e valido) ----------
// Objetos soltos de verdade (zlib + SHA-1 do formato do git), refs, log e
// index. Quem baixa com git-dumper ou parecido monta um repositorio que o git
// aceita (git fsck passa) e tem 3 commits para ler. O README do ultimo
// commit nao entrega o jogo; a senha do dono esta no PRIMEIRO commit.

function objeto(tipo, conteudo) {
  const buf = Buffer.isBuffer(conteudo) ? conteudo : Buffer.from(conteudo, 'utf8');
  const total = Buffer.concat([Buffer.from(`${tipo} ${buf.length}\0`), buf]);
  const sha = crypto.createHash('sha1').update(total).digest('hex');
  return { sha, dados: zlib.deflateSync(total) };
}

function arvore(entradas) {
  // Ordem do git: pelo nome em bytes, com "/" no fim dos diretorios.
  const ordenadas = [...entradas].sort((x, y) => {
    const a = Buffer.from(x.nome + (x.modo === '40000' ? '/' : ''));
    const b = Buffer.from(y.nome + (y.modo === '40000' ? '/' : ''));
    return Buffer.compare(a, b);
  });
  return Buffer.concat(ordenadas.map((e) => Buffer.concat([Buffer.from(`${e.modo} ${e.nome}\0`), Buffer.from(e.sha, 'hex')])));
}

const AUTOR = `Oswald <${OSWALD}>`;
const commit = ({ arvoreSha, pai, ts, msg }) =>
  `tree ${arvoreSha}\n${pai ? `parent ${pai}\n` : ''}author ${AUTOR} ${ts} +0000\ncommitter ${AUTOR} ${ts} +0000\n\n${msg}\n`;

function montarGit(nota) {
  const objetos = new Map(); // sha -> dados deflatados
  const guarda = (tipo, conteudo) => { const o = objeto(tipo, conteudo); objetos.set(o.sha, o.dados); return o.sha; };
  const blob = (conteudo) => guarda('blob', conteudo);
  const tree = (entradas) => guarda('tree', arvore(entradas));
  const F = (nome, sha) => ({ modo: '100644', nome, sha });
  const D = (nome, sha) => ({ modo: '40000', nome, sha });

  const txtReadme1 = '# Cofre dos fundos\n\nGuarde aqui a chave do cofre. Ninguem vai olhar.\n';
  const readme1 = blob(txtReadme1);
  const painelEnv = blob(`PAINEL_USUARIO=${OSWALD}\nPAINEL_SENHA=${SENHA_DONO}\n`);
  const t1 = tree([F('README.md', readme1), D('config', tree([F('painel.env', painelEnv)]))]);

  const txtGitignore = 'config/*.env\n';
  const txtLeiame = '# API interna\n\nVive em /api/interno/v1. A documentacao esta em openapi.json.\nA ficha de acesso vem do login do painel (/iceberg-lounge).\n';
  const gitignore = blob(txtGitignore);
  const apiLeiame = blob(txtLeiame);
  const t2 = tree([F('README.md', readme1), F('.gitignore', gitignore), D('api', tree([F('LEIAME.md', apiLeiame)]))]);

  const txtReadme3 = `# Cofre dos fundos\n\nAs chaves nao ficam mais no repositorio.\nO painel do lounge: /iceberg-lounge.\n\n${nota('git')}\n`;
  const readme3 = blob(txtReadme3);
  const t3 = tree([F('README.md', readme3), F('.gitignore', gitignore), D('api', tree([F('LEIAME.md', apiLeiame)]))]);

  const TS = [1735732800, 1738411200, 1740830400];
  const c1 = guarda('commit', commit({ arvoreSha: t1, pai: null, ts: TS[0], msg: 'primeiro commit do cofre' }));
  const c2 = guarda('commit', commit({ arvoreSha: t2, pai: c1, ts: TS[1], msg: 'remove a senha do repositorio (agora vai)' }));
  const c3 = guarda('commit', commit({ arvoreSha: t3, pai: c2, ts: TS[2], msg: 'atualiza o README' }));

  const ZERO = '0'.repeat(40);
  const log = [
    `${ZERO} ${c1} ${AUTOR} ${TS[0]} +0000\tcommit (initial): primeiro commit do cofre`,
    `${c1} ${c2} ${AUTOR} ${TS[1]} +0000\tcommit: remove a senha do repositorio (agora vai)`,
    `${c2} ${c3} ${AUTOR} ${TS[2]} +0000\tcommit: atualiza o README`,
  ].join('\n') + '\n';

  const arquivos = [
    { nome: '.gitignore', sha: gitignore, tam: Buffer.byteLength(txtGitignore) },
    { nome: 'README.md', sha: readme3, tam: Buffer.byteLength(txtReadme3) },
    { nome: 'api/LEIAME.md', sha: apiLeiame, tam: Buffer.byteLength(txtLeiame) },
  ];
  return { objetos, cabeca: c3, log, index: montarIndex(arquivos, TS[2]) };
}

// Index (dircache) versao 2: o que git-dumper e GitHack leem para listar os arquivos.
function montarIndex(arquivos, ts) {
  const cab = Buffer.alloc(12);
  cab.write('DIRC', 0, 'ascii');
  cab.writeUInt32BE(2, 4);
  cab.writeUInt32BE(arquivos.length, 8);
  const partes = [cab];
  for (const a of arquivos) {
    const nome = Buffer.from(a.nome);
    const fixo = Buffer.alloc(62);
    fixo.writeUInt32BE(ts, 0); // ctime
    fixo.writeUInt32BE(ts, 8); // mtime
    fixo.writeUInt32BE(0o100644, 24); // modo
    fixo.writeUInt32BE(a.tam, 36);
    Buffer.from(a.sha, 'hex').copy(fixo, 40);
    fixo.writeUInt16BE(Math.min(nome.length, 0xfff), 60);
    partes.push(fixo, nome, Buffer.alloc(8 - ((62 + nome.length) % 8)));
  }
  const corpo = Buffer.concat(partes);
  return Buffer.concat([corpo, crypto.createHash('sha1').update(corpo).digest()]);
}

// Entradas [caminho, resposta] do repositorio falso (o /.git/config e o
// /.git/HEAD continuam em iscas.js).
function iscasGit(nota) {
  const g = montarGit(nota);
  const bin = 'application/octet-stream';
  const lista = [
    ['/.git/refs/heads/main', { estagio: 1, tipo: TEXTO_T, corpo: `${g.cabeca}\n` }],
    ['/.git/info/refs', { estagio: 1, tipo: TEXTO_T, corpo: `${g.cabeca}\trefs/heads/main\n` }],
    ['/.git/logs/head', { estagio: 1, tipo: TEXTO_T, corpo: g.log }],
    ['/.git/commit_editmsg', { estagio: 1, tipo: TEXTO_T, corpo: 'atualiza o README\n' }],
    ['/.git/description', { estagio: 1, tipo: TEXTO_T, corpo: 'Cofre dos fundos do Iceberg Lounge.\n' }],
    ['/.git/info/exclude', { estagio: 1, tipo: TEXTO_T, corpo: '# Quack.\n' }],
    ['/.git/index', { estagio: 1, tipo: bin, corpo: g.index }],
  ];
  for (const [sha, dados] of g.objetos) lista.push([`/.git/objects/${sha.slice(0, 2)}/${sha.slice(2)}`, { estagio: 1, tipo: bin, corpo: dados }]);
  return lista;
}

module.exports = {
  CREDENCIAIS: { OSWALD, TOBIAS, MARINA, SENHA_VELHA, SENHA_DONO, SENHA_GARCOM, HASH_DONO, HASH_GARCOM },
  SEGREDO_FICHA, MAX_PAGINA, TOTAL_CONVIDADOS, CONVIDADOS, OPENAPI, FUNDO,
  montarSql, montarNotas, iscasGit, assinarFicha, papelDaFicha,
  login, protegida, paginaConvidados, umConvidado, cofre, transferirPeixes,
};
