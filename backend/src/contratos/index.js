// Ponto unico dos contratos entre os blocos (roadmap, secao 3). Quem usa um
// bloco importa daqui, e a implementacao real entra depois sem mudar o chamador.
module.exports = {
  risco: require('./risco'),
  stepup: require('./stepup'),
  emailProvider: require('./emailProvider'),
  geo: require('./geo'),
  notificacoes: require('./notificacoes'),
};
