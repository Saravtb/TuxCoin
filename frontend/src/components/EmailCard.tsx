"use client";
import { useState } from "react";
import { Mail } from "lucide-react";
import { api } from "@/lib/api";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

// Troca de e-mail em dois passos. 1) novo endereco + senha (o servidor ainda
// pede o codigo do autenticador, pela janela de step-up) e manda um codigo ao
// NOVO endereco. 2) o codigo recebido confirma a troca. So quem tem a
// verificacao em duas etapas ativa consegue; a regra de verdade esta no servidor.
export function EmailCard({ emailAtual, onTrocado }: { emailAtual: string; onTrocado: () => void }) {
  const [passo, setPasso] = useState<1 | 2>(1);
  const [novo, setNovo] = useState("");
  const [senha, setSenha] = useState("");
  const [codigo, setCodigo] = useState("");
  const [aviso, setAviso] = useState("");
  const [msg, setMsg] = useState<{ texto: string; tipo: "ok" | "erro" } | null>(null);
  const [carregando, setCarregando] = useState(false);

  const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(novo.trim());
  const mesmo = novo.trim().toLowerCase() === emailAtual.toLowerCase();

  async function pedir(e?: React.FormEvent) {
    e?.preventDefault();
    if (!emailOk || mesmo || !senha || carregando) return;
    setCarregando(true);
    setMsg(null);
    try {
      const r = await api.trocarEmailPedir(novo.trim(), senha);
      setAviso(r.mensagem);
      setSenha("");
      setCodigo("");
      setPasso(2);
    } catch (err) {
      setMsg({ texto: (err as Error).message, tipo: "erro" });
    } finally {
      setCarregando(false);
    }
  }

  async function confirmar(e: React.FormEvent) {
    e.preventDefault();
    if (codigo.length !== 6 || carregando) return;
    setCarregando(true);
    setMsg(null);
    try {
      const r = await api.trocarEmailConfirmar(codigo);
      setPasso(1);
      setNovo(""); setCodigo(""); setAviso("");
      setMsg({
        texto: r.encerradas > 0
          ? `E-mail alterado. ${r.encerradas} outra(s) sessão(ões) foram desconectadas.`
          : "E-mail alterado.",
        tipo: "ok",
      });
      onTrocado();
    } catch (err) {
      setMsg({ texto: (err as Error).message, tipo: "erro" });
    } finally {
      setCarregando(false);
    }
  }

  function voltar() {
    setPasso(1); setCodigo(""); setAviso(""); setMsg(null);
  }

  return (
    <div className="h-full rounded-2xl bg-white p-5 shadow-sm">
      <div className="mb-4 flex items-center gap-3">
        <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#0a0a0a]">
          <Mail size={18} className="text-[#e3a943]" />
        </div>
        <div>
          <h3 className="text-base font-bold text-[#111]">E-mail</h3>
          <p className="text-sm text-[#888]">
            Atual: <span className="font-medium text-[#444]">{emailAtual}</span>. É por ele que você entra e recupera a senha.
          </p>
        </div>
      </div>

      {passo === 1 ? (
        <form onSubmit={pedir} className="flex flex-col gap-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="flex flex-col gap-1">
              <Input type="email" autoComplete="email" value={novo} onChange={(e) => setNovo(e.target.value)}
                placeholder="Novo e-mail" />
              {mesmo && <p className="text-xs text-[#b3261e]">Este já é o e-mail da sua conta.</p>}
            </div>
            <Input type="password" autoComplete="current-password" value={senha} onChange={(e) => setSenha(e.target.value)}
              placeholder="Sua senha" />
          </div>
          <p className="text-xs text-[#888]">
            Exige a verificação em duas etapas ativa: vamos pedir o código do aplicativo e mandar outro código para o novo endereço.
          </p>
          <div>
            <Button type="submit" disabled={!emailOk || mesmo || !senha || carregando}>
              {carregando ? "Enviando..." : "Enviar código"}
            </Button>
          </div>
        </form>
      ) : (
        <form onSubmit={confirmar} className="flex flex-col gap-3">
          <p className="text-sm text-[#444]">{aviso}</p>
          <Input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={codigo}
            onChange={(e) => setCodigo(e.target.value.replace(/\D/g, ""))} placeholder="Código de 6 dígitos" />
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" disabled={codigo.length !== 6 || carregando}>
              {carregando ? "Confirmando..." : "Confirmar troca"}
            </Button>
            <button type="button" onClick={voltar} className="text-sm text-[#888] hover:underline">
              Usar outro endereço
            </button>
          </div>
        </form>
      )}

      {msg && (
        <p role={msg.tipo === "erro" ? "alert" : "status"}
          className={`mt-3 text-sm ${msg.tipo === "ok" ? "text-[#2e7d32]" : "text-[#b3261e]"}`}>{msg.texto}</p>
      )}
    </div>
  );
}
