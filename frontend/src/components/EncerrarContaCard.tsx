"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { UserX } from "lucide-react";
import { api } from "@/lib/api";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

const PALAVRA = "ENCERRAR";

// Encerramento da conta. Irreversivel: o cliente e anonimizado e o historico
// financeiro fica sem identificar ninguem. Comeca fechado, para ninguem clicar
// sem querer; so vale com saldo zero e com a verificacao em duas etapas ativa
// (o servidor confere e pede a senha, o codigo do aplicativo e a palavra).
export function EncerrarContaCard() {
  const router = useRouter();
  const [aberto, setAberto] = useState(false);
  const [senha, setSenha] = useState("");
  const [palavra, setPalavra] = useState("");
  const [erro, setErro] = useState("");
  const [carregando, setCarregando] = useState(false);

  const pronto = !!senha && palavra.trim() === PALAVRA && !carregando;

  function fechar() {
    setAberto(false); setSenha(""); setPalavra(""); setErro("");
  }

  async function encerrar(e: React.FormEvent) {
    e.preventDefault();
    if (!pronto) return;
    setCarregando(true);
    setErro("");
    try {
      await api.encerrarConta(senha, palavra.trim());
      router.push("/");
    } catch (err) {
      setErro((err as Error).message);
      setCarregando(false);
    }
  }

  return (
    <div className={`h-full rounded-2xl border border-[#f1c9c5] bg-white p-5 shadow-sm ${aberto ? "" : "flex flex-wrap items-center justify-between gap-4"}`}>
      <div className={`flex items-center gap-3 ${aberto ? "mb-4" : ""}`}>
        <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#b3261e]">
          <UserX size={18} className="text-white" />
        </div>
        <div>
          <h3 className="text-base font-bold text-[#111]">Encerrar conta</h3>
          <p className="text-sm text-[#888]">Apaga seus dados pessoais. Não dá para desfazer.</p>
        </div>
      </div>

      {!aberto ? (
        <Button type="button" variant="outline" onClick={() => setAberto(true)}
          className="border-[#b3261e] text-[#b3261e] hover:bg-[#fdf1f0]">
          Encerrar minha conta
        </Button>
      ) : (
        <form onSubmit={encerrar} className="flex flex-col gap-3">
          <ul className="list-disc pl-5 text-sm text-[#444]">
            <li>O saldo da conta precisa estar <strong>zerado</strong>.</li>
            <li>Seu nome, e-mail, dispositivos e a verificação em duas etapas são removidos.</li>
            <li>O histórico de transações fica, sem identificar você.</li>
            <li>Todos os dispositivos são desconectados e não há como entrar de novo com esta conta.</li>
          </ul>
          <Input type="password" autoComplete="current-password" value={senha}
            onChange={(e) => setSenha(e.target.value)} placeholder="Sua senha" />
          <Input value={palavra} onChange={(e) => setPalavra(e.target.value)} autoComplete="off"
            placeholder={`Digite ${PALAVRA} para confirmar`} />
          <p className="text-xs text-[#888]">Vamos pedir também o código do aplicativo autenticador.</p>
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" disabled={!pronto} className="bg-[#b3261e] text-white hover:bg-[#8f1d17]">
              {carregando ? "Encerrando..." : "Encerrar conta para sempre"}
            </Button>
            <button type="button" onClick={fechar} className="text-sm text-[#888] hover:underline">Cancelar</button>
          </div>
        </form>
      )}

      {erro && <p role="alert" className="mt-3 text-sm text-[#b3261e]">{erro}</p>}
    </div>
  );
}
