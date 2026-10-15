import { cabecalhoFingerprint } from "./fingerprint";
import { cabecalhoComportamento, medirEnvio } from "./comportamento";
import { desafioValido, resolverProva } from "./provaTrabalho";
const API = "/api";

// A sessao vive em cookies HttpOnly (o JavaScript da pagina nao enxerga o
// token). O unico segredo em memoria e o token anti-CSRF, que se perde ao
// recarregar a pagina e e pedido de novo em /auth/sessao.
let csrfToken: string | null = null;

// Avisa a tela de login enquanto a prova de trabalho (anti-robo) esta sendo
// resolvida, para mostrar uma mensagem em vez de um botao parado.
let aoProvar: ((ativo: boolean) => void) | null = null;
export function registrarAoProvar(fn: ((ativo: boolean) => void) | null) { aoProvar = fn; }

// Versoes antigas guardavam o JWT em localStorage (WB-21). Se sobrou algum,
// apaga: o token agora so existe em cookie HttpOnly.
if (typeof window !== "undefined") {
  try { localStorage.removeItem("tuxcoin_token"); } catch { /* sem acesso ao storage */ }
}

export type RespostaCodigo = { mensagem: string; expiraEmMinutos: number; demo?: boolean; codigoDemo?: string };

export class ErroApi extends Error {
  constructor(mensagem: string, public codigo?: string, public status?: number, public dados?: Record<string, unknown>) {
    super(mensagem);
  }
}

// Pedido de step-up: quando o servidor responde STEPUP_REQUERIDO, quem estiver
// registrado aqui (o StepUpHost, no layout) pergunta o codigo ao usuario e
// devolve o token, ou null se ele cancelar.
let pedirStepUp: ((acao: string) => Promise<string | null>) | null = null;
export function registrarStepUp(cb: ((acao: string) => Promise<string | null>) | null) {
  pedirStepUp = cb;
}

let aoPerderSessao: (() => void) | null = null;
// O layout registra aqui o que fazer quando a sessao acaba (ir para o login).
export function registrarPerdaDeSessao(cb: (() => void) | null) {
  aoPerderSessao = cb;
}

let renovando: Promise<"ok" | "concorrente" | "falhou"> | null = null;

// Renova o acesso com o cookie de refresh. Varias chamadas ao mesmo tempo
// compartilham uma unica renovacao.
function renovar() {
  if (!renovando) {
    renovando = (async () => {
      try {
        const res = await fetch(`${API}/auth/refresh`, { method: "POST", credentials: "same-origin" });
        const data = await res.json().catch(() => ({}));
        if (res.ok) {
          csrfToken = (data as { csrfToken?: string }).csrfToken ?? null;
          return "ok" as const;
        }
        return (data as { codigo?: string }).codigo === "REFRESH_CONCORRENTE" ? ("concorrente" as const) : ("falhou" as const);
      } catch {
        return "falhou" as const;
      } finally {
        setTimeout(() => { renovando = null; }, 0);
      }
    })();
  }
  return renovando;
}

// Abas do mesmo navegador dividem os cookies. Se outra aba entrou de novo, o
// cookie passou a ser de uma sessao nova e o token anti-CSRF guardado aqui
// ficou velho. Pede o token da sessao atual (o cookie manda) e tenta de novo.
async function recuperarCsrf(): Promise<boolean> {
  try {
    const res = await fetch(`${API}/auth/sessao`, { credentials: "same-origin" });
    if (!res.ok) return false;
    const data = (await res.json().catch(() => ({}))) as { csrfToken?: string };
    if (!data.csrfToken) return false;
    csrfToken = data.csrfToken;
    return true;
  } catch {
    return false;
  }
}

