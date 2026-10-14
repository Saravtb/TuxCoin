// Filtro de dados sensiveis dos logs de auditoria (sem dependencias).
// --- Protecao dos dados -----------------------------------------------------
// Todo "detalhes" passa por sanitizar() ANTES de ir pro Postgres e pro Blob.
// Chaves com estes trechos no nome tem o valor trocado por [REDIGIDO].
const CHAVES_SENSIVEIS = [
  'senha', 'password', 'passwd', 'token', 'secret', 'segredo', 'jwt',
  'authorization', 'cookie', 'apikey', 'api_key', 'connectionstring',
  'codigo', 'otp', 'totp', 'recuperacao', 'refresh', 'chave', 'hash',
  'cpf', 'cartao', 'cvv',
];

// Chaves de e-mail nao somem: sao mascaradas (s***@dominio.com).
function mascararEmail(valor) {
  const s = String(valor);
  const i = s.indexOf('@');
  if (i < 1) return '[REDIGIDO]';
  return `${s[0]}***${s.slice(i)}`;
}

// Rede de seguranca para valores soltos: JWT, "Bearer ...", string de
// conexao do Postgres (usuario:senha@host) e AccountKey do Azure.
function limparTexto(texto) {
  return texto
    .replace(/eyJ[\w-]+\.[\w-]+\.[\w-]+/g, '[REDIGIDO]')
    .replace(/Bearer\s+[\w.~+/=-]+/gi, 'Bearer [REDIGIDO]')
    .replace(/(postgres(?:ql)?:\/\/[^:\s/]+:)[^@\s]+@/gi, '$1[REDIGIDO]@')
    .replace(/(AccountKey=)[^;\s]+/gi, '$1[REDIGIDO]')
    .replace(/(SharedAccessSignature|sig=)[^&;\s]+/gi, '$1[REDIGIDO]')
    .replace(
      /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi,
      (email) => mascararEmail(email)
    );
}

function sanitizar(valor, chave = '', profundidade = 0) {
  if (valor === null || valor === undefined) return valor;
  if (profundidade > 6) return '[TRUNCADO]';
  const k = String(chave).toLowerCase();
  if (CHAVES_SENSIVEIS.some((p) => k.includes(p))) return '[REDIGIDO]';
  if (k.includes('email') || k.includes('e-mail')) return mascararEmail(valor);
  if (typeof valor === 'string') return limparTexto(valor).slice(0, 500);
  if (Array.isArray(valor)) return valor.slice(0, 50).map((v) => sanitizar(v, chave, profundidade + 1));
  if (valor instanceof Error) return limparTexto(valor.message);
  if (typeof valor === 'object') {
    const saida = {};
    for (const [kk, v] of Object.entries(valor)) saida[kk] = sanitizar(v, kk, profundidade + 1);
    return saida;
  }
  return valor; // numero, boolean
}

module.exports = { sanitizar };
