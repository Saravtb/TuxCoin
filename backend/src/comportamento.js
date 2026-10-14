// Sinal de comportamento no login (roadmap 4.3). O front manda
// X-Comportamento: t=<ms>;k=<teclas>, medido do primeiro foco no formulario ate
// o envio da senha. E sinal FRACO e facil de forjar: gerenciador de senhas e
// colagem tambem preenchem na hora. So soma poucos pontos.
const FORMATO = /^t=(\d{1,7});k=(\d{1,5})$/;

function lerComportamento(req) {
  const v = req.get('X-Comportamento');
  const m = typeof v === 'string' ? FORMATO.exec(v) : null;
  return m ? { tempoMs: Number(m[1]), teclas: Number(m[2]) } : null;
}

module.exports = { lerComportamento };
