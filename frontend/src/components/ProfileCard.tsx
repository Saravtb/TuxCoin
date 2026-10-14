"use client";
import { useEffect, useRef, useState } from "react";
import { CalendarDays, Camera, Cake, IdCard, Mail, MapPin, Phone, User, type LucideIcon } from "lucide-react";
import { api, type Cliente, type DadosConta, type DadosPessoais } from "@/lib/api";
import { DadosPessoaisForm } from "@/components/DadosPessoaisForm";
import { Button } from "@/components/ui/button";

interface ProfileCardProps {
  cliente: Cliente;
  onAvatarAtualizado: () => void;
}

const CARTAO = "rounded-2xl bg-white border border-[#ececec] shadow-sm";

const NAO_INFORMADO = "Não informado";

// "2000-05-17" -> "17/05/2000". Sem passar por Date para nao deslocar o dia pelo fuso.
function dataBr(iso: string | null) {
  const m = iso?.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : NAO_INFORMADO;
}

// "11912345678" -> "(11) 91234-5678"
function telefoneBr(t: string | null) {
  const m = t?.match(/^(\d{2})(\d{5})(\d{4})$/);
  return m ? `(${m[1]}) ${m[2]}-${m[3]}` : t || NAO_INFORMADO;
}

function enderecoBr(e: Extract<DadosConta, { preenchidos: true }>["endereco"]) {
  const rua = [e.logradouro, e.numero].filter(Boolean).join(", ");
  const cidade = [e.cidade, e.uf].filter(Boolean).join("/");
  const cep = e.cep ? `CEP ${e.cep.replace(/^(\d{5})(\d{3})$/, "$1-$2")}` : "";
  const texto = [rua, e.complemento, e.bairro, cidade, cep].filter(Boolean).join(" · ");
  return texto || NAO_INFORMADO;
}

function Campo({ icone: Icone, rotulo, valor, className = "" }: { icone: LucideIcon; rotulo: string; valor: string; className?: string }) {
  return (
    <div className={`flex items-center gap-3.5 rounded-xl border border-[#f0f0f0] bg-[#fafafa] px-4 py-3.5 min-w-0 ${className}`}>
      <div className="w-10 h-10 rounded-lg bg-[#e3a943]/15 flex items-center justify-center flex-shrink-0">
        <Icone size={18} className="text-[#b9862a]" />
      </div>
      <div className="min-w-0">
        <dt className="text-xs text-[#999] font-medium uppercase tracking-wide">{rotulo}</dt>
        <dd className="text-sm text-[#111] font-semibold truncate mt-0.5">{valor}</dd>
      </div>
    </div>
  );
}

