"use client";
import { useRef, useState } from "react";
import { ArrowRight } from "lucide-react";
import { api, type DadosPessoais } from "@/lib/api";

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
  tipo?: string; placeholder?: string; modo?: "numeric" | "tel"; auto?: string; max?: number; claro?: boolean;
}) {
  return (
    <div className="mb-5">
      <label htmlFor={props.id} className="block text-sm mb-2">{props.rotulo}</label>
      <input
        id={props.id} type={props.tipo ?? "text"} inputMode={props.modo} autoComplete={props.auto}
        placeholder={props.placeholder} maxLength={props.max} value={props.valor}
        onChange={(e) => props.aoMudar(e.target.value)}
        className={`w-full h-[52px] rounded-lg border px-4 text-sm focus:outline-none focus:border-[#e3a943] transition-colors ${props.claro ? "border-[#d6d6d6] bg-white text-[#111] placeholder:text-[#999]" : "border-[#2c2c33] bg-[#131317] text-white placeholder:text-[#77777f]"}`}
      />
    </div>
  );
}


// Formulario de dados pessoais (CPF, nascimento, celular, endereco). Usado no
// cadastro (tema escuro) e na tela que bloqueia contas antigas (tema claro).
export function DadosPessoaisForm({
  onEnviar, carregando, rotuloBotao, onVoltar, claro = false, edicao,
}: {
  onEnviar: (d: DadosPessoais, senha: string) => void; carregando: boolean; rotuloBotao: string; onVoltar?: () => void; claro?: boolean;
  // Edicao de celular e endereco: sem CPF e nascimento, campos ja preenchidos e senha para confirmar.
  edicao?: Omit<DadosPessoais, "cpf" | "dataNascimento">;
}) {
  const [cpf, setCpf] = useState("");
  const [nascimento, setNascimento] = useState("");
  const [senha, setSenha] = useState("");
  const [telefone, setTelefone] = useState(edicao ? mascarar(edicao.telefone, "(##) #####-####") : "");
  const [cep, setCep] = useState(edicao ? mascarar(edicao.cep, "#####-###") : "");
  const [logradouro, setLogradouro] = useState(edicao?.logradouro ?? "");
  const [numero, setNumero] = useState(edicao?.numero ?? "");
  const [complemento, setComplemento] = useState(edicao?.complemento ?? "");
  const [bairro, setBairro] = useState(edicao?.bairro ?? "");
  const [cidade, setCidade] = useState(edicao?.cidade ?? "");
  const [uf, setUf] = useState(edicao?.uf ?? "");
  const [avisoCep, setAvisoCep] = useState("");
  const [buscandoCep, setBuscandoCep] = useState(false);
  // CEP da consulta mais recente: resposta de um CEP anterior chega e e ignorada.
  const ultimoCep = useRef("");

  // Com os 8 digitos, busca o endereco e preenche rua, bairro, cidade e UF.
  // Falhou? A pessoa preenche na mao, como antes.
  async function aoMudarCep(v: string) {
    const formatado = mascarar(v, "#####-###");
    setCep(formatado);
    setAvisoCep("");
    const digitos = formatado.replace(/\D/g, "");
    ultimoCep.current = digitos;
    if (digitos.length !== 8) { setBuscandoCep(false); return; }
    setBuscandoCep(true);
    try {
      const e = await api.consultarCep(digitos);
      if (ultimoCep.current !== digitos) return;
      if (e.logradouro) setLogradouro(e.logradouro);
      if (e.bairro) setBairro(e.bairro);
      setCidade(e.cidade);
      setUf(e.uf);
      // CEP geral da cidade nao traz rua: deixa a pessoa escrever.
      document.getElementById(e.logradouro ? "num" : "rua")?.focus();
    } catch (err) {
      if (ultimoCep.current === digitos) setAvisoCep((err as Error).message);
    } finally {
      if (ultimoCep.current === digitos) setBuscandoCep(false);
    }
  }

  const ok =
    (edicao ? senha.length > 0 : cpf.replace(/\D/g, "").length === 11 && /^\d{4}-\d{2}-\d{2}$/.test(nascimento)) &&
    telefone.replace(/\D/g, "").length >= 10 && cep.replace(/\D/g, "").length === 8 &&
    logradouro.trim() && numero.trim() && bairro.trim() && cidade.trim() && uf.length === 2;

  const botao = claro
    ? "botao-brilho w-full h-[52px] rounded-lg bg-[#e3a943] hover:bg-[#d09a37] text-[#15130d] font-bold flex items-center justify-center gap-2 transition-colors disabled:opacity-60 disabled:pointer-events-none"
    : "botao-brilho w-full h-[52px] rounded-lg bg-[#e3a943] hover:bg-[#d09a37] text-[#15130d] font-bold flex items-center justify-center gap-2 transition-colors disabled:opacity-60 disabled:pointer-events-none";
  const c = { claro };

  return (
    <>
      {!edicao && (
        <p className={`mb-6 ${claro ? "text-[#555] text-sm" : "text-[#b9b9c0]"}`}>
          Para abrir a conta precisamos de alguns dados. Este é um banco de estudo: use um CPF fictício
          (gere um com <span className="font-mono font-bold">npm run gerar-cpf</span>) e dados que não sejam reais.
        </p>
      )}
      <div className={claro ? "[&_label]:text-[#111]" : ""}>
        {!edicao && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4">
            <Campo {...c} id="cpf" rotulo="CPF" valor={cpf} aoMudar={(v) => setCpf(mascarar(v, "###.###.###-##"))} placeholder="000.000.000-00" modo="numeric" auto="off" />
            <Campo {...c} id="nasc" rotulo="Data de nascimento" tipo="date" valor={nascimento} aoMudar={setNascimento} auto="bday" />
          </div>
        )}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4">
          <Campo {...c} id="tel" rotulo="Celular com DDD" valor={telefone} aoMudar={(v) => setTelefone(mascarar(v, "(##) #####-####"))} placeholder="(11) 91234-5678" modo="tel" auto="tel-national" />
          <div>
            <Campo {...c} id="cep" rotulo="CEP" valor={cep} aoMudar={aoMudarCep} placeholder="00000-000" modo="numeric" auto="postal-code" />
            {(buscandoCep || avisoCep) && (
              <p role="status" className={`-mt-3 mb-5 text-xs ${avisoCep ? (claro ? "text-red-600" : "text-red-400") : claro ? "text-[#555]" : "text-[#b9b9c0]"}`}>
                {avisoCep || "Buscando endereço..."}
              </p>
            )}
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4">
          <Campo {...c} id="rua" rotulo="Rua ou avenida" valor={logradouro} aoMudar={setLogradouro} max={120} auto="address-line1" />
          <div className="grid grid-cols-[1fr_96px] gap-4">
            <Campo {...c} id="num" rotulo="Número" valor={numero} aoMudar={setNumero} max={10} auto="off" />
            <Campo {...c} id="comp-uf" rotulo="UF" valor={uf} aoMudar={(v) => setUf(v.replace(/[^a-zA-Z]/g, "").toUpperCase().slice(0, 2))} max={2} auto="address-level1" />
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4">
          <Campo {...c} id="bairro" rotulo="Bairro" valor={bairro} aoMudar={setBairro} max={80} auto="off" />
          <Campo {...c} id="cidade" rotulo="Cidade" valor={cidade} aoMudar={setCidade} max={80} auto="address-level2" />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4">
          <Campo {...c} id="comp" rotulo="Complemento (opcional)" valor={complemento} aoMudar={setComplemento} max={60} auto="address-line2" />
          {edicao && (
            <Campo {...c} id="senha-dados" rotulo="Sua senha, para confirmar" tipo="password" valor={senha} aoMudar={setSenha} auto="current-password" />
          )}
        </div>
      </div>
      <button
        onClick={() => onEnviar({ cpf, dataNascimento: nascimento, telefone, cep, logradouro, numero, complemento, bairro, cidade, uf }, senha)}
        disabled={carregando || !ok} className={botao}
      >
        {carregando ? "Enviando..." : <>{rotuloBotao} <ArrowRight size={18} /></>}
      </button>
      {onVoltar && (
        <button onClick={onVoltar} disabled={carregando} className="w-full mt-4 text-sm text-[#e3a943] hover:underline disabled:opacity-60">
          Voltar
        </button>
      )}
    </>
  );
}
