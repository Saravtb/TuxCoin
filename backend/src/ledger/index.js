module.exports = {
  ...require('./moverSaldo'),
  ...require('./estorno'),
  ...require('./reconciliar'),
  ErroMover: require('./erros').ErroMover,
  config: require('./config'),
};
