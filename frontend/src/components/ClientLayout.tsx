"use client";
import { createContext, useContext, useState, useEffect, useCallback } from "react";
import { useRouter, usePathname } from "next/navigation";
import { Menu } from "lucide-react";
import { api, registrarPerdaDeSessao, type Cliente } from "@/lib/api";
import { Sidebar } from "@/components/Sidebar";
import { StepUpHost } from "@/components/StepUpHost";
import { MfaCard } from "@/components/MfaCard";
import { DadosPessoaisForm } from "@/components/DadosPessoaisForm";
import { TelaCarregando } from "@/components/TelaCarregando";

const PUBLIC_PATHS = ["/", "/cadastro", "/esqueci-senha"];

interface ClienteContexto {
  cliente: Cliente;
  recarregar: () => Promise<void>;
  // Notificacoes ainda nao lidas (selo do menu). A pagina de notificacoes
  // chama recarregarNotificacoes depois de marcar como lida.
  naoLidas: number;
  recarregarNotificacoes: () => Promise<void>;
}

const ClienteContext = createContext<ClienteContexto | null>(null);

// Cliente logado, ja carregado pelo layout. So pode ser usado nas paginas
// autenticadas (as que ficam dentro da sidebar).
export function useCliente(): ClienteContexto {
  const contexto = useContext(ClienteContext);
  if (!contexto) throw new Error("useCliente fora de uma página autenticada.");
  return contexto;
}

export function ClientLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [cliente, setCliente] = useState<Cliente | null>(null);
  const [menuAberto, setMenuAberto] = useState(false);
  const [naoLidas, setNaoLidas] = useState(0);
  // Conta nova sem segundo fator: a unica coisa liberada e ativa-lo.
  const [mfaPendente, setMfaPendente] = useState(false);
  // Conta antiga obrigada pelo admin a preencher CPF e demais dados.
  const [dadosPendentes, setDadosPendentes] = useState(false);
  const [erroDados, setErroDados] = useState("");
  const [salvandoDados, setSalvandoDados] = useState(false);
  const isPublic = PUBLIC_PATHS.includes(pathname);

  const sair = useCallback(() => {
    api.logout().catch(() => {}).finally(() => router.push("/"));
  }, [router]);

  const recarregar = useCallback(
    () => api.getMe().then(setCliente).catch(sair),
    [sair]
  );

  // Falha ao contar nao derruba a pagina: o selo so fica como estava.
  const recarregarNotificacoes = useCallback(
    () => api.contagemNotificacoes().then((r) => setNaoLidas(r.naoLidas)).catch(() => {}),
    []
  );

  // Atualiza o selo ao carregar o cliente, ao trocar de pagina e a cada
  // minuto enquanto a aba esta visivel.
  const logado = cliente !== null;
  useEffect(() => {
    if (isPublic || !logado) return;
    recarregarNotificacoes();
    const t = setInterval(() => {
      if (document.visibilityState === "visible") recarregarNotificacoes();
    }, 60_000);
    return () => clearInterval(t);
  }, [isPublic, logado, pathname, recarregarNotificacoes]);

  useEffect(() => {
    if (isPublic) return;
    // A sessao esta em cookies HttpOnly: a pagina pergunta ao servidor se
    // ela existe (e recupera o token anti-CSRF, que so fica em memoria).
    registrarPerdaDeSessao(() => router.push("/"));
    api.sessao()
      .then((r) => {
        if (r.mfaConfiguracaoPendente) setMfaPendente(true);
        else if (r.dadosPendentes) setDadosPendentes(true);
        else recarregar();
      })
      .catch(() => router.push("/"));
    return () => registrarPerdaDeSessao(null);
  }, [isPublic, router, recarregar]);

  if (isPublic) return <>{children}</>;

  if (mfaPendente) {
    return (
      <div className="flex min-h-screen items-start justify-center bg-[#070708] px-4 py-12 text-white">
        <div className="anim-pagina w-full max-w-lg">
          <h2 className="text-2xl font-bold">Ative a verificação em duas etapas</h2>
          <p className="mt-1 mb-5 text-sm text-[#a9a9b2]">
            Para proteger seu dinheiro, as contas novas precisam do segundo fator antes de usar o app.
            Leva um minuto: você escaneia um QR e guarda os códigos de recuperação.
          </p>
          <MfaCard
            obrigatorio
            onConcluido={() => {
              setMfaPendente(false);
              api.sessao().then((r) => {
                if (r.mfaConfiguracaoPendente) setMfaPendente(true);
                else if (r.dadosPendentes) setDadosPendentes(true);
                else recarregar();
              }).catch(() => router.push("/"));
            }}
          />
          <button type="button" onClick={sair} className="mt-4 text-sm font-semibold text-[#e3a943] hover:underline">
            Sair
          </button>
        </div>
      </div>
    );
  }

  if (dadosPendentes) {
    return (
      <div className="flex min-h-screen items-start justify-center bg-[#070708] px-4 py-12 text-white">
        <div className="anim-pagina w-full max-w-lg">
          <h2 className="text-2xl font-bold mb-1">Complete seus dados</h2>
          <DadosPessoaisForm
            carregando={salvandoDados}
            rotuloBotao="Salvar e continuar"
            onEnviar={async (dados) => {
              setErroDados("");
              setSalvandoDados(true);
              try {
                await api.dadosPessoaisSalvar(dados);
                setDadosPendentes(false);
                await recarregar();
              } catch (err) {
                setErroDados((err as Error).message);
              } finally {
                setSalvandoDados(false);
              }
            }}
          />
          {erroDados && <p role="alert" className="mt-4 text-sm text-[#ff6b73]">{erroDados}</p>}
          <button type="button" onClick={sair} className="mt-4 text-sm font-semibold text-[#e3a943] hover:underline">
            Sair
          </button>
        </div>
      </div>
    );
  }

  if (!cliente) {
    return <TelaCarregando />;
  }

  return (
    <div className="min-h-screen bg-[#f2f2f2] md:flex">
      <StepUpHost />
      {/* Barra do topo: so em tela pequena, onde a sidebar fica escondida */}
      <header className="md:hidden sticky top-0 z-20 flex items-center justify-between bg-[#0a0a0a] px-4 py-3">
        <button
          onClick={() => router.push("/dashboard")}
          aria-label="Ir para o início"
          className="flex items-center gap-2"
        >
          <img src="/logo.png" alt="" className="h-9 w-auto" />
          <span className="text-lg font-extrabold text-white tracking-tight">
            Tux<span className="text-[#e3a943]">Coin</span>
          </span>
        </button>
        <button
          onClick={() => setMenuAberto(true)}
          aria-label="Abrir menu"
          aria-expanded={menuAberto}
          className="text-white p-1.5 -mr-1.5 rounded-lg hover:bg-[#1a1a1a] transition-colors"
        >
          <Menu size={22} />
        </button>
      </header>
      <Sidebar
        nomeCliente={cliente.nome}
        avatarUrl={cliente.avatar_url_temporaria}
        naoLidas={naoLidas}
        onSair={sair}
        aberta={menuAberto}
        onFechar={() => setMenuAberto(false)}
      />
      <main className="flex-1 p-4 md:p-8 overflow-y-auto min-w-0">
        <ClienteContext.Provider value={{ cliente, recarregar, naoLidas, recarregarNotificacoes }}>
          {/* A chave por rota refaz a animacao de entrada a cada troca de pagina */}
          <div key={pathname} className="cascata">{children}</div>
        </ClienteContext.Provider>
      </main>
    </div>
  );
}
