// Erros esperados do livro-razao. Quem chama traduz o codigo em resposta
// HTTP; a mensagem e segura para mostrar ao cliente.
class ErroMover extends Error {
  constructor(codigo, mensagem, extra = {}) {
    super(mensagem);
    this.name = 'ErroMover';
    this.codigo = codigo;
    Object.assign(this, extra);
  }
}
module.exports = { ErroMover };
