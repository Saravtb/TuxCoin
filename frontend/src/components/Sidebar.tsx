"use client";
import { useRouter, usePathname } from "next/navigation";
import { Home, ArrowLeftRight, List, BarChart2, Settings, LogOut } from "lucide-react";
import { cn } from "@/lib/utils";

const navItems = [
  { label: "Início",         icon: Home,          route: "/dashboard" },
  { label: "Transferências", icon: ArrowLeftRight, route: "/transferencias" },
  { label: "Transações",     icon: List,           route: "/transacoes" },
  { label: "Relatórios",     icon: BarChart2,      route: "/relatorios" },
  { label: "Configurações",  icon: Settings,       route: "/configuracoes" },
];

interface SidebarProps {
  nomeCliente: string;
  avatarUrl?: string;
  onSair: () => void;
}

export function Sidebar({ nomeCliente, avatarUrl, onSair }: SidebarProps) {
  const router = useRouter();
  const pathname = usePathname();

  return (
    <aside className="w-60 min-h-screen bg-[#0a0a0a] flex flex-col flex-shrink-0 sticky top-0 h-screen">
      {/* Brand */}
      <div className="flex items-center gap-2.5 px-5 py-6 border-b border-[#1a1a1a]">
        <span className="text-xl font-extrabold text-white tracking-tight">
          Tux<span className="text-[#f5c518]">Coin</span>
        </span>
      </div>

      {/* Nav */}
      <nav className="flex-1 p-3 flex flex-col gap-1">
        {navItems.map(({ label, icon: Icon, route }) => (
          <button
            key={route}
            onClick={() => router.push(route)}
            className={cn(
              "flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-sm font-medium transition-colors w-full text-left",
              pathname === route
                ? "bg-[#f5c518] text-black font-bold"
                : "text-[#888] hover:bg-[#1a1a1a] hover:text-white"
            )}
          >
            <Icon size={17} />
            {label}
          </button>
        ))}
      </nav>

      {/* Footer */}
      <div className="flex items-center gap-2.5 px-5 py-4 border-t border-[#1a1a1a]">
        {avatarUrl ? (
          <img src={avatarUrl} alt="Avatar" className="w-9 h-9 rounded-full object-cover flex-shrink-0" />
        ) : (
          <div className="w-9 h-9 rounded-full bg-[#2a2a2a] flex items-center justify-center flex-shrink-0">
            <span className="text-[#888] text-sm">?</span>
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
  );
}
