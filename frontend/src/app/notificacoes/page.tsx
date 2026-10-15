"use client";
import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, ArrowDownLeft, ArrowUpRight, Bell, ChevronRight, KeyRound, Laptop, ShieldAlert, type LucideIcon } from "lucide-react";
import { api, type Notificacao } from "@/lib/api";
import { useCliente } from "@/components/ClientLayout";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

// Icone por tipo de aviso. Tipo desconhecido cai no sino.
const ICONES: Record<string, LucideIcon> = {
  senha_alterada: KeyRound,
  dispositivo_novo: Laptop,
  login_bloqueado: ShieldAlert,
  sessao_encerrada_seguranca: ShieldAlert,
  atividade_incomum: AlertTriangle,
  transferencia_enviada: ArrowUpRight,
  transferencia_recebida: ArrowDownLeft,
};
// Avisos de seguranca em destaque (cor de alerta).
const ALERTAS = new Set(["login_bloqueado", "sessao_encerrada_seguranca", "atividade_incomum"]);

function quando(iso: string) {
  return new Date(iso).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
}

export default function NotificacoesPage() {
  const { recarregarNotificacoes } = useCliente();
  const [itens, setItens] = useState<Notificacao[] | null>(null);
  const [proximo, setProximo] = useState<string | null>(null);
  const [naoLidas, setNaoLidas] = useState(0);
  const [erro, setErro] = useState("");
  const [ocupado, setOcupado] = useState(false);

  // So muda estado depois da resposta (nunca de forma sincrona no efeito).
  const carregar = useCallback(
    () =>
      api.notificacoes()
        .then((r) => {
          setErro("");
          setItens(r.itens);
          setProximo(r.proximo);
          setNaoLidas(r.naoLidas);
        })
        .catch((e) => {
          setErro((e as Error).message);
          setItens((atual) => atual ?? []);
        }),
    []
  );

  useEffect(() => { carregar(); }, [carregar]);

  async function maisAntigas() {
    if (!proximo) return;
    setOcupado(true);
    try {
      const r = await api.notificacoes(proximo);
      setItens((atual) => [...(atual ?? []), ...r.itens]);
      setProximo(r.proximo);
      setNaoLidas(r.naoLidas);
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setOcupado(false);
    }
  }

  async function marcar(n: Notificacao) {
    if (n.lida) return;
    // Atualiza na hora; se o servidor recusar, volta ao que era.
    setItens((atual) => (atual ?? []).map((i) => (i.id === n.id ? { ...i, lida: true } : i)));
    setNaoLidas((v) => Math.max(0, v - 1));
    try {
      await api.marcarNotificacaoLida(n.id);
      recarregarNotificacoes();
    } catch (e) {
      setErro((e as Error).message);
      carregar();
    }
  }

  async function marcarTodas() {
    setOcupado(true);
    try {
      await api.marcarTodasNotificacoesLidas();
      setItens((atual) => (atual ?? []).map((i) => ({ ...i, lida: true })));
      setNaoLidas(0);
      recarregarNotificacoes();
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setOcupado(false);
    }
  }

  return (
    // Fundo escuro de borda a borda, como nas outras paginas.
    <div className="sem-entrada relative -m-4 md:-m-8 p-4 md:p-8 min-h-screen bg-[#070708] text-white">
      <div className="cascata">
      <div className="mb-7 md:pt-2 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-4">
          <div className="flex h-14 w-14 flex-shrink-0 items-center justify-center rounded-xl bg-[#e3a943] shadow-[0_0_22px_rgba(227,169,67,0.3)]">
            <Bell size={26} className="text-[#15130d]" />
          </div>
          <div>
            <h2 className="text-2xl md:text-3xl font-bold">Notificações</h2>
            <p className="text-sm md:text-base text-[#a9a9b2]">
              {naoLidas > 0 ? `${naoLidas} não lida${naoLidas > 1 ? "s" : ""}.` : "Avisos de segurança e de atividade da sua conta."}
            </p>
          </div>
        </div>
        {naoLidas > 0 && (
          <Button variant="contorno" size="sm" onClick={marcarTodas} disabled={ocupado}>
            Marcar todas como lidas
          </Button>
        )}
      </div>

      {erro && <p className="mb-4 text-sm text-[#ff6b73]">{erro}</p>}
      {itens === null && <p className="text-sm text-[#a9a9b2]">Carregando...</p>}

      {itens !== null && itens.length === 0 && !erro && (
        <div className="rounded-2xl border border-white/10 bg-[#0e0e11] p-10 text-center">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-[#e3a943]/10">
            <Bell size={26} className="text-[#e3a943]" />
          </div>
          <p className="font-semibold text-white">Nenhuma notificação por enquanto</p>
          <p className="mt-1 text-sm text-[#a9a9b2]">Quando algo importante acontecer na sua conta, aparece aqui.</p>
        </div>
      )}

      {itens !== null && itens.length > 0 && (
        <ul className="cascata flex flex-col gap-2">
          {itens.map((n) => {
            const Icone = ICONES[n.tipo] ?? Bell;
            const alerta = ALERTAS.has(n.tipo);
            return (
              <li key={n.id}>
                <button
                  onClick={() => marcar(n)}
                  className={cn(
                    "group flex w-full items-center gap-5 rounded-2xl border px-5 py-4 text-left transition-all duration-200 hover:-translate-y-px",
                    n.lida
                      ? "border-white/[0.07] bg-[#0e0e11] hover:border-[#e3a943]/40"
                      : "border-[#e3a943]/35 bg-[#13110c] hover:border-[#e3a943]/70"
                  )}
                >
                  <div
                    className={cn(
                      "flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full",
                      alerta ? "bg-[#f0414b]/15 text-[#f0414b]" : "bg-[#e3a943]/10 text-[#e3a943]"
                    )}
                  >
                    <Icone size={20} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className={cn("text-[15px] text-white", n.lida ? "font-semibold" : "font-bold")}>{n.titulo}</p>
                    {n.corpo && <p className="mt-0.5 text-sm text-[#b9b9c0]">{n.corpo}</p>}
                    <p className="mt-1 text-xs text-[#8c8c94]">{quando(n.criadaEm)}</p>
                  </div>
                  {!n.lida && <span aria-label="Não lida" className="anim-ponto h-2.5 w-2.5 flex-shrink-0 rounded-full bg-[#e3a943]" />}
                  <ChevronRight size={20} className="flex-shrink-0 text-[#8c8c94] transition-all group-hover:translate-x-0.5 group-hover:text-[#e3a943]" />
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {proximo && (
        <div className="mt-5 text-center">
          <Button variant="contorno" onClick={maisAntigas} disabled={ocupado}>Ver mais antigas</Button>
        </div>
      )}
      </div>
    </div>
  );
}
