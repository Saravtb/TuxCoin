"use client";
import { useState, useRef } from "react";
import { Search, CheckCircle, CircleCheck, FileText, ArrowRight, Send, Zap, ChevronRight, ChevronDown, X, UserRound, HandCoins, Check, type LucideIcon } from "lucide-react";
import { api, type TipoChavePix } from "@/lib/api";
import { ROTULO_CHAVE } from "@/components/ChavesPixCard";
import { formatarReais } from "@/lib/utils";

type Etapa = "busca" | "valor" | "confirmacao" | "sucesso";
interface Destinatario { nome: string; }

const PLACEHOLDER: Record<TipoChavePix, string> = {
  cpf: "CPF do destinatário",
  email: "E-mail do destinatário",
  telefone: "Celular com DDD",
  aleatoria: "Chave aleatória",
};
interface Resultado { comprovante_url_temporaria?: string; }

function Avatar({ nome, size = "md" }: { nome: string; size?: "sm" | "md" | "lg" }) {
  const sizes = { sm: "w-8 h-8 text-xs", md: "w-11 h-11 text-sm", lg: "w-14 h-14 text-base" };
  const colors = ["bg-[#7c5cd6] text-white", "bg-[#3b6fd8] text-white", "bg-[#1f9d55] text-white", "bg-[#d9772b] text-white", "bg-[#c8457f] text-white"];
  const color = colors[nome.charCodeAt(0) % colors.length];
  return (
    <div className={`${sizes[size]} ${color} rounded-full flex items-center justify-center font-bold flex-shrink-0`}>
      {nome[0].toUpperCase()}
    </div>
  );
}

const CARTAO = "rounded-2xl border border-[#e3a943]/45 bg-[#0d0d10]/85 backdrop-blur-sm";
const CAMPO = "w-full rounded-xl border border-white/10 bg-[#141418] text-white placeholder:text-[#77777f] focus:outline-none focus:border-[#e3a943] transition-colors disabled:opacity-50";
const BOTAO_OURO =
  "botao-brilho w-full h-12 rounded-xl bg-[linear-gradient(90deg,#d99a2b,#f0bd58)] text-[#15130d] font-bold flex items-center justify-center gap-2 shadow-[0_0_22px_rgba(227,169,67,0.25)] disabled:opacity-50 disabled:pointer-events-none";

// Titulo de cada etapa: icone dourado redondo + texto.
function TituloEtapa({ icon: Icon, titulo, apagado = false }: { icon: LucideIcon; titulo: string; apagado?: boolean }) {
  return (
    <div className="px-6 pt-6 pb-4 flex items-center gap-3">
      <span className={`w-8 h-8 rounded-full flex items-center justify-center flex-shrink-0 ${apagado ? "bg-white/10 text-[#77777f]" : "bg-[#e3a943] text-[#15130d]"}`}>
        <Icon size={17} strokeWidth={2.25} />
      </span>
      <p className={`font-bold text-lg ${apagado ? "text-[#77777f]" : "text-white"}`}>{titulo}</p>
    </div>
  );
}

// Etapa que ainda nao esta liberada. So aparece em tela larga, onde as tres
// etapas ficam lado a lado e o espaco dela ficaria vazio.
function EtapaPendente({ icon, titulo, texto }: { icon: LucideIcon; titulo: string; texto: string }) {
  return (
    <div className="hidden xl:block rounded-2xl border border-dashed border-white/15 bg-[#0d0d10]/50 backdrop-blur-sm">
      <TituloEtapa icon={icon} titulo={titulo} apagado />
      <p className="px-6 pb-6 text-sm text-[#8c8c94]">{texto}</p>
    </div>
  );
}

