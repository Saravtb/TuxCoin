"use client";
import { useCallback, useEffect, useState } from "react";
import qrcode from "qrcode-generator";
import { ShieldCheck } from "lucide-react";
import { api, type FatorMfa, type MfaStatus } from "@/lib/api";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

type Etapa =
  | { tipo: "repouso" }
  | { tipo: "senha" }
  | { tipo: "codigo"; segredo: string; uri: string }
  | { tipo: "recuperacao"; codigos: string[]; aviso: string }
  | { tipo: "acao"; acao: "desativar" | "regenerar" };

// QR desenhado no navegador: o segredo nao passa por nenhum servico de terceiros.
function qrComoSvg(uri: string): string {
  const q = qrcode(0, "M");
  q.addData(uri);
  q.make();
  return q.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
}

// Segundo fator por aplicativo autenticador (TOTP). A validacao e toda do
// servidor; aqui so se conduz o usuario pelos passos.
// obrigatorio: conta nova que precisa ativar antes de usar o app. Nao oferece
// desativar, e onConcluido roda quando a pessoa confirma que guardou os codigos.
export function MfaCard({ obrigatorio = false, onConcluido }: { obrigatorio?: boolean; onConcluido?: () => void }) {
  const [status, setStatus] = useState<MfaStatus | null>(null);
  const [etapa, setEtapa] = useState<Etapa>({ tipo: "repouso" });
  const [senha, setSenha] = useState("");
  const [codigo, setCodigo] = useState("");
  const [usarRecuperacao, setUsarRecuperacao] = useState(false);
  const [msg, setMsg] = useState<{ texto: string; tipo: "ok" | "erro" } | null>(null);
  const [ocupado, setOcupado] = useState(false);

  const carregar = useCallback(
    () => api.mfaStatus().then(setStatus).catch((e) => setMsg({ texto: (e as Error).message, tipo: "erro" })),
    []
  );
  useEffect(() => { carregar(); }, [carregar]);

  function limpar() {
    setSenha(""); setCodigo(""); setUsarRecuperacao(false); setEtapa({ tipo: "repouso" });
  }

  async function executar(fn: () => Promise<void>) {
    setOcupado(true);
    setMsg(null);
    try { await fn(); }
    catch (err) { setMsg({ texto: (err as Error).message, tipo: "erro" }); }
    finally { setOcupado(false); }
  }

  const fator = (): FatorMfa => (usarRecuperacao ? { recuperacao: codigo.trim() } : { codigo: codigo.replace(/\s/g, "") });

  const iniciar = (e: React.FormEvent) => {
    e.preventDefault();
    return executar(async () => {
      const r = await api.mfaIniciar(senha);
      setSenha("");
      setCodigo("");
      setEtapa({ tipo: "codigo", segredo: r.segredo, uri: r.uri });
    });
  };

  const ativar = (e: React.FormEvent) => {
    e.preventDefault();
    return executar(async () => {
      const r = await api.mfaAtivar(codigo.replace(/\s/g, ""));
      setCodigo("");
      setEtapa({ tipo: "recuperacao", codigos: r.codigosRecuperacao, aviso: "Segundo fator ativado." });
      await carregar();
    });
  };

  const confirmarAcao = (e: React.FormEvent) => {
    e.preventDefault();
    if (etapa.tipo !== "acao") return;
    const acao = etapa.acao;
    return executar(async () => {
      if (acao === "desativar") {
        await api.mfaDesativar(senha, fator());
        limpar();
        setMsg({ texto: "Segundo fator desativado. Os outros dispositivos foram desconectados.", tipo: "ok" });
      } else {
        const r = await api.mfaRegenerar(senha, fator());
        setSenha(""); setCodigo("");
        setEtapa({ tipo: "recuperacao", codigos: r.codigosRecuperacao, aviso: "Novos códigos gerados. Os antigos não valem mais." });
      }
      await carregar();
    });
  };

  const ativo = !!status?.ativo;

  return (
    <div className="mt-6 rounded-2xl bg-white p-5 shadow-sm">
      <div className="mb-4 flex items-center gap-3">
        <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#0a0a0a]">
          <ShieldCheck size={18} className="text-[#e3a943]" />
        </div>
        <div>
          <h3 className="text-base font-bold text-[#111]">Verificação em duas etapas</h3>
          <p className="text-sm text-[#888]">
            {ativo
              ? `Ativa. Códigos de recuperação restantes: ${status?.codigosRestantes ?? 0}.`
              : "Além da senha, pede um código do seu aplicativo autenticador ao entrar."}
          </p>
        </div>
      </div>

      {etapa.tipo === "repouso" && status && (
        <div className="flex flex-wrap gap-2">
          {!ativo ? (
            <Button onClick={() => { setMsg(null); setEtapa({ tipo: "senha" }); }}>Ativar</Button>
          ) : (
            <>
              <Button variant="outline" onClick={() => { setMsg(null); setEtapa({ tipo: "acao", acao: "regenerar" }); }}>
                Gerar novos códigos de recuperação
              </Button>
              {!obrigatorio && (
                <Button variant="destructive" onClick={() => { setMsg(null); setEtapa({ tipo: "acao", acao: "desativar" }); }}>
                  Desativar
                </Button>
              )}
            </>
          )}
        </div>
      )}

      {etapa.tipo === "senha" && (
        <form onSubmit={iniciar} className="flex max-w-sm flex-col gap-3">
          <p className="text-sm text-[#555]">Confirme sua senha para começar.</p>
          <Input type="password" autoComplete="current-password" value={senha}
            onChange={(e) => setSenha(e.target.value)} placeholder="Senha atual" />
          <div className="flex gap-2">
            <Button type="submit" disabled={!senha || ocupado}>Continuar</Button>
            <Button type="button" variant="ghost" onClick={limpar}>Cancelar</Button>
          </div>
        </form>
      )}

      {etapa.tipo === "codigo" && (
        <form onSubmit={ativar} className="flex max-w-sm flex-col gap-3">
          <p className="text-sm text-[#555]">
            1. No aplicativo autenticador (Google Authenticator, Authy, 1Password…), escaneie o QR.
          </p>
          <div
            role="img"
            aria-label="QR code para o aplicativo autenticador"
            className="h-44 w-44 rounded-lg border border-[#eee] bg-white p-1"
            dangerouslySetInnerHTML={{ __html: qrComoSvg(etapa.uri) }}
          />
          <p className="text-xs text-[#888]">
            Sem câmera? Digite esta chave no aplicativo:{" "}
            <code className="select-all break-all font-mono text-[#111]" data-testid="mfa-segredo">{etapa.segredo}</code>
          </p>
          <p className="text-sm text-[#555]">2. Digite o código de 6 dígitos que o aplicativo mostrar.</p>
          <Input inputMode="numeric" autoComplete="one-time-code" maxLength={7} value={codigo}
            onChange={(e) => setCodigo(e.target.value)} placeholder="000000" />
          <div className="flex gap-2">
            <Button type="submit" disabled={codigo.replace(/\s/g, "").length < 6 || ocupado}>Ativar</Button>
            <Button type="button" variant="ghost" onClick={limpar}>Cancelar</Button>
          </div>
        </form>
      )}

      {etapa.tipo === "recuperacao" && (
        <div className="max-w-sm">
          <p className="text-sm font-semibold text-[#111]">{etapa.aviso}</p>
          <p className="mt-1 text-sm text-[#555]">
            Guarde estes códigos num lugar seguro. Cada um vale uma vez e serve se você perder o celular.
            Eles não serão mostrados de novo.
          </p>
          <ul className="mt-3 grid grid-cols-2 gap-2 rounded-lg bg-[#f6f6f7] p-3 font-mono text-sm text-[#111]" data-testid="mfa-codigos">
            {etapa.codigos.map((c) => <li key={c} className="select-all">{c}</li>)}
          </ul>
          <div className="mt-3">
            <Button onClick={() => { limpar(); onConcluido?.(); }}>Já guardei</Button>
          </div>
        </div>
      )}

      {etapa.tipo === "acao" && (
        <form onSubmit={confirmarAcao} className="flex max-w-sm flex-col gap-3">
          <p className="text-sm text-[#555]">
            {etapa.acao === "desativar"
              ? "Para desativar, confirme a senha e um código."
              : "Para gerar novos códigos, confirme a senha e um código."}
          </p>
          <Input type="password" autoComplete="current-password" value={senha}
            onChange={(e) => setSenha(e.target.value)} placeholder="Senha atual" />
          <Input inputMode={usarRecuperacao ? "text" : "numeric"} autoComplete="one-time-code" value={codigo}
            onChange={(e) => setCodigo(e.target.value)}
            placeholder={usarRecuperacao ? "xxxx-xxxx-xxxx" : "Código de 6 dígitos"} />
          <button type="button" className="w-fit text-xs font-semibold text-[#9a6b12] hover:underline"
            onClick={() => { setUsarRecuperacao(!usarRecuperacao); setCodigo(""); }}>
            {usarRecuperacao ? "Usar o código do aplicativo" : "Usar um código de recuperação"}
          </button>
          <div className="flex gap-2">
            <Button type="submit" variant={etapa.acao === "desativar" ? "destructive" : "default"}
              disabled={!senha || !codigo.trim() || ocupado}>
              {etapa.acao === "desativar" ? "Desativar" : "Gerar códigos"}
            </Button>
            <Button type="button" variant="ghost" onClick={limpar}>Cancelar</Button>
          </div>
        </form>
      )}

      {msg && (
        <p className={`mt-3 text-sm ${msg.tipo === "ok" ? "text-[#2e7d32]" : "text-[#b3261e]"}`}>{msg.texto}</p>
      )}
    </div>
  );
}
