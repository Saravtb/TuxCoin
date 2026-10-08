"use client";
import { useState } from "react";
import { ArrowLeftRight, Eye, EyeOff, Wallet } from "lucide-react";
import { formatarReais } from "@/lib/utils";

interface StatCardsProps {
  saldo: number;
  transferenciasHoje: number;
}

export function StatCards({ saldo, transferenciasHoje }: StatCardsProps) {
  const [oculto, setOculto] = useState(true);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-stretch mb-5">
      <div className="relative overflow-hidden rounded-2xl border border-[#e3a943]/70 bg-[#0d0d10]/90 p-6 sm:p-7 shadow-[0_0_26px_rgba(227,169,67,0.18)]">
        <div className="relative">
          <div className="flex items-center justify-between mb-3">
            <p className="flex items-center gap-2.5 text-sm text-[#c9c9cf]">
              <Wallet size={18} className="text-[#e3a943]" /> Saldo em conta
            </p>
            <button
              onClick={() => setOculto(!oculto)}
              aria-label={oculto ? "Mostrar saldo" : "Ocultar saldo"}
              className="text-[#e3a943] hover:text-[#f0bd58] transition-colors"
            >
              {oculto ? <EyeOff size={18} /> : <Eye size={18} />}
            </button>
          </div>
          <p className="text-2xl sm:text-3xl font-extrabold tracking-tight">
            {oculto ? "R$ ••••••" : formatarReais(saldo)}
          </p>
        </div>
      </div>

      <div className="relative overflow-hidden rounded-2xl border border-[#e3a943]/30 bg-[#111114]/85 backdrop-blur-sm p-6 sm:p-7">
        <ArrowLeftRight
          size={84}
          strokeWidth={1.5}
          className="absolute right-10 top-1/2 -translate-y-1/2 text-[#e3a943] opacity-10 pointer-events-none"
        />
        <div className="relative">
          <p className="flex items-center gap-2.5 text-sm text-[#c9c9cf] mb-3">
            <ArrowLeftRight size={18} className="text-[#e3a943]" /> Transferências hoje
          </p>
          <p className="text-2xl sm:text-3xl font-extrabold">{transferenciasHoje}</p>
        </div>
      </div>
    </div>
  );
}
