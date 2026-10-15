"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { UserX } from "lucide-react";
import { api } from "@/lib/api";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { CabecalhoSecao, CAMPO_ESCURO, CARTAO_ESCURO, TEXTO_ERRO } from "@/components/ui/escuro";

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
    <div className={`h-full ${CARTAO_ESCURO} ${aberto ? "" : "flex flex-wrap items-center justify-between gap-4"}`}>
      <CabecalhoSecao icon={UserX} titulo="Encerrar conta" variante="perigo" className={aberto ? "mb-5" : ""}>
        Apaga seus dados pessoais. Não dá para desfazer.
      </CabecalhoSecao>

      {!aberto ? (
        <Button type="button" variant="perigo" onClick={() => setAberto(true)} className="h-11 px-6">
          Encerrar minha conta
        </Button>
      ) : (
        <form onSubmit={encerrar} className="flex flex-col gap-3">
          <ul className="list-disc pl-5 text-sm text-[#d0d0d6] marker:text-[#f0414b]">
            <li>O saldo da conta precisa estar <strong>zerado</strong>.</li>
            <li>Seu nome, e-mail, dispositivos e a verificação em duas etapas são removidos.</li>
            <li>O histórico de transações fica, sem identificar você.</li>
            <li>Todos os dispositivos são desconectados e não há como entrar de novo com esta conta.</li>
          </ul>
          <Input className={CAMPO_ESCURO} type="password" autoComplete="current-password" value={senha}
            onChange={(e) => setSenha(e.target.value)} placeholder="Sua senha" />
          <Input className={CAMPO_ESCURO} value={palavra} onChange={(e) => setPalavra(e.target.value)} autoComplete="off"
            placeholder={`Digite ${PALAVRA} para confirmar`} />
          <p className="text-xs text-[#a9a9b2]">Vamos pedir também o código do aplicativo autenticador.</p>
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" disabled={!pronto} className="bg-[#d92d35] text-white hover:bg-[#b3261e]">
              {carregando ? "Encerrando..." : "Encerrar conta para sempre"}
            </Button>
            <button type="button" onClick={fechar} className="text-sm text-[#a9a9b2] hover:text-white hover:underline">Cancelar</button>
          </div>
        </form>
      )}

      {erro && <p role="alert" className={`mt-3 text-sm ${TEXTO_ERRO}`}>{erro}</p>}
    </div>
  );
}
