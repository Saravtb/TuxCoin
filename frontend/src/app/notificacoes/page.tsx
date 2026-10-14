"use client";
import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, ArrowDownLeft, ArrowUpRight, Bell, KeyRound, Laptop, ShieldAlert, type LucideIcon } from "lucide-react";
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
    <>
      <div className="mb-7 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl bg-[#e3a943]">
            <Bell size={18} className="text-black" />
          </div>
          <div>
            <h2 className="text-xl font-bold text-[#111]">Notificações</h2>
            <p className="text-sm text-[#888]">
              {naoLidas > 0 ? `${naoLidas} não lida${naoLidas > 1 ? "s" : ""}.` : "Avisos de segurança e de atividade da sua conta."}
            </p>
          </div>
        </div>
        {naoLidas > 0 && (
          <Button variant="outline" size="sm" onClick={marcarTodas} disabled={ocupado}>
            Marcar todas como lidas
          </Button>
        )}
      </div>

      {erro && <p className="mb-4 text-sm text-[#b3261e]">{erro}</p>}
      {itens === null && <p className="text-sm text-[#888]">Carregando...</p>}

      {itens !== null && itens.length === 0 && !erro && (
        <div className="rounded-2xl bg-white p-8 text-center shadow-sm">
          <Bell size={28} className="mx-auto mb-3 text-[#c9c9c9]" />
          <p className="text-sm font-semibold text-[#111]">Nenhuma notificação por enquanto</p>
          <p className="mt-1 text-sm text-[#888]">Quando algo importante acontecer na sua conta, aparece aqui.</p>
        </div>
      )}

      {itens !== null && itens.length > 0 && (
        <ul className="divide-y divide-[#eee] overflow-hidden rounded-2xl bg-white shadow-sm">
          {itens.map((n) => {
            const Icone = ICONES[n.tipo] ?? Bell;
            const alerta = ALERTAS.has(n.tipo);
            return (
              <li key={n.id}>
                <button
                  onClick={() => marcar(n)}
                  className={cn(
                    "flex w-full items-start gap-3 px-5 py-4 text-left transition-colors",
                    n.lida ? "bg-white" : "bg-[#fffaf0] hover:bg-[#fff4de]"
                  )}
                >
                  <div
                    className={cn(
                      "mt-0.5 flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full",
                      alerta ? "bg-[#fdecea] text-[#b3261e]" : "bg-[#f2f2f2] text-[#555]"
                    )}
                  >
                    <Icone size={17} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className={cn("text-sm text-[#111]", n.lida ? "font-medium" : "font-bold")}>{n.titulo}</p>
                    {n.corpo && <p className="mt-0.5 text-sm text-[#666]">{n.corpo}</p>}
                    <p className="mt-1 text-xs text-[#999]">{quando(n.criadaEm)}</p>
                  </div>
                  {!n.lida && <span aria-label="Não lida" className="mt-2 h-2.5 w-2.5 flex-shrink-0 rounded-full bg-[#e3a943]" />}
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {proximo && (
        <div className="mt-4 text-center">
          <Button variant="outline" onClick={maisAntigas} disabled={ocupado}>Ver mais antigas</Button>
        </div>
      )}
    </>
  );
}
