// Faixas de rigor do login (docs/planejamento/autenticacao-adaptativa.md).
// Hoje so alimentam o relatorio; a fase 2 vai usa-las para decidir o rigor.
//   normal      nenhum sinal
//   suspeito    algum sinal comum (dispositivo, rede, navegador, horario, pais...)
//   alto        falhas recentes, sucesso apos falhas do IP, viagem impossivel ou
//               pontuacao de negar (ex.: aparelho novo em rede nova)
//   muito_alto  credential stuffing ou regra dura
const CFG = require('./config');

const ALTO = ['falhas_recentes', 'sucesso_apos_falhas_ip', 'viagem_impossivel'];
const MUITO_ALTO = ['credential_stuffing'];

function faixaDoLogin(motivos = [], pontos = 0, cfg = CFG) {
  const nomes = new Set(motivos.map((m) => (typeof m === 'string' ? m : m && m.sinal)));
  if (motivos.some((m) => m && m.regraDura) || MUITO_ALTO.some((n) => nomes.has(n))) return 'muito_alto';
  if (ALTO.some((n) => nomes.has(n)) || pontos >= cfg.LIMIAR_NEGAR) return 'alto';
  if (nomes.size > 0 || pontos > 0) return 'suspeito';
  return 'normal';
}

const FAIXAS = ['normal', 'suspeito', 'alto', 'muito_alto'];

// A faixa dada e igual ou mais grave que a minima? Faixa desconhecida nao atinge.
function atinge(faixa, minima) {
  const a = FAIXAS.indexOf(faixa);
  const m = FAIXAS.indexOf(minima);
  return a >= 0 && m >= 0 && a >= m;
}

module.exports = { faixaDoLogin, atinge, FAIXAS };
