"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Raleway } from "next/font/google";
import { ArrowRight, Eye, EyeOff, Lock, Mail, ShieldCheck, User } from "lucide-react";
import { api, type RespostaCodigo } from "@/lib/api";

const raleway = Raleway({ subsets: ["latin"] });

const CAMPO =
  "w-full h-[52px] rounded-lg border border-[#2c2c33] bg-[#131317] pl-12 pr-4 text-sm text-white placeholder:text-[#77777f] focus:outline-none focus:border-[#e3a943] transition-colors";
const BOTAO =
  "w-full h-[52px] rounded-lg bg-[#e3a943] hover:bg-[#d09a37] text-[#15130d] font-bold flex items-center justify-center gap-2 transition-colors disabled:opacity-60 disabled:pointer-events-none";

// Aplica uma mascara simples: cada # recebe o proximo digito digitado.
function mascarar(valor: string, modelo: string) {
  const d = valor.replace(/\D/g, "");
  let i = 0;
  let saida = "";
  for (const c of modelo) {
    if (i >= d.length) break;
    saida += c === "#" ? d[i++] : c;
  }
  return saida;
}

function Campo(props: {
  id: string; rotulo: string; valor: string; aoMudar: (v: string) => void;
  tipo?: string; placeholder?: string; modo?: "numeric" | "tel"; auto?: string; max?: number;
}) {
  return (
    <div className="mb-5">
      <label htmlFor={props.id} className="block text-sm mb-2">{props.rotulo}</label>
      <input
        id={props.id} type={props.tipo ?? "text"} inputMode={props.modo} autoComplete={props.auto}
        placeholder={props.placeholder} maxLength={props.max} value={props.valor}
        onChange={(e) => props.aoMudar(e.target.value)}
        className="w-full h-[52px] rounded-lg border border-[#2c2c33] bg-[#131317] px-4 text-sm text-white placeholder:text-[#77777f] focus:outline-none focus:border-[#e3a943] transition-colors"
      />
    </div>
  );
}