export function ProfileCard({ cliente, onAvatarAtualizado }: ProfileCardProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [msg, setMsg] = useState<{ texto: string; tipo: "ok" | "erro" } | null>(null);
  const [loading, setLoading] = useState(false);
  // undefined = carregando; null = nao foi possivel ler (o card mostra so os dados basicos).
  const [dados, setDados] = useState<DadosConta | null | undefined>(undefined);

  useEffect(() => {
    let ativo = true;
    api.dadosConta().then((d) => ativo && setDados(d)).catch(() => ativo && setDados(null));
    return () => { ativo = false; };
  }, []);

  const [editando, setEditando] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const [msgDados, setMsgDados] = useState<{ texto: string; tipo: "ok" | "erro" } | null>(null);

  async function salvarDados(d: DadosPessoais, senha: string) {
    setSalvando(true);
    setMsgDados(null);
    try {
      if (dados && dados.preenchidos) {
        const r = await api.dadosContaAtualizar({
          telefone: d.telefone, cep: d.cep, logradouro: d.logradouro, numero: d.numero, complemento: d.complemento,
          bairro: d.bairro, cidade: d.cidade, uf: d.uf, senha,
        });
        setMsgDados({
          texto: r.chavePixCelularRemovida ? "Dados atualizados. A chave Pix de celular foi removida; cadastre de novo com o número novo." : "Dados atualizados.",
          tipo: "ok",
        });
      } else {
        await api.dadosPessoaisSalvar(d);
        setMsgDados({ texto: "Dados salvos.", tipo: "ok" });
      }
      setDados(await api.dadosConta());
      setEditando(false);
    } catch (err) {
      setMsgDados({ texto: (err as Error).message, tipo: "erro" });
    } finally {
      setSalvando(false);
    }
  }

  const pessoais = dados && dados.preenchidos ? dados : null;
  const carregando = dados === undefined;
  const valor = (v: string | null | undefined) => (carregando ? "…" : v || NAO_INFORMADO);

  async function enviarAvatar(file: File) {
    setLoading(true);
    setMsg(null);
    try {
      await api.updateAvatar(file);
      setMsg({ texto: "Foto atualizada.", tipo: "ok" });
      onAvatarAtualizado();
    } catch (err) {
      setMsg({ texto: (err as Error).message, tipo: "erro" });
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex flex-col gap-5">
      {/* Perfil */}
      <section className={`${CARTAO} overflow-hidden`}>
        <div className="h-24 bg-[linear-gradient(120deg,#0a0a0a_0%,#2a2110_55%,#e3a943_100%)]" />
        {/* So a foto sobe para cima da faixa (-mt-12); nome e botao ficam inteiros na area branca */}
        <div className="px-6 pt-4 pb-6 flex flex-col sm:flex-row sm:items-center gap-4 sm:gap-5">
          {cliente.avatar_url_temporaria ? (
            <img
              src={cliente.avatar_url_temporaria}
              alt="Foto do perfil"
              className="-mt-16 w-24 h-24 rounded-full object-cover bg-[#e5e5e5] ring-4 ring-white flex-shrink-0"
            />
          ) : (
            <div className="-mt-16 w-24 h-24 rounded-full bg-[#e3a943] ring-4 ring-white flex items-center justify-center flex-shrink-0">
              <span className="text-4xl font-extrabold text-[#15130d]">{cliente.nome[0].toUpperCase()}</span>
            </div>
          )}

          <div className="flex-1 min-w-0">
            <p className="text-xl font-bold text-[#111] truncate">{cliente.nome}</p>
            <p className="text-sm text-[#888] truncate">{cliente.email}</p>
          </div>

          <div className="sm:text-right flex-shrink-0">
            <Button onClick={() => inputRef.current?.click()} disabled={loading}>
              <Camera size={16} />
              {loading ? "Enviando..." : "Trocar foto"}
            </Button>
            <input
              ref={inputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) enviarAvatar(f);
                // Permite escolher o mesmo arquivo de novo depois de um erro.
                e.target.value = "";
              }}
            />
            <p className="text-xs text-[#999] mt-1.5">JPG, PNG ou WEBP, até 3MB.</p>
            {msg && (
              <p className={`text-xs mt-1 ${msg.tipo === "ok" ? "text-green-600" : "text-red-500"}`}>
                {msg.texto}
              </p>
            )}
          </div>
        </div>
      </section>

      {/* Dados da conta */}
      <section className={`${CARTAO} p-6`}>
        <h3 className="text-base font-bold text-[#111] mb-4">Dados da conta</h3>
        <dl className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <Campo icone={User} rotulo="Nome" valor={cliente.nome} />
          <Campo icone={Mail} rotulo="E-mail" valor={cliente.email} />
          <Campo
            icone={CalendarDays}
            rotulo="Cliente desde"
            valor={new Date(cliente.criado_em).toLocaleDateString("pt-BR", {
              day: "2-digit", month: "long", year: "numeric",
            })}
          />
          {dados !== null && (
            <>
              <Campo icone={IdCard} rotulo="CPF" valor={valor(pessoais?.cpfMascarado)} />
              <Campo icone={Cake} rotulo="Nascimento" valor={carregando ? "…" : dataBr(pessoais?.dataNascimento ?? null)} />
              <Campo icone={Phone} rotulo="Celular" valor={carregando ? "…" : telefoneBr(pessoais?.telefone ?? null)} />
              <Campo
                className="md:col-span-3"
                icone={MapPin}
                rotulo="Endereço"
                valor={carregando ? "…" : pessoais ? enderecoBr(pessoais.endereco) : NAO_INFORMADO}
              />
            </>
          )}
        </dl>
        {dados !== null && dados !== undefined && (
          <div className="mt-5">
            {msgDados && (
              <p className={`text-sm mb-3 ${msgDados.tipo === "ok" ? "text-green-600" : "text-red-500"}`}>{msgDados.texto}</p>
            )}
            {editando ? (
              <div className="max-w-md">
                <p className="text-sm text-[#555] mb-4">
                  {pessoais
                    ? "Você pode alterar celular e endereço. CPF e data de nascimento não mudam por aqui."
                    : "Preencha seus dados. Este é um banco de estudo: use um CPF fictício e dados que não sejam reais."}
                </p>
                <DadosPessoaisForm
                  claro carregando={salvando} onEnviar={salvarDados}
                  rotuloBotao={pessoais ? "Salvar alterações" : "Salvar dados"}
                  onVoltar={() => { setEditando(false); setMsgDados(null); }}
                  edicao={pessoais ? {
                    telefone: pessoais.telefone ?? "", cep: pessoais.endereco.cep ?? "", logradouro: pessoais.endereco.logradouro ?? "",
                    numero: pessoais.endereco.numero ?? "", complemento: pessoais.endereco.complemento ?? "",
                    bairro: pessoais.endereco.bairro ?? "", cidade: pessoais.endereco.cidade ?? "", uf: pessoais.endereco.uf ?? "",
                  } : undefined}
                />
              </div>
            ) : (
              <Button onClick={() => { setEditando(true); setMsgDados(null); }}>
                {pessoais ? "Editar celular e endereço" : "Preencher meus dados"}
              </Button>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
