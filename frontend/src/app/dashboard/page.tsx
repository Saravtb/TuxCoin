"use client";
import { useEffect, useState, useCallback } from "react";
import { useRouter } from "next/navigation";
import { api, clearToken, type Cliente, type Transacao } from "@/lib/api";
import { Sidebar } from "@/components/Sidebar";
import { StatCards } from "@/components/StatCards";
import { TransactionTable } from "@/components/TransactionTable";
import { TransferForm } from "@/components/TransferForm";
import { ProfileCard } from "@/components/ProfileCard";

export default function DashboardPage() {
  const router = useRouter();
  const [cliente, setCliente] = useState<Cliente | null>(null);
  const [transacoes, setTransacoes] = useState<Transacao[]>([]);
  const [activeNav, setActiveNav] = useState("#inicio");

  const carregarCliente = useCallback(async () => {
    try {
      const data = await api.getMe();
      setCliente(data);
    } catch {
      sair();
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const carregarTransacoes = useCallback(async () => {
    try {
      const data = await api.getTransacoes();
      setTransacoes(data);
    } catch {
      // silencia erros de extrato
    }
  }, []);

  function sair() {
    clearToken();
    router.push("/");
  }

  useEffect(() => {
    const token = localStorage.getItem("tuxcoin_token");
    if (!token) { router.push("/"); return; }
    Promise.all([carregarCliente(), carregarTransacoes()]);
  }, [carregarCliente, carregarTransacoes, router]);

  const hoje = new Date().toDateString();
  const transacoesHoje = transacoes.filter(
    (t) => new Date(t.criado_em).toDateString() === hoje
  ).length;
  const totalTransferido = transacoes
    .filter((t) => t.tipo === "transferencia_enviada")
    .reduce((acc, t) => acc + t.valor_centavos, 0);

  if (!cliente) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#f2f2f2]">
        <p className="text-[#888]">Carregando...</p>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen bg-[#f2f2f2]">
      <Sidebar
        nomeCliente={cliente.nome}
        avatarUrl={cliente.avatar_url_temporaria}
        activeItem={activeNav}
        onSair={sair}
        onNavClick={setActiveNav}
      />

      <main className="flex-1 p-8 overflow-y-auto min-w-0">
        {/* Topbar */}
        <div className="mb-7">
          <h2 className="text-xl font-bold text-[#111]">
            Olá, {cliente.nome} 👋
          </h2>
          <p className="text-sm text-[#888]">Aqui está um resumo da sua conta.</p>
        </div>

        <StatCards
          saldo={cliente.saldo_centavos}
          transacoesHoje={transacoesHoje}
          totalTransferido={totalTransferido}
        />

        <div className="grid grid-cols-[1fr_340px] gap-5 items-start">
          <TransactionTable transacoes={transacoes} />

          <div className="flex flex-col gap-5">
            <TransferForm
              onSucesso={() => Promise.all([carregarCliente(), carregarTransacoes()])}
            />
            <ProfileCard
              avatarUrl={cliente.avatar_url_temporaria}
              onAvatarAtualizado={carregarCliente}
            />
          </div>
        </div>
      </main>
    </div>
  );
}
