"use client";
import { useEffect, useState } from "react";
import { ArrowUpRight, ArrowDownLeft, ChevronLeft, ChevronRight, ArrowLeftRight, FileText } from "lucide-react";
import { api, type Transacao } from "@/lib/api";
import { formatarReais } from "@/lib/utils";
import { Card, CardContent } from "@/components/ui/card";

const POR_PAGINA = 10;

const PERIODOS = [
  { label: "7 dias",  dias: 7 },
  { label: "30 dias", dias: 30 },
  { label: "90 dias", dias: 90 },
  { label: "Todos",   dias: 0 },
];

const TIPOS = [
  { label: "Todos",     value: "todos" },
  { label: "Enviadas",  value: "transferencia_enviada" },
  { label: "Recebidas", value: "transferencia_recebida" },
];

function Badge({ tipo }: { tipo: string }) {
  const enviada = tipo === "transferencia_enviada";
  return (
    <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold ${
      enviada ? "bg-red-100 text-red-600" : "bg-green-100 text-green-700"
    }`}>
      {enviada ? <ArrowUpRight size={11} /> : <ArrowDownLeft size={11} />}
      {enviada ? "Enviada" : "Recebida"}
    </span>
  );
}

function SegmentedControl({ options, value, onChange }: {
  options: { label: string; value: string | number }[];
  value: string | number;
  onChange: (v: string | number) => void;
}) {
  return (
    <div className="flex items-center gap-0.5 bg-[#f4f4f5] rounded-xl p-1">
      {options.map((o) => (
        <button
          key={o.value}
          onClick={() => onChange(o.value)}
          className={`px-3.5 py-1.5 rounded-lg text-xs font-medium transition-all duration-150 ${
            value === o.value
              ? "bg-white text-[#111] shadow-sm font-semibold"
              : "text-[#888] hover:text-[#555]"
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export default function TransferenciasPage() {
  const [transacoes, setTransacoes] = useState<Transacao[]>([]);
  const [periodo, setPeriodo] = useState<number>(30);
  const [tipo, setTipo] = useState("todos");
  const [pagina, setPagina] = useState(1);

  useEffect(() => {
    api.getTransacoes()
      .then((txs) => setTransacoes(txs.filter(
        (t) => t.tipo === "transferencia_enviada" || t.tipo === "transferencia_recebida"
      )))
      .catch(() => {});
  }, []);

  async function baixarComprovante(id: number) {
    try {
      const { url } = await api.getComprovante(id);
      window.open(url, "_blank");
    } catch {
      alert("Comprovante não disponível.");
    }
  }

  const agora = new Date();
  const filtradas = transacoes.filter((t) => {
    if (tipo !== "todos" && t.tipo !== tipo) return false;
    if (periodo > 0) {
      const limite = new Date(agora);
      limite.setDate(limite.getDate() - periodo);
      if (new Date(t.criado_em) < limite) return false;
    }
    return true;
  });

  const totalPaginas = Math.max(1, Math.ceil(filtradas.length / POR_PAGINA));
  const paginaAtual  = Math.min(pagina, totalPaginas);
  const exibidas     = filtradas.slice((paginaAtual - 1) * POR_PAGINA, paginaAtual * POR_PAGINA);

  const filtradaPorPeriodo = transacoes.filter((t) => {
    if (periodo === 0) return true;
    const limite = new Date(agora);
    limite.setDate(limite.getDate() - periodo);
    return new Date(t.criado_em) >= limite;
  });
  const totalEnviado  = filtradaPorPeriodo.filter((t) => t.tipo === "transferencia_enviada").reduce((s, t) => s + t.valor_centavos, 0);
  const totalRecebido = filtradaPorPeriodo.filter((t) => t.tipo === "transferencia_recebida").reduce((s, t) => s + t.valor_centavos, 0);


  const pageNumbers = Array.from({ length: totalPaginas }, (_, i) => i + 1)
    .filter((n) => n === 1 || n === totalPaginas || Math.abs(n - paginaAtual) <= 1)
    .reduce<(number | "...")[]>((acc, n, i, arr) => {
      if (i > 0 && n - (arr[i - 1] as number) > 1) acc.push("...");
      acc.push(n);
      return acc;
    }, []);

  return (
    <>
      {/* Header */}
      <div className="mb-7 flex items-center gap-3">
        <div className="w-10 h-10 rounded-xl bg-[#f5c518] flex items-center justify-center flex-shrink-0">
          <ArrowLeftRight size={18} className="text-black" />
        </div>
        <div>
          <h2 className="text-xl font-bold text-[#111]">Transferências</h2>
          <p className="text-sm text-[#888]">Histórico de transferências enviadas e recebidas.</p>
        </div>
      </div>

      {/* Resumo */}
      <div className="grid grid-cols-2 gap-4 mb-6">
        <div className="bg-white rounded-2xl border border-[#f0f0f0] p-5 flex items-center gap-4 shadow-sm">
          <div className="w-11 h-11 rounded-xl bg-red-50 flex items-center justify-center flex-shrink-0">
            <ArrowUpRight size={20} className="text-red-500" />
          </div>
          <div>
            <p className="text-xs text-[#999] font-medium uppercase tracking-wide">Total enviado</p>
            <p className="text-xl font-extrabold text-red-500 mt-0.5">{formatarReais(totalEnviado)}</p>
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-[#f0f0f0] p-5 flex items-center gap-4 shadow-sm">
          <div className="w-11 h-11 rounded-xl bg-green-50 flex items-center justify-center flex-shrink-0">
            <ArrowDownLeft size={20} className="text-green-600" />
          </div>
          <div>
            <p className="text-xs text-[#999] font-medium uppercase tracking-wide">Total recebido</p>
            <p className="text-xl font-extrabold text-green-600 mt-0.5">{formatarReais(totalRecebido)}</p>
          </div>
        </div>
      </div>

      {/* Tabela */}
      <Card className="overflow-hidden shadow-sm">
        {/* Barra de filtros */}
        <div className="px-5 py-4 border-b border-[#f2f2f2] flex flex-wrap items-center justify-between gap-3 bg-white">
          <SegmentedControl
            options={TIPOS}
            value={tipo}
            onChange={(v) => { setTipo(v as string); setPagina(1); }}
          />
          <SegmentedControl
            options={PERIODOS.map((p) => ({ label: p.label, value: p.dias }))}
            value={periodo}
            onChange={(v) => { setPeriodo(v as number); setPagina(1); }}
          />
        </div>

        <CardContent className="p-0">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-[#f0f0f0] bg-[#fafafa]">
                <th className="text-left px-5 py-3 text-xs text-[#aaa] font-semibold w-10"></th>
                <th className="text-left px-5 py-3 text-xs text-[#aaa] font-semibold">Tipo</th>
                <th className="text-left px-5 py-3 text-xs text-[#aaa] font-semibold">Descrição</th>
                <th className="text-left px-5 py-3 text-xs text-[#aaa] font-semibold">Data</th>
                <th className="text-right px-5 py-3 text-xs text-[#aaa] font-semibold">Valor</th>
                <th className="text-center px-5 py-3 text-xs text-[#aaa] font-semibold">Comprovante</th>
              </tr>
            </thead>
            <tbody>
              {exibidas.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-16 text-center">
                    <div className="flex flex-col items-center gap-2 text-[#bbb]">
                      <ArrowLeftRight size={32} strokeWidth={1.5} />
                      <p className="text-sm">Nenhuma transferência encontrada</p>
                    </div>
                  </td>
                </tr>
              )}
              {exibidas.map((t) => (
                <tr
                  key={t.id}
                  className="border-b border-[#f7f7f7] last:border-0 hover:bg-[#fafafa] transition-colors group"
                >
                  <td className="px-5 py-4">
                    <div className={`w-9 h-9 rounded-xl flex items-center justify-center transition-transform group-hover:scale-105 ${
                      t.tipo === "transferencia_enviada" ? "bg-red-100" : "bg-green-100"
                    }`}>
                      {t.tipo === "transferencia_enviada"
                        ? <ArrowUpRight size={16} className="text-red-500" />
                        : <ArrowDownLeft size={16} className="text-green-600" />}
                    </div>
                  </td>
                  <td className="px-5 py-4">
                    <Badge tipo={t.tipo} />
                  </td>
                  <td className="px-5 py-4 text-[#555] max-w-xs truncate">{t.descricao ?? "—"}</td>
                  <td className="px-5 py-4 text-[#999] whitespace-nowrap text-xs">
                    {new Date(t.criado_em).toLocaleDateString("pt-BR", {
                      day: "2-digit", month: "short", year: "numeric",
                    })}
                  </td>
                  <td className={`px-5 py-4 text-right font-bold tabular-nums ${
                    t.tipo === "transferencia_enviada" ? "text-red-500" : "text-green-600"
                  }`}>
                    {t.tipo === "transferencia_enviada" ? "−" : "+"}{formatarReais(t.valor_centavos)}
                  </td>
                  <td className="px-5 py-4 text-center">
                    {t.comprovante_url ? (
                      <button
                        onClick={() => baixarComprovante(t.id)}
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#f5c518] hover:text-yellow-600 transition-colors"
                      >
                        <FileText size={13} />
                        PDF
                      </button>
                    ) : (
                      <span className="text-[#ddd]">—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </CardContent>

        {/* Paginação */}
        {totalPaginas > 1 && (
          <div className="flex items-center justify-between px-5 py-3.5 border-t border-[#f2f2f2] bg-[#fafafa]">
            <p className="text-xs text-[#999]">
              {filtradas.length} resultado{filtradas.length !== 1 ? "s" : ""} · página {paginaAtual} de {totalPaginas}
            </p>
            <div className="flex items-center gap-1">
              <button
                onClick={() => setPagina((p) => Math.max(1, p - 1))}
                disabled={paginaAtual === 1}
                className="w-8 h-8 flex items-center justify-center rounded-lg border border-[#e5e5e5] bg-white hover:bg-[#f4f4f5] disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
              >
                <ChevronLeft size={14} />
              </button>
              {pageNumbers.map((item, i) =>
                item === "..." ? (
                  <span key={`e${i}`} className="w-8 h-8 flex items-center justify-center text-xs text-[#aaa]">…</span>
                ) : (
                  <button
                    key={item}
                    onClick={() => setPagina(item as number)}
                    className={`w-8 h-8 flex items-center justify-center rounded-lg text-xs font-semibold transition-colors ${
                      paginaAtual === item
                        ? "bg-[#f5c518] text-black border border-[#f5c518]"
                        : "border border-[#e5e5e5] bg-white text-[#555] hover:bg-[#f4f4f5]"
                    }`}
                  >
                    {item}
                  </button>
                )
              )}
              <button
                onClick={() => setPagina((p) => Math.min(totalPaginas, p + 1))}
                disabled={paginaAtual === totalPaginas}
                className="w-8 h-8 flex items-center justify-center rounded-lg border border-[#e5e5e5] bg-white hover:bg-[#f4f4f5] disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
              >
                <ChevronRight size={14} />
              </button>
            </div>
          </div>
        )}
      </Card>
    </>
  );
}
