// Distancia entre dois pontos (haversine), em km. Usada na viagem impossivel.
function distanciaKm(a, b) {
  const R = 6371;
  const rad = (g) => (g * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2
    + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

// Menor distancia entre duas horas do dia (circular: 23h e 1h distam 2).
function distanciaHoras(a, b) {
  const d = Math.abs(a - b) % 24;
  return Math.min(d, 24 - d);
}

module.exports = { distanciaKm, distanciaHoras };
