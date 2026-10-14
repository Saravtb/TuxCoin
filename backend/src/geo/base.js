// Base de localizacao por IP (DB-IP City Lite, formato MMDB), lida de um
// arquivo local. NUNCA consulta servico externo: o IP do cliente nao sai do
// servidor (LGPD) e a resposta nao depende de rede.
//
// Integridade: o arquivo so e carregado se o SHA-256 dele for igual a
// GEO_DB_SHA256 (App Setting, que so quem administra o app altera). Sem a
// variavel, sem o arquivo, com hash diferente ou com tipo inesperado, nenhuma
// localizacao e usada e consultar() devolve null. Falhar assim e seguro: sem
// localizacao nao ha sinal de viagem e, no futuro, nao ha pulo de codigo.
//
// Atualizacao mensal com `npm run geo:atualizar` (db/atualizarGeo.js).
// Dados: IP Geolocation by DB-IP (https://db-ip.com), licenca CC BY 4.0.
const fs = require('fs');
const crypto = require('crypto');
const net = require('net');

const CAMINHO_PADRAO = '/home/data/geo/dbip-city-lite.mmdb';
const TIPO_ESPERADO = /^DBIP-City/;
const IDADE_MAX_DIAS = 120;

let leitor = null;
let estado = { carregada: false, motivo: 'nao_iniciada' };

const caminhoDaBase = () => process.env.GEO_DB_PATH || CAMINHO_PADRAO;
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

function criarLeitor(buf) {
  const { Reader } = require('mmdb-lib');
  return new Reader(buf);
}

// Confere um arquivo MMDB (sem carregar como base ativa). Usado pelo comando
// de atualizacao e pelo carregamento. Lanca Error com mensagem clara.
function validarArquivo(buf, { fabrica = criarLeitor, agora = Date.now() } = {}) {
  const r = fabrica(buf);
  const meta = r.metadata || {};
  if (!TIPO_ESPERADO.test(String(meta.databaseType || ''))) {
    throw new Error(`Tipo de base inesperado: ${meta.databaseType}`);
  }
  const construida = Number(meta.buildEpoch instanceof Date ? meta.buildEpoch.getTime() : meta.buildEpoch);
  let idadeDias = null;
  if (Number.isFinite(construida) && construida > 0) {
    // buildEpoch costuma vir em segundos; Date vira ms.
    const ms = construida < 1e12 ? construida * 1000 : construida;
    idadeDias = Math.floor((agora - ms) / 86400000);
  }
  return { leitor: r, idadeDias, tipo: meta.databaseType };
}

async function iniciar({ caminho = caminhoDaBase(), hashEsperado = process.env.GEO_DB_SHA256, fabrica } = {}) {
  leitor = null;
  const esperado = String(hashEsperado || '').trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(esperado)) {
    estado = { carregada: false, motivo: 'sem_hash' };
    return estado;
  }
  let buf;
  try {
    buf = await fs.promises.readFile(caminho);
  } catch (err) {
    estado = { carregada: false, motivo: err.code === 'ENOENT' ? 'sem_arquivo' : 'erro_leitura' };
    return estado;
  }
  const real = sha256(buf);
  const iguais = real.length === esperado.length
    && crypto.timingSafeEqual(Buffer.from(real), Buffer.from(esperado));
  if (!iguais) {
    console.error('Base de geolocalizacao ignorada: SHA-256 diferente de GEO_DB_SHA256.');
    estado = { carregada: false, motivo: 'hash_diferente' };
    return estado;
  }
  try {
    const v = validarArquivo(buf, { fabrica });
    leitor = v.leitor;
    estado = { carregada: true, motivo: 'ok', idadeDias: v.idadeDias, tipo: v.tipo };
    if (v.idadeDias !== null && v.idadeDias > IDADE_MAX_DIAS) {
      console.warn(`Base de geolocalizacao com ${v.idadeDias} dias. Rode npm run geo:atualizar.`);
    }
  } catch (err) {
    console.error('Base de geolocalizacao invalida:', err.message);
    estado = { carregada: false, motivo: 'arquivo_invalido' };
  }
  return estado;
}

// { pais, lat, lon } ou null. Nunca lanca.
function consultar(ip) {
  if (!leitor || typeof ip !== 'string' || !net.isIP(ip)) return null;
  try {
    const r = leitor.get(ip);
    const lat = r && r.location && r.location.latitude;
    const lon = r && r.location && r.location.longitude;
    const pais = r && r.country && r.country.iso_code;
    if (!/^[A-Z]{2}$/.test(pais || '') || !Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
    return { pais, lat, lon };
  } catch {
    return null;
  }
}

const situacao = () => ({ ...estado });

module.exports = { iniciar, consultar, validarArquivo, situacao, sha256, caminhoDaBase, CAMINHO_PADRAO };
