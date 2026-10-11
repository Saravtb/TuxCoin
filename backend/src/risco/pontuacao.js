// Funcao pura: soma os pesos dos sinais ativos e escolhe a faixa. Sem banco,
// sem relogio, facil de testar. As regras duras valem independente da soma.
const CFG = require('./config');

function faixa(pontos, cfg = CFG) {
  if (pontos >= cfg.LIMIAR_NEGAR) return 'negar';
  if (pontos >= cfg.LIMIAR_STEPUP) return 'stepup';
  return 'permitir';
}

// sinais: [{ sinal, peso }]; regrasDuras: [{ regra, decisao }]
function pontuar(sinais = [], regrasDuras = [], cfg = CFG) {
  const pontos = sinais.reduce((s, x) => s + (Number.isFinite(x.peso) ? x.peso : 0), 0);
  let decisao = faixa(pontos, cfg);
  const motivos = sinais.map((x) => ({ sinal: x.sinal, peso: x.peso }));
  for (const r of regrasDuras) {
    motivos.push({ sinal: r.regra, peso: 0, regraDura: true });
    if (r.decisao === 'negar') decisao = 'negar';
    else if (r.decisao === 'stepup' && decisao === 'permitir') decisao = 'stepup';
  }
  return { pontos, decisao, motivos };
}

module.exports = { pontuar, faixa };
