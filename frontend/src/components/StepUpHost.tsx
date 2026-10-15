"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { ShieldCheck } from "lucide-react";
import { api, registrarStepUp } from "@/lib/api";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { CabecalhoSecao, CAMPO_ESCURO, TEXTO_ERRO } from "@/components/ui/escuro";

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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm px-4" onClick={() => fechar(null)}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="stepup-titulo"
        className="anim-revelar w-full max-w-sm rounded-2xl border border-[#e3a943]/55 bg-[#0b0b0d] p-6 text-white shadow-[0_20px_60px_rgba(0,0,0,0.6)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div id="stepup-titulo">
          <CabecalhoSecao icon={ShieldCheck} titulo="Confirme que é você" className="mb-4">Para {oQue}.</CabecalhoSecao>
        </div>
        <form onSubmit={confirmar} className="flex flex-col gap-3">
          <p className="text-sm text-[#d0d0d6]">
            {recuperacao
              ? "Digite um dos seus códigos de recuperação. Cada um vale uma vez só."
              : "Digite o código de 6 dígitos do seu aplicativo autenticador."}
          </p>
          <Input
            className={CAMPO_ESCURO}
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
            className="w-fit text-xs font-semibold text-[#e3a943] hover:underline"
            onClick={() => { setRecuperacao(!recuperacao); setCodigo(""); setErro(""); }}
          >
            {recuperacao ? "Usar o código do aplicativo" : "Usar um código de recuperação"}
          </button>
          {erro && <p className={`text-sm ${TEXTO_ERRO}`} role="alert">{erro}</p>}
          <div className="flex gap-2">
            <Button type="submit" disabled={!codigo.trim() || ocupado}>{ocupado ? "Confirmando..." : "Confirmar"}</Button>
            <Button type="button" variant="fantasma" onClick={() => fechar(null)}>Cancelar</Button>
          </div>
        </form>
      </div>
    </div>
  );
}
