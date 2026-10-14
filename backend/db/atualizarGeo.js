// Baixa e instala a base de localizacao por IP (DB-IP City Lite, MMDB):
//   npm run geo:atualizar                     (baixa do site da DB-IP)
//   npm run geo:atualizar -- --arquivo X.mmdb (instala um arquivo ja baixado)
// Faz: baixa por HTTPS, descomprime, VALIDA (tipo, idade, consultas de
// teste), calcula o SHA-256 e coloca no lugar com troca atomica. No fim imprime
// o hash: coloque em GEO_DB_SHA256 (App Settings) e reinicie. Ate la o app
// continua com a base anterior (ou sem base) e nunca carrega arquivo que nao
// bata com o hash. Rodar uma vez por mes. Nao usa segredo nem banco.
// Dados: IP Geolocation by DB-IP (https://db-ip.com), licenca CC BY 4.0.
const fs = require('fs');
const path = require('path');
const https = require('https');
const zlib = require('zlib');
const { pipeline } = require('stream/promises');
const base = require('../src/geo/base');

const MAX_BYTES = 400 * 1024 * 1024;
const TIMEOUT_MS = 120000;

function urlDoMes(data) {
  const mes = `${data.getUTCFullYear()}-${String(data.getUTCMonth() + 1).padStart(2, '0')}`;
  return `https://download.db-ip.com/free/dbip-city-lite-${mes}.mmdb.gz`;
}

function baixar(url, destino) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { timeout: TIMEOUT_MS }, (res) => {
      if (res.statusCode !== 200) { res.resume(); return reject(new Error(`HTTP ${res.statusCode} em ${url}`)); }
      let total = 0;
      res.on('data', (c) => { total += c.length; if (total > MAX_BYTES) req.destroy(new Error('Arquivo grande demais.')); });
      pipeline(res, zlib.createGunzip(), fs.createWriteStream(destino)).then(resolve, reject);
    });
    req.on('timeout', () => req.destroy(new Error('Tempo esgotado no download.')));
    req.on('error', reject);
  });
}

// Tenta o mes atual e, se ainda nao saiu, o anterior.
async function baixarMaisRecente(destino) {
  const agora = new Date();
  const anterior = new Date(Date.UTC(agora.getUTCFullYear(), agora.getUTCMonth() - 1, 1));
  let ultimoErro;
  for (const d of [agora, anterior]) {
    try { await baixar(urlDoMes(d), destino); return urlDoMes(d); } catch (e) { ultimoErro = e; }
  }
  throw ultimoErro;
}

// Consultas de teste: se alguma falhar, o arquivo nao e instalado.
function conferirConsultas(leitor) {
  const casos = [
    ['8.8.8.8', 'US'],
    ['200.160.2.3', 'BR'],
  ];
  for (const [ip, pais] of casos) {
    const r = leitor.get(ip);
    const lat = r && r.location && r.location.latitude;
    const lon = r && r.location && r.location.longitude;
    if (!r || !r.country || r.country.iso_code !== pais || !Number.isFinite(lat) || !Number.isFinite(lon)) {
      throw new Error(`Consulta de teste falhou para ${ip} (esperado ${pais}).`);
    }
  }
}

async function main() {
  const iArq = process.argv.indexOf('--arquivo');
  const destinoFinal = base.caminhoDaBase();
  fs.mkdirSync(path.dirname(destinoFinal), { recursive: true });
  const temp = `${destinoFinal}.novo`;
  let origem;
  if (iArq > -1 && process.argv[iArq + 1]) {
    fs.copyFileSync(process.argv[iArq + 1], temp);
    origem = process.argv[iArq + 1];
  } else {
    origem = await baixarMaisRecente(temp);
  }
  try {
    const buf = fs.readFileSync(temp);
    const v = base.validarArquivo(buf);
    conferirConsultas(v.leitor);
    if (v.idadeDias !== null && v.idadeDias > 100) throw new Error(`Base com ${v.idadeDias} dias: velha demais.`);
    const hash = base.sha256(buf);
    fs.renameSync(temp, destinoFinal);
    console.log(`Base instalada em ${destinoFinal}`);
    console.log(`Origem: ${origem}`);
    console.log(`Tipo: ${v.tipo}, idade: ${v.idadeDias ?? '?'} dia(s), tamanho: ${Math.round(buf.length / 1048576)} MB`);
    console.log(`\nSHA-256: ${hash}`);
    console.log('\nProximo passo: App Settings, GEO_DB_SHA256 = o hash acima, e reiniciar o app.');
    console.log('Sem isso o app NAO carrega a base. Credito exigido pela licenca: "IP Geolocation by DB-IP".');
  } catch (err) {
    try { fs.unlinkSync(temp); } catch { /* ignora */ }
    throw err;
  }
}

if (require.main === module) main().catch((e) => { console.error(`Falha: ${e.message}`); process.exitCode = 1; });
module.exports = { urlDoMes, conferirConsultas };
