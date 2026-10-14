// Contrato do provedor de e-mail (roadmap 4.1). Provedor SIMULADO: guarda a
// mensagem numa caixa de saida em memoria e escreve no log. Prova o fluxo
// (codigo, expiracao, tentativas), nao a posse do e-mail.
//
// Em producao o provedor simulado so liga com EMAIL_PROVIDER=simulado
// explicito, e o conteudo do codigo nunca vai para o log.
const { emDesenvolvimento } = require('../ambiente');
const caixaDeSaida = [];

function permitido() {
  if (emDesenvolvimento()) return true;
  return process.env.EMAIL_PROVIDER === 'simulado';
}

async function enviarCodigo(email, codigo, { assunto = 'Codigo de verificacao TuxCoin' } = {}) {
  if (!permitido()) {
    throw new Error('Provedor de e-mail nao configurado (defina EMAIL_PROVIDER=simulado).');
  }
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

module.exports = { enviarCodigo, ultimaMensagemPara, disponivel };
