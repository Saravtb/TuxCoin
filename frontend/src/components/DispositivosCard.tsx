"use client";
import { useCallback, useEffect, useState } from "react";
import { Eye, EyeOff, History, Monitor } from "lucide-react";
import { api, type Dispositivo } from "@/lib/api";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { CabecalhoSecao, CAMPO_ESCURO, CARTAO_ESCURO, ITEM_ESCURO, TEXTO_ERRO, TEXTO_OK } from "@/components/ui/escuro";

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
  const [mostrarSenha, setMostrarSenha] = useState(false);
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
      setMostrarSenha(false);
      await carregar();
    } catch (e) {
      setMsg({ texto: (e as Error).message, tipo: "erro" });
    } finally {
      setCarregando(false);
    }
  }

  const temOutros = (itens ?? []).some((d) => !d.atual);

  return (
    <div className={`h-full ${CARTAO_ESCURO}`}>
      <CabecalhoSecao icon={History} titulo="Dispositivos conectados">
        Sua conta aceita até 3 dispositivos. Encerre os que você não usa mais.
      </CabecalhoSecao>

      {itens === null && !msg && <p className="text-sm text-[#a9a9b2]">Carregando...</p>}

      <ul className="flex flex-col gap-2">
        {(itens ?? []).map((d) => (
          <li key={d.id} className={`${ITEM_ESCURO} flex flex-wrap items-center justify-between gap-3 px-4 py-3 transition-colors hover:border-[#e3a943]/40`}>
            <div className="flex items-center gap-4">
              <Monitor size={22} className="flex-shrink-0 text-[#e3a943]" />
              <div>
                <p className="text-[15px] text-white">
                  {d.nome}
                  {d.atual && <span className="ml-2 rounded-md bg-[#e3a943]/20 px-2 py-0.5 text-xs font-semibold text-[#e3a943]">Este dispositivo</span>}
                </p>
                <p className="text-xs text-[#a9a9b2] mt-0.5">
                  Último uso: {quando(d.ultimoUsoEm)}{d.faixaIp ? ` · rede ${d.faixaIp}` : ""}
                </p>
              </div>
            </div>
            {!d.atual && (
              <Button variant="contorno" size="sm" onClick={() => { setAlvo(d.id); setSenha(""); setMostrarSenha(false); setMsg(null); }}>
                Encerrar
              </Button>
            )}
          </li>
        ))}
      </ul>

      {temOutros && alvo !== "todos" && (
        <button
          className="mt-4 text-sm font-semibold text-[#f0414b] hover:underline"
          onClick={() => { setAlvo("todos"); setSenha(""); setMostrarSenha(false); setMsg(null); }}
        >
          Encerrar todas as outras sessões
        </button>
      )}

      {alvo && (
        <div className={`${ITEM_ESCURO} mt-4 p-4`}>
          <p className="mb-2 text-sm text-[#d0d0d6]">Confirme sua senha para continuar.</p>
          <div className="flex flex-wrap gap-2">
            <div className="relative min-w-0 flex-1 sm:max-w-xs">
              <Input
                type={mostrarSenha ? "text" : "password"}
                autoComplete="current-password"
                value={senha}
                onChange={(e) => setSenha(e.target.value)}
                placeholder="Sua senha"
                className={`${CAMPO_ESCURO} pr-11`}
              />
              <button
                type="button"
                onClick={() => setMostrarSenha(!mostrarSenha)}
                aria-label={mostrarSenha ? "Ocultar senha" : "Mostrar senha"}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-[#c9c9cf] transition-colors hover:text-white"
              >
                {mostrarSenha ? <Eye size={18} /> : <EyeOff size={18} />}
              </button>
            </div>
            <Button onClick={confirmar} disabled={carregando || !senha}>Confirmar</Button>
            <Button variant="fantasma" onClick={() => { setAlvo(null); setSenha(""); setMostrarSenha(false); }}>Cancelar</Button>
          </div>
        </div>
      )}

      {msg && (
        <p className={`mt-3 text-sm ${msg.tipo === "ok" ? TEXTO_OK : TEXTO_ERRO}`}>{msg.texto}</p>
      )}
    </div>
  );
}
