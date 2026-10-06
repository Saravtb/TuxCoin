require('dotenv').config();
const fs = require('fs');
const path = require('path');
const express = require('express');
const cors = require('cors');

const authRoutes = require('./src/routes/auth');
const clienteRoutes = require('./src/routes/clientes');
const transacaoRoutes = require('./src/routes/transacoes');
const mediaRoutes = require('./src/routes/media');
const healthRoutes = require('./src/routes/health');
const blob = require('./src/blob');

const app = express();
// O App Service (e o proxy do next dev) ficam na frente do Express. Sem
// isso req.ip seria sempre o IP do proxy: o rate limit por IP trataria todo
// mundo como um cliente so e a auditoria gravaria o IP errado.
app.set('trust proxy', 1);
app.use(cors({ origin: ['http://localhost:3000', 'https://tuxcoin-app.azurewebsites.net'] }));
app.use(express.json());

app.use('/api/auth', authRoutes);
app.use('/api/clientes', clienteRoutes);
app.use('/api/transacoes', transacaoRoutes);
app.use('/api/media', mediaRoutes);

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

blob
  .garantirContainers()
  .catch((err) => console.error('Nao foi possivel garantir os containers do Blob Storage:', err.message))
  .finally(() => {
    app.listen(PORT, () => {
      console.log(`TuxCoin API rodando na porta ${PORT}`);
    });
  });
