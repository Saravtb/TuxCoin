"use client";
import { useState, useEffect, useCallback } from "react";
import { useRouter, usePathname } from "next/navigation";
import { api, clearToken, type Cliente } from "@/lib/api";
import { Sidebar } from "@/components/Sidebar";

const PUBLIC_PATHS = ["/"];

export function ClientLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [cliente, setCliente] = useState<Cliente | null>(null);
  const isPublic = PUBLIC_PATHS.includes(pathname);

  const sair = useCallback(() => {
    clearToken();
    router.push("/");
  }, [router]);

  useEffect(() => {
    if (isPublic) return;
    const token = localStorage.getItem("tuxcoin_token");
    if (!token) { router.push("/"); return; }
    api.getMe().then(setCliente).catch(sair);
  }, [isPublic, router, sair]);

  if (isPublic) return <>{children}</>;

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
        onSair={sair}
      />
      <main className="flex-1 p-8 overflow-y-auto min-w-0">
        {children}
      </main>
    </div>
  );
}
