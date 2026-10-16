"use client";
import { useEffect, useState } from "react";
import { ArrowUpRight, ArrowDownLeft, ChevronLeft, ChevronRight, ArrowLeftRight, FileText } from "lucide-react";
import { api, type Transacao } from "@/lib/api";
import { formatarReais } from "@/lib/utils";

const POR_PAGINA = 5;

const PERIODOS = [
  { label: "7 dias",  dias: 7 },
  { label: "30 dias", dias: 30 },
  { label: "90 dias", dias: 90 },
  { label: "Todos",   dias: 0 },
];

type FiltroTipo = "transferencias" | "transferencia_enviada" | "transferencia_recebida";

const TIPOS: { label: string; value: FiltroTipo }[] = [
  { label: "Todos",     value: "transferencias" },
  { label: "Enviadas",  value: "transferencia_enviada" },
  { label: "Recebidas", value: "transferencia_recebida" },
];

function Badge({ tipo }: { tipo: string }) {
  const enviada = tipo === "transferencia_enviada";
  return (
    <span className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold ${
      enviada ? "bg-[#f0414b]/15 text-[#f0414b]" : "bg-[#3ecf6e]/15 text-[#3ecf6e]"
    }`}>
      {enviada ? <ArrowUpRight size={13} /> : <ArrowDownLeft size={13} />}
      {enviada ? "Enviada" : "Recebida"}
    </span>
  );
}

function SegmentedControl({ options, value, onChange, sublinhado = false }: {
  options: { label: string; value: string | number }[];
  value: string | number;
  onChange: (v: string | number) => void;
  // Linha dourada embaixo da opcao ativa (filtro de tipo).
  sublinhado?: boolean;
}) {
  return (
    <div className="flex items-center gap-1 rounded-xl border border-white/10 bg-[#0b0b0d]/70 p-1 max-w-full overflow-x-auto">
      {options.map((o) => {
        const ativo = value === o.value;
        return (
          <button
            key={o.value}
            onClick={() => onChange(o.value)}
            aria-pressed={ativo}
            className={`relative px-4 py-2 rounded-lg text-sm whitespace-nowrap transition-all duration-200 ${
              ativo
                ? "bg-[#e3a943]/15 text-[#e3a943] font-bold"
                : "text-[#c9c9cf] font-medium hover:text-white hover:bg-white/5"
            }`}
          >
            {o.label}
            {ativo && sublinhado && (
              <span className="absolute left-3 right-3 -bottom-0.5 h-0.5 rounded-full bg-[#e3a943]" />
            )}
          </button>
        );
      })}
    </div>
  );
}

const CARTAO = "rounded-2xl border border-[#e3a943]/45 bg-[#0d0d10]/85 backdrop-blur-sm";

export default function TransferenciasPage() {
  const [exibidas, setExibidas] = useState<Transacao[]>([]);
  const [total, setTotal] = useState(0);
  const [totalEnviado, setTotalEnviado] = useState(0);
  const [totalRecebido, setTotalRecebido] = useState(0);
  const [periodo, setPeriodo] = useState<number>(30);
  const [tipo, setTipo] = useState<FiltroTipo>("transferencias");
  const [pagina, setPagina] = useState(1);

  // Filtro e paginacao sao feitos pela API; os totais vem de /resumo porque
  // dependem so do periodo, nao do tipo nem da pagina.
  useEffect(() => {
    let cancelado = false;
    const desde = periodo > 0
      ? new Date(Date.now() - periodo * 24 * 60 * 60 * 1000).toISOString()
      : undefined;
    Promise.all([
      api.getTransacoes({ tipo, desde, pagina, limite: POR_PAGINA }),
      api.getResumo(desde),
    ])
      .then(([p, resumo]) => {
        if (cancelado) return;
        setExibidas(p.itens);
        setTotal(p.total);
        setTotalEnviado(resumo.enviado_centavos);
        setTotalRecebido(resumo.recebido_centavos);
      })
      .catch(() => {});
    return () => { cancelado = true; };
  }, [periodo, tipo, pagina]);

  async function baixarComprovante(id: number) {
    try {
      const { url } = await api.getComprovante(id);
      window.open(url, "_blank", "noopener,noreferrer");
    } catch {
      alert("Comprovante não disponível.");
    }
  }

  const totalPaginas = Math.max(1, Math.ceil(total / POR_PAGINA));
  const paginaAtual  = Math.min(pagina, totalPaginas);

  const pageNumbers = Array.from({ length: totalPaginas }, (_, i) => i + 1)
    .filter((n) => n === 1 || n === totalPaginas || Math.abs(n - paginaAtual) <= 1)
    .reduce<(number | "...")[]>((acc, n, i, arr) => {
      if (i > 0 && n - (arr[i - 1] as number) > 1) acc.push("...");
      acc.push(n);
      return acc;
    }, []);

  return (
    // Fundo escuro de borda a borda, como na pagina inicial.
    <div className="sem-entrada relative -m-4 md:-m-8 p-4 md:p-8 min-h-screen bg-[#0b0b0d] text-white overflow-hidden">
      <div
        aria-hidden="true"
        className="anim-zoom-lento absolute inset-x-0 top-0 h-screen max-h-[900px] bg-cover bg-right pointer-events-none"
        style={{ backgroundImage: "url(/extrato-fundo.jpg)" }}
      >
        <div className="absolute inset-0 bg-[#0b0b0d]/30" />
        <div className="absolute inset-0 bg-[linear-gradient(0deg,#0b0b0d_0%,rgba(11,11,13,0)_35%)]" />
      </div>

      <div className="relative cascata">
      {/* Header */}
      <div className="mb-8 md:pt-4 flex items-center gap-4">
        <div className="w-14 h-14 rounded-xl bg-[#e3a943] flex items-center justify-center flex-shrink-0 shadow-[0_0_22px_rgba(227,169,67,0.3)]">
          <ArrowLeftRight size={26} className="text-[#15130d]" />
        </div>
        <div>
          <h2 className="text-3xl font-bold">Transferências</h2>
          <p className="text-[#d0d0d6] mt-0.5">Histórico de transferências enviadas e recebidas.</p>
        </div>
      </div>

      {/* Resumo */}
      <div className="cascata grid grid-cols-1 sm:grid-cols-2 gap-5 mb-6">
        <div className={`${CARTAO} cartao-vivo p-6 flex items-center gap-5`}>
          <div className="w-14 h-14 rounded-xl bg-[#f0414b]/15 flex items-center justify-center flex-shrink-0">
            <ArrowUpRight size={28} className="text-[#f0414b]" />
          </div>
          <div className="min-w-0">
            <p className="text-sm text-[#c9c9cf] font-medium uppercase">Total enviado</p>
            <p className="text-3xl font-extrabold text-[#f0414b] mt-0.5 truncate">{formatarReais(totalEnviado)}</p>
          </div>
        </div>
        <div className={`${CARTAO} cartao-vivo p-6 flex items-center gap-5`}>
          <div className="w-14 h-14 rounded-xl bg-[#3ecf6e]/15 flex items-center justify-center flex-shrink-0">
            <ArrowDownLeft size={28} className="text-[#3ecf6e]" />
          </div>
          <div className="min-w-0">
            <p className="text-sm text-[#c9c9cf] font-medium uppercase">Total recebido</p>
            <p className="text-3xl font-extrabold text-[#3ecf6e] mt-0.5 truncate">{formatarReais(totalRecebido)}</p>
          </div>
        </div>
      </div>

      {/* Tabela */}
      <div className={`${CARTAO} overflow-hidden`}>
        {/* Barra de filtros */}
        <div className="px-5 py-4 border-b border-white/10 flex flex-wrap items-center justify-between gap-3">
          <SegmentedControl
            options={TIPOS}
            value={tipo}
            sublinhado
            onChange={(v) => { setTipo(v as FiltroTipo); setPagina(1); }}
          />
          <SegmentedControl
            options={PERIODOS.map((p) => ({ label: p.label, value: p.dias }))}
            value={periodo}
            onChange={(v) => { setPeriodo(v as number); setPagina(1); }}
          />
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead>
              <tr className="border-b border-white/10">
                <th className="text-left px-6 py-4 font-semibold text-[#c9c9cf] w-10"></th>
                <th className="text-left px-5 py-4 font-semibold text-[#c9c9cf]">Tipo</th>
                <th className="text-left px-5 py-4 font-semibold text-[#c9c9cf]">Descrição</th>
                <th className="text-left px-5 py-4 font-semibold text-[#c9c9cf]">Data</th>
                <th className="text-right px-5 py-4 font-semibold text-[#c9c9cf]">Valor</th>
                <th className="text-center px-5 py-4 font-semibold text-[#c9c9cf]">Comprovante</th>
              </tr>
            </thead>
            <tbody className="linhas-cascata">
              {exibidas.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-16 text-center">
                    <div className="flex flex-col items-center gap-2 text-[#8c8c94]">
                      <ArrowLeftRight size={32} strokeWidth={1.5} />
                      <p className="text-sm">Nenhuma transferência encontrada</p>
                    </div>
                  </td>
                </tr>
              )}
              {exibidas.map((t) => {
                const enviada = t.tipo === "transferencia_enviada";
                return (
                <tr
                  key={t.id}
                  className="border-b border-white/[0.07] last:border-0 hover:bg-white/[0.03] transition-colors group"
                >
                  <td className="px-6 py-4">
                    <div className={`w-11 h-11 rounded-xl flex items-center justify-center transition-transform group-hover:scale-105 ${
                      enviada ? "bg-[#f0414b]/15" : "bg-[#3ecf6e]/15"
                    }`}>
                      {enviada
                        ? <ArrowUpRight size={20} className="text-[#f0414b]" />
                        : <ArrowDownLeft size={20} className="text-[#3ecf6e]" />}
                    </div>
                  </td>
                  <td className="px-5 py-4">
                    <Badge tipo={t.tipo} />
                  </td>
                  <td className="px-5 py-4 text-white max-w-xs truncate">{t.descricao ?? "—"}</td>
                  <td className="px-5 py-4 text-[#a9a9b2] whitespace-nowrap">
                    {new Date(t.criado_em).toLocaleDateString("pt-BR", {
                      day: "2-digit", month: "short", year: "numeric",
                    })}
                  </td>
                  <td className={`px-5 py-4 text-right font-bold tabular-nums ${
                    enviada ? "text-[#f0414b]" : "text-[#3ecf6e]"
                  }`}>
                    {enviada ? "−" : "+"}{formatarReais(t.valor_centavos)}
                  </td>
                  <td className="px-5 py-4 text-center">
                    {t.comprovante_url ? (
                      <button
                        onClick={() => baixarComprovante(t.id)}
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#e3a943] hover:text-[#f0bd58] transition-colors"
                      >
                        <FileText size={13} />
                        PDF
                      </button>
                    ) : (
                      <span className="text-[#6c6c74]">—</span>
                    )}
                  </td>
                </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Paginação */}
        {totalPaginas > 1 && (
          <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5 border-t border-white/10">
            <p className="text-xs text-[#a9a9b2]">
              {total} resultado{total !== 1 ? "s" : ""} · página {paginaAtual} de {totalPaginas}
            </p>
            <div className="flex items-center gap-1">
              <button
                onClick={() => setPagina((p) => Math.max(1, p - 1))}
                disabled={paginaAtual === 1}
                aria-label="Página anterior"
                className="w-8 h-8 flex items-center justify-center rounded-lg border border-white/15 text-[#c9c9cf] hover:border-[#e3a943]/60 hover:text-white disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
              >
                <ChevronLeft size={14} />
              </button>
              {pageNumbers.map((item, i) =>
                item === "..." ? (
                  <span key={`e${i}`} className="w-8 h-8 flex items-center justify-center text-xs text-[#8c8c94]">…</span>
                ) : (
                  <button
                    key={item}
                    onClick={() => setPagina(item as number)}
                    className={`w-8 h-8 flex items-center justify-center rounded-lg text-xs font-semibold transition-colors ${
                      paginaAtual === item
                        ? "bg-[#e3a943] text-[#15130d] border border-[#e3a943]"
                        : "border border-white/15 text-[#c9c9cf] hover:border-[#e3a943]/60 hover:text-white"
                    }`}
                  >
                    {item}
                  </button>
                )
              )}
              <button
                onClick={() => setPagina((p) => Math.min(totalPaginas, p + 1))}
                disabled={paginaAtual === totalPaginas}
                aria-label="Próxima página"
                className="w-8 h-8 flex items-center justify-center rounded-lg border border-white/15 text-[#c9c9cf] hover:border-[#e3a943]/60 hover:text-white disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
              >
                <ChevronRight size={14} />
              </button>
            </div>
          </div>
        )}
      </div>
      </div>
    </div>
  );
}
