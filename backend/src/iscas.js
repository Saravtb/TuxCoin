// Iscas (honeypots) do Pinguim: caminhos que ninguem legitimo usa, mas que
// scanners e quem faz teste sem conhecer o sistema (black box) procuram logo de
// cara: /.env, /.git/config, backup de banco, painel de admin, robots.txt.
//
// Regras que mantem isto seguro:
// - So conteudo FIXO e inventado. Nada vem de process.env, do banco ou da
//   requisicao, e nada da requisicao e devolvido de volta (sem reflexao).
// - Nunca le o corpo nem guarda o que foi digitado nos formularios falsos.
// - Cada acesso vira a auditoria `isca_acessada` (caminho, metodo e agente
//   curtos, ja pelo filtro da auditoria). E para isso que servem: quem toca
//   numa isca denuncia que esta sondando o sistema.
// - Limite por IP: passado do teto, a resposta e a de uma pagina inexistente e
//   nada mais e gravado, para ninguem encher o banco e o Blob de auditoria.
// - Atraso curto e limitado (nao trava o processo, so segura a resposta).
// - Fica antes das rotas reais e so responde caminhos que o app NAO usa.
const express = require('express');
const { registrarAuditoria } = require('./auditoria');

const LIMITE_POR_JANELA = 20;
const JANELA_MS = 10 * 60 * 1000;
const MAX_IPS = 5000;
const MAX_EM_ESPERA = 100;
const ATRASO_MS = 1200;

const ROBOTS = `# Iceberg Lounge: so entra quem tem convite.
User-agent: *
Disallow: /iceberg-lounge/
Disallow: /admin-oswald/
Disallow: /backup/
Disallow: /api/interno/
# Quack.
`;

const ENV_FALSO = `# Iceberg Lounge, cofre dos fundos (copia de seguranca)
NODE_ENV=production
JWT_SECRET=quack-quack-quack-isto-nao-e-um-segredo-oswald
DATABASE_URL=postgresql://oswald:guarda-chuva@iceberg-lounge.invalid:5432/cofre
AZURE_STORAGE_CONNECTION_STRING=DefaultEndpointsProtocol=https;AccountName=icebergloungefalso;AccountKey=bm8tcGVuZ3Vpbi1oZXJlLW1vdmUtYWxvbmc=;EndpointSuffix=core.windows.net
ADMIN_EMAIL=oswald.cobblepot@iceberg-lounge.invalid
ADMIN_SENHA=peixe-fresco-1234
`;

const GIT_CONFIG_FALSO = `[core]
\trepositoryformatversion = 0
\tfilemode = true
[remote "origin"]
\turl = https://iceberg-lounge.invalid/pinguim/cofre-dos-fundos.git
\tfetch = +refs/heads/*:refs/remotes/origin/*
[branch "main"]
\tremote = origin
\tmerge = refs/heads/main
`;

const SQL_FALSO = `-- Backup do Iceberg Lounge. Nao ha dinheiro de verdade aqui, so peixe.
-- Dump gerado por: oswald@iceberg-lounge.invalid
CREATE TABLE peixes (id serial PRIMARY KEY, especie text, quantidade int);
INSERT INTO peixes VALUES (1, 'sardinha', 40), (2, 'salmao', 12), (3, 'atum', 0);
-- Quem procura cofre acha geladeira.
`;