async function request<T>(
  path: string,
  options: RequestInit & { corpoEhArquivo?: boolean } = {},
  jaRenovou = false,
  jaRecuperouCsrf = false,
  jaPediuStepUp = false,
  jaProvou = false
): Promise<T> {
  const { corpoEhArquivo, ...fetchOptions } = options;
  const metodo = (fetchOptions.method ?? "GET").toUpperCase();
  const res = await fetch(`${API}${path}`, {
    ...fetchOptions,
    credentials: "same-origin",
    headers: {
      ...(corpoEhArquivo ? {} : { "Content-Type": "application/json" }),
      ...(metodo !== "GET" && csrfToken ? { "X-CSRF-Token": csrfToken } : {}),
      ...(fetchOptions.headers ?? {}),
    },
  });
  const data = (await res.json().catch(() => ({}))) as { erro?: string; codigo?: string; acao?: string; desafio?: unknown };

  // Anti-robo: o servidor pede uma prova de trabalho antes de conferir a senha.
  // Resolve e repete a mesma chamada com X-Prova. Uma vez so.
  if (res.status === 428 && data.codigo === "PROVA_NECESSARIA" && desafioValido(data.desafio) && !jaProvou) {
    aoProvar?.(true);
    let prova: string;
    try { prova = await resolverProva(data.desafio); } finally { aoProvar?.(false); }
    return request<T>(
      path,
      { ...options, headers: { ...(options.headers ?? {}), "X-Prova": prova } },
      jaRenovou, jaRecuperouCsrf, jaPediuStepUp, true
    );
  }

  if (res.status === 401 && data.codigo === "TOKEN_EXPIRADO" && !jaRenovou) {
    const r = await renovar();
    if (r === "concorrente") await new Promise((ok) => setTimeout(ok, 400));
    if (r !== "falhou") return request<T>(path, options, true, jaRecuperouCsrf, jaPediuStepUp);
    aoPerderSessao?.();
    throw new ErroApi("Sua sessão expirou. Entre novamente.", "SESSAO_ENCERRADA", 401);
  }
  if (res.status === 403 && data.codigo === "CSRF" && !jaRecuperouCsrf && (await recuperarCsrf())) {
    return request<T>(path, options, jaRenovou, true, jaPediuStepUp);
  }
  // Acao sensivel de quem tem segundo fator: pede o codigo e repete a mesma
  // chamada (mesmo corpo, mesma chave de idempotencia) com o token. Uma vez so.
  if (res.status === 403 && (data.codigo === "STEPUP_REQUERIDO" || data.codigo === "STEPUP_INVALIDO")
      && data.acao && pedirStepUp && !jaPediuStepUp) {
    const token = await pedirStepUp(data.acao);
    if (!token) throw new ErroApi("Confirmação cancelada.", "STEPUP_CANCELADO", 403);
    return request<T>(
      path,
      { ...options, headers: { ...(options.headers ?? {}), "X-StepUp-Token": token } },
      jaRenovou, jaRecuperouCsrf, true
    );
  }
  if (res.status === 401 && ["SESSAO_ENCERRADA", "SEM_SESSAO", "SESSAO_INVALIDA"].includes(data.codigo ?? "")) {
    aoPerderSessao?.();
  }
  if (!res.ok) throw new ErroApi(data.erro || "Erro na requisição.", data.codigo, res.status, data as unknown as Record<string, unknown>);
  return data as unknown as T;
}

export interface Dispositivo {
  id: string;
  nome: string;
  criadoEm: string;
  ultimoUsoEm: string;
  faixaIp: string | null;
  ativo: boolean;
  atual: boolean;
}

export interface Notificacao {
  id: string;
  tipo: string;
  titulo: string;
  corpo: string | null;
  criadaEm: string;
  lida: boolean;
}

export interface Cliente {
  id: number;
  nome: string;
  email: string;
  saldo_centavos: number;
  avatar_url_temporaria?: string;
  criado_em: string;
}

export interface Transacao {
  id: number;
  tipo: string;
  valor_centavos: number;
  saldo_apos_centavos: number;
  descricao?: string;
  comprovante_url?: string;
  criado_em: string;
  email_destino?: string;
}

export interface FiltroTransacoes {
  pagina?: number;
  limite?: number;
  tipo?: "deposito" | "transferencia_enviada" | "transferencia_recebida" | "transferencias";
  desde?: string;
}

export interface PaginaTransacoes {
  itens: Transacao[];
  pagina: number;
  limite: number;
  total: number;
}

export interface ResumoTransacoes {
  quantidade: number;
  enviado_centavos: number;
  recebido_centavos: number;
}

export type FatorMfa = { codigo: string } | { recuperacao: string };

export interface LoginConcluido {
  cliente: { id: number; nome: string; email: string };
  csrfToken: string;
}

