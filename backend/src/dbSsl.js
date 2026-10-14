// TLS do Postgres com verificacao de certificado (WB-22).
//
// A decisao de TLS sai da connection string, mas sem depender de como a versao
// do `pg` interpreta `sslmode`: o parametro e tirado da URL e o `ssl` e montado
// aqui, de forma explicita.
//   sem sslmode ou disable   sem TLS (ambiente local)
//   no-verify                TLS sem verificar o certificado (escolha explicita,
//                            nunca o padrao; so para diagnostico)
//   qualquer outro valor     (require, verify-ca, verify-full) TLS com
//                            verificacao do certificado e do nome do servidor
// DB_SSL_CA_FILE (opcional): arquivo PEM com a(s) CA(s) de confianca, para
// quando a raiz do servidor nao estiver no repositorio de certificados do Node.
const fs = require('fs');

function lerCa(caminho) {
  if (!caminho) return undefined;
  return fs.readFileSync(caminho, 'utf8');
}

function configurarSsl(url, { caFile = process.env.DB_SSL_CA_FILE, ler = lerCa } = {}) {
  if (!url) return { connectionString: url, ssl: false };
  const m = /[?&]sslmode=([^&]*)/.exec(url);
  const modo = m ? decodeURIComponent(m[1]) : null;
  if (!modo || modo === 'disable') {
    return { connectionString: url, ssl: false };
  }
  // Tira so o sslmode da URL, sem reserializar o resto (usuario e senha com
  // caracteres especiais ficam como estao).
  const limpa = url
    .replace(/([?&])sslmode=[^&]*&?/, '$1')
    .replace(/[?&]$/, '');
  if (modo === 'no-verify') return { connectionString: limpa, ssl: { rejectUnauthorized: false } };
  const ca = ler(caFile);
  return { connectionString: limpa, ssl: { rejectUnauthorized: true, ...(ca ? { ca } : {}) } };
}

module.exports = { configurarSsl };