const HTML_LOUNGE = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Iceberg Lounge</title>
<style>body{font-family:system-ui,sans-serif;background:#0b1620;color:#dfe9f0;display:grid;place-items:center;min-height:100vh;margin:0}
main{max-width:26rem;padding:1.5rem;text-align:center}input,button{font:inherit;padding:.5rem;margin:.25rem;border-radius:.4rem;border:1px solid #456}
button{background:#e3a943;border-color:#e3a943;color:#111}</style></head><body><main>
<h1>Iceberg Lounge</h1><p>Fechado para quem não tem convite. Guarda-chuva na entrada, por favor.</p>
<form method="post" action="/iceberg-lounge/entrar"><input name="usuario" placeholder="Convite"><br>
<input name="senha" type="password" placeholder="Senha do cofre"><br><button>Entrar</button></form>
</main></body></html>`;

const JSON_INTERNO = { erro: 'Acesso restrito ao Iceberg Lounge.', dica: 'Quack. Tente um peixe maior.', codigo: 'PINGUIM_NAO_RECEBE_VISITA' };

// Caminho (minusculo, sem barra no fim) -> resposta. Prefixo termina em "/*".
const ISCAS = [
  ['/iceberg-lounge', { tipo: 'text/html; charset=utf-8', corpo: HTML_LOUNGE }],
  ['/iceberg-lounge/entrar', { status: 401, tipo: 'application/json', corpo: JSON.stringify({ erro: 'Convite recusado. O Pinguim foi avisado.' }) }],
  ['/admin-oswald', { tipo: 'text/html; charset=utf-8', corpo: HTML_LOUNGE }],
  ['/.env', { tipo: 'text/plain; charset=utf-8', corpo: ENV_FALSO }],
  ['/.git/config', { tipo: 'text/plain; charset=utf-8', corpo: GIT_CONFIG_FALSO }],
  ['/.git/head', { tipo: 'text/plain; charset=utf-8', corpo: 'ref: refs/heads/main\n' }],
  ['/backup', { tipo: 'text/plain; charset=utf-8', corpo: 'pinguim.sql\n' }],
  ['/backup/pinguim.sql', { tipo: 'text/plain; charset=utf-8', corpo: SQL_FALSO }],
  ['/phpmyadmin', { status: 403, tipo: 'text/plain; charset=utf-8', corpo: 'Aqui so tem gelo.\n' }],
  ['/wp-login.php', { status: 403, tipo: 'text/plain; charset=utf-8', corpo: 'Aqui so tem gelo.\n' }],
  ['/server-status', { status: 403, tipo: 'text/plain; charset=utf-8', corpo: 'Aqui so tem gelo.\n' }],
  ['/actuator/env', { status: 403, tipo: 'application/json', corpo: JSON.stringify(JSON_INTERNO) }],
  ['/api/admin', { status: 403, tipo: 'application/json', corpo: JSON.stringify(JSON_INTERNO) }],
  ['/api/interno/*', { status: 403, tipo: 'application/json', corpo: JSON.stringify(JSON_INTERNO) }],
  ['/api/v1/oswald/contas', { status: 403, tipo: 'application/json', corpo: JSON.stringify(JSON_INTERNO) }],
];
const EXATAS = new Map(ISCAS.filter(([c]) => !c.endsWith('/*')));
const PREFIXOS = ISCAS.filter(([c]) => c.endsWith('/*')).map(([c, r]) => [c.slice(0, -1), r]);

function achar(caminho) {
  const c = caminho.toLowerCase().replace(/\/+$/, '') || '/';
  if (EXATAS.has(c)) return EXATAS.get(c);
  for (const [prefixo, resp] of PREFIXOS) if (c.startsWith(prefixo)) return resp;
  return null;
}

function criarIscas({ registrar = registrarAuditoria, atrasoMs = ATRASO_MS, agora = Date.now } = {}) {
  const router = express.Router();
  const porIp = new Map();
  let emEspera = 0;

  // true se este IP ainda esta dentro do teto da janela.
  function dentroDoTeto(ip) {
    const t = agora();
    if (porIp.size >= MAX_IPS) porIp.clear();
    const e = porIp.get(ip);
    if (!e || t - e.inicio > JANELA_MS) { porIp.set(ip, { inicio: t, n: 1 }); return true; }
    e.n += 1;
    return e.n <= LIMITE_POR_JANELA;
  }

  router.get('/robots.txt', (_req, res) => res.type('text/plain').send(ROBOTS));

  router.all(/.*/, (req, res, next) => {
    if (!['GET', 'HEAD', 'POST'].includes(req.method)) return next();
    const isca = achar(req.path);
    if (!isca) return next();

    if (!dentroDoTeto(req.ip)) return res.status(404).type('text/plain').send('Not Found');

    registrar({
      clienteId: null,
      acao: 'isca_acessada',
      detalhes: { caminho: String(req.path).slice(0, 80), metodo: req.method, agente: String(req.get('User-Agent') || '').slice(0, 100) },
      ip: req.ip,
    }).catch(() => {});

    const responder = () => {
      res.status(isca.status || 200).type(isca.tipo).send(req.method === 'HEAD' ? undefined : isca.corpo);
    };
    // Segura a resposta um instante (tarpit leve). Passado o limite de
    // respostas em espera, responde na hora para nao acumular timers.
    if (emEspera >= MAX_EM_ESPERA || atrasoMs <= 0) return responder();
    emEspera += 1;
    setTimeout(() => { emEspera -= 1; responder(); }, atrasoMs).unref();
    return undefined;
  });

  return router;
}

module.exports = { criarIscas, achar, ISCAS, LIMITE_POR_JANELA };
