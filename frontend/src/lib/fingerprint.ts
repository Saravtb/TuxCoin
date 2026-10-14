// Impressao digital do navegador: hash SHA-256 de atributos estaveis, enviado
// so nas chamadas de login. O servidor usa como sinal fraco de risco, nunca
// como identidade. Nao usa canvas, audio nem lista de fontes: so o que o
// navegador ja informa e que muda pouco.
let cache: Promise<string | null> | null = null;

async function calcular(): Promise<string | null> {
  try {
    const n = navigator;
    const partes = [
      Intl.DateTimeFormat().resolvedOptions().timeZone,
      n.language,
      n.languages ? n.languages.join(",") : "",
      n.platform,
      String(n.hardwareConcurrency ?? ""),
      `${screen.width}x${screen.height}x${screen.colorDepth}`,
      String(window.devicePixelRatio ?? ""),
    ];
    const dados = new TextEncoder().encode(partes.join("|"));
    const h = await crypto.subtle.digest("SHA-256", dados);
    return Array.from(new Uint8Array(h)).map((b) => b.toString(16).padStart(2, "0")).join("");
  } catch {
    return null;
  }
}

export function impressaoDoNavegador(): Promise<string | null> {
  if (!cache) cache = calcular();
  return cache;
}

export async function cabecalhoFingerprint(): Promise<Record<string, string>> {
  const fp = await impressaoDoNavegador();
  return fp ? { "X-Fingerprint": fp } : {};
}
