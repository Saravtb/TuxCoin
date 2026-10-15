"use client";
import { useCallback, useEffect, useState } from "react";
import { KeyRound } from "lucide-react";
import { api, type ChavePix, type TipoChavePix } from "@/lib/api";
import { Button } from "@/components/ui/button";

export const ROTULO_CHAVE: Record<TipoChavePix, string> = {
  cpf: "CPF",
  email: "E-mail",
  telefone: "Celular",
  aleatoria: "Chave aleatória",
};
const TIPOS: TipoChavePix[] = ["cpf", "email", "telefone", "aleatoria"];

// Chaves Pix da conta: a pessoa escolhe quais cadastrar (uma de cada tipo).
// CPF e celular vem dos dados do cadastro; a aleatoria e gerada pelo servidor.
// Quem transfere para voce so ve o seu nome, nunca a chave.
export function ChavesPixCard() {
  const [chaves, setChaves] = useState<ChavePix[] | null>(null);
  const [msg, setMsg] = useState<{ texto: string; tipo: "ok" | "erro" } | null>(null);
  const [ocupado, setOcupado] = useState(false);

  const carregar = useCallback(() => {
    api.pixChaves().then((r) => setChaves(r.chaves)).catch((e) => setMsg({ texto: (e as Error).message, tipo: "erro" }));
  }, []);
  useEffect(() => { carregar(); }, [carregar]);

  async function agir(fn: () => Promise<unknown>, ok: string) {
    setOcupado(true);
    setMsg(null);
    try {
      await fn();
      setMsg({ texto: ok, tipo: "ok" });
      carregar();
    } catch (err) {
      setMsg({ texto: (err as Error).message, tipo: "erro" });
    } finally {
      setOcupado(false);
    }
  }

  async function copiar(texto: string) {
    try {
      await navigator.clipboard.writeText(texto);
      setMsg({ texto: "Chave copiada.", tipo: "ok" });
    } catch {
      setMsg({ texto: "Não foi possível copiar. Selecione e copie manualmente.", tipo: "erro" });
    }
  }

  const tem = (t: TipoChavePix) => chaves?.some((c) => c.tipo === t);

  return (
    <div className="h-full rounded-2xl border border-[#f0f0f0] bg-white p-5 shadow-sm">
      <div className="mb-4 flex items-center gap-3">
        <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#e3a943]">
          <KeyRound size={18} className="text-black" />
        </div>
        <div>
          <h3 className="text-base font-bold text-[#111]">Chaves Pix</h3>
          <p className="text-sm text-[#888]">Escolha como você recebe transferências. Quem envia só vê o seu nome.</p>
        </div>
      </div>

      {chaves && chaves.length > 0 && (
        <ul className="mb-4 flex flex-col gap-2">
          {chaves.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#f0f0f0] bg-[#fafafa] px-3 py-2.5">
              <div className="min-w-0">
                <p className="text-xs font-semibold text-[#888]">{ROTULO_CHAVE[c.tipo]}</p>
                <p className="break-all font-mono text-sm text-[#111]">{c.exibicao}</p>
              </div>
              <div className="flex gap-3">
                {c.tipo === "aleatoria" && (
                  <button type="button" onClick={() => copiar(c.exibicao)} className="text-sm font-semibold text-[#9a6b12] hover:underline">
                    Copiar
                  </button>
                )}
                <button type="button" disabled={ocupado}
                  onClick={() => agir(() => api.pixRemoverChave(c.id), "Chave removida.")}
                  className="text-sm text-[#b3261e] hover:underline disabled:opacity-50">
                  Remover
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {chaves && chaves.length === 0 && (
        <p className="mb-4 text-sm text-[#666]">Você ainda não tem chave. Sem chave você consegue enviar, mas não receber.</p>
      )}

      <div className="flex flex-wrap gap-2">
        {chaves && TIPOS.filter((t) => !tem(t)).map((t) => (
          <Button key={t} type="button" variant="outline" disabled={ocupado}
            onClick={() => agir(() => api.pixCriarChave(t), `Chave cadastrada: ${ROTULO_CHAVE[t]}.`)}>
            + {ROTULO_CHAVE[t]}
          </Button>
        ))}
      </div>

      {msg && (
        <p role={msg.tipo === "erro" ? "alert" : "status"} className={`mt-3 text-sm ${msg.tipo === "ok" ? "text-green-700" : "text-[#b3261e]"}`}>
          {msg.texto}
        </p>
      )}
    </div>
  );
}
