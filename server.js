require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');

const authRoutes = require('./src/routes/auth');
const clienteRoutes = require('./src/routes/clientes');
const transacaoRoutes = require('./src/routes/transacoes');
const mediaRoutes = require('./src/routes/media');
const blob = require('./src/blob');

const app = express();
app.use(cors());
app.use(express.json());

// API
app.use('/api/auth', authRoutes);
app.use('/api/clientes', clienteRoutes);
app.use('/api/transacoes', transacaoRoutes);
app.use('/api/media', mediaRoutes);

app.get('/api/health', (_req, res) => res.json({ status: 'ok', servico: 'tuxcoin-api' }));

// Frontend estatico
app.use(express.static(path.join(__dirname, 'public')));
app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api/')) return next();
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Handler de erro global, como ultima barreira: nunca deixa um erro nao
// tratado vazar stack trace/caminho de arquivo do servidor na resposta
// (o handler padrao do Express faz exatamente isso em modo development).
app.use((err, _req, res, _next) => {
  console.error(err);
  res.status(err.status || 500).json({ erro: 'Erro interno do servidor.' });
});

// O Azure App Service injeta a variavel de ambiente PORT automaticamente.
const PORT = process.env.PORT || 3000;

blob
  .garantirContainers()
  .catch((err) => console.error('Nao foi possivel garantir os containers do Blob Storage:', err.message))
  .finally(() => {
    app.listen(PORT, () => {
      console.log(`TuxCoin rodando na porta ${PORT}`);
    });
  });
