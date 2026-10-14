// Pesos e limiares do motor de risco (roadmap 4.3). Valores de partida: sao
// calibrados no modo observacao, olhando `npm run risco:relatorio`.
const ledger = require('../ledger/config');

const PESOS = Object.freeze({
  dispositivo_novo: 40,
  ip_faixa_nova: 20,
  falhas_recentes: 25,
  sucesso_apos_falhas_ip: 30,
  credential_stuffing: 30,
  agente_diferente: 10,
  horario_fora_padrao: 10,
  viagem_impossivel: 40,
  destinatario_novo: 15,
  valor_perto_do_limite: 10,
  velocidade_nao_humana: 15,
  sessao_navegador_mudou: 40,
  sessao_ip_mudou: 20,
  // Impressao digital do navegador: so sinal, nunca identidade. Peso baixo
  // porque muda com atualizacao de navegador, monitor novo ou modo privado.
  pais_novo: 20,
  // Comportamento: sinal muito fraco (gerenciador de senhas e colagem tambem
  // preenchem na hora). Nunca decide sozinho nem chega perto do limiar.
  preenchimento_instantaneo: 5,
  fingerprint_diferente: 15,
  fingerprint_ausente: 10,
});

module.exports = Object.freeze({
  PESOS,
  // 0..29 permite, 30..59 pede o segundo fator, 60 ou mais nega.
  LIMIAR_STEPUP: 30,
  LIMIAR_NEGAR: 60,
  // No login, a soma de pontos so nega quando ha pelo menos um destes sinais
  // (ou regra dura). Aparelho novo + rede nova (60) sozinhos nao negam: quem
  // troca de celular e entra pelo 4G nao pode ficar de fora da propria conta
  // (nao ha outro caminho de recuperacao). Sem sinal de ataque, vira step-up.
  // Lista vazia desliga o rebaixamento. Nao vale para transferencias.
  LOGIN_NEGAR_COM: ['sucesso_apos_falhas_ip', 'viagem_impossivel', 'credential_stuffing'],
  JANELA_FALHAS_MIN: 15,
  JANELA_STUFFING_MIN: 10,
  FALHAS_CLIENTE: 2,
  // Com o login em imposicao, a partir desta faixa o codigo de recuperacao do
  // MFA nao vale: so o codigo do aplicativo. Fica em 'alto' porque quem perdeu
  // o celular muitas vezes entra de um aparelho novo (suspeito), e hoje nao
  // existe outro caminho de recuperacao de conta.
  RECUPERACAO_RECUSADA_A_PARTIR: 'alto',
  // Rigor leve do login (aviso ao dono + atraso na resposta) a partir desta faixa.
  RIGOR_LOGIN_A_PARTIR: 'alto',
  ATRASO_LOGIN_MS: { alto: 2000, muito_alto: 5000 },
  // Abaixo disto, do primeiro foco no formulario ao envio da senha, nao e digitacao.
  PREENCHIMENTO_MIN_MS: 1500,
  FALHAS_IP: 3,
  EMAILS_DISTINTOS_STUFFING: 5,
  VELOCIDADE_MAX_KMH: 900,
  DISTANCIA_MIN_KM: 100,
  DIAS_HISTORICO: 90,
  SESSOES_MIN_HORARIO: 5,
  FOLGA_HORARIO_H: 3,
  SEGUNDOS_VELOCIDADE: 10,
  PERTO_LIMITE_PCT: 80,
  // Regra dura: com a senha trocada nas ultimas 24 h, transferencia a partir
  // deste valor e negada, qualquer que seja a soma dos pontos.
  CREDENCIAL_RECENTE_H: 24,
  VALOR_ALTO_CENTAVOS: 100000, // R$ 1.000,00
  LIMITE_OPERACAO_CENTAVOS: ledger.LIMITE_OPERACAO_CENTAVOS,
  // No maximo uma notificacao de atividade incomum por cliente por janela.
  NOTIFICAR_A_CADA_MIN: 60,
  ACOES_AVALIADAS: ['transferencia', 'pagamento_qr'],
  FUSO: ledger.FUSO_DIA,
});
