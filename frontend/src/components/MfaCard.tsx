"use client";
import { useCallback, useEffect, useState } from "react";
import qrcode from "qrcode-generator";
import { ShieldCheck } from "lucide-react";
import { api, type FatorMfa, type MfaStatus } from "@/lib/api";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { CabecalhoSecao, CAMPO_ESCURO, CARTAO_ESCURO, TEXTO_ERRO, TEXTO_OK } from "@/components/ui/escuro";

type Etapa =
  | { tipo: "repouso" }
  | { tipo: "senha" }
  | { tipo: "codigo"; segredo: string; uri: string; troca?: boolean }
  | { tipo: "recuperacao"; codigos: string[]; aviso: string }
  | { tipo: "acao"; acao: "desativar" | "regenerar" | "trocar" };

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
      if (etapa.tipo === "codigo" && etapa.troca) {
        await api.mfaTrocarConfirmar(codigo.replace(/\s/g, ""));
        limpar();
        setMsg({ texto: "Aplicativo trocado. Só o novo vale a partir de agora, e os outros dispositivos foram desconectados. Pode apagar a entrada antiga do seu aplicativo.", tipo: "ok" });
        await carregar();
        return;
      }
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
      } else if (acao === "trocar") {
        const r = await api.mfaTrocarIniciar(senha, fator());
        setSenha(""); setCodigo(""); setUsarRecuperacao(false);
        setEtapa({ tipo: "codigo", segredo: r.segredo, uri: r.uri, troca: true });
        return;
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
    <div className={`h-full ${CARTAO_ESCURO}`}>
      <CabecalhoSecao icon={ShieldCheck} titulo="Verificação em duas etapas">
        {ativo
          ? `Ativa. Códigos de recuperação restantes: ${status?.codigosRestantes ?? 0}.`
          : "Além da senha, pede um código do seu aplicativo autenticador ao entrar."}
      </CabecalhoSecao>

      {etapa.tipo === "repouso" && status && (
        <div className="flex flex-wrap gap-2">
          {!ativo ? (
            <Button onClick={() => { setMsg(null); setEtapa({ tipo: "senha" }); }}>Ativar</Button>
          ) : (
            <>
              <Button variant="contorno" onClick={() => { setMsg(null); setEtapa({ tipo: "acao", acao: "regenerar" }); }}>
                Gerar novos códigos de recuperação
              </Button>
              <Button variant="contorno" onClick={() => { setMsg(null); setEtapa({ tipo: "acao", acao: "trocar" }); }}>
                Trocar aplicativo
              </Button>
              {!obrigatorio && (
                <Button variant="perigo" onClick={() => { setMsg(null); setEtapa({ tipo: "acao", acao: "desativar" }); }}>
                  Desativar
                </Button>
              )}
            </>
          )}
        </div>
      )}

      {etapa.tipo === "senha" && (
        <form onSubmit={iniciar} className="flex flex-col gap-3">
          <p className="text-sm text-[#d0d0d6]">Confirme sua senha para começar.</p>
          <Input className={CAMPO_ESCURO} type="password" autoComplete="current-password" value={senha}
            onChange={(e) => setSenha(e.target.value)} placeholder="Senha atual" />
          <div className="flex gap-2">
            <Button type="submit" disabled={!senha || ocupado}>Continuar</Button>
            <Button type="button" variant="fantasma" onClick={limpar}>Cancelar</Button>
          </div>
        </form>
      )}

      {etapa.tipo === "codigo" && (
        <form onSubmit={ativar} className="flex flex-col gap-3">
          <p className="text-sm text-[#d0d0d6]">
            {etapa.troca
              ? "1. No aplicativo NOVO, escaneie o QR. O antigo continua valendo até você confirmar o código abaixo."
              : "1. No aplicativo autenticador (Google Authenticator, Authy, 1Password…), escaneie o QR."}
          </p>
          <div
            role="img"
            aria-label="QR code para o aplicativo autenticador"
            className="h-44 w-44 rounded-lg border border-[#e3a943]/50 bg-white p-1"
            dangerouslySetInnerHTML={{ __html: qrComoSvg(etapa.uri) }}
          />
          <p className="text-xs text-[#a9a9b2]">
            Sem câmera? Digite esta chave no aplicativo:{" "}
            <code className="select-all break-all font-mono text-[#e3a943]" data-testid="mfa-segredo">{etapa.segredo}</code>
          </p>
          <p className="text-sm text-[#d0d0d6]">2. Digite o código de 6 dígitos que o aplicativo mostrar.</p>
          <Input className={CAMPO_ESCURO} inputMode="numeric" autoComplete="one-time-code" maxLength={7} value={codigo}
            onChange={(e) => setCodigo(e.target.value)} placeholder="000000" />
          <div className="flex gap-2">
            <Button type="submit" disabled={codigo.replace(/\s/g, "").length < 6 || ocupado}>{etapa.troca ? "Trocar" : "Ativar"}</Button>
            <Button type="button" variant="fantasma" onClick={limpar}>Cancelar</Button>
          </div>
        </form>
      )}

      {etapa.tipo === "recuperacao" && (
        <div>
          <p className="text-sm font-semibold text-white">{etapa.aviso}</p>
          <p className="mt-1 text-sm text-[#a9a9b2]">
            Guarde estes códigos num lugar seguro. Cada um vale uma vez e serve se você perder o celular.
            Eles não serão mostrados de novo.
          </p>
          <ul className="mt-3 grid grid-cols-2 gap-2 rounded-lg border border-[#e3a943]/30 bg-[#0e0e11] p-3 font-mono text-sm text-white" data-testid="mfa-codigos">
            {etapa.codigos.map((c) => <li key={c} className="select-all">{c}</li>)}
          </ul>
          <div className="mt-3">
            <Button onClick={() => { limpar(); onConcluido?.(); }}>Já guardei</Button>
          </div>
        </div>
      )}

      {etapa.tipo === "acao" && (
        <form onSubmit={confirmarAcao} className="flex flex-col gap-3">
          <p className="text-sm text-[#d0d0d6]">
            {etapa.acao === "desativar"
              ? "Para desativar, confirme a senha e um código."
              : etapa.acao === "trocar"
                ? "Para trocar o aplicativo, confirme a senha e um código do aplicativo atual (ou um código de recuperação, se perdeu o celular)."
                : "Para gerar novos códigos, confirme a senha e um código."}
          </p>
          <Input className={CAMPO_ESCURO} type="password" autoComplete="current-password" value={senha}
            onChange={(e) => setSenha(e.target.value)} placeholder="Senha atual" />
          <Input className={CAMPO_ESCURO} inputMode={usarRecuperacao ? "text" : "numeric"} autoComplete="one-time-code" value={codigo}
            onChange={(e) => setCodigo(e.target.value)}
            placeholder={usarRecuperacao ? "xxxx-xxxx-xxxx" : "Código de 6 dígitos"} />
          <button type="button" className="w-fit text-xs font-semibold text-[#e3a943] hover:underline"
            onClick={() => { setUsarRecuperacao(!usarRecuperacao); setCodigo(""); }}>
            {usarRecuperacao ? "Usar o código do aplicativo" : "Usar um código de recuperação"}
          </button>
          <div className="flex gap-2">
            <Button type="submit" variant={etapa.acao === "desativar" ? "destructive" : "default"}
              disabled={!senha || !codigo.trim() || ocupado}>
              {etapa.acao === "desativar" ? "Desativar" : etapa.acao === "trocar" ? "Continuar" : "Gerar códigos"}
            </Button>
            <Button type="button" variant="fantasma" onClick={limpar}>Cancelar</Button>
          </div>
        </form>
      )}

      {msg && (
        <p className={`mt-3 text-sm ${msg.tipo === "ok" ? TEXTO_OK : TEXTO_ERRO}`}>{msg.texto}</p>
      )}
    </div>
  );
}
