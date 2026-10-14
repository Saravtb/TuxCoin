const { Pool } = require('pg');
const { configurarSsl } = require('./dbSsl');

// Azure Database for PostgreSQL exige TLS. O certificado do servidor e
// verificado (ver src/dbSsl.js); `sslmode=require` na DATABASE_URL liga o TLS.
const pool = new Pool(configurarSsl(process.env.DATABASE_URL));

module.exports = { pool };
