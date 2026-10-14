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

// Login: 'negar' so vale com sinal de ataque (cfg.LOGIN_NEGAR_COM) ou regra
// dura; sem isso a decisao cai para 'stepup'. Outras decisoes passam intactas.
function decisaoDoLogin(decisao, motivos = [], cfg = CFG) {
  if (decisao !== 'negar') return decisao;
  const lista = cfg.LOGIN_NEGAR_COM || [];
  if (!lista.length) return decisao;
  const ataque = motivos.some((m) => m && (m.regraDura || lista.includes(m.sinal)));
  return ataque ? 'negar' : 'stepup';
}

module.exports = { pontuar, faixa, decisaoDoLogin };
