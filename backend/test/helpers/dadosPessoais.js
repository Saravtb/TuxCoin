// Dados pessoais validos para os testes que passam pelo cadastro. O CPF e novo
// a cada chamada (o banco aceita um CPF por conta).
const { gerarCpf } = require('../../src/dadosPessoais');

function dadosValidos(extra = {}) {
  return {
    cpf: gerarCpf(), dataNascimento: '1990-05-17', telefone: '(11) 91234-5678',
    cep: '01310-100', logradouro: 'Avenida Paulista', numero: '1000', complemento: 'Apto 12',
    bairro: 'Bela Vista', cidade: 'São Paulo', uf: 'SP', ...extra,
  };
}

module.exports = { dadosValidos };
