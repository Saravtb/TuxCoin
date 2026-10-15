import { Raleway } from "next/font/google";

const raleway = Raleway({ subsets: ["latin"] });

// Tela cheia enquanto o layout confere a sessao e busca o cliente. Como nao
// ha progresso real para medir, a barra avanca rapido no comeco e vai
// desacelerando perto do fim, sem nunca chegar a 100% sozinha.
export function TelaCarregando() {
  return (
    <div
      role="status"
      aria-live="polite"
      className={`${raleway.className} carregando-tela flex min-h-screen flex-col items-center justify-center px-6`}
    >
      <img
        src="/logo-texto.webp"
        alt="TuxCoin"
        className="carregando-logo w-[min(78vw,560px)] h-auto select-none"
        draggable={false}
      />

      <div className="carregando-trilho mt-[clamp(2.5rem,8vh,5.5rem)] w-[min(72vw,460px)]">
        <div className="carregando-barra" />
      </div>

      <p className="mt-8 pl-[0.4em] text-xs sm:text-sm font-medium tracking-[0.4em] text-[#e3a943]">
        CARREGANDO
      </p>
    </div>
  );
}
