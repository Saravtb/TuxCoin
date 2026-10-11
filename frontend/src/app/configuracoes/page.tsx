"use client";
import { Settings } from "lucide-react";
import { useCliente } from "@/components/ClientLayout";
import { ProfileCard } from "@/components/ProfileCard";
import { DispositivosCard } from "@/components/DispositivosCard";

export default function ConfiguracoesPage() {
  const { cliente, recarregar } = useCliente();

  return (
    <>
      <div className="mb-7 flex items-center gap-3">
        <div className="w-10 h-10 rounded-xl bg-[#e3a943] flex items-center justify-center flex-shrink-0">
          <Settings size={18} className="text-black" />
        </div>
        <div>
          <h2 className="text-xl font-bold text-[#111]">Configurações</h2>
          <p className="text-sm text-[#888]">Seus dados, a foto do perfil e os dispositivos conectados.</p>
        </div>
      </div>

      <ProfileCard cliente={cliente} onAvatarAtualizado={recarregar} />
      <DispositivosCard />
    </>
  );
}
