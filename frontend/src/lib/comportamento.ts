// Sinal de comportamento no login: quanto tempo a pessoa levou entre a primeira
// interacao com o formulario e o envio da senha, e quantas teclas apertou. Vai
// no cabecalho X-Comportamento so nas chamadas de login. E um sinal FRACO: o
// gerenciador de senhas e a colagem preenchem tudo na hora, e quem automatiza
// bem imita digitacao. O servidor so usa para somar poucos pontos.
let inicio: number | null = null;
let teclas = 0;
let medida: string | null = null;

export function iniciarMedicao(): void {
  if (inicio === null) inicio = performance.now();
}

export function registrarTecla(): void {
  iniciarMedicao();
  teclas += 1;
}

// Chamada no envio da senha: fecha a medicao e zera para a proxima tentativa.
// A medida fica guardada para acompanhar o passo do segundo fator, que e onde
// o motor avalia o risco das contas com MFA.
export function medirEnvio(): void {
  const ms = inicio === null ? 0 : Math.round(performance.now() - inicio);
  medida = `t=${Math.min(ms, 3_600_000)};k=${Math.min(teclas, 10_000)}`;
  inicio = null;
  teclas = 0;
}

export function cabecalhoComportamento(): Record<string, string> {
  return medida ? { "X-Comportamento": medida } : {};
}
