// Limites e tipos do livro-razao (roadmap 4.4 e secao 7). Valores de
// partida: ajustam-se depois de ver dados reais. Tudo em centavos inteiros.
const num = (nome, padrao) => {
  const v = Number.parseInt(process.env[nome], 10);
  return Number.isSafeInteger(v) && v > 0 ? v : padrao;
};

module.exports = {
  LIMITE_OPERACAO_CENTAVOS: num('LIMITE_OPERACAO_CENTAVOS', 500000), // R$ 5.000,00
  LIMITE_DIARIO_CENTAVOS: num('LIMITE_DIARIO_CENTAVOS', 1000000),     // R$ 10.000,00
  // Tipos que mexem em dinheiro do cliente e contam no limite diario.
  TIPOS_COM_LIMITE: ['transferencia', 'pagamento_qr'],
  TIPOS: ['transferencia', 'pagamento_qr', 'aplicacao', 'resgate', 'cofrinho_entrada',
    'cofrinho_saida', 'rendimento', 'saldo_inicial', 'estorno'],
  CHAVE_IDEMPOTENCIA: /^[A-Za-z0-9_-]{8,80}$/,
  FUSO_DIA: 'America/Sao_Paulo',
};
