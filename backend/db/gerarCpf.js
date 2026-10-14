// Gera CPFs FICTÍCIOS validos (digitos verificadores corretos) para testar o
// cadastro. Nao consulta nada e nao grava nada.  npm run gerar-cpf -- [quantidade]
const { gerarCpf } = require('../src/dadosPessoais');

const n = Math.min(Math.max(parseInt(process.argv[2], 10) || 1, 1), 50);
for (let i = 0; i < n; i += 1) {
  const c = gerarCpf();
  console.log(`${c.slice(0, 3)}.${c.slice(3, 6)}.${c.slice(6, 9)}-${c.slice(9)}`);
}
