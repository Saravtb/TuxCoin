// Filtro de dados sensiveis dos logs de auditoria (sem dependencias externas).
// --- Protecao dos dados -----------------------------------------------------
// Todo "detalhes" passa por sanitizar() ANTES de ir pro Postgres e pro Blob.
// Chaves com estes trechos no nome tem o valor trocado por [REDIGIDO].
const { emailValido } = require('./email');

const CHAVES_SENSIVEIS = [
  'senha', 'password', 'passwd', 'token', 'secret', 'segredo', 'jwt',
  'authorization', 'cookie', 'apikey', 'api_key', 'connectionstring',
  'codigo', 'otp', 'totp', 'recuperacao', 'refresh', 'chave', 'hash',
  'cpf', 'cartao', 'cvv',
];

// Dados pessoais redigidos so quando a chave e EXATAMENTE um destes nomes
// (sem diferenciar maiusculas, "_" e "-"). Por trecho, "celular" pegaria
// "celular_alterado" (um boolean) e "cep" pegaria "excecao"/"exception".
const CHAVES_PESSOAIS_EXATAS = [
  'telefone', 'celular', 'cep', 'logradouro', 'endereco', 'numeroendereco',
  'complemento', 'bairro', 'datanascimento',
  // Nomes curtos demais para busca por trecho ("pass" pegaria "passos", "rg"
  // pegaria "cargo", "uf" pegaria "buffer"): so pelo nome exato.
  'pwd', 'pass', 'pin', 'rg', 'uf', 'nome', 'cidade',
];

// Chaves de e-mail nao somem: sao mascaradas (s***@dominio.com).
function mascararEmail(valor) {
  const s = String(valor);
  const i = s.indexOf('@');
  if (i < 1) return '[REDIGIDO]';
  return `${s[0]}***${s.slice(i)}`;
}

// Campo de e-mail (ex.: o que veio no login falho) so e mascarado se for um
// e-mail valido. Qualquer outra coisa pode ser a senha digitada no campo
// errado ("tux@coin2024!" virava "t***@coin2024!") ou lixo de 90 KB: some.
function mascararCampoEmail(valor) {
  const s = String(valor);
  return emailValido(s) ? mascararEmail(s) : '[REDIGIDO]';
}

// Rede de seguranca para valores soltos: JWT, "Bearer ...", string de
// conexao do Postgres (usuario:senha@host), AccountKey do Azure, CPF,
// telefone e tokens aleatorios (hex de 32+ ou base64url de 40+ caracteres,
// formatos gerados pelo proprio app; um UUID, com hifens, tem 36 e passa).
// Antes de tudo some com caracteres invisiveis de controle e de direcao de
// texto (\p{Cc}, \p{Cf}; so o tab fica): um \u202E faz "a@b.c\u202Egnp.exe"
// aparecer como "a@b.cexe.png" no log, e um \u200B no meio de um CPF escapa
// das regras abaixo.
function limparTexto(texto) {
  return texto
    .replace(/(?!\t)[\p{Cc}\p{Cf}]/gu, '')
    .replace(/eyJ[\w-]+\.[\w-]+\.[\w-]+/g, '[REDIGIDO]')
    .replace(/Bearer\s+[\w.~+/=-]+/gi, 'Bearer [REDIGIDO]')
    .replace(/(postgres(?:ql)?:\/\/[^:\s/]+:)[^@\s]+@/gi, '$1[REDIGIDO]@')
    .replace(/(AccountKey=)[^;\s]+/gi, '$1[REDIGIDO]')
    .replace(/(SharedAccessSignature|sig=)[^&;\s]+/gi, '$1[REDIGIDO]')
    .replace(/[A-Za-z0-9_-]{40,}/g, '[REDIGIDO]')
    .replace(/\b[0-9a-f]{32,}\b/gi, '[REDIGIDO]')
    // Telefone com +55 primeiro: "+5511987654321" tem 13 digitos seguidos e
    // nao casaria com o CPF (11) nem com o telefone formatado.
    .replace(/\+55[\s.-]?\(?\d{2}\)?[\s.-]?9?\d{4}[\s.-]?\d{4}\b/g, '[REDIGIDO]')
    .replace(/\b\d{3}\.\d{3}\.\d{3}-\d{2}\b|\b\d{11}\b/g, '[REDIGIDO]')
    .replace(/(?:\+55\s?)?\(\d{2}\)\s?9?\d{4}-?\d{4}|\b\d{2}\s9\d{4}-\d{4}\b/g, '[REDIGIDO]')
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
  if (CHAVES_PESSOAIS_EXATAS.includes(k.replace(/[_-]/g, ''))) return '[REDIGIDO]';
  if (k.includes('email') || k.includes('e-mail')) return mascararCampoEmail(valor);
  if (typeof valor === 'string') return limparTexto(valor).slice(0, 500);
  if (Array.isArray(valor)) return valor.slice(0, 50).map((v) => sanitizar(v, chave, profundidade + 1));
  if (valor instanceof Error) return limparTexto(valor.message);
  if (typeof valor === 'object') {
  const saida = {};
  const MAX_PROPRIEDADES = 50;
  let quantidade = 0;

  for (const kk of Object.keys(valor)) {
    if (quantidade >= MAX_PROPRIEDADES) {
      saida['[TRUNCADO]'] = 'Limite de propriedades atingido';
      break;
    }

    Object.defineProperty(saida, kk, {
      value: sanitizar(valor[kk], kk, profundidade + 1),
      enumerable: true,
      writable: true,
      configurable: true,
    });

    quantidade++;
  }

  return saida;
}
  // Numero longo (11+ digitos) pode ser CPF ou celular gravado como numero:
  // passa pela mesma limpeza do texto. Se nada for redigido, fica numero.
  if ((typeof valor === 'number' || typeof valor === 'bigint')
      && (String(valor).match(/\d/g) || []).length >= 11) {
    const texto = String(valor);
    const limpo = limparTexto(texto);
    return limpo === texto ? valor : limpo;
  }
  return valor; // numero, boolean
}

module.exports = { sanitizar };
