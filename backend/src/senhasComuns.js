// Senhas comuns (inclui as do proprio projeto). A comparacao e feita depois de
// tirar tudo que nao e letra ou numero e de passar para minusculas, entao
// "Senha-1234-5678" e "senha12345678" sao a mesma coisa.
const COMUNS = new Set([
  '123456789012', '1234567890123', '111111111111', '000000000000', '123123123123', '12345678901234',
  'qwertyuiop12', 'qwertyuiopas', 'qwertyuiopasdf', 'qwertyuiop123', 'asdfghjkl123', 'asdfghjklzxc',
  'zxcvbnm12345', '1q2w3e4r5t6y', '1qaz2wsx3edc', 'q1w2e3r4t5y6', 'qazwsxedcrfv', 'abcdefghijkl',
  'abcabcabcabc', 'password1234', 'password12345', 'password123456', 'passw0rd1234', 'p4ssw0rd1234',
  'senha1234567', 'senha12345678', 'senha123456789', 'senhasenha123', 'minhasenha123', 'minhasenha1234',
  'minhasenha12345', 'senhaforte123', 'senhasegura123', 'mudar123456', 'mudarsenha123',
  'tuxcoin123456', 'tuxcoin1234567', 'tuxcoin123tuxcoin', 'tuxcoin2026', 'tuxcoin20261', 'tuxcointuxcoin',
  'admin1234567', 'admin12345678', 'administrator1', 'adminadmin123', 'root12345678', 'letmein12345',
  'welcome12345', 'welcome123456', 'iloveyou1234', 'iloveyou12345', 'monkey123456', 'dragon123456',
  'football1234', 'futebol12345', 'flamengo1234', 'corinthians1', 'palmeiras123', 'saopaulo1234',
  'brasil123456', 'brasil2026', 'brasilbrasil1', 'amor12345678', 'teamo1234567', 'teamo12345678',
  'meuamor12345', 'princesa12345', 'felicidade123', 'deus12345678', 'jesus12345678', 'deusefiel123',
  'mudar@123456', 'trocar123456', 'teste1234567', 'teste12345678', 'testetestete1', 'usuario12345',
  'cliente12345', 'banco1234567', 'bancotuxcoin1', 'dinheiro1234', 'senai1234567', 'senaisp12345',
  'cybersecurity1', 'seguranca1234', 'seguranca12345', 'hacker123456', 'hackerhacker1',
  '2026202620262026', '202620262026', '01012026abcd', '010120261234',
]);

// Palavras-base: a palavra seguida so de numeros ("senha" + 8 digitos) tambem
// e recusada. Todas tem 4 ou mais letras, entao nao pegam frases longas.
const BASES = new Set([
  'password', 'senha', 'minhasenha', 'tuxcoin', 'admin', 'qwerty', 'qwertyuiop', 'brasil', 'futebol',
  'flamengo', 'corinthians', 'palmeiras', 'amor', 'teamo', 'letmein', 'welcome', 'iloveyou', 'teste',
  'usuario', 'cliente', 'banco', 'dinheiro', 'mudar', 'trocar', 'master', 'login', 'abc',
]);

function reduzir(s) {
  return String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '');
}

// Maior sequencia de caracteres consecutivos (abcdefgh, 87654321...).
function maiorSequencia(s) {
  let melhor = 1; let sobe = 1; let desce = 1;
  for (let i = 1; i < s.length; i += 1) {
    const d = s.charCodeAt(i) - s.charCodeAt(i - 1);
    sobe = d === 1 ? sobe + 1 : 1;
    desce = d === -1 ? desce + 1 : 1;
    melhor = Math.max(melhor, sobe, desce);
  }
  return melhor;
}

// Devolve a mensagem de recusa ou null.
function senhaComum(senha) {
  const r = reduzir(senha);
  if (!r) return null;
  if (COMUNS.has(r)) return 'Essa senha é muito comum. Escolha outra.';
  if (/^\d+$/.test(r)) return 'A senha não pode ser só números.';
  if (BASES.has(r.replace(/\d+$/, ''))) return 'Essa senha é muito comum. Escolha outra.';
  if (maiorSequencia(r) >= 8) return 'A senha não pode ter uma sequência como abcdefgh ou 12345678.';
  return null;
}

module.exports = { senhaComum };
