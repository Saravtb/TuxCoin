"use client";
import { useEffect, useRef, useState } from "react";
import { ArrowLeftRight, Eye, EyeOff, Wallet, type LucideIcon } from "lucide-react";
import { formatarReais } from "@/lib/utils";

interface StatCardsProps {
  saldo: number;
  transferenciasHoje: number;
}

// Conta do valor anterior ate o novo em ~0,8 s (desacelerando no fim).
// Com "reduzir movimento" ligado, pula direto para o valor final.
function useContagem(alvo: number, ativo: boolean) {
  const [valor, setValor] = useState(0);
  const atual = useRef(0);
  useEffect(() => {
    // Oculto: a proxima revelacao conta de novo a partir do zero.
    if (!ativo) { atual.current = 0; return; }
    const inicio = atual.current;
    const imediato = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const t0 = performance.now();
    let quadro = 0;
    const passo = (t: number) => {
      const p = imediato ? 1 : Math.min(1, (t - t0) / 800);
      const v = Math.round(inicio + (alvo - inicio) * (1 - Math.pow(1 - p, 3)));
      atual.current = v;
      setValor(v);
      if (p < 1) quadro = requestAnimationFrame(passo);
    };
    quadro = requestAnimationFrame(passo);
    return () => cancelAnimationFrame(quadro);
  }, [alvo, ativo]);
  return ativo ? valor : 0;
}

const CARD =
  "cartao-vivo flex items-center gap-5 rounded-2xl border border-[#e3a943]/70 bg-[#0d0d10]/85 backdrop-blur-sm px-5 py-5 sm:px-7 sm:py-6 shadow-[0_0_26px_rgba(227,169,67,0.12)]";

function Icone({ icon: Icon }: { icon: LucideIcon }) {
  return (
    <div className="flex h-14 w-14 sm:h-16 sm:w-16 flex-shrink-0 items-center justify-center rounded-xl bg-[#e3a943]/15">
      <Icon size={30} strokeWidth={1.75} className="text-[#e3a943]" />
    </div>
  );
}

export function StatCards({ saldo, transferenciasHoje }: StatCardsProps) {
  const [oculto, setOculto] = useState(true);
  const saldoAnimado = useContagem(saldo, !oculto);
  const transferenciasAnimadas = useContagem(transferenciasHoje, true);

  return (
    <div className="cascata grid grid-cols-1 lg:grid-cols-2 gap-5 items-stretch mb-5">
      <div className={CARD}>
        <Icone icon={Wallet} />
        <div className="min-w-0 flex-1">
          <p className="text-sm text-[#d0d0d6] mb-1.5">Saldo em conta</p>
          <p key={oculto ? "oculto" : "visivel"} className="anim-revelar text-3xl sm:text-4xl font-extrabold tracking-tight truncate">
            {oculto ? "R$ ••••••" : formatarReais(saldoAnimado)}
          </p>
        </div>
        <div className="flex items-center self-stretch border-l border-white/15 pl-5 sm:pl-8 sm:pr-3">
          <button
            onClick={() => setOculto(!oculto)}
            aria-label={oculto ? "Mostrar saldo" : "Ocultar saldo"}
            className="text-white hover:text-[#e3a943] hover:scale-110 active:scale-95 transition-all"
          >
            {oculto ? <EyeOff size={28} /> : <Eye size={28} />}
          </button>
        </div>
      </div>

      <div className={CARD}>
        <Icone icon={ArrowLeftRight} />
        <div className="min-w-0">
          <p className="text-sm text-[#d0d0d6] mb-1.5">Transferências hoje</p>
          <p className="text-3xl sm:text-4xl font-extrabold">{transferenciasAnimadas}</p>
        </div>
      </div>
    </div>
  );
}
