// Prova de trabalho do login (anti-robo, sem terceiro). O servidor manda um
// desafio (sal, validade, dificuldade, assinatura); aqui se procura um numero
// (nonce) tal que SHA-256("<sal>:<nonce>") comece com `dificuldade` bits zero.
// Nada sai do navegador alem da resposta ao proprio servidor.
export interface DesafioProva {
  sal: string;
  expira: number;
  dificuldade: number;
  assinatura: string;
}

function zerosIniciais(bytes: Uint8Array): number {
  let n = 0;
  for (const b of bytes) {
    if (b === 0) { n += 8; continue; }
    n += Math.clz32(b) - 24;
    break;
  }
  return n;
}

export function desafioValido(d: unknown): d is DesafioProva {
  const x = d as DesafioProva | null;
  return !!x && typeof x.sal === "string" && typeof x.assinatura === "string"
    && Number.isInteger(x.expira) && Number.isInteger(x.dificuldade)
    && x.dificuldade >= 8 && x.dificuldade <= 24;
}

// Devolve o valor do cabecalho X-Prova. Trabalha em lotes e cede a vez ao
// navegador entre eles, para a pagina nao travar. Desiste depois de ~16x o
// trabalho esperado (azar estatistico ou desafio absurdo).
export async function resolverProva(d: DesafioProva): Promise<string> {
  if (typeof crypto === "undefined" || !crypto.subtle) throw new Error("Seu navegador não consegue fazer a verificação de segurança.");
  const enc = new TextEncoder();
  const LOTE = 256;
  const limite = 2 ** d.dificuldade * 16;
  for (let base = 0; base < limite; base += LOTE) {
    const lote = await Promise.all(
      Array.from({ length: LOTE }, (_, i) => crypto.subtle.digest("SHA-256", enc.encode(`${d.sal}:${base + i}`)))
    );
    for (let i = 0; i < LOTE; i++) {
      if (zerosIniciais(new Uint8Array(lote[i])) >= d.dificuldade) {
        return `${d.sal}.${d.expira}.${d.dificuldade}.${d.assinatura}.${base + i}`;
      }
    }
    await new Promise((ok) => setTimeout(ok, 0));
  }
  throw new Error("Não foi possível concluir a verificação de segurança. Tente de novo.");
}
