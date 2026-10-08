"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { FileText, Send, Settings } from "lucide-react";
import { api, type Transacao } from "@/lib/api";
import { useCliente } from "@/components/ClientLayout";
import { StatCards } from "@/components/StatCards";
import { TransactionTable } from "@/components/TransactionTable";

const BOTAO = "inline-flex items-center justify-center gap-2.5 h-12 px-7 rounded-xl text-sm font-bold transition-colors";

export default function DashboardPage() {
  const { cliente } = useCliente();
  const [saldo, setSaldo] = useState(cliente.saldo_centavos);
  const [transacoes, setTransacoes] = useState<Transacao[]>([]);
  const [transferenciasHoje, setTransferenciasHoje] = useState(0);

  useEffect(() => {
    let cancelado = false;
    const inicioDeHoje = new Date();
    inicioDeHoje.setHours(0, 0, 0, 0);
    Promise.all([
      api.getMe(),
      api.getTransacoes({ limite: 5 }),
      // So o total interessa aqui, por isso limite 1.
      api.getTransacoes({ tipo: "transferencias", desde: inicioDeHoje.toISOString(), limite: 1 }),
    ])
      .then(([me, ultimas, hoje]) => {
        if (cancelado) return;
        setSaldo(me.saldo_centavos);
        setTransacoes(ultimas.itens);
        setTransferenciasHoje(hoje.total);
      })
      .catch(() => { /* layout trata auth */ });
    return () => { cancelado = true; };
  }, []);

  return (
    // As margens negativas anulam o padding do <main> do layout, para o fundo
    // escuro e a ilustracao irem de borda a borda so nesta pagina.
    <div className="relative -m-4 md:-m-8 p-4 md:p-8 min-h-screen bg-[#0b0b0d] text-white overflow-hidden">
      <div
        aria-hidden="true"
        className="absolute inset-x-0 top-0 h-screen max-h-[900px] bg-cover bg-right pointer-events-none"
        style={{ backgroundImage: "url(/dashboard-fundo.jpg)" }}
      >
        {/* Escurece um pouco para o texto ler bem e funde a base com o fundo da pagina */}
        <div className="absolute inset-0 bg-[#0b0b0d]/35" />
        <div className="absolute inset-0 bg-[linear-gradient(0deg,#0b0b0d_0%,rgba(11,11,13,0)_30%)]" />
      </div>

      <div className="relative">
        <div className="flex items-center justify-between gap-6 mb-8 md:pt-4">
          <div className="min-w-0">
            <h2 className="text-3xl font-bold truncate">
              Olá, <span className="text-[#e3a943]">{cliente.nome.split(" ")[0]}</span>
            </h2>
            <p className="text-[#d0d0d6] mt-1.5">Aqui está um resumo da sua conta.</p>
          </div>
          <div className="hidden xl:block border-l-2 border-[#e3a943] pl-6 flex-shrink-0">
            <p className="text-xs font-semibold tracking-[0.35em] mb-2">TUX COIN</p>
            <p className="text-2xl leading-tight">
              <span className="font-light">Seu dinheiro</span>
              <br />
              <span className="font-bold text-[#e3a943]">em boas mãos.</span>
            </p>
          </div>
        </div>

        <StatCards saldo={saldo} transferenciasHoje={transferenciasHoje} />

        <div className="flex flex-wrap gap-3 mb-8">
          <Link href="/transacoes" className={`${BOTAO} bg-[#e3a943] text-[#15130d] hover:bg-[#d09a37] shadow-[0_0_22px_rgba(227,169,67,0.25)]`}>
            <Send size={18} /> Transferir
          </Link>
          <Link href="/transferencias" className={`${BOTAO} border border-white/20 bg-[#0d0d10] text-white hover:border-[#e3a943]/70`}>
            <FileText size={18} /> Extrato
          </Link>
          <Link href="/configuracoes" className={`${BOTAO} border border-white/20 bg-[#0d0d10] text-white hover:border-[#e3a943]/70`}>
            <Settings size={18} /> Configurações
          </Link>
        </div>

        <TransactionTable transacoes={transacoes} />
      </div>
    </div>
  );
}
