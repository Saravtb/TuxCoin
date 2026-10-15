"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { Bell, FileText, Send, Settings } from "lucide-react";
import { api, type Transacao } from "@/lib/api";
import { useCliente } from "@/components/ClientLayout";
import { StatCards } from "@/components/StatCards";
import { TransactionTable } from "@/components/TransactionTable";

// Data e hora do topo. Atualiza a cada 15 s: a tela mostra so os minutos,
// entao a virada de minuto aparece com no maximo esse atraso.
function DataHora() {
  const [agora, setAgora] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setAgora(new Date()), 15_000);
    return () => clearInterval(t);
  }, []);
  return (
    <time dateTime={agora.toISOString()} className="text-sm leading-snug text-[#e4e4e8]">
      {agora.toLocaleDateString("pt-BR", { day: "2-digit", month: "long", year: "numeric" })}
      <br />
      {agora.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}
    </time>
  );
}

const BOTAO = "inline-flex items-center justify-center gap-2.5 h-12 px-7 rounded-xl text-sm font-bold transition-colors";

export default function DashboardPage() {
  const { cliente, naoLidas } = useCliente();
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
    <div className="sem-entrada relative -m-4 md:-m-8 p-4 md:p-8 min-h-screen bg-[#0b0b0d] text-white overflow-hidden">
      <div
        aria-hidden="true"
        className="anim-zoom-lento absolute inset-x-0 top-0 h-screen max-h-[900px] bg-cover bg-right pointer-events-none"
        style={{ backgroundImage: "url(/dashboard-fundo.jpg)" }}
      >
        {/* Escurece um pouco para o texto ler bem e funde a base com o fundo da pagina */}
        <div className="absolute inset-0 bg-[#0b0b0d]/35" />
        <div className="absolute inset-0 bg-[linear-gradient(0deg,#0b0b0d_0%,rgba(11,11,13,0)_30%)]" />
      </div>

      <div className="relative cascata">
        <div className="flex items-start justify-between gap-6 mb-8 md:pt-4">
          <div className="min-w-0">
            <p className="text-xs font-bold tracking-[0.3em] text-[#e3a943] mb-1.5">BEM-VINDO DE VOLTA,</p>
            <h2 className="text-3xl font-bold truncate">{cliente.nome.split(" ")[0]}</h2>
            <p className="text-[#d0d0d6] mt-1">Que bom te ver por aqui. Confira abaixo um resumo da sua conta.</p>
          </div>
          <div className="flex items-center gap-5 flex-shrink-0">
            <div className="hidden sm:block border-r-2 border-[#e3a943] pr-5">
              <DataHora />
            </div>
            <Link
              href="/notificacoes"
              aria-label={naoLidas > 0 ? `Notificações: ${naoLidas} não lidas` : "Notificações"}
              className="relative text-[#e3a943] hover:text-[#f0bd58] transition-colors"
            >
              <Bell size={30} strokeWidth={1.75} className={naoLidas > 0 ? "anim-sino" : undefined} />
              {naoLidas > 0 && (
                <span className="anim-ponto absolute -top-0.5 -right-0.5 h-2.5 w-2.5 rounded-full bg-[#e3a943] ring-2 ring-[#0b0b0d]" />
              )}
            </Link>
          </div>
        </div>

        <StatCards saldo={saldo} transferenciasHoje={transferenciasHoje} />

        <div className="flex flex-wrap gap-3 mb-8">
          <Link href="/transacoes" className={`${BOTAO} botao-brilho bg-[#e3a943] text-[#15130d] hover:bg-[#d09a37] shadow-[0_0_22px_rgba(227,169,67,0.25)]`}>
            <Send size={18} /> Transferir
          </Link>
          <Link href="/transferencias" className={`${BOTAO} botao-sobe border border-white/20 bg-[#0d0d10] text-white hover:border-[#e3a943]/70`}>
            <FileText size={18} /> Extrato
          </Link>
          <Link href="/configuracoes" className={`${BOTAO} botao-sobe border border-white/20 bg-[#0d0d10] text-white hover:border-[#e3a943]/70`}>
            <Settings size={18} /> Configurações
          </Link>
        </div>

        <TransactionTable transacoes={transacoes} />
      </div>
    </div>
  );
}
