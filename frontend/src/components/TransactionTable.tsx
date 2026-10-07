"use client";
import { api, type Transacao } from "@/lib/api";
import { formatarReais } from "@/lib/utils";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

interface TransactionTableProps {
  transacoes: Transacao[];
}

const TIPO_LABEL: Record<string, string> = {
  deposito: "Depósito",
  transferencia_enviada: "Transferência enviada",
  transferencia_recebida: "Transferência recebida",
};

export function TransactionTable({ transacoes }: TransactionTableProps) {
  async function baixarComprovante(id: number) {
    try {
      const { url } = await api.getComprovante(id);
      window.open(url, "_blank");
    } catch {
      alert("Não foi possível obter o comprovante.");
    }
  }

  return (
    <Card className="min-w-0">
      <CardHeader>
        <CardTitle>Últimas transações</CardTitle>
      </CardHeader>
      <CardContent className="p-0">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead>
              <tr className="border-b border-[--border]">
                {["Data", "Tipo", "Descrição", "Valor", "Saldo após", "Comprovante"].map((h) => (
                  <th key={h} className="text-left px-5 py-3 text-[--muted-foreground] font-semibold bg-[#f7f7f7] text-xs">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {transacoes.length === 0 && (
                <tr>
                  <td colSpan={6} className="text-center py-8 text-[--muted-foreground]">
                    Nenhuma transação encontrada.
                  </td>
                </tr>
              )}
              {transacoes.map((t) => (
                <tr key={t.id} className="border-b border-[#f2f2f2] last:border-0 hover:bg-[#fafafa] transition-colors">
                  <td className="px-5 py-3 text-[#555] whitespace-nowrap">
                    {new Date(t.criado_em).toLocaleString("pt-BR")}
                  </td>
                  <td className="px-5 py-3">
                    <span className={
                      t.tipo === "deposito"
                        ? "text-green-600 font-medium"
                        : t.tipo === "transferencia_enviada"
                        ? "text-red-500 font-medium"
                        : "text-blue-600 font-medium"
                    }>
                      {TIPO_LABEL[t.tipo] ?? t.tipo}
                    </span>
                  </td>
                  <td className="px-5 py-3 text-[#555]">{t.descricao ?? "—"}</td>
                  <td className="px-5 py-3 font-semibold">
                    {t.tipo === "transferencia_enviada" ? "-" : "+"}{formatarReais(t.valor_centavos)}
                  </td>
                  <td className="px-5 py-3 text-[#555]">{formatarReais(t.saldo_apos_centavos)}</td>
                  <td className="px-5 py-3">
                    {t.comprovante_url ? (
                      <button
                        onClick={() => baixarComprovante(t.id)}
                        className="text-[#e3a943] hover:underline font-medium text-xs"
                      >
                        baixar
                      </button>
                    ) : (
                      <span className="text-[#ccc]">—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </CardContent>
    </Card>
  );
}
