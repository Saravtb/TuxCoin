// Contrato de geolocalizacao por IP (roadmap 4.3, viagem impossivel).
//
// localizar(ip, req) -> { pais, lat, lon } ou null quando nao ha como saber.
// Modo simulado: fora de producao le o cabecalho de teste
//   X-Teste-Geo: BR,-23.55,-46.63
// para permitir testar a regra de viagem impossivel sem base de IPs. Em
// producao o cabecalho e ignorado (senao o cliente escolheria a propria
// localizacao). Sem o cabecalho, a localizacao vem da base local de IPs
// (src/geo/base.js), que so existe depois de `npm run geo:atualizar` e de
// GEO_DB_SHA256 estar configurada; sem ela o resultado e null.
const { emDesenvolvimento } = require('../ambiente');
const base = require('../geo/base');
async function localizar(ip, req) {
  const bruto = emDesenvolvimento() && req && req.headers && req.headers['x-teste-geo'];
  if (!bruto) return base.consultar(ip);
  const [pais, lat, lon] = String(bruto).split(',');
  const la = Number(lat);
  const lo = Number(lon);
  if (!/^[A-Z]{2}$/.test(pais || '') || !lat || !lon || !Number.isFinite(la) || !Number.isFinite(lo)
      || Math.abs(la) > 90 || Math.abs(lo) > 180) return null;
  return { pais, lat: la, lon: lo };
}

module.exports = { localizar };
