"use client";
import { useState } from "react";
import { Settings } from "lucide-react";
import { useCliente } from "@/components/ClientLayout";
import { ProfileCard } from "@/components/ProfileCard";
import { DispositivosCard } from "@/components/DispositivosCard";
import { SenhaCard } from "@/components/SenhaCard";
import { EmailCard } from "@/components/EmailCard";
import { EncerrarContaCard } from "@/components/EncerrarContaCard";
import { MfaCard } from "@/components/MfaCard";
import { ChavesPixCard } from "@/components/ChavesPixCard";

export default function ConfiguracoesPage() {
  const { cliente, recarregar } = useCliente();
  const [versao, setVersao] = useState(0);

  return (
    // Fundo escuro de borda a borda, como nas outras paginas.
    <div className="sem-entrada relative -m-4 md:-m-8 p-4 md:p-8 min-h-screen bg-[#070708] text-white">
      <div className="cascata">
      <div className="mb-7 md:pt-2 flex items-center gap-4">
        <div className="w-14 h-14 rounded-xl bg-[#e3a943] flex items-center justify-center flex-shrink-0 shadow-[0_0_22px_rgba(227,169,67,0.3)]">
          <Settings size={26} className="text-[#15130d]" />
        </div>
        <div>
          <h2 className="text-2xl md:text-3xl font-bold">Configurações</h2>
          <p className="text-sm md:text-base text-[#a9a9b2]">Seus dados, a foto do perfil, o e-mail, a senha, a verificação em duas etapas, os dispositivos conectados e o encerramento da conta.</p>
        </div>
      </div>

      <ProfileCard cliente={cliente} onAvatarAtualizado={recarregar} />

      <div className="mt-5 flex flex-col gap-5">
        <EmailCard emailAtual={cliente.email} onTrocado={recarregar} />
        <SenhaCard onTrocada={() => setVersao((v) => v + 1)} />
        <MfaCard />
        <ChavesPixCard />
        <DispositivosCard key={versao} />
        <EncerrarContaCard />
      </div>
      </div>
    </div>
  );
}
