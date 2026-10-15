"use client";
import { useCallback, useEffect, useState } from "react";
import { Laptop, ShieldCheck } from "lucide-react";
import { api, type Dispositivo } from "@/lib/api";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

function quando(iso: string) {
  return new Date(iso).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
}

// Lista os dispositivos da conta (limite de 3) e permite encerrar os outros.
// Encerrar pede a senha de novo: quem so tem uma sessao aberta nao consegue
// derrubar os outros dispositivos sem conhecer a senha.
export function DispositivosCard() {
  const [itens, setItens] = useState<Dispositivo[] | null>(null);
  const [alvo, setAlvo] = useState<string | "todos" | null>(null);
  const [senha, setSenha] = useState("");
  const [msg, setMsg] = useState<{ texto: string; tipo: "ok" | "erro" } | null>(null);
  const [carregando, setCarregando] = useState(false);

  const carregar = useCallback(
    () => api.dispositivos().then((r) => setItens(r.itens)).catch((e) => setMsg({ texto: (e as Error).message, tipo: "erro" })),
    []
  );
  useEffect(() => { carregar(); }, [carregar]);

  async function confirmar() {
    if (!alvo || !senha) return;
    setCarregando(true);
    setMsg(null);
    try {
      if (alvo === "todos") {
        const r = await api.encerrarOutrasSessoes(senha);
        setMsg({ texto: `${r.encerradas} sessão(ões) encerrada(s).`, tipo: "ok" });
      } else {
        await api.revogarDispositivo(alvo, senha);
        setMsg({ texto: "Dispositivo encerrado.", tipo: "ok" });
      }
      setAlvo(null);
      setSenha("");
      await carregar();
    } catch (e) {
      setMsg({ texto: (e as Error).message, tipo: "erro" });
    } finally {
      setCarregando(false);
    }
  }

  const temOutros = (itens ?? []).some((d) => !d.atual);

  return (
    <div className="h-full rounded-2xl bg-white p-5 shadow-sm">
      <div className="mb-4 flex items-center gap-3">
        <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#0a0a0a]">
          <ShieldCheck size={18} className="text-[#e3a943]" />
        </div>
        <div>
          <h3 className="text-base font-bold text-[#111]">Dispositivos conectados</h3>
          <p className="text-sm text-[#888]">Sua conta aceita até 3 dispositivos. Encerre os que você não usa mais.</p>
        </div>
      </div>

      {itens === null && !msg && <p className="text-sm text-[#888]">Carregando...</p>}

      <ul className="divide-y divide-[#eee]">
        {(itens ?? []).map((d) => (
          <li key={d.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div className="flex items-center gap-3">
              <Laptop size={20} className="text-[#555]" />
              <div>
                <p className="text-sm font-semibold text-[#111]">
                  {d.nome}
                  {d.atual && <span className="ml-2 rounded-full bg-[#e3a943]/20 px-2 py-0.5 text-xs text-[#8a6a1c]">Este dispositivo</span>}
                </p>
                <p className="text-xs text-[#888]">
                  Último uso: {quando(d.ultimoUsoEm)}{d.faixaIp ? ` · rede ${d.faixaIp}` : ""}
                </p>
              </div>
            </div>
            {!d.atual && (
              <Button variant="outline" size="sm" onClick={() => { setAlvo(d.id); setSenha(""); setMsg(null); }}>
                Encerrar
              </Button>
            )}
          </li>
        ))}
      </ul>

      {temOutros && alvo !== "todos" && (
        <button
          className="mt-3 text-sm font-semibold text-[#b3261e] hover:underline"
          onClick={() => { setAlvo("todos"); setSenha(""); setMsg(null); }}
        >
          Encerrar todas as outras sessões
        </button>
      )}

      {alvo && (
        <div className="mt-4 rounded-xl border border-[#eee] bg-[#fafafa] p-4">
          <p className="mb-2 text-sm text-[#333]">Confirme sua senha para continuar.</p>
          <div className="flex flex-wrap gap-2">
            <Input
              type="password"
              autoComplete="current-password"
              value={senha}
              onChange={(e) => setSenha(e.target.value)}
              placeholder="Sua senha"
              className="min-w-0 flex-1 sm:max-w-xs"
            />
            <Button onClick={confirmar} disabled={carregando || !senha}>Confirmar</Button>
            <Button variant="outline" onClick={() => { setAlvo(null); setSenha(""); }}>Cancelar</Button>
          </div>
        </div>
      )}

      {msg && (
        <p className={`mt-3 text-sm ${msg.tipo === "ok" ? "text-[#2e7d32]" : "text-[#b3261e]"}`}>{msg.texto}</p>
      )}
    </div>
  );
}
