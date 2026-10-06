"use client";
import { useState, useEffect } from "react";
import { Search, CheckCircle, FileText, ArrowRight, User, Zap, Clock, ChevronRight } from "lucide-react";
import { api, type Transacao } from "@/lib/api";
import { formatarReais } from "@/lib/utils";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

type Etapa = "busca" | "valor" | "confirmacao" | "sucesso";
interface Destinatario { nome: string; email: string; }
interface Resultado { comprovante_url_temporaria?: string; }

function Avatar({ nome, size = "md" }: { nome: string; size?: "sm" | "md" | "lg" }) {
  const sizes = { sm: "w-8 h-8 text-xs", md: "w-11 h-11 text-sm", lg: "w-14 h-14 text-base" };
  const colors = ["bg-purple-200 text-purple-700", "bg-blue-200 text-blue-700", "bg-green-200 text-green-700", "bg-orange-200 text-orange-700", "bg-pink-200 text-pink-700"];
  const color = colors[nome.charCodeAt(0) % colors.length];
  return (
    <div className={`${sizes[size]} ${color} rounded-full flex items-center justify-center font-bold flex-shrink-0`}>
      {nome[0].toUpperCase()}
    </div>
  );
}

function extrairContatos(transacoes: Transacao[]): { nome: string; email: string }[] {
  const vistos = new Set<string>();
  const contatos: { nome: string; email: string }[] = [];
  for (const t of transacoes) {
    if (t.tipo !== "transferencia_enviada" || !t.email_destino) continue;
    if (!vistos.has(t.email_destino)) {
      vistos.add(t.email_destino);
      const match = t.descricao?.match(/^Transferencia para (.+)$/);
      const nome = match ? match[1] : t.email_destino;
      contatos.push({ nome, email: t.email_destino });
      if (contatos.length >= 4) break;
    }
  }
  return contatos;
}

