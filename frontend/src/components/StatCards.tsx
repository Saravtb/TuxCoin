import { formatarReais } from "@/lib/utils";

interface StatCardsProps {
  saldo: number;
  transacoesHoje: number;
  totalTransferido: number;
}

export function StatCards({ saldo, transacoesHoje, totalTransferido }: StatCardsProps) {
  return (
    <div className="grid grid-cols-3 gap-4 mb-6">
      <div className="bg-[#f5c518] rounded-xl p-5 shadow-sm">
        <p className="text-sm text-black/70 mb-2">Saldo em conta</p>
        <p className="text-2xl font-extrabold text-black">{formatarReais(saldo)}</p>
      </div>
      <div className="bg-white border border-[--border] rounded-xl p-5 shadow-sm">
        <p className="text-sm text-[--muted-foreground] mb-2">Transações hoje</p>
        <p className="text-2xl font-extrabold text-[--foreground]">{transacoesHoje}</p>
      </div>
      <div className="bg-white border border-[--border] rounded-xl p-5 shadow-sm">
        <p className="text-sm text-[--muted-foreground] mb-2">Total transferido</p>
        <p className="text-2xl font-extrabold text-[--foreground]">{formatarReais(totalTransferido)}</p>
      </div>
    </div>
  );
}
