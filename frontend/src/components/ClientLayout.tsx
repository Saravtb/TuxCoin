"use client";
import { createContext, useContext, useState, useEffect, useCallback } from "react";
import { useRouter, usePathname } from "next/navigation";
import { api, clearToken, type Cliente } from "@/lib/api";
import { Sidebar } from "@/components/Sidebar";

const PUBLIC_PATHS = ["/"];

interface ClienteContexto {
  cliente: Cliente;
  recarregar: () => Promise<void>;
}

const ClienteContext = createContext<ClienteContexto | null>(null);

// Cliente logado, ja carregado pelo layout. So pode ser usado nas paginas
// autenticadas (as que ficam dentro da sidebar).
export function useCliente(): ClienteContexto {
  const contexto = useContext(ClienteContext);
  if (!contexto) throw new Error("useCliente fora de uma página autenticada.");
  return contexto;
}

export function ClientLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [cliente, setCliente] = useState<Cliente | null>(null);
  const isPublic = PUBLIC_PATHS.includes(pathname);

  const sair = useCallback(() => {
    clearToken();
    router.push("/");
  }, [router]);

  const recarregar = useCallback(
    () => api.getMe().then(setCliente).catch(sair),
    [sair]
  );

  useEffect(() => {
    if (isPublic) return;
    const token = localStorage.getItem("tuxcoin_token");
    if (!token) { router.push("/"); return; }
    recarregar();
  }, [isPublic, router, recarregar]);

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
        <ClienteContext.Provider value={{ cliente, recarregar }}>
          {children}
        </ClienteContext.Provider>
      </main>
    </div>
  );
}
