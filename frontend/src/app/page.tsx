"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Raleway } from "next/font/google";
import { ArrowLeft, ArrowRight, BarChart3, Eye, EyeOff, Lock, Mail, Shield, ShieldCheck, Smartphone, Zap } from "lucide-react";
import { api, registrarAoProvar, trocaDoErro, type TrocaDispositivo } from "@/lib/api";
import { iniciarMedicao, registrarTecla } from "@/lib/comportamento";

const raleway = Raleway({ subsets: ["latin"] });

const DESTAQUES = [
  { icon: Shield,     linhas: ["Segurança", "em primeiro lugar"] },
  { icon: Zap,        linhas: ["Transações", "mais rápidas"] },
  { icon: Smartphone, linhas: ["Tudo no seu", "celular"] },
  { icon: BarChart3,  linhas: ["Controle total", "do seu dinheiro"] },
];

const CAMPO =
  "w-full h-[52px] rounded-lg border border-[#2c2c33] bg-[#131317] pl-12 pr-4 text-sm text-white placeholder:text-[#77777f] focus:outline-none focus:border-[#e3a943] transition-colors";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [senha, setSenha] = useState("");
  const [mostrarSenha, setMostrarSenha] = useState(false);
  const [erro, setErro] = useState("");
  const [loading, setLoading] = useState(false);
  // Verificacao anti-robo (prova de trabalho), so aparece quando o servidor pede.
  const [provando, setProvando] = useState(false);
  useEffect(() => { registrarAoProvar(setProvando); return () => registrarAoProvar(null); }, []);
  // Segundo passo: quando a conta tem segundo fator, a senha so abre um desafio.
  const [desafio, setDesafio] = useState<string | null>(null);
  const [codigo, setCodigo] = useState("");
  const [usarRecuperacao, setUsarRecuperacao] = useState(false);
  // Terceiro passo: limite de dispositivos cheio -> escolher qual encerrar.
  const [troca, setTroca] = useState<TrocaDispositivo | null>(null);

  async function login() {
    setErro("");
    setLoading(true);
    try {
      const r = await api.login(email, senha);
      if ("mfaNecessario" in r) {
        setDesafio(r.desafio);
        setCodigo("");
        setUsarRecuperacao(false);
        return;
      }
      router.push("/dashboard");
    } catch (err) {
      setErro((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  async function confirmarCodigo() {
    if (!desafio || !codigo.trim()) return;
    setErro("");
    setLoading(true);
    try {
      await api.loginMfa(desafio, usarRecuperacao ? { recuperacao: codigo.trim() } : { codigo: codigo.replace(/\s/g, "") });
      router.push("/dashboard");
    } catch (err) {
      const t = trocaDoErro(err);
      if (t) { setTroca(t); setErro(""); setLoading(false); return; }
      const e = err as Error & { codigo?: string };
      setErro(e.message);
      // Desafio vencido ou gasto: volta para a senha.
      if (e.codigo === "DESAFIO_INVALIDO") { setDesafio(null); setSenha(""); }
    } finally {
      setLoading(false);
    }
  }

  async function trocarPor(dispositivoId: string) {
    if (!troca) return;
    setErro("");
    setLoading(true);
    try {
      await api.trocarDispositivo(troca.troca, dispositivoId);
      router.push("/dashboard");
    } catch (err) {
      const e = err as Error & { codigo?: string };
      setErro(e.message);
      // Token vencido, gasto ou dispositivo ja encerrado: recomeca do login.
      if (e.codigo === "TROCA_INVALIDA") { setTroca(null); setDesafio(null); setSenha(""); }
    } finally {
      setLoading(false);
    }
  }

  function voltar() {
    setTroca(null);
    setDesafio(null);
    setCodigo("");
    setSenha("");
    setErro("");
  }

  return (
    <div className={`${raleway.className} flex min-h-screen bg-[#0c0c0f] text-white`}>
      {/* Esquerda — ilustração e marca (some em tela pequena) */}
      <div
        className="hidden lg:flex flex-[1.3] relative overflow-hidden bg-no-repeat bg-[#050506]"
        // Um pouco maior que o painel e ancorada na esquerda: empurra o pinguim
        // para a direita e deixa a area escura do casaco atras do texto.
        style={{ backgroundImage: "url(/login-fundo.jpg)", backgroundSize: "auto 118%", backgroundPosition: "0% 45%" }}
      >
        {/* Escurece a esquerda e a base para o texto ficar legivel, e funde a borda direita com o painel do formulario */}
        <div className="absolute inset-0 bg-[linear-gradient(90deg,rgba(0,0,0,0.9)_0%,rgba(0,0,0,0.55)_38%,rgba(0,0,0,0.1)_70%,rgba(12,12,15,0.85)_100%)]" />
        <div className="absolute inset-x-0 bottom-0 h-1/2 bg-[linear-gradient(0deg,rgba(0,0,0,0.9)_0%,transparent_100%)]" />

        <div className="relative z-10 flex flex-col justify-center px-14 xl:px-24 w-full">
          <div className="border-l-2 border-[#e3a943] pl-7">
            <p className="text-sm font-semibold tracking-[0.35em] mb-3">TUX COIN</p>
            <h1 className="text-5xl leading-[1.15]">
              <span className="font-light">Seu dinheiro</span>
              <br />
              <span className="font-bold text-[#e3a943]">em boas mãos.</span>
            </h1>
          </div>
          <p className="pl-7 mt-8 text-lg text-[#d8d8dc] leading-relaxed">
            Mais que um banco,<br />um parceiro para o seu futuro.
          </p>
        </div>

        <ul className="absolute z-10 bottom-14 left-14 xl:left-24 right-10 flex flex-wrap items-center gap-y-4">
          {DESTAQUES.map(({ icon: Icon, linhas }, i) => (
            <li
              key={linhas[0]}
              className={`flex items-center gap-3 pr-5 ${i > 0 ? "pl-5 border-l border-white/20" : ""}`}
            >
              <Icon size={28} strokeWidth={1.5} className="text-[#e3a943] flex-shrink-0" />
              <span className="text-xs leading-snug text-[#e4e4e8]">
                {linhas[0]}<br />{linhas[1]}
              </span>
            </li>
          ))}
        </ul>
      </div>

      {/* Direita — formulário */}
      <div className="flex-1 relative flex items-center justify-center px-6 sm:px-10 py-16">
        <div className="w-full max-w-[520px]">
          {troca ? (
            <>
          <p className="text-xs font-bold tracking-[0.3em] text-[#e3a943] mb-3">LIMITE DE DISPOSITIVOS</p>
          <h2 className="text-4xl mb-4">
            <span className="font-light">Qual dispositivo</span>{" "}
            <span className="font-bold text-[#e3a943]">sair?</span>
          </h2>
          <p className="text-[#b9b9c0] mb-8">
            Sua conta está no limite de dispositivos. Escolha um para encerrar e entrar neste.
          </p>
          <ul className="flex flex-col gap-3 mb-6">
            {troca.dispositivos.map((d) => (
              <li key={d.id} className="flex items-center justify-between gap-4 rounded-lg border border-[#2c2c33] bg-[#131317] p-4">
                <div className="min-w-0 text-sm">
                  <p className="font-semibold truncate">{d.nome}</p>
                  <p className="text-[#b9b9c0] text-xs mt-1">
                    Último uso: {new Date(d.ultimoUsoEm).toLocaleString("pt-BR")}
                    {d.faixaIp ? ` · ${d.faixaIp}` : ""}
                  </p>
                </div>
                <button
                  onClick={() => trocarPor(d.id)}
                  disabled={loading}
                  className="shrink-0 h-10 px-4 rounded-lg bg-[#e3a943] hover:bg-[#d09a37] text-[#15130d] text-sm font-bold transition-colors disabled:opacity-60 disabled:pointer-events-none"
                >
                  Encerrar e entrar
                </button>
              </li>
            ))}
          </ul>
          {erro && <p className="text-red-400 text-sm mb-4">{erro}</p>}
          <button type="button" onClick={voltar} className="flex w-fit items-center gap-2 text-sm text-[#b9b9c0] hover:text-white">
            <ArrowLeft size={16} /> Cancelar
          </button>
            </>
          ) : desafio ? (
            <>
          <p className="text-xs font-bold tracking-[0.3em] text-[#e3a943] mb-3">VERIFICAÇÃO EM DUAS ETAPAS</p>
          <h2 className="text-4xl mb-4">
            <span className="font-light">Confirme</span>{" "}
            <span className="font-bold text-[#e3a943]">que é você</span>
          </h2>
          <p className="text-[#b9b9c0] mb-10">
            {usarRecuperacao
              ? "Digite um dos seus códigos de recuperação. Cada um vale uma vez só."
              : "Digite o código de 6 dígitos do seu aplicativo autenticador."}
          </p>

          <label htmlFor="codigo" className="block text-sm mb-2">
            {usarRecuperacao ? "Código de recuperação" : "Código do aplicativo"}
          </label>
          <div className="relative mb-5">
            <ShieldCheck size={18} className="absolute left-4 top-1/2 -translate-y-1/2 text-[#e4e4e8] pointer-events-none" />
            <input
              id="codigo"
              autoFocus
              inputMode={usarRecuperacao ? "text" : "numeric"}
              autoComplete="one-time-code"
              placeholder={usarRecuperacao ? "xxxx-xxxx-xxxx" : "000000"}
              maxLength={usarRecuperacao ? 20 : 7}
              value={codigo}
              onChange={(e) => setCodigo(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && confirmarCodigo()}
              className={`${CAMPO} tracking-widest`}
            />
          </div>

          <button
            onClick={confirmarCodigo}
            disabled={loading || !codigo.trim()}
            className="w-full h-[52px] rounded-lg bg-[#e3a943] hover:bg-[#d09a37] text-[#15130d] font-bold flex items-center justify-center gap-2 transition-colors disabled:opacity-60 disabled:pointer-events-none"
          >
            {loading ? "Verificando..." : <>Confirmar <ArrowRight size={18} /></>}
          </button>

          {erro && <p className="text-red-400 text-sm mt-4">{erro}</p>}

          <div className="mt-8 flex flex-col gap-3 text-sm">
            <button
              type="button"
              onClick={() => { setUsarRecuperacao(!usarRecuperacao); setCodigo(""); setErro(""); }}
              className="w-fit text-[#e3a943] font-semibold hover:underline"
            >
              {usarRecuperacao ? "Usar o código do aplicativo" : "Usar um código de recuperação"}
            </button>
            <button type="button" onClick={voltar} className="flex w-fit items-center gap-2 text-[#b9b9c0] hover:text-white">
              <ArrowLeft size={16} /> Voltar
            </button>
          </div>
            </>
          ) : (
            <>
          <p className="text-xs font-bold tracking-[0.3em] text-[#e3a943] mb-3">BEM-VINDO DE VOLTA</p>
          <h2 className="text-4xl mb-4">
            <span className="font-light">Acesse</span>{" "}
            <span className="font-bold text-[#e3a943]">sua conta</span>
          </h2>
          <p className="text-[#b9b9c0] mb-10">Faça login para continuar.</p>

          <label htmlFor="email" className="block text-sm mb-2">E-mail</label>
          <div className="relative mb-6">
            <Mail size={18} className="absolute left-4 top-1/2 -translate-y-1/2 text-[#e4e4e8] pointer-events-none" />
            <input
              id="email"
              type="email"
              autoComplete="email"
              placeholder="seu@email.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              onFocus={iniciarMedicao}
              onKeyDown={(e) => { registrarTecla(); if (e.key === "Enter") login(); }}
              className={CAMPO}
            />
          </div>

          <label htmlFor="senha" className="block text-sm mb-2">Senha</label>
          <div className="relative mb-5">
            <Lock size={18} className="absolute left-4 top-1/2 -translate-y-1/2 text-[#e4e4e8] pointer-events-none" />
            <input
              id="senha"
              type={mostrarSenha ? "text" : "password"}
              autoComplete="current-password"
              placeholder="Digite sua senha"
              value={senha}
              onChange={(e) => setSenha(e.target.value)}
              onFocus={iniciarMedicao}
              onKeyDown={(e) => { registrarTecla(); if (e.key === "Enter") login(); }}
              className={`${CAMPO} pr-12`}
            />
            <button
              type="button"
              onClick={() => setMostrarSenha(!mostrarSenha)}
              aria-label={mostrarSenha ? "Ocultar senha" : "Mostrar senha"}
              className="absolute right-4 top-1/2 -translate-y-1/2 text-[#c9c9cf] hover:text-white transition-colors"
            >
              {mostrarSenha ? <Eye size={18} /> : <EyeOff size={18} />}
            </button>
          </div>

          <div className="flex items-center justify-between mb-7">
            <label className="flex items-center gap-2.5 text-sm text-[#d8d8dc] cursor-pointer w-fit">
              <input type="checkbox" className="w-4 h-4 accent-[#e3a943]" /> Lembre de mim
            </label>
            <Link href="/esqueci-senha" className="text-sm text-[#e3a943] font-semibold hover:underline">Esqueci minha senha</Link>
          </div>

          <button
            onClick={login}
            disabled={loading}
            className="w-full h-[52px] rounded-lg bg-[#e3a943] hover:bg-[#d09a37] text-[#15130d] font-bold flex items-center justify-center gap-2 transition-colors disabled:opacity-60 disabled:pointer-events-none"
          >
            {loading ? (provando ? "Verificando..." : "Entrando...") : <>Entrar <ArrowRight size={18} /></>}
          </button>
          {provando && <p className="text-white/70 text-sm mt-3">Confirmando que é você, e não um robô. Leva alguns segundos.</p>}

          {erro && <p className="text-red-400 text-sm mt-4">{erro}</p>}

          <p className="text-xs text-[#77777f] mt-4">
            Para proteger sua conta, ao entrar analisamos seu IP e características do navegador (idioma, fuso e tela).
            Esses dados servem só para detectar acessos suspeitos e não são compartilhados.
          </p>

          <p className="text-sm text-[#b9b9c0] mt-8">
            Ainda não tem conta?{" "}
            <Link href="/cadastro" className="text-[#e3a943] font-semibold hover:underline">Criar conta</Link>
          </p>
          <p className="text-xs text-[#77777f] mt-10">
            <a href="https://db-ip.com" target="_blank" rel="noopener noreferrer" className="hover:text-[#b9b9c0]">
              IP Geolocation by DB-IP
            </a>
          </p>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