export interface LoginPendenteMfa {
  mfaNecessario: true;
  desafio: string;
  expiraEmSegundos: number;
}

// Limite de dispositivos cheio, mas o usuario provou senha + segundo fator:
// o servidor devolve a lista e um token curto para trocar um dispositivo.
export interface DispositivoTroca {
  id: string;
  nome: string;
  ultimoUsoEm: string;
  faixaIp: string | null;
}

export interface TrocaDispositivo {
  troca: string;
  expiraEmSegundos: number;
  dispositivos: DispositivoTroca[];
}

export function trocaDoErro(err: unknown): TrocaDispositivo | null {
  const e = err as ErroApi;
  const d = e?.dados as Partial<TrocaDispositivo> | undefined;
  if (e?.codigo === "LIMITE_DISPOSITIVOS" && d?.troca && Array.isArray(d.dispositivos)) {
    return { troca: d.troca, expiraEmSegundos: d.expiraEmSegundos ?? 300, dispositivos: d.dispositivos };
  }
  return null;
}

export type ResultadoLogin = LoginConcluido | LoginPendenteMfa;

export interface MfaStatus {
  configurado: boolean;
  ativo: boolean;
  ativadoEm: string | null;
  codigosRestantes: number;
}

export type TipoChavePix = "cpf" | "email" | "telefone" | "aleatoria";
export interface ChavePix { id: number; tipo: TipoChavePix; exibicao: string; criadaEm: string }

export type DadosPessoais = {
  cpf: string; dataNascimento: string; telefone: string; cep: string; logradouro: string; numero: string;
  complemento?: string; bairro: string; cidade: string; uf: string;
};

// Resposta de GET /conta/dados. Contas antigas sem CPF voltam com preenchidos=false.
export type DadosConta =
  | { preenchidos: false }
  | {
      preenchidos: true; cpfMascarado: string; dataNascimento: string | null; telefone: string | null;
      endereco: {
        cep: string | null; logradouro: string | null; numero: string | null; complemento: string | null;
        bairro: string | null; cidade: string | null; uf: string | null;
      };
    };

export type EnderecoCep = { logradouro: string; bairro: string; cidade: string; uf: string };

