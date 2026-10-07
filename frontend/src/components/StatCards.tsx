"use client";
import { useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import { formatarReais } from "@/lib/utils";

interface StatCardsProps {
  saldo: number;
  transacoesHoje: number;
}

export function StatCards({ saldo, transacoesHoje }: StatCardsProps) {
  const [oculto, setOculto] = useState(true);

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-6">
      <div className="bg-[#e3a943] rounded-xl p-5 shadow-sm">
        <div className="flex items-center justify-between mb-2">
          <p className="text-sm text-black/70">Saldo em conta</p>
          <button onClick={() => setOculto(!oculto)} className="text-black/60 hover:text-black transition-colors">
            {oculto ? <EyeOff size={16} /> : <Eye size={16} />}
          </button>
        </div>
        <p className="text-2xl font-extrabold text-black">{oculto ? "••••••" : formatarReais(saldo)}</p>
      </div>
      <div className="bg-white border border-[--border] rounded-xl p-5 shadow-sm">
        <p className="text-sm text-[--muted-foreground] mb-2">Transações hoje</p>
        <p className="text-2xl font-extrabold text-[--foreground]">{transacoesHoje}</p>
      </div>
    </div>
  );
}
