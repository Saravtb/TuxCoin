// Envia um e-mail de teste pelo provedor configurado, para conferir a
// configuracao do ACS Email sem passar pelo cadastro.
// Uso (SSH do App Service, em /home/site/wwwroot):  npm run email:testar -- destino@exemplo.com
// O codigo do e-mail de teste e sempre 000000 e nao vale para nada.
require('dotenv').config();
const emailProvider = require('../src/contratos/emailProvider');

async function main() {
  const destino = process.argv[2];
  if (!destino || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(destino)) {
    console.error('Uso: npm run email:testar -- destino@exemplo.com');
    process.exit(2);
  }
  console.log(`Provedor: ${process.env.EMAIL_PROVIDER || '(nao definido)'}; disponivel: ${emailProvider.disponivel()}`);
  if (!emailProvider.disponivel()) {
    console.error('Provedor indisponivel. Para o ACS: EMAIL_PROVIDER=acs, ACS_EMAIL_CONNECTION_STRING e ACS_EMAIL_REMETENTE.');
    process.exit(1);
  }
  try {
    const r = await emailProvider.enviarCodigo(destino, '000000', { finalidade: 'cadastro', assunto: 'Teste de e-mail TuxCoin' });
    console.log('Aceito para entrega:', JSON.stringify(r));
    console.log('Confira a caixa de entrada (e o spam). HTTP 202 so quer dizer que o servico aceitou a mensagem.');
  } catch (err) {
    console.error('Falha no envio:', err.message);
    process.exit(1);
  }
}
main();
