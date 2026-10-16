// Upload de avatar - implementa as regras de seguranca combinadas com a
// equipe (docs/divisao-equipe.md):
//   1. Nunca confiar em extensao/Content-Type que o cliente mandou
//   2. Lista branca restrita de formatos (jpg/png/webp), nunca SVG
//   3. Limite de tamanho de arquivo
//   4. Renomear o arquivo no servidor (nunca usar o nome do cliente)
//   5. Reencodar a imagem (remove EXIF e neutraliza "polyglot files")
//   6. Rate limiting no endpoint
//   7. Autorizacao (feita na rota: so o dono pode enviar o proprio avatar)
const multer = require('multer');
const rateLimit = require('express-rate-limit');
const sharp = require('sharp');
const { v4: uuidv4 } = require('uuid');

// "file-type" so distribui como ESM a partir da v17. Como o resto do
// projeto e CommonJS, carregamos com import() dinamico (suportado nativamente
// pelo Node mesmo dentro de um arquivo .js CommonJS) em vez de prender o
// projeto numa versao antiga so por causa do formato do modulo.
let fileTypeFromBufferPromise;
function carregarFileType() {
  if (!fileTypeFromBufferPromise) {
    fileTypeFromBufferPromise = import('file-type').then((mod) => mod.fileTypeFromBuffer);
  }
  return fileTypeFromBufferPromise;
}

const TAMANHO_MAXIMO_BYTES = 3 * 1024 * 1024; // 3 MB
const FORMATOS_PERMITIDOS = new Set(['jpg', 'png', 'webp']);
const TAMANHO_AVATAR = 512; // px, imagem principal
const TAMANHO_MINIATURA = 96; // px, icone pequeno (cabecalho, listas)
const MAX_PIXELS_ENTRADA = 25 * 1000 * 1000; // ~25 MP; foto de celular tem 12 a 50 MP, avatar nao precisa

// multer.memoryStorage: o arquivo fica em memoria (buffer), nunca e escrito
// em disco com o nome original do cliente - so decidimos o nome final
// depois de validar o conteudo.
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: TAMANHO_MAXIMO_BYTES },
});

// No maximo 10 uploads de avatar por cliente a cada 15 minutos.
const limitarUploadsAvatar = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => (req.cliente ? String(req.cliente.id) : req.ip),
  message: { erro: 'Muitas tentativas de upload. Tente novamente mais tarde.' },
});

// Nome da miniatura de um avatar: <uuid>-thumb.webp. Fica aqui para a rota
// e a validacao usarem exatamente a mesma regra de nome.
function nomeMiniatura(nomeArquivo) {
  return nomeArquivo.replace(/\.webp$/i, '-thumb.webp');
}

// Valida o CONTEUDO real do arquivo (magic bytes), ignorando qualquer
// extensao ou Content-Type que o navegador/cliente tenha enviado, e
// reencoda a imagem para remover metadados e neutralizar arquivos
// "polyglot" (que seriam validos em mais de um formato ao mesmo tempo).
//
// Devolve a imagem principal e tambem a miniatura. Os campos antigos
// (buffer, nomeArquivo, contentType) continuam iguais.
async function validarEReencodarImagem(buffer) {
  const fileTypeFromBuffer = await carregarFileType();
  const tipoDetectado = await fileTypeFromBuffer(buffer);
  if (!tipoDetectado || !FORMATOS_PERMITIDOS.has(tipoDetectado.ext)) {
    const erro = new Error('Formato de imagem nao suportado. Envie JPG, PNG ou WEBP.');
    erro.status = 400;
    throw erro;
  }

  // Reencodar via sharp descarta qualquer coisa que nao seja pixel de
  // imagem (metadados EXIF, payload escondido, script embutido etc.) e
  // redimensiona para um tamanho maximo razoavel de avatar. A miniatura
  // sai da mesma imagem original enviada, pelo mesmo processo de limpeza.
  // Decodifica UMA vez (limite de pixels contra imagem-bomba: arquivo pequeno
  // que descomprime em dezenas de milhares de pixels por lado) e deriva a
  // miniatura da imagem principal ja reduzida.
  let bufferLimpo; let bufferMiniatura;
  try {
    bufferLimpo = await sharp(buffer, { limitInputPixels: MAX_PIXELS_ENTRADA })
      .rotate() // aplica a orientacao EXIF antes de descarta-la
      .resize(TAMANHO_AVATAR, TAMANHO_AVATAR, { fit: 'cover' })
      .webp({ quality: 85 })
      .toBuffer();
    bufferMiniatura = await sharp(bufferLimpo)
      .resize(TAMANHO_MINIATURA, TAMANHO_MINIATURA, { fit: 'cover' })
      .webp({ quality: 80 })
      .toBuffer();
  } catch (e) {
    console.error('Falha ao processar imagem do avatar:', e.message);
    const erro = new Error('Nao foi possivel processar esta imagem. Envie outra (JPG, PNG ou WEBP).');
    erro.status = 400;
    throw erro;
  }

  const nomeArquivo = `${uuidv4()}.webp`;
  return {
    buffer: bufferLimpo,
    nomeArquivo,
    contentType: 'image/webp',
    bufferMiniatura,
    nomeMiniatura: nomeMiniatura(nomeArquivo),
  };
}

module.exports = { MAX_PIXELS_ENTRADA, upload, limitarUploadsAvatar, validarEReencodarImagem, nomeMiniatura };