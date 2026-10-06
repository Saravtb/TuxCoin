require('dotenv').config();
const express = require('express');
const cors = require('cors');

const authRoutes = require('./src/routes/auth');
const clienteRoutes = require('./src/routes/clientes');
const transacaoRoutes = require('./src/routes/transacoes');
const mediaRoutes = require('./src/routes/media');
const blob = require('./src/blob');

const app = express();
app.use(cors({ origin: ['http://localhost:3000', 'https://tuxcoin-app.azurewebsites.net'] }));
app.use(express.json());

app.use('/api/auth', authRoutes);
app.use('/api/clientes', clienteRoutes);
app.use('/api/transacoes', transacaoRoutes);
app.use('/api/media', mediaRoutes);

app.get('/api/health', (_req, res) => res.json({ status: 'ok', servico: 'tuxcoin-api' }));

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
