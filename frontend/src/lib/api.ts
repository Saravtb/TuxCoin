const API = "/api";

function getToken(): string | null {
  if (typeof window === "undefined") return null;
  return localStorage.getItem("tuxcoin_token");
}

export function setToken(t: string) {
  localStorage.setItem("tuxcoin_token", t);
}

export function clearToken() {
  localStorage.removeItem("tuxcoin_token");
}

async function request<T>(path: string, options: RequestInit & { corpoEhArquivo?: boolean } = {}): Promise<T> {
  const token = getToken();
  const { corpoEhArquivo, ...fetchOptions } = options;
  const res = await fetch(`${API}${path}`, {
    ...fetchOptions,
    headers: {
      ...(corpoEhArquivo ? {} : { "Content-Type": "application/json" }),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(fetchOptions.headers ?? {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { erro?: string }).erro || "Erro na requisição.");
  return data as T;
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

export const api = {
  login: (email: string, senha: string) =>
    request<{ token: string }>("/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, senha }),
    }),

  getMe: () => request<Cliente>("/clientes/me"),

  buscarCliente: (email: string) =>
    request<{ nome: string; email: string }>(`/clientes/buscar?email=${encodeURIComponent(email)}`),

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
  transferir: (emailDestino: string, valorCentavos: number, chaveIdempotencia: string = crypto.randomUUID()) =>
    request<{ comprovante_url_temporaria?: string }>("/transacoes/transferir", {
      method: "POST",
      headers: { "Idempotency-Key": chaveIdempotencia },
      body: JSON.stringify({ emailDestino, valorCentavos }),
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
