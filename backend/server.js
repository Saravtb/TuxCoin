require('dotenv').config();
const fs = require('fs');
const path = require('path');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');

const authRoutes = require('./src/routes/auth');
const mfaRoutes = require('./src/routes/mfa');
const cadastroRoutes = require('./src/routes/cadastro');
const recuperarSenhaRoutes = require('./src/routes/recuperarSenha');
const trocaEmailRoutes = require('./src/routes/trocaEmail');
const dadosContaRoutes = require('./src/routes/dadosConta');
const pixRoutes = require('./src/routes/pix');
const encerrarContaRoutes = require('./src/routes/encerrarConta');
const clienteRoutes = require('./src/routes/clientes');
const transacaoRoutes = require('./src/routes/transacoes');
const mediaRoutes = require('./src/routes/media');
const notificacaoRoutes = require('./src/routes/notificacoes');
const auditoriaRoutes = require('./src/routes/auditoria');
const cepRoutes = require('./src/routes/cep');
const healthRoutes = require('./src/routes/health');
const blob = require('./src/blob');

const app = express();
// O App Service (e o proxy do next dev) ficam na frente do Express. Sem
// isso req.ip seria sempre o IP do proxy: o rate limit por IP trataria todo
// mundo como um cliente so e a auditoria gravaria o IP errado.
app.set('trust proxy', 1);
// Tira a porta do IP ("ip:porta" no App Service) antes de tudo que usa req.ip.
app.use(require('./src/ip').normalizarIp);

// Cabecalhos de seguranca (WB-21). A politica de conteudo (CSP) libera
// 'unsafe-inline' em script e style porque o export estatico do Next injeta
// scripts e estilos inline; fora isso tudo fica restrito a mesma origem.
// frame-ancestors 'none' impede o site de ser embutido em iframe.
const helmetComCsp = helmet({
  contentSecurityPolicy: {
    useDefaults: false,
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "'unsafe-inline'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", 'data:', 'blob:'],
      fontSrc: ["'self'", 'data:'],
      connectSrc: ["'self'"],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      formAction: ["'self'"],
      frameAncestors: ["'none'"],
    },
  },
});
// A rota de midia devolve PDF e imagem, nao HTML. Uma CSP aqui nao protege
// nada e pode atrapalhar o visualizador de PDF do navegador, entao so ela
// fica sem CSP (os demais cabecalhos continuam).
const helmetSemCsp = helmet({ contentSecurityPolicy: false });
app.use((req, res, next) =>
  req.path.startsWith('/api/media/') ? helmetSemCsp(req, res, next) : helmetComCsp(req, res, next)
);

// CORS (WB-26). Em producao o front e a API sao da mesma origem, entao nao
// precisa de CORS nenhum. A lista so existe para o desenvolvimento local
// (front em localhost:3000) e pode ser ampliada pela Application Setting
// CORS_ORIGINS, separada por virgula, se algum dia houver outra origem.
const origensCors = (process.env.CORS_ORIGINS || 'http://localhost:3000')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);
app.use(cors({ origin: origensCors }));
app.use(express.json());

// Iscas do Pinguim (backend/src/iscas.js): caminhos falsos que so quem esta
// sondando o sistema visita. Ficam antes das rotas reais e so respondem
// caminhos que o app nao usa.
app.use(require('./src/iscas').criarIscas());

// Defesa em profundidade contra CSRF: requisicoes que alteram dados vindas de
// um navegador trazem o cabecalho Origin, e ele precisa ser o proprio site
// (ou uma origem liberada em CORS_ORIGINS). Chamadas sem Origin (curl,
// testes) passam por aqui, mas continuam exigindo o token X-CSRF-Token.
app.use('/api', (req, res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const origem = req.get('Origin');
  if (!origem) return next();
  let host;
  try { host = new URL(origem).host; } catch { host = null; }
  if (host && (host === req.get('Host') || origensCors.includes(origem))) return next();
  return res.status(403).json({ erro: 'Origem nao permitida.', codigo: 'ORIGEM' });
});

app.use('/api/auth/mfa', mfaRoutes);
app.use('/api/auth', authRoutes);
app.use('/api/cadastro', cadastroRoutes);
app.use('/api/recuperar-senha', recuperarSenhaRoutes);
app.use('/api/conta/email', trocaEmailRoutes);
app.use('/api/conta/dados', dadosContaRoutes);
app.use('/api/pix', pixRoutes);
app.use('/api/conta/encerrar', encerrarContaRoutes);
app.use('/api/clientes', clienteRoutes);
app.use('/api/transacoes', transacaoRoutes);
app.use('/api/media', mediaRoutes);
app.use('/api/notificacoes', notificacaoRoutes);
app.use('/api/auditoria', auditoriaRoutes);
app.use('/api/cep', cepRoutes);

app.use('/api/health', healthRoutes);

// Front (export estatico do Next) copiado para public/ na hora de montar o
// zip de deploy. Em dev essa pasta nao existe e o front roda pelo next dev.
const PUBLIC_DIR = path.join(__dirname, 'public');
if (fs.existsSync(PUBLIC_DIR)) {
  // O export gera /dashboard.html E uma pasta /dashboard (payloads do
  // Next), entao o "extensions" do express.static nao resolve a rota sem
  // extensao - a pasta ganha. Tenta o .html antes.
  app.get(/^\/[^.]+$/, (req, res, next) => {
    if (req.path.startsWith('/api/')) return next();
    res.sendFile(`${req.path}.html`, { root: PUBLIC_DIR }, (err) => (err ? next() : undefined));
  });
  app.use(express.static(PUBLIC_DIR, { redirect: false }));
  app.use((req, res, next) => {
    if (req.path.startsWith('/api/')) return next();
    res.status(404).sendFile(path.join(PUBLIC_DIR, '404.html'));
  });
}

app.use((err, _req, res, _next) => {
  console.error(err);
  res.status(err.status || 500).json({ erro: 'Erro interno do servidor.' });
});

const PORT = process.env.PORT || 3001;

// O app e exportado para os testes subirem numa porta propria; so inicia
// sozinho quando executado direto (npm start).
if (require.main === module) {
  // Base de localizacao por IP: carrega em segundo plano; sem ela, sem sinal de viagem.
  require('./src/geo/base').iniciar()
    .then((e) => console.log(`Base de geolocalizacao: ${e.carregada ? 'carregada' : `nao carregada (${e.motivo})`}`))
    .catch((err) => console.error('Falha ao iniciar a base de geolocalizacao:', err.message));
  blob
    .garantirContainers()
    .catch((err) => console.error('Nao foi possivel garantir os containers do Blob Storage:', err.message))
    .finally(() => {
      app.listen(PORT, () => {
        console.log(`TuxCoin API rodando na porta ${PORT}`);
      });
    });
}

module.exports = app;
