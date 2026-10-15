import type { LucideIcon } from "lucide-react";

// Pecas visuais das telas de fundo escuro (Configuracoes e afins).
export const CARTAO_ESCURO = "rounded-2xl border border-[#e3a943]/55 bg-[#0b0b0d]/90 p-6";
// Para passar no className do <Input>: o tailwind-merge troca as cores claras por estas.
export const CAMPO_ESCURO =
  "h-11 border-white/15 bg-[#0e0e11] text-white placeholder:text-[#8c8c94] focus:bg-[#0e0e11] focus:border-[#e3a943]";
export const ITEM_ESCURO = "rounded-xl border border-white/10 bg-[#111114]";
export const TEXTO_OK = "text-[#3ecf6e]";
export const TEXTO_ERRO = "text-[#ff6b73]";

const ICONE = {
  contorno: "border border-[#e3a943]/60 bg-[#e3a943]/5 text-[#e3a943]",
  ouro: "bg-[linear-gradient(135deg,#f0bd58,#d99a2b)] text-[#15130d]",
  perigo: "bg-[linear-gradient(135deg,#e5484d,#a61b22)] text-white",
};

// Cabecalho de cada secao: icone em quadrado + titulo + descricao.
export function CabecalhoSecao({ icon: Icon, titulo, children, variante = "contorno", className = "mb-5" }: {
  icon: LucideIcon; titulo: string; children?: React.ReactNode; variante?: keyof typeof ICONE; className?: string;
}) {
  return (
    <div className={`flex items-center gap-4 ${className}`}>
      <div className={`flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-xl ${ICONE[variante]}`}>
        <Icon size={22} />
      </div>
      <div className="min-w-0">
        <h3 className="text-lg font-bold text-white">{titulo}</h3>
        {children && <p className="text-sm text-[#a9a9b2]">{children}</p>}
      </div>
    </div>
  );
}
