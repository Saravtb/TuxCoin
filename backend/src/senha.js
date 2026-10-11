// Politica de senha nova. O bcrypt le so os primeiros 72 bytes, entao o teto
// e em bytes e nao em caracteres: acima disso, duas senhas diferentes
// virariam a mesma.
const { senhaComum } = require('./senhasComuns');

const MIN = 12;
const MAX_BYTES = 72;

// Devolve null se a senha serve, ou a mensagem do motivo.
function validarSenhaNova(nova, { atual, email, nome } = {}) {
  if (typeof nova !== 'string' || !nova) return 'Informe a nova senha.';
  if ([...nova].length < MIN) return `A senha precisa ter pelo menos ${MIN} caracteres.`;
  if (Buffer.byteLength(nova, 'utf8') > MAX_BYTES) return `A senha pode ter no maximo ${MAX_BYTES} bytes.`;
  if (/^\s|\s$/.test(nova)) return 'A senha nao pode comecar nem terminar com espaco.';
  if (typeof atual === 'string' && nova === atual) return 'A nova senha precisa ser diferente da atual.';
  if (typeof email === 'string') {
    const local = email.split('@')[0].toLowerCase();
    if (local.length >= 4 && nova.toLowerCase().includes(local)) return 'A senha nao pode conter seu e-mail.';
  }
  if (typeof nome === 'string') {
    // Nenhum pedaco do nome (4 letras ou mais) dentro da senha.
    const partes = nome.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/\s+/).filter((p) => p.length >= 4);
    const baixa = nova.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    if (partes.some((p) => baixa.includes(p))) return 'A senha não pode conter o seu nome.';
  }
  if (new Set(nova).size < 5) return 'Use uma senha com mais variedade de caracteres.';
  return senhaComum(nova);
}

module.exports = { validarSenhaNova, MIN, MAX_BYTES };
