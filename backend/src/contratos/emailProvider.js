// Contrato do provedor de e-mail (roadmap 4.1). Provedor SIMULADO: guarda a
// mensagem numa caixa de saida em memoria e escreve no log. Prova o fluxo
// (codigo, expiracao, tentativas), nao a posse do e-mail.
//
// Em producao o provedor simulado so liga com EMAIL_PROVIDER=simulado
// explicito, e o conteudo do codigo nunca vai para o log.
const { emDesenvolvimento } = require('../ambiente');
const acs = require('../email/acs');
const caixaDeSaida = [];

// EMAIL_PROVIDER=acs: envio real pelo Azure Communication Services (so vale se
// a conexao e o remetente estiverem configurados; senao o fluxo fica fechado).
function usaAcs() {
  return process.env.EMAIL_PROVIDER === 'acs';
}

function permitido() {
  if (usaAcs()) return acs.configurado();
  if (emDesenvolvimento()) return true;
  return process.env.EMAIL_PROVIDER === 'simulado';
}

const TEXTOS = {
  cadastro: {
    assunto: 'Seu código de verificação TuxCoin',
    abertura: 'Seu código de verificação do TuxCoin é:',
    aviso: 'Se você não pediu este código, ignore esta mensagem. Ninguém consegue criar uma conta com ele sem acesso a este e-mail.',
  },
  redefinicao: {
    assunto: 'Código para redefinir sua senha TuxCoin',
    abertura: 'Use este código para redefinir a senha da sua conta TuxCoin:',
    aviso: 'Se não foi você que pediu, ignore esta mensagem. Nunca compartilhe este código com ninguém.',
  },
};

function montarMensagem(codigo, { finalidade = 'cadastro', validadeMin = 10, assunto } = {}) {
  const t = TEXTOS[finalidade] || TEXTOS.cadastro;
  const texto = `${t.abertura} ${codigo}\n\nEle vale por ${validadeMin} minutos.\n\n${t.aviso}\n\nTuxCoin é um projeto de estudo, sem dinheiro real.`;
  const html = `<p>${t.abertura}</p><p style="font-size:24px;letter-spacing:6px;font-family:monospace"><strong>${codigo}</strong></p>`
    + `<p>Ele vale por ${validadeMin} minutos.</p><p>${t.aviso}</p><p style="color:#666">TuxCoin é um projeto de estudo, sem dinheiro real.</p>`;
  return { assunto: assunto || t.assunto, texto, html };
}

async function enviarCodigo(email, codigo, opcoes = {}) {
  if (!permitido()) {
    throw new Error('Provedor de e-mail nao configurado (defina EMAIL_PROVIDER=simulado ou acs).');
  }
  const { assunto: assuntoPedido, ...resto } = opcoes;
  const m = montarMensagem(codigo, { ...resto, assunto: assuntoPedido });
  if (usaAcs()) {
    await acs.enviar({ para: email, assunto: m.assunto, texto: m.texto, html: m.html });
    // Nunca o codigo no log.
    console.log(`[email acs] enviado para ${acs.mascarar(email)}: ${m.assunto}`);
    return { enviado: true, simulado: false };
  }
  const assunto = m.assunto;
  const msg = { email, assunto, codigo, enviadaEm: new Date().toISOString() };
  caixaDeSaida.push(msg);
  if (caixaDeSaida.length > 200) caixaDeSaida.shift();
  if (!emDesenvolvimento()) {
    console.log(`[email simulado] enviado para ${email}: ${assunto}`);
  } else {
    console.log(`[email simulado] para ${email}: ${assunto} codigo=${codigo}`);
  }
  return { enviado: true, simulado: true };
}

// Usado so em testes e na tela de apoio do ambiente de desenvolvimento.
function ultimaMensagemPara(email) {
  for (let i = caixaDeSaida.length - 1; i >= 0; i--) {
    if (caixaDeSaida[i].email === email) return caixaDeSaida[i];
  }
  return null;
}

// Ha um provedor que possa entregar a mensagem? O fluxo de esqueci minha senha
// nunca usa modo demonstracao (o codigo na tela seria tomada de conta), entao
// sem provedor ele fica indisponivel.
function disponivel() {
  return permitido();
}

module.exports = { enviarCodigo, ultimaMensagemPara, disponivel, montarMensagem };
