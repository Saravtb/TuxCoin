// Validacao dos dados pessoais do cadastro (CPF, nascimento, celular, CEP,
// endereco). Funcoes puras: devolvem o valor limpo ou null/mensagem, e nunca
// consultam servico externo. O CPF e fictício: so vale se os digitos
// verificadores baterem (modulo 11) e nao for sequencia repetida.
const crypto = require('crypto');

const soDigitos = (v) => (typeof v === 'string' ? v.replace(/\D/g, '') : '');

function digitoCpf(base) {
  let soma = 0;
  for (let i = 0; i < base.length; i += 1) soma += Number(base[i]) * (base.length + 1 - i);
  const r = (soma * 10) % 11;
  return r === 10 ? 0 : r;
}

// Devolve os 11 digitos ou null.
function normalizarCpf(v) {
  const d = soDigitos(v);
  if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return null;
  const d1 = digitoCpf(d.slice(0, 9));
  const d2 = digitoCpf(d.slice(0, 9) + d1);
  return d === `${d.slice(0, 9)}${d1}${d2}` ? d : null;
}

function gerarCpf() {
  for (;;) {
    let base = '';
    for (let i = 0; i < 9; i += 1) base += crypto.randomInt(0, 10);
    const d1 = digitoCpf(base);
    const cpf = `${base}${d1}${digitoCpf(base + d1)}`;
    if (normalizarCpf(cpf)) return cpf;
  }
}

const mascararCpf = (final2) => `***.***.***-${final2}`;

// "AAAA-MM-DD" real, com 18 a 120 anos. Devolve a string ou null.
function normalizarNascimento(v, agora = new Date()) {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const [a, m, d] = v.split('-').map(Number);
  const dt = new Date(Date.UTC(a, m - 1, d));
  if (dt.getUTCFullYear() !== a || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  let idade = agora.getUTCFullYear() - a;
  if (agora.getUTCMonth() + 1 < m || (agora.getUTCMonth() + 1 === m && agora.getUTCDate() < d)) idade -= 1;
  return idade >= 18 && idade <= 120 ? v : null;
}

// Celular brasileiro: DDD (11 a 99) + 9 + 8 digitos. Aceita +55 e mascara.
function normalizarTelefone(v) {
  let d = soDigitos(v);
  if (d.length === 13 && d.startsWith('55')) d = d.slice(2);
  return /^[1-9][1-9]9\d{8}$/.test(d) ? d : null;
}

function normalizarCep(v) {
  const d = soDigitos(v);
  return /^\d{8}$/.test(d) && d !== '00000000' ? d : null;
}

const UFS = new Set('AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(' '));

function texto(v, min, max) {
  if (typeof v !== 'string') return null;
  const t = v.trim().replace(/\s+/g, ' ');
  return t.length >= min && t.length <= max && !/[<>]/.test(t) ? t : null;
}

// Devolve { endereco } ou { erro }.
function validarEndereco(b = {}) {
  const cep = normalizarCep(b.cep);
  if (!cep) return { erro: 'Informe um CEP válido (8 dígitos).' };
  const logradouro = texto(b.logradouro, 2, 120);
  if (!logradouro) return { erro: 'Informe a rua ou avenida.' };
  const numero = texto(b.numero, 1, 10);
  if (!numero) return { erro: 'Informe o número (ou S/N).' };
  const complemento = b.complemento ? texto(b.complemento, 1, 60) : '';
  if (complemento === null) return { erro: 'Complemento inválido (até 60 caracteres).' };
  const bairro = texto(b.bairro, 2, 80);
  if (!bairro) return { erro: 'Informe o bairro.' };
  const cidade = texto(b.cidade, 2, 80);
  if (!cidade) return { erro: 'Informe a cidade.' };
  const uf = typeof b.uf === 'string' ? b.uf.trim().toUpperCase() : '';
  if (!UFS.has(uf)) return { erro: 'Informe o estado (sigla com 2 letras).' };
  return { endereco: { cep, logradouro, numero, complemento: complemento || null, bairro, cidade, uf } };
}

module.exports = {
  normalizarCpf, gerarCpf, mascararCpf, normalizarNascimento, normalizarTelefone, normalizarCep, validarEndereco,
};
