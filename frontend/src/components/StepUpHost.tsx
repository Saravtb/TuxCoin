"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { ShieldCheck } from "lucide-react";
import { api, registrarStepUp } from "@/lib/api";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

const TEXTO_DA_ACAO: Record<string, string> = {
  transferencia: "confirmar esta transferência",
  trocar_senha: "trocar a senha",
  revogar_dispositivo: "encerrar este dispositivo",
  encerrar_outras: "encerrar as outras sessões",
  trocar_email: "trocar o e-mail da conta",
  encerrar_conta: "encerrar a conta",
};

interface Pedido {
  acao: string;
  resolver: (token: string | null) => void;
}

// Janela que pede o codigo do segundo fator quando o servidor exige
// confirmacao extra (step-up). Fica montada uma vez no layout e se registra em
// lib/api: qualquer chamada que receba STEPUP_REQUERIDO abre esta janela e
// segue sozinha quando o usuario confirma.
export function StepUpHost() {
  const [pedido, setPedido] = useState<Pedido | null>(null);
  const [codigo, setCodigo] = useState("");
  const [recuperacao, setRecuperacao] = useState(false);
  const [erro, setErro] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const campo = useRef<HTMLInputElement>(null);

  useEffect(() => {
    registrarStepUp(
      (acao) =>
        new Promise<string | null>((resolver) => {
          setCodigo(""); setErro(""); setRecuperacao(false);
          setPedido({ acao, resolver });
        })
    );
    return () => registrarStepUp(null);
  }, []);

  useEffect(() => { if (pedido) campo.current?.focus(); }, [pedido, recuperacao]);

  const fechar = useCallback((token: string | null) => {
    setPedido((p) => { p?.resolver(token); return null; });
    setCodigo(""); setErro("");
  }, []);

  useEffect(() => {
    if (!pedido) return;
    const aoTeclar = (e: KeyboardEvent) => { if (e.key === "Escape") fechar(null); };
    window.addEventListener("keydown", aoTeclar);
    return () => window.removeEventListener("keydown", aoTeclar);
  }, [pedido, fechar]);

  async function confirmar(e: React.FormEvent) {
    e.preventDefault();
    if (!pedido || !codigo.trim() || ocupado) return;
    setOcupado(true);
    setErro("");
    try {
      const r = await api.stepup(
        pedido.acao,
        recuperacao ? { recuperacao: codigo.trim() } : { codigo: codigo.replace(/\s/g, "") }
      );
      fechar(r.token);
    } catch (err) {
      setErro((err as Error).message);
    } finally {
      setOcupado(false);
    }
  }

  if (!pedido) return null;
  const oQue = TEXTO_DA_ACAO[pedido.acao] ?? "continuar";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-4" onClick={() => fechar(null)}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="stepup-titulo"
        className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#0a0a0a]">
            <ShieldCheck size={18} className="text-[#e3a943]" />
          </div>
          <div>
            <h3 id="stepup-titulo" className="text-base font-bold text-[#111]">Confirme que é você</h3>
            <p className="text-sm text-[#888]">Para {oQue}.</p>
          </div>
        </div>
        <form onSubmit={confirmar} className="flex flex-col gap-3">
          <p className="text-sm text-[#555]">
            {recuperacao
              ? "Digite um dos seus códigos de recuperação. Cada um vale uma vez só."
              : "Digite o código de 6 dígitos do seu aplicativo autenticador."}
          </p>
          <Input
            ref={campo}
            inputMode={recuperacao ? "text" : "numeric"}
            autoComplete="one-time-code"
            maxLength={recuperacao ? 20 : 7}
            value={codigo}
            onChange={(e) => setCodigo(e.target.value)}
            placeholder={recuperacao ? "xxxx-xxxx-xxxx" : "000000"}
            aria-label={recuperacao ? "Código de recuperação" : "Código do aplicativo"}
          />
          <button
            type="button"
            className="w-fit text-xs font-semibold text-[#9a6b12] hover:underline"
            onClick={() => { setRecuperacao(!recuperacao); setCodigo(""); setErro(""); }}
          >
            {recuperacao ? "Usar o código do aplicativo" : "Usar um código de recuperação"}
          </button>
          {erro && <p className="text-sm text-[#b3261e]" role="alert">{erro}</p>}
          <div className="flex gap-2">
            <Button type="submit" disabled={!codigo.trim() || ocupado}>{ocupado ? "Confirmando..." : "Confirmar"}</Button>
            <Button type="button" variant="ghost" onClick={() => fechar(null)}>Cancelar</Button>
          </div>
        </form>
      </div>
    </div>
  );
}
