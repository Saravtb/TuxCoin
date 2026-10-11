// E-mail como identificador: sempre minusculo e sem espacos nas pontas, para
// "Ana@x.com" e "ana@x.com" serem a mesma conta (cadastro, login, busca).
function normalizarEmail(valor) {
  return String(valor == null ? '' : valor).trim().toLowerCase();
}

// Formato simples e com teto de tamanho (a coluna aceita 160). Quem prova que
// o e-mail e real e a verificacao por codigo, nao esta regex.
const FORMATO = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[^\s@<>()[\]\\,;:"]{2,}$/;

function emailValido(email) {
  return typeof email === 'string' && email.length <= 160 && FORMATO.test(email);
}

module.exports = { normalizarEmail, emailValido };
