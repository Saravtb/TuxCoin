"use client";
import { useState } from "react";
import { ArrowRight } from "lucide-react";
import type { DadosPessoais } from "@/lib/api";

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

  const ok =
    (edicao ? senha.length > 0 : cpf.replace(/\D/g, "").length === 11 && /^\d{4}-\d{2}-\d{2}$/.test(nascimento)) &&
    telefone.replace(/\D/g, "").length >= 10 && cep.replace(/\D/g, "").length === 8 &&
    logradouro.trim() && numero.trim() && bairro.trim() && cidade.trim() && uf.length === 2;

  const botao = claro
    ? "w-full h-[52px] rounded-lg bg-[#e3a943] hover:bg-[#d09a37] text-[#15130d] font-bold flex items-center justify-center gap-2 transition-colors disabled:opacity-60 disabled:pointer-events-none"
    : "w-full h-[52px] rounded-lg bg-[#e3a943] hover:bg-[#d09a37] text-[#15130d] font-bold flex items-center justify-center gap-2 transition-colors disabled:opacity-60 disabled:pointer-events-none";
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
          <Campo {...c} id="cep" rotulo="CEP" valor={cep} aoMudar={(v) => setCep(mascarar(v, "#####-###"))} placeholder="00000-000" modo="numeric" auto="postal-code" />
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
