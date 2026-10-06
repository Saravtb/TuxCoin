"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Eye, EyeOff } from "lucide-react";
import { api, setToken } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [senha, setSenha] = useState("");
  const [mostrarSenha, setMostrarSenha] = useState(false);
  const [erro, setErro] = useState("");
  const [loading, setLoading] = useState(false);

  async function login() {
    setErro("");
    setLoading(true);
    try {
      const { token } = await api.login(email, senha);
      setToken(token);
      router.push("/dashboard");
    } catch (err) {
      setErro((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex min-h-screen bg-[#0a0a0a]">
      {/* Esquerda — brand */}
      <div className="flex-1 hidden md:flex items-center justify-center px-12 relative overflow-hidden">
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
          <div className="w-[500px] h-[500px] rounded-full bg-[radial-gradient(circle,rgba(245,197,24,0.12)_0%,transparent_70%)]" />
        </div>
        <div className="text-center z-10">
          <h1 className="text-5xl font-extrabold text-white tracking-tight mb-4">
            Tux<span className="text-[#f5c518]">Coin</span>
          </h1>
          <p className="text-[#8a9bbf] text-lg leading-relaxed">
            Pagamentos mais simples,<br />seguro e sem fronteiras.
          </p>
        </div>
      </div>

      {/* Direita — formulário */}
      <div className="flex-1 flex items-center justify-center px-8 py-12 bg-white">
        <div className="w-full max-w-sm">
          <h2 className="text-2xl font-bold text-[#111] mb-1">Bem-vindo de volta!</h2>
          <p className="text-sm text-[#666] mb-7">Faça login para acessar sua conta.</p>

          <label className="block text-xs font-semibold text-[#333] mb-1.5">E-mail</label>
          <Input
            type="email"
            placeholder="seu@email.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && login()}
            className="mb-4"
          />

          <label className="block text-xs font-semibold text-[#333] mb-1.5">Senha</label>
          <div className="relative mb-4">
            <Input
              type={mostrarSenha ? "text" : "password"}
              placeholder="Digite sua senha"
              value={senha}
              onChange={(e) => setSenha(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && login()}
              className="pr-10"
            />
            <button
              type="button"
              onClick={() => setMostrarSenha(!mostrarSenha)}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-[#999] hover:text-[#555]"
              tabIndex={-1}
            >
              {mostrarSenha ? <EyeOff size={17} /> : <Eye size={17} />}
            </button>
          </div>

          <div className="flex justify-between items-center mb-6">
            <label className="flex items-center gap-1.5 text-xs text-[#555] cursor-pointer">
              <input type="checkbox" /> Lembrar de mim
            </label>
            <a href="#" className="text-xs text-[#f5c518] hover:underline">Esqueceu a senha?</a>
          </div>

          <Button onClick={login} disabled={loading} size="lg" className="w-full">
            {loading ? "Entrando..." : "Entrar"}
          </Button>

          {erro && <p className="text-red-500 text-xs mt-3">{erro}</p>}

          <p className="text-center text-xs text-[#666] mt-5">
            Não tem uma conta?{" "}
            <a href="#" className="text-[#f5c518] font-semibold hover:underline">Cadastre-se</a>
          </p>
        </div>
      </div>
    </div>
  );
}
