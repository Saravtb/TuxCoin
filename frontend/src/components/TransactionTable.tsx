"use client";
import Link from "next/link";
import { ArrowDownLeft, ArrowRight, ArrowUpRight, Download, History } from "lucide-react";
import { api, type Transacao } from "@/lib/api";
import { formatarReais } from "@/lib/utils";

interface TransactionTableProps {
  transacoes: Transacao[];
}

const TIPOS: Record<string, { rotulo: string; saida: boolean }> = {
  deposito: { rotulo: "Depósito", saida: false },
  transferencia_enviada: { rotulo: "Transferência enviada", saida: true },
  transferencia_recebida: { rotulo: "Transferência recebida", saida: false },
};

const COLUNAS = ["Data", "Tipo", "Descrição", "Valor", "Saldo após", "Comprovante"];

export function TransactionTable({ transacoes }: TransactionTableProps) {
  async function baixarComprovante(id: number) {
    try {
      const { url } = await api.getComprovante(id);
      window.open(url, "_blank", "noopener,noreferrer");
    } catch {
      alert("Não foi possível obter o comprovante.");
    }
  }

  return (
    <div className="min-w-0 rounded-2xl border border-white/10 bg-[#0d0d10]/85 backdrop-blur-md">
      <div className="flex items-center justify-between gap-4 px-6 pt-6 pb-4">
        <h3 className="flex items-center gap-3 text-lg font-bold">
          <History size={24} className="text-[#e3a943]" /> Últimas transações
        </h3>
        <Link
          href="/transferencias"
          className="flex items-center gap-2 text-sm font-bold text-[#e3a943] hover:text-[#f0bd58] transition-colors whitespace-nowrap"
        >
          Ver todas <ArrowRight size={17} />
        </Link>
      </div>

      <div className="overflow-x-auto px-6 pb-3">
        <table className="w-full min-w-[720px] text-sm">
          <thead>
            <tr className="border-b border-white/10">
              {COLUNAS.map((h) => (
                <th key={h} className="text-left py-3 pr-4 text-xs font-medium uppercase tracking-wide text-[#8c8c94]">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="linhas-cascata">
            {transacoes.length === 0 && (
              <tr>
                <td colSpan={6} className="text-center py-10 text-[#8c8c94]">
                  Nenhuma transação encontrada.
                </td>
              </tr>
            )}
            {transacoes.map((t) => {
              const tipo = TIPOS[t.tipo] ?? { rotulo: t.tipo, saida: false };
              const cor = tipo.saida ? "text-[#f0414b]" : "text-[#3ecf6e]";
              const Seta = tipo.saida ? ArrowUpRight : ArrowDownLeft;
              const data = new Date(t.criado_em);
              return (
                <tr key={t.id} className="border-b border-white/[0.07] last:border-0">
                  <td className="py-4 pr-4 text-[#a9a9b2] whitespace-nowrap leading-relaxed">
                    {data.toLocaleDateString("pt-BR")}
                    <br />
                    {data.toLocaleTimeString("pt-BR")}
                  </td>
                  <td className="py-4 pr-4">
                    <span className={`flex items-center gap-3.5 font-medium ${cor}`}>
                      <span className="w-9 h-9 rounded-full border border-current flex items-center justify-center flex-shrink-0">
                        <Seta size={18} />
                      </span>
                      {tipo.rotulo}
                    </span>
                  </td>
                  <td className="py-4 pr-4 text-[#e4e4e8]">{t.descricao ?? "—"}</td>
                  <td className={`py-4 pr-4 font-bold whitespace-nowrap ${cor}`}>
                    {tipo.saida ? "- " : "+ "}{formatarReais(t.valor_centavos)}
                  </td>
                  <td className="py-4 pr-4 text-[#e4e4e8] whitespace-nowrap">{formatarReais(t.saldo_apos_centavos)}</td>
                  <td className="py-4">
                    {t.comprovante_url ? (
                      <button
                        onClick={() => baixarComprovante(t.id)}
                        className="flex items-center gap-2 font-bold text-[#e3a943] hover:text-[#f0bd58] transition-colors"
                      >
                        <Download size={17} /> Baixar
                      </button>
                    ) : (
                      <span className="text-[#6b6b73]">—</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
