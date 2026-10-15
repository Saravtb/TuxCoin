"use client";
import { useRouter, usePathname } from "next/navigation";
import { Home, ArrowLeftRight, Send, Bell, Settings, LogOut } from "lucide-react";
import { cn } from "@/lib/utils";

const navItems = [
  { label: "Início",         icon: Home,          route: "/dashboard" },
  { label: "Extrato",        icon: ArrowLeftRight, route: "/transferencias" },
  { label: "Transferir",     icon: Send,           route: "/transacoes" },
  { label: "Notificações",   icon: Bell,           route: "/notificacoes" },
  { label: "Configurações",  icon: Settings,       route: "/configuracoes" },
];

interface SidebarProps {
  nomeCliente: string;
  avatarUrl?: string;
  naoLidas: number;
  onSair: () => void;
  // So valem em tela pequena, onde a sidebar vira um menu deslizante. A
  // partir de md ela fica sempre visivel e estes dois sao ignorados.
  aberta: boolean;
  onFechar: () => void;
}

export function Sidebar({ nomeCliente, avatarUrl, naoLidas, onSair, aberta, onFechar }: SidebarProps) {
  const router = useRouter();
  const pathname = usePathname();

  return (
    <>
    {aberta && (
      <div className="fixed inset-0 z-30 bg-black/50 md:hidden" onClick={onFechar} aria-hidden="true" />
    )}
    <aside
      className={cn(
        "fixed inset-y-0 left-0 z-40 w-60 bg-[#0a0a0a] border-r border-[#1a1a1a] flex flex-col flex-shrink-0 transition-transform duration-200",
        "md:sticky md:top-0 md:h-screen md:translate-x-0",
        aberta ? "translate-x-0" : "-translate-x-full"
      )}
    >
      {/* Brand */}
      <button
        onClick={() => { router.push("/dashboard"); onFechar(); }}
        aria-label="Ir para o início"
        className="flex items-center gap-2.5 px-5 py-6 border-b border-[#1a1a1a] w-full text-left hover:opacity-85 transition-opacity"
      >
        <img src="/logo.png" alt="" className="h-12 w-auto flex-shrink-0" />
        <span className="text-xl font-extrabold text-white tracking-tight">
          Tux<span className="text-[#e3a943]">Coin</span>
        </span>
      </button>

      {/* Nav */}
      <nav className="flex-1 p-3 flex flex-col gap-1">
        {navItems.map(({ label, icon: Icon, route }) => (
          <button
            key={route}
            onClick={() => { router.push(route); onFechar(); }}
            className={cn(
              "flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-sm font-medium transition-all duration-200 w-full text-left",
              pathname === route
                ? "bg-[linear-gradient(90deg,#d99a2b,#f0bd58)] text-black font-bold shadow-[0_0_18px_rgba(227,169,67,0.35)]"
                : "text-[#888] hover:bg-[#1a1a1a] hover:text-white hover:translate-x-1"
            )}
          >
            <Icon size={17} />
            {label}
            {route === "/notificacoes" && naoLidas > 0 && (
              <span
                aria-label={`${naoLidas} não lidas`}
                className="anim-ponto ml-auto min-w-5 rounded-full bg-[#e3a943] px-1.5 py-0.5 text-center text-[11px] font-bold leading-none text-black"
              >
                {naoLidas > 99 ? "99+" : naoLidas}
              </span>
            )}
          </button>
        ))}
      </nav>

      {/* Footer */}
      <div className="flex items-center gap-2.5 px-5 py-4 border-t border-[#1a1a1a]">
        {avatarUrl ? (
          <img src={avatarUrl} alt="Avatar" className="w-9 h-9 rounded-full object-cover flex-shrink-0" />
        ) : (
          // Sem foto: inicial do nome no circulo dourado, igual a pagina de Configuracoes
          <div className="w-9 h-9 rounded-full bg-[#e3a943] flex items-center justify-center flex-shrink-0">
            <span className="text-[#15130d] text-sm font-extrabold">{nomeCliente[0].toUpperCase()}</span>
          </div>
        )}
        <div className="flex-1 min-w-0">
          <p className="text-white text-sm font-semibold truncate">{nomeCliente}</p>
          <p className="text-[#555] text-xs">Cliente</p>
        </div>
        <button
          onClick={onSair}
          title="Sair"
          className="text-[#555] hover:text-red-400 transition-colors flex-shrink-0"
        >
          <LogOut size={17} />
        </button>
      </div>
    </aside>
    </>
  );
}
