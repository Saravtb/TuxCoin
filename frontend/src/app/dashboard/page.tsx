"use client";
import { useEffect, useState, useCallback } from "react";
import { api, type Transacao } from "@/lib/api";
import { StatCards } from "@/components/StatCards";
import { TransactionTable } from "@/components/TransactionTable";
import { TransferForm } from "@/components/TransferForm";
import { ProfileCard } from "@/components/ProfileCard";

export default function DashboardPage() {
  const [saldo, setSaldo] = useState(0);
  const [transacoes, setTransacoes] = useState<Transacao[]>([]);
  const [avatarUrl, setAvatarUrl] = useState<string | undefined>();

  const carregar = useCallback(async () => {
    try {
      const [cliente, txs] = await Promise.all([api.getMe(), api.getTransacoes()]);
      setSaldo(cliente.saldo_centavos);
      setAvatarUrl(cliente.avatar_url_temporaria);
      setTransacoes(txs);
    } catch { /* layout trata auth */ }
  }, []);

  useEffect(() => { carregar(); }, [carregar]);

  const hoje = new Date().toDateString();
  const transacoesHoje = transacoes.filter(
    (t) => new Date(t.criado_em).toDateString() === hoje
  ).length;

  return (
    <>
      <div className="mb-7">
        <h2 className="text-xl font-bold text-[#111]">Olá</h2>
        <p className="text-sm text-[#888]">Aqui está um resumo da sua conta.</p>
      </div>

      <StatCards saldo={saldo} transacoesHoje={transacoesHoje} />

      <div className="grid grid-cols-[1fr_340px] gap-5 items-start">
        <TransactionTable transacoes={transacoes} />
        <div className="flex flex-col gap-5">
          <TransferForm onSucesso={carregar} />
          <ProfileCard avatarUrl={avatarUrl} onAvatarAtualizado={carregar} />
        </div>
      </div>
    </>
  );
}
