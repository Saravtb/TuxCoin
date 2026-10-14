"use client";
import { useState } from "react";
import { Settings } from "lucide-react";
import { useCliente } from "@/components/ClientLayout";
import { ProfileCard } from "@/components/ProfileCard";
import { DispositivosCard } from "@/components/DispositivosCard";
import { SenhaCard } from "@/components/SenhaCard";
import { EmailCard } from "@/components/EmailCard";
import { MfaCard } from "@/components/MfaCard";

export default function ConfiguracoesPage() {
  const { cliente, recarregar } = useCliente();
  const [versao, setVersao] = useState(0);

  return (
    <>
      <div className="mb-7 flex items-center gap-3">
        <div className="w-10 h-10 rounded-xl bg-[#e3a943] flex items-center justify-center flex-shrink-0">
          <Settings size={18} className="text-black" />
        </div>
        <div>
          <h2 className="text-xl font-bold text-[#111]">Configurações</h2>
          <p className="text-sm text-[#888]">Seus dados, a foto do perfil, o e-mail, a senha, a verificação em duas etapas e os dispositivos conectados.</p>
        </div>
      </div>

      <ProfileCard cliente={cliente} onAvatarAtualizado={recarregar} />
      <EmailCard emailAtual={cliente.email} onTrocado={recarregar} />
      <SenhaCard onTrocada={() => setVersao((v) => v + 1)} />
      <MfaCard />
      <DispositivosCard key={versao} />
    </>
  );
}