export const api = {
  // Endereco pelo CEP (publico). O backend consulta servicos de CEP sem chave.
  consultarCep: (cep: string) => request<EnderecoCep>(`/cep/${cep.replace(/\D/g, "")}`),
  // Cadastro (publico). Em modo demonstracao a resposta traz o codigo na tela.
  cadastroPedirCodigo: (email: string, aceiteTermos: boolean) =>
    request<RespostaCodigo>("/cadastro", { method: "POST", body: JSON.stringify({ email, aceiteTermos }) }),
  cadastroReenviar: (email: string) =>
    request<RespostaCodigo>("/cadastro/reenviar", { method: "POST", body: JSON.stringify({ email }) }),
  recuperarSenhaPedir: (email: string) =>
    request<{ mensagem: string; expiraEmMinutos: number }>("/recuperar-senha", { method: "POST", body: JSON.stringify({ email }) }),
  recuperarSenhaConcluir: (dados: { email: string; codigo: string; novaSenha: string; mfaCodigo?: string; mfaRecuperacao?: string }) =>
    request<{ mensagem: string }>("/recuperar-senha/concluir", { method: "POST", body: JSON.stringify(dados) }),
  dadosConta: () => request<DadosConta>("/conta/dados"),
  dadosPessoaisSalvar: (dados: DadosPessoais) =>
    request<{ mensagem: string }>("/conta/dados", { method: "POST", body: JSON.stringify(dados) }),
  dadosContaAtualizar: (dados: Omit<DadosPessoais, "cpf" | "dataNascimento"> & { senha: string }) =>
    request<{ mensagem: string; chavePixCelularRemovida: boolean }>("/conta/dados", { method: "PUT", body: JSON.stringify(dados) }),
  cadastroConcluir: (dados: { email: string; codigo: string; nome: string; senha: string; aceiteTermos: boolean } & DadosPessoais) =>
    request<{ mensagem: string }>("/cadastro/concluir", { method: "POST", body: JSON.stringify(dados) }),

  login: async (email: string, senha: string): Promise<ResultadoLogin> => {
    medirEnvio();
    const r = await request<ResultadoLogin | LoginConcluido>("/auth/login", {
      method: "POST",
      headers: { ...(await cabecalhoFingerprint()), ...cabecalhoComportamento() },
      body: JSON.stringify({ email, senha }),
    });
    if ("mfaNecessario" in r) return r;
    csrfToken = r.csrfToken;
    return r;
  },

  // Segundo passo do login: o desafio vem do passo da senha; o fator e o
  // codigo do app ou um codigo de recuperacao.
  loginMfa: async (desafio: string, fator: FatorMfa): Promise<LoginConcluido> => {
    const r = await request<LoginConcluido>("/auth/login/mfa", {
      method: "POST",
      headers: { ...(await cabecalhoFingerprint()), ...cabecalhoComportamento() },
      body: JSON.stringify({ desafio, ...fator }),
    });
    csrfToken = r.csrfToken;
    return r;
  },

  // Encerra o dispositivo escolhido e conclui o login neste.
  trocarDispositivo: async (troca: string, dispositivoId: string): Promise<LoginConcluido> => {
    const r = await request<LoginConcluido>("/auth/login/trocar-dispositivo", {
      method: "POST",
      headers: { ...(await cabecalhoFingerprint()), ...cabecalhoComportamento() },
      body: JSON.stringify({ troca, dispositivoId }),
    });
    csrfToken = r.csrfToken;
    return r;
  },

  // Troca o codigo do app (ou de recuperacao) por um token de step-up.
  stepup: (acao: string, fator: FatorMfa) =>
    request<{ token: string; expiraEmSegundos: number }>("/auth/mfa/stepup", {
      method: "POST",
      body: JSON.stringify({ acao, ...fator }),
    }),

  mfaStatus: () => request<MfaStatus>("/auth/mfa"),
  mfaIniciar: (senha: string) =>
    request<{ segredo: string; uri: string }>("/auth/mfa/iniciar", { method: "POST", body: JSON.stringify({ senha }) }),
  mfaAtivar: (codigo: string) =>
    request<{ ok: boolean; codigosRecuperacao: string[] }>("/auth/mfa/ativar", {
      method: "POST",
      body: JSON.stringify({ codigo }),
    }),
  mfaDesativar: (senha: string, fator: FatorMfa) =>
    request<{ ok: boolean; encerradas: number }>("/auth/mfa/desativar", {
      method: "POST",
      body: JSON.stringify({ senha, ...fator }),
    }),
  mfaTrocarIniciar: (senha: string, fator: FatorMfa) =>
    request<{ segredo: string; uri: string }>("/auth/mfa/trocar/iniciar", {
      method: "POST",
      body: JSON.stringify({ senha, ...fator }),
    }),
  mfaTrocarConfirmar: (codigo: string) =>
    request<{ ok: boolean; encerradas: number }>("/auth/mfa/trocar/confirmar", {
      method: "POST",
      body: JSON.stringify({ codigo }),
    }),
  mfaRegenerar: (senha: string, fator: FatorMfa) =>
    request<{ ok: boolean; codigosRecuperacao: string[] }>("/auth/mfa/codigos-recuperacao", {
      method: "POST",
      body: JSON.stringify({ senha, ...fator }),
    }),

  // Confere se ha sessao (pelos cookies) e recupera o token anti-CSRF.
  sessao: async () => {
    const r = await request<{
      cliente: { id: number; nome: string; email: string };
      csrfToken: string;
      // Conta nova que ainda nao ativou o segundo fator: so o MFA esta liberado.
      mfaConfiguracaoPendente?: boolean;
      // Conta antiga que o admin mandou completar os dados pessoais.
      dadosPendentes?: boolean;
    }>("/auth/sessao");
    csrfToken = r.csrfToken;
    return r;
  },

  logout: async () => {
    try { await request<{ ok: boolean }>("/auth/logout", { method: "POST", body: JSON.stringify({}) }); }
    finally { csrfToken = null; }
  },

  dispositivos: () => request<{ itens: Dispositivo[] }>("/auth/dispositivos"),

  revogarDispositivo: (id: string, senha: string) =>
    request<{ ok: boolean }>(`/auth/dispositivos/${encodeURIComponent(id)}`, {
      method: "DELETE",
      body: JSON.stringify({ senha }),
    }),

  encerrarOutrasSessoes: (senha: string) =>
    request<{ ok: boolean; encerradas: number }>("/auth/sessoes/encerrar-outras", {
      method: "POST",
      body: JSON.stringify({ senha }),
    }),

  trocarSenha: (senhaAtual: string, novaSenha: string) =>
    request<{ ok: boolean; encerradas: number }>("/auth/senha", {
      method: "POST",
      body: JSON.stringify({ senhaAtual, novaSenha }),
    }),

  trocarEmailPedir: (novoEmail: string, senha: string) =>
    request<{ mensagem: string; expiraEmMinutos: number }>("/conta/email", {
      method: "POST",
      body: JSON.stringify({ novoEmail, senha }),
    }),

  trocarEmailConfirmar: (codigo: string) =>
    request<{ ok: boolean; email: string; encerradas: number }>("/conta/email/confirmar", {
      method: "POST",
      body: JSON.stringify({ codigo }),
    }),

  encerrarConta: (senha: string, confirmacao: string) =>
    request<{ ok: boolean }>("/conta/encerrar", {
      method: "POST",
      body: JSON.stringify({ senha, confirmacao }),
    }),

  notificacoes: (antes?: string) =>
    request<{ itens: Notificacao[]; naoLidas: number; proximo: string | null }>(
      `/notificacoes?limite=20${antes ? `&antes=${encodeURIComponent(antes)}` : ""}`
    ),

  contagemNotificacoes: () => request<{ naoLidas: number }>("/notificacoes/contagem"),

  marcarNotificacaoLida: (id: string) =>
    request<{ ok: boolean }>(`/notificacoes/${encodeURIComponent(id)}/lida`, { method: "POST" }),

  marcarTodasNotificacoesLidas: () =>
    request<{ marcadas: number }>("/notificacoes/lidas", { method: "POST" }),

  getMe: () => request<Cliente>("/clientes/me"),

  // Chaves Pix: o destinatario se acha so por chave (nunca por e-mail solto).
  pixChaves: () => request<{ chaves: ChavePix[] }>("/pix/chaves"),
  pixCriarChave: (tipo: TipoChavePix) =>
    request<{ id: number; tipo: TipoChavePix }>("/pix/chaves", { method: "POST", body: JSON.stringify({ tipo }) }),
  pixRemoverChave: (id: number) => request<{ mensagem: string }>(`/pix/chaves/${id}`, { method: "DELETE" }),
  pixResolver: (tipo: TipoChavePix, chave: string) =>
    request<{ nome: string }>(`/pix/resolver?tipo=${tipo}&chave=${encodeURIComponent(chave)}`),

  getTransacoes: (filtro: FiltroTransacoes = {}) => {
    const qs = new URLSearchParams();
    for (const [chave, valor] of Object.entries(filtro)) {
      if (valor !== undefined) qs.set(chave, String(valor));
    }
    const sufixo = qs.toString();
    return request<PaginaTransacoes>(`/transacoes${sufixo ? `?${sufixo}` : ""}`);
  },

  getResumo: (desde?: string) =>
    request<ResumoTransacoes>(`/transacoes/resumo${desde ? `?desde=${encodeURIComponent(desde)}` : ""}`),

  // A chave de idempotencia identifica UMA intencao do usuario: repetir a
  // chamada com a mesma chave (clique duplo, nova tentativa apos timeout)
  // nao transfere duas vezes. Quem chama deve reaproveitar a chave ao tentar
  // de novo a mesma transferencia.
  transferir: (tipoChave: TipoChavePix, chave: string, valorCentavos: number, chaveIdempotencia: string = crypto.randomUUID()) =>
    request<{ comprovante_url_temporaria?: string }>("/transacoes/transferir", {
      method: "POST",
      headers: { "Idempotency-Key": chaveIdempotencia },
      body: JSON.stringify({ tipoChave, chave, valorCentavos }),
    }),

  getComprovante: (id: number) =>
    request<{ url: string }>(`/transacoes/${id}/comprovante`),

  updateAvatar: (file: File) => {
    const form = new FormData();
    form.append("avatar", file);
    return request<void>("/clientes/me/avatar", {
      method: "POST",
      body: form,
      corpoEhArquivo: true,
    });
  },
};