export default function TransferirPage() {
  const [etapa, setEtapa]               = useState<Etapa>("busca");
  const [tipoChave, setTipoChave]       = useState<TipoChavePix>("cpf");
  const [chave, setChave]               = useState("");
  const [buscando, setBuscando]         = useState(false);
  const [destinatario, setDestinatario] = useState<Destinatario | null>(null);
  const [erroBusca, setErroBusca]       = useState("");
  const [valor, setValor]               = useState("");
  const [transferindo, setTransferindo] = useState(false);
  const intencao = useRef<{ chave: string; destino: string; centavos: number } | null>(null);
  const [erroTransf, setErroTransf]     = useState("");
  const [resultado, setResultado]       = useState<Resultado | null>(null);
  const [valorEnviado, setValorEnviado] = useState(0);

  async function buscar() {
    const alvo = chave.trim();
    if (!alvo) return;
    setBuscando(true);
    setErroBusca("");
    setDestinatario(null);
    try {
      const c = await api.pixResolver(tipoChave, alvo);
      setDestinatario(c);
      setEtapa("valor");
    } catch (err) {
      setErroBusca((err as Error).message);
    } finally {
      setBuscando(false);
    }
  }

  async function confirmar() {
    const valorReais = parseFloat(valor.replace(",", "."));
    if (!valorReais || valorReais <= 0) { setErroTransf("Informe um valor válido."); return; }
    setTransferindo(true);
    setErroTransf("");
    try {
      const centavos = Math.round(valorReais * 100);
      // Mesma chave enquanto for a mesma transferencia (destino e valor): se a
      // resposta se perder e o usuario tentar de novo, o servidor nao duplica.
      const alvo = chave.trim();
      const destino = `${tipoChave}:${alvo}`;
      if (!intencao.current || intencao.current.destino !== destino || intencao.current.centavos !== centavos) {
        intencao.current = { chave: crypto.randomUUID(), destino, centavos };
      }
      const res = await api.transferir(tipoChave, alvo, centavos, intencao.current.chave);
      intencao.current = null;
      setResultado(res);
      setValorEnviado(centavos);
      setEtapa("sucesso");
    } catch (err) {
      setErroTransf((err as Error).message);
    } finally {
      setTransferindo(false);
    }
  }

  function nova() {
    setEtapa("busca"); setChave(""); setValor("");
    setDestinatario(null); setResultado(null);
    intencao.current = null;
    setErroBusca(""); setErroTransf("");
  }

  const valorReais = parseFloat(valor.replace(",", "."));
  const valorValido = !isNaN(valorReais) && valorReais > 0;
  // Depois de enviar, os campos ficam travados mas sem apagar: a tela
  // continua mostrando com clareza o que foi feito.
  const travado = etapa === "sucesso" ? " disabled:opacity-100" : "";

  return (
    // Fundo escuro de borda a borda, como na pagina inicial e no extrato.
    <div className="sem-entrada relative -m-4 md:-m-8 p-4 md:p-8 min-h-screen bg-[#0b0b0d] text-white overflow-hidden">
      <div
        aria-hidden="true"
        className="anim-zoom-lento absolute inset-x-0 top-0 h-screen max-h-[900px] bg-cover bg-right pointer-events-none"
        style={{ backgroundImage: "url(/transferir-fundo.jpg)" }}
      >
        <div className="absolute inset-0 bg-[#0b0b0d]/30" />
        <div className="absolute inset-0 bg-[linear-gradient(0deg,#0b0b0d_0%,rgba(11,11,13,0)_35%)]" />
      </div>

      <div className="relative cascata">
      {/* Header */}
      <div className="mb-8 md:pt-4 flex items-center gap-4">
        <div className="w-14 h-14 rounded-xl bg-[#e3a943] flex items-center justify-center flex-shrink-0 shadow-[0_0_22px_rgba(227,169,67,0.3)]">
          <Send size={26} className="text-[#15130d]" />
        </div>
        <div>
          <h2 className="text-3xl font-bold">Transferir</h2>
          <p className="text-[#d0d0d6] mt-0.5">Transferência instantânea por chave Pix para qualquer cliente TuxCoin.</p>
        </div>
      </div>

      {/* Em tela larga as tres etapas ficam lado a lado, com a mesma largura e a mesma altura */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-5 items-stretch">

      {/* Busca — etapa 1 */}
      <div className={`${CARTAO} transition-all`}>
        <TituloEtapa icon={UserRound} titulo="Quem vai receber?" />
        <div className="px-6 pb-6 flex flex-col gap-3">
          <label className="relative block rounded-xl border border-white/10 bg-[#141418] px-4 pt-2 pb-2 focus-within:border-[#e3a943] transition-colors">
            <span className="block text-xs text-[#a9a9b2]">Tipo de chave</span>
            <select
              aria-label="Tipo da chave"
              value={tipoChave}
              onChange={(e) => { setTipoChave(e.target.value as TipoChavePix); setChave(""); setDestinatario(null); if (etapa !== "busca") setEtapa("busca"); setErroBusca(""); }}
              disabled={etapa === "sucesso"}
              // color-scheme escuro: no Windows a lista aberta do <select> e desenhada
              // pelo sistema e ficava branca com texto branco.
              style={{ colorScheme: "dark" }}
              className={`w-full appearance-none bg-transparent pr-8 text-sm text-white focus:outline-none disabled:opacity-50${travado}`}
            >
              {(Object.keys(ROTULO_CHAVE) as TipoChavePix[]).map((t) => (
                <option key={t} value={t} className="bg-[#141418] text-white">{ROTULO_CHAVE[t]}</option>
              ))}
            </select>
            <ChevronDown size={18} className="absolute right-4 top-1/2 -translate-y-1/2 text-[#c9c9cf] pointer-events-none" />
          </label>
          <div className="flex gap-2">
            <div className="relative flex-1 min-w-0">
              <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#c9c9cf] pointer-events-none" />
              <input
                type="text"
                inputMode={tipoChave === "cpf" || tipoChave === "telefone" ? "numeric" : undefined}
                autoComplete="off"
                aria-label={PLACEHOLDER[tipoChave]}
                placeholder={PLACEHOLDER[tipoChave]}
                value={chave}
                onChange={(e) => { setChave(e.target.value); setDestinatario(null); if (etapa !== "busca") setEtapa("busca"); setErroBusca(""); }}
                onKeyDown={(e) => e.key === "Enter" && buscar()}
                disabled={etapa === "sucesso"}
                className={`${CAMPO} h-11 pl-10 pr-9 text-sm${travado}`}
              />
              {chave && etapa !== "sucesso" && (
                <button
                  type="button"
                  aria-label="Limpar"
                  onClick={() => { setChave(""); setDestinatario(null); if (etapa !== "busca") setEtapa("busca"); setErroBusca(""); }}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-[#c9c9cf] hover:text-white transition-colors"
                >
                  <X size={16} />
                </button>
              )}
            </div>
            <button
              onClick={() => buscar()}
              disabled={buscando || !chave.trim() || etapa === "sucesso"}
              className={`botao-sobe shrink-0 h-11 px-5 rounded-xl border border-[#e3a943]/40 bg-[#e3a943]/10 text-[#e3a943] text-sm font-bold hover:bg-[#e3a943]/20 disabled:opacity-50 disabled:pointer-events-none${travado}`}
            >
              {buscando ? <span className="animate-pulse">...</span> : "Buscar"}
            </button>
          </div>

          {erroBusca && (
            <div className="flex items-center gap-2 rounded-xl border border-[#f0414b]/30 bg-[#f0414b]/10 px-3 py-2.5">
              <span className="text-[#ff7a82] text-xs">{erroBusca}</span>
            </div>
          )}

          {destinatario && (
            <div className="anim-revelar flex items-center gap-3 p-3.5 rounded-xl border border-white/10 bg-[#16161b]">
              <Avatar nome={destinatario.nome} size="md" />
              <div className="flex-1 min-w-0">
                <p className="font-semibold text-white">{destinatario.nome}</p>
                <p className="text-xs text-[#8c8c94] truncate">Chave: {ROTULO_CHAVE[tipoChave]}</p>
              </div>
              <CircleCheck size={22} className="text-[#3ecf6e] flex-shrink-0" />
            </div>
          )}
        </div>
      </div>

      {/* Valor — etapa 2 */}
      {(etapa === "valor" || etapa === "confirmacao" || etapa === "sucesso") && destinatario ? (
        <div className={`${CARTAO} anim-revelar transition-all`}>
          <TituloEtapa icon={HandCoins} titulo="Qual o valor?" />
          <div className="px-6 pb-6 flex flex-col gap-4">
            <div className="relative">
              <span className="absolute left-4 top-1/2 -translate-y-1/2 text-[#d0d0d6] font-semibold text-lg pointer-events-none">R$</span>
              <input
                type="number"
                aria-label="Valor"
                placeholder="0,00"
                min={0}
                step={0.01}
                value={valor}
                onChange={(e) => { setValor(e.target.value); setErroTransf(""); if (etapa === "confirmacao") setEtapa("valor"); }}
                disabled={etapa === "sucesso"}
                className={`${CAMPO} h-16 pl-12 pr-4 text-3xl font-bold [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none${travado}`}
              />
            </div>

            {/* Atalhos e botao ficam sempre visiveis; depois de enviar, so desabilitados */}
            <div className="flex gap-2 flex-wrap">
              {[10, 50, 100, 200].map((v) => (
                <button
                  key={v}
                  onClick={() => { setValor(String(v)); setErroTransf(""); }}
                  disabled={etapa === "sucesso"}
                  className={`px-4 py-2 rounded-lg text-sm font-semibold border transition-all disabled:opacity-60 disabled:pointer-events-none${travado} ${parseFloat(valor) === v ? "bg-[#e3a943]/20 border-[#e3a943]/70 text-[#e3a943]" : "border-white/10 bg-[#141418] text-[#c9c9cf] hover:border-[#e3a943]/60 hover:text-white"}`}
                >
                  R$ {v}
                </button>
              ))}
            </div>

            <button
              onClick={() => setEtapa("confirmacao")}
              disabled={!valorValido || etapa === "sucesso"}
              className={`${BOTAO_OURO}${travado}`}
            >
              Continuar <ChevronRight size={18} />
            </button>
          </div>
        </div>
      ) : (
        <EtapaPendente icon={HandCoins} titulo="Qual o valor?" texto="Primeiro escolha quem vai receber." />
      )}

      {(etapa === "busca" || etapa === "valor") && (
        <EtapaPendente
          icon={Check}
          titulo="Confirmar transferência"
          texto="O resumo aparece aqui para você conferir antes de enviar."
        />
      )}

      {/* Confirmação — etapa 3 */}
      {(etapa === "confirmacao" || etapa === "sucesso") && destinatario && (
        <div className={`${CARTAO} anim-revelar`}>
          <TituloEtapa icon={Check} titulo="Confirmar transferência" />
          <div className="px-6 pb-6 flex flex-col gap-4">
            {/* Resumo */}
            <div className="rounded-xl border border-white/10 bg-[#141418]/80 p-4 flex flex-col gap-3">
              <div className="flex items-center gap-3 pb-1">
                <Avatar nome={destinatario.nome} size="lg" />
                <div className="min-w-0">
                  <p className="text-xs text-[#a9a9b2]">Destinatário</p>
                  <p className="font-bold text-white text-lg truncate">{destinatario.nome}</p>
                  <p className="text-xs text-[#a9a9b2]">Chave: {ROTULO_CHAVE[tipoChave]}</p>
                </div>
              </div>
              <div className="border-t border-white/10 pt-3 flex justify-between items-center gap-3">
                <p className="text-sm text-[#d0d0d6]">Valor</p>
                <p className="text-2xl font-extrabold text-white">{formatarReais(Math.round(valorReais * 100))}</p>
              </div>
              <div className="flex justify-between items-center gap-3 text-sm">
                <span className="text-[#d0d0d6]">Tipo</span>
                <span className="flex items-center gap-1.5 text-[#e4e4e8]"><Zap size={14} className="text-[#e3a943] fill-[#e3a943]" /> Transferência instantânea</span>
              </div>
            </div>

            {erroTransf && (
              <div className="rounded-xl border border-[#f0414b]/30 bg-[#f0414b]/10 px-3 py-2.5 text-xs text-[#ff7a82]">{erroTransf}</div>
            )}

            {etapa !== "sucesso" && (
              <button onClick={confirmar} disabled={transferindo} className={`${BOTAO_OURO} text-base`}>
                {transferindo
                  ? <><span className="animate-pulse">Processando...</span></>
                  : <><ArrowRight size={18} /> Confirmar e transferir</>}
              </button>
            )}
          </div>
        </div>
      )}

      </div>

      {/* Sucesso — etapa 4: faixa na largura toda, embaixo das tres etapas */}
      {etapa === "sucesso" && resultado && (
        <div className="anim-revelar mt-5 grid grid-cols-1 xl:grid-cols-3 gap-5">
          <div className={`${CARTAO} xl:col-span-2 p-6 grid grid-cols-1 md:grid-cols-2 gap-5 md:items-center`}>
            <div className="flex items-center gap-4">
              <div className="w-16 h-16 rounded-full bg-[#3ecf6e]/15 flex items-center justify-center flex-shrink-0">
                <CheckCircle size={34} className="text-[#3ecf6e]" />
              </div>
              <div className="min-w-0">
                <p className="font-bold text-white text-xl">Transferência realizada!</p>
                <p className="text-sm text-[#3ecf6e] mt-0.5">
                  {formatarReais(valorEnviado)} enviados para <strong>{destinatario?.nome}</strong>
                </p>
              </div>
            </div>

            <div className="rounded-xl border border-white/10 bg-[#141418]/80 p-4 flex flex-col gap-2 text-sm">
              <div className="flex justify-between gap-3">
                <span className="text-[#a9a9b2]">Destinatário</span>
                <span className="font-semibold text-white truncate">{destinatario?.nome}</span>
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-[#a9a9b2]">Valor</span>
                <span className="font-bold text-[#3ecf6e]">{formatarReais(valorEnviado)}</span>
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-[#a9a9b2]">Data</span>
                <span className="font-semibold text-white">{new Date().toLocaleDateString("pt-BR")}</span>
              </div>
            </div>
          </div>

          <div className={`${CARTAO} p-6 flex flex-col justify-center gap-3`}>
            {resultado.comprovante_url_temporaria && (
              <a
                href={resultado.comprovante_url_temporaria}
                target="_blank"
                rel="noreferrer"
                className="botao-sobe flex items-center justify-center gap-2.5 rounded-xl border border-[#e3a943]/40 bg-[#e3a943]/10 py-3 text-sm font-bold text-[#e3a943] hover:bg-[#e3a943]/20"
              >
                <FileText size={18} />
                Baixar comprovante em PDF
              </a>
            )}

            <button
              onClick={nova}
              className="botao-sobe w-full rounded-xl border border-[#e3a943]/70 py-3 text-sm font-semibold text-white hover:bg-[#e3a943]/10"
            >
              Nova transferência
            </button>
          </div>
        </div>
      )}
      </div>
    </div>
  );
}
