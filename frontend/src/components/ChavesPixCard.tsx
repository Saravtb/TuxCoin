"use client";
import { useCallback, useEffect, useState } from "react";
import { CreditCard, KeyRound, Link2, Mail, Smartphone, type LucideIcon } from "lucide-react";
import { api, type ChavePix, type TipoChavePix } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { CabecalhoSecao, CARTAO_ESCURO, ITEM_ESCURO, TEXTO_ERRO, TEXTO_OK } from "@/components/ui/escuro";

export const ROTULO_CHAVE: Record<TipoChavePix, string> = {
  cpf: "CPF",
  email: "E-mail",
  telefone: "Celular",
  aleatoria: "Chave aleatória",
};
const TIPOS: TipoChavePix[] = ["cpf", "email", "telefone", "aleatoria"];
const ICONE_CHAVE: Record<TipoChavePix, LucideIcon> = {
  cpf: CreditCard,
  email: Mail,
  telefone: Smartphone,
  aleatoria: Link2,
};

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
  const faltando = chaves ? TIPOS.filter((t) => !tem(t)) : [];

  return (
    <div className={`h-full ${CARTAO_ESCURO}`}>
      <CabecalhoSecao icon={KeyRound} titulo="Chaves Pix" variante="ouro">
        Escolha como você recebe transferências. Quem envia só vê o seu nome.
      </CabecalhoSecao>

      {chaves && chaves.length > 0 && (
        <ul className={`flex flex-col gap-2 ${faltando.length > 0 ? "mb-4" : ""}`}>
          {chaves.map((c) => {
            const Icone = ICONE_CHAVE[c.tipo];
            return (
            <li key={c.id} className={`${ITEM_ESCURO} flex flex-wrap items-center justify-between gap-3 px-4 py-3 transition-colors hover:border-[#e3a943]/40`}>
              <div className="flex min-w-0 items-center gap-4">
                <Icone size={22} className="flex-shrink-0 text-[#e3a943]" />
                <div className="min-w-0">
                  <p className="text-xs text-[#a9a9b2]">{ROTULO_CHAVE[c.tipo]}</p>
                  <p className="break-all text-[15px] text-white">{c.exibicao}</p>
                </div>
              </div>
              <div className="flex gap-5">
                {c.tipo === "aleatoria" && (
                  <button type="button" onClick={() => copiar(c.exibicao)} className="text-sm font-bold text-[#e3a943] hover:underline">
                    Copiar
                  </button>
                )}
                <button type="button" disabled={ocupado}
                  onClick={() => agir(() => api.pixRemoverChave(c.id), "Chave removida.")}
                  className="text-sm text-[#f0414b] hover:underline disabled:opacity-50">
                  Remover
                </button>
              </div>
            </li>
            );
          })}
        </ul>
      )}
      {chaves && chaves.length === 0 && (
        <p className="mb-4 text-sm text-[#a9a9b2]">Você ainda não tem chave. Sem chave você consegue enviar, mas não receber.</p>
      )}

      {faltando.length > 0 && (
      <div className="flex flex-wrap gap-2">
        {faltando.map((t) => (
          <Button key={t} type="button" variant="contorno" disabled={ocupado}
            onClick={() => agir(() => api.pixCriarChave(t), `Chave cadastrada: ${ROTULO_CHAVE[t]}.`)}>
            + {ROTULO_CHAVE[t]}
          </Button>
        ))}
      </div>
      )}

      {msg && (
        <p role={msg.tipo === "erro" ? "alert" : "status"} className={`mt-3 text-sm ${msg.tipo === "ok" ? TEXTO_OK : TEXTO_ERRO}`}>
          {msg.texto}
        </p>
      )}
    </div>
  );
}
