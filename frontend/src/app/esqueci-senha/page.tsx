"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Raleway } from "next/font/google";
import { ArrowRight, Eye, EyeOff, Lock, Mail, ShieldCheck, Smartphone } from "lucide-react";
import { api, ErroApi } from "@/lib/api";

const raleway = Raleway({ subsets: ["latin"] });

const CAMPO =
  "w-full h-[52px] rounded-lg border border-[#2c2c33] bg-[#131317] pl-12 pr-4 text-sm text-white placeholder:text-[#77777f] focus:outline-none focus:border-[#e3a943] transition-colors";
const BOTAO =
  "botao-brilho w-full h-[52px] rounded-lg bg-[#e3a943] hover:bg-[#d09a37] text-[#15130d] font-bold flex items-center justify-center gap-2 transition-colors disabled:opacity-60 disabled:pointer-events-none";

export default function EsqueciSenhaPage() {
  const router = useRouter();
  const [passo, setPasso] = useState<1 | 2 | 3>(1);
  const [email, setEmail] = useState("");
  const [codigo, setCodigo] = useState("");
  const [novaSenha, setNovaSenha] = useState("");
  const [confirmaSenha, setConfirmaSenha] = useState("");
  const [mostrarSenha, setMostrarSenha] = useState(false);
  // O campo do aplicativo autenticador so aparece quando o servidor pede
  // (conta com segundo fator): o e-mail sozinho nao redefine senha dela.
  const [pedeMfa, setPedeMfa] = useState(false);
  const [mfaCodigo, setMfaCodigo] = useState("");
  const [expira, setExpira] = useState(10);
  const [erro, setErro] = useState("");
  const [aviso, setAviso] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (passo !== 3) return;
    const t = setTimeout(() => router.push("/"), 3000);
    return () => clearTimeout(t);
  }, [passo, router]);

  async function executar(fn: () => Promise<void>) {
    setErro("");
    setAviso("");
    setLoading(true);
    try {
      await fn();
    } catch (err) {
      if (err instanceof ErroApi && err.codigo === "MFA_NECESSARIO") {
        setPedeMfa(true);
        setErro("Sua conta usa verificação em duas etapas. Informe também o código do aplicativo autenticador.");
      } else {
        setErro((err as Error).message);
      }
    } finally {
      setLoading(false);
    }
  }

  const pedirCodigo = () =>
    executar(async () => {
      const r = await api.recuperarSenhaPedir(email);
      setExpira(r.expiraEmMinutos);
      setCodigo("");
      setPasso(2);
    });

  const reenviar = () =>
    executar(async () => {
      await api.recuperarSenhaPedir(email);
      setAviso("Pedimos um novo código. Se o anterior ainda não venceu, ele continua valendo.");
    });

  const concluir = () => {
    if (novaSenha !== confirmaSenha) { setErro("As senhas não são iguais."); return; }
    return executar(async () => {
      await api.recuperarSenhaConcluir({
        email, codigo, novaSenha, ...(pedeMfa && mfaCodigo ? { mfaCodigo: mfaCodigo.replace(/\s/g, "") } : {}),
      });
      setPasso(3);
    });
  };

  return (
    <div className={`${raleway.className} min-h-screen bg-[#0c0c0f] text-white flex items-center justify-center px-6 py-16`}>
      <div className="anim-pagina w-full max-w-[520px]">
        <p className="text-xs font-bold tracking-[0.3em] text-[#e3a943] mb-3">TUX COIN</p>
        <h1 className="text-4xl mb-4">
          <span className="font-light">Redefinir</span>{" "}
          <span className="font-bold text-[#e3a943]">a senha</span>
        </h1>

        {passo === 1 && (
          <>
            <p className="text-[#b9b9c0] mb-8">Informe o e-mail da conta. Se ele estiver cadastrado, enviamos um código.</p>
            <label htmlFor="email" className="block text-sm mb-2">E-mail</label>
            <div className="relative mb-7">
              <Mail size={18} className="absolute left-4 top-1/2 -translate-y-1/2 text-[#e4e4e8] pointer-events-none" />
              <input
                id="email" type="email" autoComplete="email" placeholder="seu@email.com"
                value={email} onChange={(e) => setEmail(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && email && pedirCodigo()}
                className={CAMPO}
              />
            </div>
            <button onClick={pedirCodigo} disabled={loading || !email} className={BOTAO}>
              {loading ? "Enviando..." : <>Enviar código <ArrowRight size={18} /></>}
            </button>
          </>
        )}

        {passo === 2 && (
          <>
            <p className="text-[#b9b9c0] mb-6">
              Se o e-mail estiver cadastrado, o código de 6 dígitos já foi enviado. Ele vale por {expira} minutos.
            </p>

            <label htmlFor="codigo" className="block text-sm mb-2">Código recebido por e-mail</label>
            <div className="relative mb-6">
              <ShieldCheck size={18} className="absolute left-4 top-1/2 -translate-y-1/2 text-[#e4e4e8] pointer-events-none" />
              <input
                id="codigo" inputMode="numeric" autoComplete="one-time-code" maxLength={6} placeholder="000000"
                value={codigo} onChange={(e) => setCodigo(e.target.value.replace(/\D/g, ""))}
                className={`${CAMPO} font-mono tracking-[0.4em]`}
              />
            </div>

            <label htmlFor="senha" className="block text-sm mb-2">Nova senha</label>
            <div className="relative mb-2">
              <Lock size={18} className="absolute left-4 top-1/2 -translate-y-1/2 text-[#e4e4e8] pointer-events-none" />
              <input
                id="senha" type={mostrarSenha ? "text" : "password"} autoComplete="new-password" placeholder="Mínimo de 12 caracteres"
                value={novaSenha} onChange={(e) => setNovaSenha(e.target.value)}
                className={`${CAMPO} pr-12`}
              />
              <button type="button" onClick={() => setMostrarSenha(!mostrarSenha)}
                aria-label={mostrarSenha ? "Ocultar senha" : "Mostrar senha"}
                className="absolute right-4 top-1/2 -translate-y-1/2 text-[#c9c9cf] hover:text-white transition-colors">
                {mostrarSenha ? <Eye size={18} /> : <EyeOff size={18} />}
              </button>
            </div>
            <p className="text-xs text-[#9a9aa2] mb-4">
              Use 12 caracteres ou mais, sem o seu nome e sem senhas comuns. Uma frase longa funciona bem.
            </p>

            <label htmlFor="senha2" className="block text-sm mb-2">Repita a nova senha</label>
            <div className="relative mb-2">
              <Lock size={18} className="absolute left-4 top-1/2 -translate-y-1/2 text-[#e4e4e8] pointer-events-none" />
              <input
                id="senha2" type={mostrarSenha ? "text" : "password"} autoComplete="new-password" placeholder="Repita a senha"
                value={confirmaSenha} onChange={(e) => setConfirmaSenha(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && !pedeMfa && concluir()}
                aria-invalid={confirmaSenha.length > 0 && confirmaSenha !== novaSenha}
                className={CAMPO}
              />
            </div>
            {confirmaSenha.length > 0 && confirmaSenha !== novaSenha && (
              <p role="alert" className="text-xs text-[#ff8a8a] mb-2">As senhas não são iguais.</p>
            )}
            <div className="mb-4" />

            {pedeMfa && (
              <>
                <label htmlFor="mfa" className="block text-sm mb-2">Código do aplicativo autenticador</label>
                <div className="relative mb-6">
                  <Smartphone size={18} className="absolute left-4 top-1/2 -translate-y-1/2 text-[#e4e4e8] pointer-events-none" />
                  <input
                    id="mfa" inputMode="numeric" autoComplete="one-time-code" maxLength={7} placeholder="000000"
                    value={mfaCodigo} onChange={(e) => setMfaCodigo(e.target.value.replace(/[^\d ]/g, ""))}
                    onKeyDown={(e) => e.key === "Enter" && concluir()}
                    className={`${CAMPO} font-mono tracking-[0.3em]`}
                  />
                </div>
              </>
            )}

            <button onClick={concluir} disabled={loading || codigo.length !== 6 || !novaSenha || novaSenha !== confirmaSenha || (pedeMfa && !mfaCodigo.trim())} className={BOTAO}>
              {loading ? "Redefinindo..." : <>Redefinir senha <ArrowRight size={18} /></>}
            </button>
            <button onClick={reenviar} disabled={loading} className="w-full mt-4 text-sm text-[#e3a943] hover:underline disabled:opacity-60">
              Não recebi o código
            </button>
          </>
        )}

        {passo === 3 && (
          <div role="status" className="rounded-lg border border-[#2c2c33] bg-[#131317] p-6">
            <p className="font-bold text-[#e3a943] mb-2">Senha redefinida</p>
            <p className="text-[#d8d8dc] text-sm">
              Todos os dispositivos foram desconectados. Levando você para o login...
            </p>
          </div>
        )}

        {erro && <p role="alert" className="text-red-400 text-sm mt-4">{erro}</p>}
        {aviso && <p className="text-[#b9b9c0] text-sm mt-4">{aviso}</p>}

        {passo !== 3 && (
          <p className="text-sm text-[#b9b9c0] mt-8">
            Lembrou a senha? <Link href="/" className="text-[#e3a943] font-semibold hover:underline">Entrar</Link>
          </p>
        )}
      </div>
    </div>
  );
}