export default function CadastroPage() {
  const router = useRouter();
  const [passo, setPasso] = useState<1 | 2 | 3 | 4>(1);
  const [email, setEmail] = useState("");
  const [termos, setTermos] = useState(false);
  const [codigo, setCodigo] = useState("");
  const [nome, setNome] = useState("");
  const [senha, setSenha] = useState("");
  const [confirmaSenha, setConfirmaSenha] = useState("");
  const [cpf, setCpf] = useState("");
  const [nascimento, setNascimento] = useState("");
  const [telefone, setTelefone] = useState("");
  const [cep, setCep] = useState("");
  const [logradouro, setLogradouro] = useState("");
  const [numero, setNumero] = useState("");
  const [complemento, setComplemento] = useState("");
  const [bairro, setBairro] = useState("");
  const [cidade, setCidade] = useState("");
  const [uf, setUf] = useState("");
  const [mostrarSenha, setMostrarSenha] = useState(false);
  const [resposta, setResposta] = useState<RespostaCodigo | null>(null);
  const [erro, setErro] = useState("");
  const [aviso, setAviso] = useState("");
  const [loading, setLoading] = useState(false);

  // Depois de criar a conta, volta para o login.
  useEffect(() => {
    if (passo !== 4) return;
    const t = setTimeout(() => router.push("/"), 2500);
    return () => clearTimeout(t);
  }, [passo, router]);

  async function executar(fn: () => Promise<void>) {
    setErro("");
    setAviso("");
    setLoading(true);
    try {
      await fn();
    } catch (err) {
      setErro((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  const pedirCodigo = () =>
    executar(async () => {
      setResposta(await api.cadastroPedirCodigo(email, termos));
      setCodigo("");
      setPasso(2);
    });

  const reenviar = () =>
    executar(async () => {
      setResposta(await api.cadastroReenviar(email));
      setAviso("Pedimos um novo código. Se o anterior ainda não venceu, ele continua valendo.");
    });

  const seguir = () => {
    if (senha !== confirmaSenha) { setErro("As senhas não são iguais."); return; }
    setErro("");
    setPasso(3);
  };

  const concluir = () =>
    executar(async () => {
      await api.cadastroConcluir({
        email, codigo, nome, senha, aceiteTermos: termos,
        cpf, dataNascimento: nascimento, telefone,
        cep, logradouro, numero, complemento, bairro, cidade, uf,
      });
      setPasso(4);
    });

  const dadosOk =
    cpf.replace(/\D/g, "").length === 11 && /^\d{4}-\d{2}-\d{2}$/.test(nascimento) &&
    telefone.replace(/\D/g, "").length >= 10 && cep.replace(/\D/g, "").length === 8 &&
    logradouro.trim() && numero.trim() && bairro.trim() && cidade.trim() && uf.length === 2;

  return (
    <div className={`${raleway.className} min-h-screen bg-[#0c0c0f] text-white flex items-center justify-center px-6 py-16`}>
      <div className="w-full max-w-[520px]">
        <p className="text-xs font-bold tracking-[0.3em] text-[#e3a943] mb-3">TUX COIN</p>
        <h1 className="text-4xl mb-4">
          <span className="font-light">Crie</span>{" "}
          <span className="font-bold text-[#e3a943]">sua conta</span>
        </h1>

        {passo === 1 && (
          <>
            <p className="text-[#b9b9c0] mb-8">Primeiro confirmamos o seu e-mail.</p>
            <label htmlFor="email" className="block text-sm mb-2">E-mail</label>
            <div className="relative mb-6">
              <Mail size={18} className="absolute left-4 top-1/2 -translate-y-1/2 text-[#e4e4e8] pointer-events-none" />
              <input
                id="email" type="email" autoComplete="email" placeholder="seu@email.com"
                value={email} onChange={(e) => setEmail(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && termos && pedirCodigo()}
                className={CAMPO}
              />
            </div>
            <label className="flex items-start gap-2.5 text-sm text-[#d8d8dc] cursor-pointer mb-7">
              <input type="checkbox" checked={termos} onChange={(e) => setTermos(e.target.checked)} className="w-4 h-4 mt-0.5 accent-[#e3a943]" />
              <span>Li e aceito os termos de uso e a política de privacidade (projeto de estudo, sem dinheiro real).</span>
            </label>
            <button onClick={pedirCodigo} disabled={loading || !email || !termos} className={BOTAO}>
              {loading ? "Enviando..." : <>Enviar código <ArrowRight size={18} /></>}
            </button>
          </>
        )}

        {passo === 2 && (
          <>
            <p className="text-[#b9b9c0] mb-6">
              Enviamos um código de 6 dígitos para o e-mail informado. Ele vale por {resposta?.expiraEmMinutos ?? 10} minutos.
            </p>

            {resposta?.demo && (
              <div role="status" className="mb-6 rounded-lg border border-[#e3a943]/50 bg-[#e3a943]/10 p-4 text-sm">
                <p className="font-bold text-[#e3a943] mb-1">Modo demonstração</p>
                <p className="text-[#d8d8dc]">
                  Ainda não há envio real de e-mail, então o código aparece aqui: <span className="font-mono font-bold text-white tracking-widest">{resposta.codigoDemo}</span>
                </p>
              </div>
            )}

            <label htmlFor="codigo" className="block text-sm mb-2">Código de verificação</label>
            <div className="relative mb-6">
              <ShieldCheck size={18} className="absolute left-4 top-1/2 -translate-y-1/2 text-[#e4e4e8] pointer-events-none" />
              <input
                id="codigo" inputMode="numeric" autoComplete="one-time-code" maxLength={6} placeholder="000000"
                value={codigo} onChange={(e) => setCodigo(e.target.value.replace(/\D/g, ""))}
                className={`${CAMPO} font-mono tracking-[0.4em]`}
              />
            </div>

            <label htmlFor="nome" className="block text-sm mb-2">Nome completo</label>
            <div className="relative mb-6">
              <User size={18} className="absolute left-4 top-1/2 -translate-y-1/2 text-[#e4e4e8] pointer-events-none" />
              <input id="nome" autoComplete="name" placeholder="Seu nome" maxLength={100}
                value={nome} onChange={(e) => setNome(e.target.value)} className={CAMPO} />
            </div>

            <label htmlFor="senha" className="block text-sm mb-2">Senha</label>
            <div className="relative mb-2">
              <Lock size={18} className="absolute left-4 top-1/2 -translate-y-1/2 text-[#e4e4e8] pointer-events-none" />
              <input
                id="senha" type={mostrarSenha ? "text" : "password"} autoComplete="new-password" placeholder="Mínimo de 12 caracteres"
                value={senha} onChange={(e) => setSenha(e.target.value)}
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

            <label htmlFor="senha2" className="block text-sm mb-2">Repita a senha</label>
            <div className="relative mb-2">
              <Lock size={18} className="absolute left-4 top-1/2 -translate-y-1/2 text-[#e4e4e8] pointer-events-none" />
              <input
                id="senha2" type={mostrarSenha ? "text" : "password"} autoComplete="new-password" placeholder="Repita a senha"
                value={confirmaSenha} onChange={(e) => setConfirmaSenha(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && senha && senha === confirmaSenha && codigo.length === 6 && nome.trim() && seguir()}
                aria-invalid={confirmaSenha.length > 0 && confirmaSenha !== senha}
                className={CAMPO}
              />
            </div>
            {confirmaSenha.length > 0 && confirmaSenha !== senha && (
              <p role="alert" className="text-xs text-[#ff8a8a] mb-2">As senhas não são iguais.</p>
            )}
            <div className="mb-5" />

            <button onClick={seguir} disabled={loading || codigo.length !== 6 || !nome.trim() || !senha || senha !== confirmaSenha} className={BOTAO}>
              Continuar <ArrowRight size={18} />
            </button>
            <button onClick={reenviar} disabled={loading} className="w-full mt-4 text-sm text-[#e3a943] hover:underline disabled:opacity-60">
              Não recebi o código
            </button>
          </>
        )}

        {passo === 3 && (
          <>
            <p className="text-[#b9b9c0] mb-6">
              Para abrir a conta precisamos de alguns dados. Este é um banco de estudo: use um CPF fictício
              (gere um com <span className="font-mono text-white">npm run gerar-cpf</span>) e dados que não sejam reais.
            </p>
            <Campo id="cpf" rotulo="CPF" valor={cpf} aoMudar={(v) => setCpf(mascarar(v, "###.###.###-##"))} placeholder="000.000.000-00" modo="numeric" auto="off" />
            <Campo id="nasc" rotulo="Data de nascimento" tipo="date" valor={nascimento} aoMudar={setNascimento} auto="bday" />
            <Campo id="tel" rotulo="Celular com DDD" valor={telefone} aoMudar={(v) => setTelefone(mascarar(v, "(##) #####-####"))} placeholder="(11) 91234-5678" modo="tel" auto="tel-national" />
            <Campo id="cep" rotulo="CEP" valor={cep} aoMudar={(v) => setCep(mascarar(v, "#####-###"))} placeholder="00000-000" modo="numeric" auto="postal-code" />
            <Campo id="rua" rotulo="Rua ou avenida" valor={logradouro} aoMudar={setLogradouro} max={120} auto="address-line1" />
            <div className="grid grid-cols-2 gap-4">
              <Campo id="num" rotulo="Número" valor={numero} aoMudar={setNumero} max={10} auto="off" />
              <Campo id="comp" rotulo="Complemento (opcional)" valor={complemento} aoMudar={setComplemento} max={60} auto="address-line2" />
            </div>
            <Campo id="bairro" rotulo="Bairro" valor={bairro} aoMudar={setBairro} max={80} auto="off" />
            <div className="grid grid-cols-[1fr_96px] gap-4">
              <Campo id="cidade" rotulo="Cidade" valor={cidade} aoMudar={setCidade} max={80} auto="address-level2" />
              <Campo id="uf" rotulo="UF" valor={uf} aoMudar={(v) => setUf(v.replace(/[^a-zA-Z]/g, "").toUpperCase().slice(0, 2))} max={2} auto="address-level1" />
            </div>
            <button onClick={concluir} disabled={loading || !dadosOk} className={BOTAO}>
              {loading ? "Criando..." : <>Criar conta <ArrowRight size={18} /></>}
            </button>
            <button onClick={() => setPasso(2)} disabled={loading} className="w-full mt-4 text-sm text-[#e3a943] hover:underline disabled:opacity-60">
              Voltar
            </button>
          </>
        )}

        {passo === 4 && (
          <div role="status" className="rounded-lg border border-[#2c2c33] bg-[#131317] p-6">
            <p className="font-bold text-[#e3a943] mb-2">Conta criada</p>
            <p className="text-[#d8d8dc] text-sm">
              Sua conta começa com saldo zero. Levando você para o login...
            </p>
          </div>
        )}

        {erro && <p role="alert" className="text-red-400 text-sm mt-4">{erro}</p>}
        {aviso && <p className="text-[#b9b9c0] text-sm mt-4">{aviso}</p>}

        {passo !== 4 && (
          <p className="text-sm text-[#b9b9c0] mt-8">
            Já tem conta? <Link href="/" className="text-[#e3a943] font-semibold hover:underline">Entrar</Link>
          </p>
        )}
      </div>
    </div>
  );
}
