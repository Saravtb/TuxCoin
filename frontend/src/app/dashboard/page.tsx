"use client";
import { useEffect, useState, useCallback } from "react";
import { api, type Transacao } from "@/lib/api";
import { StatCards } from "@/components/StatCards";
import { TransactionTable } from "@/components/TransactionTable";

export default function DashboardPage() {
  const [saldo, setSaldo] = useState(0);
  const [transacoes, setTransacoes] = useState<Transacao[]>([]);
  const carregar = useCallback(async () => {
    try {
      const [cliente, txs] = await Promise.all([api.getMe(), api.getTransacoes()]);
      setSaldo(cliente.saldo_centavos);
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

      <TransactionTable transacoes={transacoes} />
    </>
  );
}
