// Chaves Pix: tipos, normalizacao e hash. A chave digitada e normalizada
// (CPF so com digitos, e-mail minusculo, celular com 11 digitos) antes do
// hash, para "529.982.247-25" e "52998224725" serem a mesma chave.
const dp = require('./dadosPessoais');
const { normalizarEmail, emailValido } = require('./email');
const cpfCifra = require('./cpfCifra');

const TIPOS = ['cpf', 'email', 'telefone', 'aleatoria'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// Devolve o valor normalizado ou null.
function normalizar(tipo, valor) {
  if (typeof valor !== 'string') return null;
  switch (tipo) {
    case 'cpf': return dp.normalizarCpf(valor);
    case 'email': { const e = normalizarEmail(valor); return e && emailValido(e) ? e : null; }
    case 'telefone': return dp.normalizarTelefone(valor);
    case 'aleatoria': { const v = valor.trim().toLowerCase(); return UUID.test(v) ? v : null; }
    default: return null;
  }
}

const hashar = (tipo, valorNormalizado) => cpfCifra.hasharChavePix(tipo, valorNormalizado);

function mascararTelefone(t) {
  return `(${t.slice(0, 2)}) *****-${t.slice(7)}`;
}

module.exports = { TIPOS, normalizar, hashar, mascararTelefone };
