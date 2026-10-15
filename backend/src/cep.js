// Consulta de endereco por CEP, para o formulario preencher rua, bairro,
// cidade e UF sozinho. Usa servicos publicos e gratuitos que NAO pedem chave
// nem token (ViaCEP e, se ele falhar, BrasilAPI) - nao ha segredo nenhum aqui.
//
// O navegador nao chama esses servicos direto: a CSP so libera connect-src
// 'self'. A consulta passa pelo backend, que tem rate limit e devolve so os
// campos esperados. Cuidados contra SSRF: o host e fixo, o CEP entra na URL
// so depois de validado como 8 digitos e redirecionamentos sao recusados.
const { normalizarCep } = require('./dadosPessoais');

const TIMEOUT_MS = 4000;
const MAX_RESPOSTA = 4096;
const CACHE_MS = 24 * 60 * 60 * 1000;
const CACHE_MAX = 1000;
const UFS = new Set('AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(' '));

// cep -> { em, endereco } (endereco null = CEP que nao existe)
const cache = new Map();

class CepIndisponivel extends Error {}

// So texto curto e sem caracteres de controle: o resultado vai para a tela.
function texto(v, max) {
  if (typeof v !== 'string') return '';
  return v.replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, max);
}

function montar({ logradouro, bairro, cidade, uf }) {
  const u = texto(uf, 2).toUpperCase();
  const c = texto(cidade, 80);
  // Sem cidade ou UF valida a resposta nao serve: trata como indisponivel.
  if (!c || !UFS.has(u)) return undefined;
  return { logradouro: texto(logradouro, 120), bairro: texto(bairro, 80), cidade: c, uf: u };
}

async function buscarJson(url) {
  const res = await fetch(url, {
    redirect: 'error',
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: { Accept: 'application/json' },
  });
  const corpo = await res.text();
  if (corpo.length > MAX_RESPOSTA) throw new CepIndisponivel('resposta grande demais');
  let json = null;
  try { json = JSON.parse(corpo); } catch { /* corpo nao e JSON */ }
  return { status: res.status, json };
}

// Cada provedor devolve: objeto (achou), null (CEP nao existe) ou lanca erro.
const PROVEDORES = [
  async (cep) => {
    const { status, json } = await buscarJson(`https://viacep.com.br/ws/${cep}/json/`);
    if (status !== 200 || !json) throw new CepIndisponivel(`viacep ${status}`);
    if (json.erro) return null;
    const e = montar({ logradouro: json.logradouro, bairro: json.bairro, cidade: json.localidade, uf: json.uf });
    if (!e) throw new CepIndisponivel('viacep resposta invalida');
    return e;
  },
  async (cep) => {
    const { status, json } = await buscarJson(`https://brasilapi.com.br/api/cep/v1/${cep}`);
    if (status === 404) return null;
    if (status !== 200 || !json) throw new CepIndisponivel(`brasilapi ${status}`);
    const e = montar({ logradouro: json.street, bairro: json.neighborhood, cidade: json.city, uf: json.state });
    if (!e) throw new CepIndisponivel('brasilapi resposta invalida');
    return e;
  },
];

// Devolve o endereco, null (CEP inexistente) ou lanca CepIndisponivel.
// Lanca TypeError se o CEP for invalido (a rota valida antes).
async function consultarCep(valor, { provedores = PROVEDORES, agora = Date.now() } = {}) {
  const cep = normalizarCep(valor);
  if (!cep) throw new TypeError('CEP invalido');

  const guardado = cache.get(cep);
  if (guardado && agora - guardado.em < CACHE_MS) return guardado.endereco;

  let ultimoErro;
  for (const provedor of provedores) {
    try {
      const endereco = await provedor(cep);
      if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
      cache.set(cep, { em: agora, endereco });
      return endereco;
    } catch (err) {
      ultimoErro = err;
    }
  }
  console.error('Consulta de CEP indisponivel:', ultimoErro && ultimoErro.message);
  throw new CepIndisponivel('nenhum provedor respondeu');
}

function limparCache() {
  cache.clear();
}

module.exports = { consultarCep, CepIndisponivel, limparCache };
