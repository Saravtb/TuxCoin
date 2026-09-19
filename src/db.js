const { Pool } = require('pg');

// Azure Database for PostgreSQL exige SSL. Em producao (App Service) isso vem
// direto da connection string (sslmode=require na DATABASE_URL do .env).
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL && process.env.DATABASE_URL.includes('sslmode=require')
    ? { rejectUnauthorized: false }
    : false,
});

module.exports = { pool };