export default function TransferirPage() {
  const [etapa, setEtapa]               = useState<Etapa>("busca");
  const [email, setEmail]               = useState("");
  const [buscando, setBuscando]         = useState(false);
  const [destinatario, setDestinatario] = useState<Destinatario | null>(null);
  const [erroBusca, setErroBusca]       = useState("");
  const [valor, setValor]               = useState("");
  const [transferindo, setTransferindo] = useState(false);
  const [erroTransf, setErroTransf]     = useState("");
  const [resultado, setResultado]       = useState<Resultado | null>(null);
  const [valorEnviado, setValorEnviado] = useState(0);
  const [transacoes, setTransacoes]     = useState<Transacao[]>([]);

  useEffect(() => {
    api.getTransacoes({ tipo: "transferencia_enviada", limite: 50 })
      .then((p) => setTransacoes(p.itens))
      .catch(() => {});
  }, []);

  const contatos = extrairContatos(transacoes);

  async function buscar(emailParam?: string) {
    const alvo = (emailParam ?? email).trim();
    if (!alvo) return;
    if (emailParam) setEmail(emailParam);
    setBuscando(true);
    setErroBusca("");
    setDestinatario(null);
    try {
      const c = await api.buscarCliente(alvo);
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
      const res = await api.transferir(email.trim(), centavos);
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
    setEtapa("busca"); setEmail(""); setValor("");
    setDestinatario(null); setResultado(null);
    setErroBusca(""); setErroTransf("");
  }

  const valorReais = parseFloat(valor.replace(",", "."));
  const valorValido = !isNaN(valorReais) && valorReais > 0;

  return (
    <div className="max-w-xl mx-auto">

      {/* Header */}
      <div className="mb-8">
        <div className="flex items-center gap-2 mb-1">
          <Zap size={18} className="text-[#f5c518]" />
          <span className="text-xs font-bold text-[#f5c518] uppercase tracking-widest">PIX</span>
        </div>
        <h2 className="text-2xl font-bold text-[#111]">Transferir</h2>
        <p className="text-sm text-[#999]">Transferência instantânea para qualquer cliente TuxCoin.</p>
      </div>

      {/* Contatos recentes */}
      {contatos.length > 0 && etapa === "busca" && (
        <div className="mb-6">
          <div className="flex items-center gap-2 mb-3">
            <Clock size={13} className="text-[#aaa]" />
            <p className="text-xs font-semibold text-[#aaa] uppercase tracking-wide">Recentes</p>
          </div>
          <div className="flex gap-3">
            {contatos.map((c) => (
              <button
                key={c.email}
                onClick={() => buscar(c.email)}
                className="flex flex-col items-center gap-1.5 group"
                title={`${c.nome} — ${c.email}`}
              >
                <div className="ring-2 ring-transparent group-hover:ring-[#f5c518] rounded-full transition-all">
                  <Avatar nome={c.nome} size="md" />
                </div>
                <span className="text-xs text-[#777] max-w-[56px] truncate">{c.nome.split(" ")[0]}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Busca — etapa 1 */}
      <div className={`bg-white rounded-2xl border shadow-sm mb-4 overflow-hidden transition-all ${etapa !== "busca" && destinatario ? "border-[#f5c518]/40" : "border-[#f0f0f0]"}`}>
        <div className="px-5 py-4 border-b border-[#f7f7f7] flex items-center gap-2">
          <span className={`w-6 h-6 rounded-full text-xs font-bold flex items-center justify-center flex-shrink-0 ${etapa !== "busca" && destinatario ? "bg-[#f5c518] text-black" : "bg-[#111] text-white"}`}>
            {etapa !== "busca" && destinatario ? "✓" : "1"}
          </span>
          <p className="font-semibold text-[#111] text-sm">Quem vai receber?</p>
        </div>
        <div className="p-5 flex flex-col gap-3">
          <div className="flex gap-2">
            <div className="relative flex-1">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#bbb]" />
              <Input
                type="email"
                placeholder="E-mail (chave PIX)"
                value={email}
                onChange={(e) => { setEmail(e.target.value); setDestinatario(null); if (etapa !== "busca") setEtapa("busca"); setErroBusca(""); }}
                onKeyDown={(e) => e.key === "Enter" && buscar()}
                disabled={etapa === "sucesso"}
                className="pl-8"
              />
            </div>
            <Button variant="outline" onClick={() => buscar()} disabled={buscando || !email.trim() || etapa === "sucesso"} className="shrink-0 px-4">
              {buscando ? <span className="animate-pulse">...</span> : "Buscar"}
            </Button>
          </div>

          {erroBusca && (
            <div className="flex items-center gap-2 bg-red-50 border border-red-100 rounded-xl px-3 py-2.5">
              <span className="text-red-500 text-xs">{erroBusca}</span>
            </div>
          )}

          {destinatario && (
            <div className="flex items-center gap-3 p-3 rounded-xl bg-green-50 border border-green-100">
              <Avatar nome={destinatario.nome} size="md" />
              <div className="flex-1 min-w-0">
                <p className="font-semibold text-[#111] text-sm">{destinatario.nome}</p>
                <p className="text-xs text-[#888] truncate">{destinatario.email}</p>
              </div>
              <CheckCircle size={16} className="text-green-500 flex-shrink-0" />
            </div>
          )}
        </div>
      </div>

      {/* Valor — etapa 2 */}
      {(etapa === "valor" || etapa === "confirmacao" || etapa === "sucesso") && destinatario && (
        <div className={`bg-white rounded-2xl border shadow-sm mb-4 overflow-hidden transition-all ${etapa === "confirmacao" || etapa === "sucesso" ? "border-[#f5c518]/40" : "border-[#f0f0f0]"}`}>
          <div className="px-5 py-4 border-b border-[#f7f7f7] flex items-center gap-2">
            <span className={`w-6 h-6 rounded-full text-xs font-bold flex items-center justify-center flex-shrink-0 ${etapa === "confirmacao" || etapa === "sucesso" ? "bg-[#f5c518] text-black" : "bg-[#111] text-white"}`}>
              {etapa === "confirmacao" || etapa === "sucesso" ? "✓" : "2"}
            </span>
            <p className="font-semibold text-[#111] text-sm">Qual o valor?</p>
          </div>
          <div className="p-5 flex flex-col gap-4">
            <div className="relative">
              <span className="absolute left-4 top-1/2 -translate-y-1/2 text-[#999] font-semibold text-lg pointer-events-none">R$</span>
              <input
                type="number"
                placeholder="0,00"
                min={0}
                step={0.01}
                value={valor}
                onChange={(e) => { setValor(e.target.value); setErroTransf(""); if (etapa === "confirmacao") setEtapa("valor"); }}
                disabled={etapa === "sucesso"}
                className="w-full border border-[#e5e5e5] rounded-xl pl-12 pr-4 py-3.5 text-2xl font-bold text-[#111] focus:outline-none focus:ring-2 focus:ring-[#f5c518] focus:border-transparent disabled:opacity-50"
              />
            </div>

            {valorValido && etapa !== "sucesso" && (
              <div className="flex gap-2 flex-wrap">
                {[10, 50, 100, 200].map((v) => (
                  <button
                    key={v}
                    onClick={() => setValor(String(v))}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${parseFloat(valor) === v ? "bg-[#f5c518] border-[#f5c518] text-black" : "border-[#e5e5e5] text-[#555] hover:border-[#f5c518]"}`}
                  >
                    R$ {v}
                  </button>
                ))}
              </div>
            )}

            {etapa !== "sucesso" && (
              <Button
                onClick={() => setEtapa("confirmacao")}
                disabled={!valorValido}
                className="w-full gap-2"
              >
                Continuar <ChevronRight size={15} />
              </Button>
            )}
          </div>
        </div>
      )}

      {/* Confirmação — etapa 3 */}
      {(etapa === "confirmacao" || etapa === "sucesso") && destinatario && (
        <div className={`bg-white rounded-2xl border shadow-sm mb-4 overflow-hidden ${etapa === "sucesso" ? "border-[#f5c518]/40" : "border-[#f0f0f0]"}`}>
          <div className="px-5 py-4 border-b border-[#f7f7f7] flex items-center gap-2">
            <span className={`w-6 h-6 rounded-full text-xs font-bold flex items-center justify-center flex-shrink-0 ${etapa === "sucesso" ? "bg-[#f5c518] text-black" : "bg-[#111] text-white"}`}>
              {etapa === "sucesso" ? "✓" : "3"}
            </span>
            <p className="font-semibold text-[#111] text-sm">Confirmar transferência</p>
          </div>
          <div className="p-5 flex flex-col gap-4">
            {/* Resumo */}
            <div className="bg-[#f9f9f9] rounded-xl p-4 flex flex-col gap-3">
              <div className="flex items-center gap-3">
                <Avatar nome={destinatario.nome} size="md" />
                <div>
                  <p className="text-xs text-[#999]">Destinatário</p>
                  <p className="font-semibold text-[#111]">{destinatario.nome}</p>
                  <p className="text-xs text-[#aaa]">{destinatario.email}</p>
                </div>
              </div>
              <div className="border-t border-[#ececec] pt-3 flex justify-between items-center">
                <p className="text-sm text-[#999]">Valor</p>
                <p className="text-2xl font-extrabold text-[#111]">{formatarReais(Math.round(valorReais * 100))}</p>
              </div>
              <div className="flex justify-between items-center text-xs text-[#aaa]">
                <span>Tipo</span>
                <span className="flex items-center gap-1 font-medium text-[#555]"><Zap size={11} className="text-[#f5c518]" /> PIX instantâneo</span>
              </div>
            </div>

            {erroTransf && (
              <div className="bg-red-50 border border-red-100 rounded-xl px-3 py-2.5 text-xs text-red-500">{erroTransf}</div>
            )}

            {etapa !== "sucesso" && (
              <Button onClick={confirmar} disabled={transferindo} className="w-full gap-2 h-12 text-base">
                {transferindo
                  ? <><span className="animate-pulse">Processando...</span></>
                  : <><ArrowRight size={18} /> Confirmar e transferir</>}
              </Button>
            )}
          </div>
        </div>
      )}

      {/* Sucesso — etapa 4 */}
      {etapa === "sucesso" && resultado && (
        <div className="bg-green-50 border border-green-200 rounded-2xl p-6 flex flex-col gap-4">
          <div className="flex items-center gap-4">
            <div className="w-14 h-14 rounded-full bg-green-100 flex items-center justify-center flex-shrink-0">
              <CheckCircle size={28} className="text-green-600" />
            </div>
            <div>
              <p className="font-bold text-green-800 text-lg">Transferência realizada!</p>
              <p className="text-sm text-green-600">
                {formatarReais(valorEnviado)} enviados para <strong>{destinatario?.nome}</strong>
              </p>
            </div>
          </div>

          <div className="bg-white/70 rounded-xl p-4 flex flex-col gap-2 text-sm">
            <div className="flex justify-between">
              <span className="text-[#aaa]">Destinatário</span>
              <span className="font-medium text-[#111]">{destinatario?.nome}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#aaa]">Valor</span>
              <span className="font-bold text-green-700">{formatarReais(valorEnviado)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#aaa]">Data</span>
              <span className="font-medium text-[#111]">{new Date().toLocaleDateString("pt-BR")}</span>
            </div>
          </div>

          {resultado.comprovante_url_temporaria && (
            <a
              href={resultado.comprovante_url_temporaria}
              target="_blank"
              rel="noreferrer"
              className="flex items-center justify-center gap-2 bg-white border border-green-200 rounded-xl py-3 text-sm font-semibold text-green-700 hover:bg-green-50 transition-colors"
            >
              <FileText size={16} />
              Baixar comprovante em PDF
            </a>
          )}

          <Button variant="outline" onClick={nova} className="w-full">
            Nova transferência
          </Button>
        </div>
      )}
    </div>
  );
}
