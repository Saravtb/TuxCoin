"use client";
import { useState } from "react";
import { KeyRound } from "lucide-react";
import { api } from "@/lib/api";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { CabecalhoSecao, CAMPO_ESCURO, CARTAO_ESCURO, TEXTO_ERRO, TEXTO_OK } from "@/components/ui/escuro";

const MIN = 12;

// Troca de senha. Ao trocar, os outros dispositivos sao desconectados; este
// continua aberto. A regra de verdade esta no servidor, aqui so se avisa cedo.
export function SenhaCard({ onTrocada }: { onTrocada: () => void }) {
  const [atual, setAtual] = useState("");
  const [nova, setNova] = useState("");
  const [repetir, setRepetir] = useState("");
  const [msg, setMsg] = useState<{ texto: string; tipo: "ok" | "erro" } | null>(null);
  const [carregando, setCarregando] = useState(false);

  const curta = nova.length > 0 && [...nova].length < MIN;
  const diferente = repetir.length > 0 && repetir !== nova;
  const pronto = !!atual && [...nova].length >= MIN && nova === repetir && !carregando;

  async function enviar(e: React.FormEvent) {
    e.preventDefault();
    if (!pronto) return;
    setCarregando(true);
    setMsg(null);
    try {
      const r = await api.trocarSenha(atual, nova);
      setAtual(""); setNova(""); setRepetir("");
      setMsg({
        texto: r.encerradas > 0
          ? `Senha alterada. ${r.encerradas} outra(s) sessão(ões) foram desconectadas.`
          : "Senha alterada.",
        tipo: "ok",
      });
      onTrocada();
    } catch (err) {
      setMsg({ texto: (err as Error).message, tipo: "erro" });
    } finally {
      setCarregando(false);
    }
  }

  return (
    <div className={`h-full ${CARTAO_ESCURO}`}>
      <CabecalhoSecao icon={KeyRound} titulo="Senha">Ao trocar, os outros dispositivos são desconectados.</CabecalhoSecao>

      <form onSubmit={enviar} className="flex flex-col gap-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Input className={CAMPO_ESCURO} type="password" autoComplete="current-password" value={atual}
            onChange={(e) => setAtual(e.target.value)} placeholder="Senha atual" />
          <div />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="flex flex-col gap-1">
            <Input className={CAMPO_ESCURO} type="password" autoComplete="new-password" value={nova}
              onChange={(e) => setNova(e.target.value)} placeholder={`Nova senha (mín. ${MIN} caracteres)`} />
            {curta && <p className={`text-xs ${TEXTO_ERRO}`}>Use pelo menos {MIN} caracteres.</p>}
          </div>
          <div className="flex flex-col gap-1">
            <Input className={CAMPO_ESCURO} type="password" autoComplete="new-password" value={repetir}
              onChange={(e) => setRepetir(e.target.value)} placeholder="Repita a nova senha" />
            {diferente && <p className={`text-xs ${TEXTO_ERRO}`}>As senhas não conferem.</p>}
          </div>
        </div>
        <div>
          <Button type="submit" disabled={!pronto}>Trocar senha</Button>
        </div>
      </form>

      {msg && (
        <p className={`mt-3 text-sm ${msg.tipo === "ok" ? TEXTO_OK : TEXTO_ERRO}`}>{msg.texto}</p>
      )}
    </div>
  );
}
