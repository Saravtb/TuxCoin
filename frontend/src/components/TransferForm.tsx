"use client";
import { useState } from "react";
import { api } from "@/lib/api";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

interface TransferFormProps {
  onSucesso: () => void;
}

export function TransferForm({ onSucesso }: TransferFormProps) {
  const [email, setEmail] = useState("");
  const [valor, setValor] = useState("");
  const [msg, setMsg] = useState<{ texto: string; tipo: "ok" | "erro" } | null>(null);
  const [loading, setLoading] = useState(false);

  async function transferir() {
    const valorReais = parseFloat(valor);
    if (!email || !valorReais || valorReais <= 0) {
      setMsg({ texto: "Preencha email e valor válidos.", tipo: "erro" });
      return;
    }
    setLoading(true);
    setMsg(null);
    try {
      const resultado = await api.transferir(email, Math.round(valorReais * 100));
      let texto = "Transferência realizada com sucesso.";
      if (resultado.comprovante_url_temporaria) {
        texto += " |COMPROVANTE|" + resultado.comprovante_url_temporaria;
      }
      setMsg({ texto, tipo: "ok" });
      setEmail("");
      setValor("");
      onSucesso();
    } catch (err) {
      setMsg({ texto: (err as Error).message, tipo: "erro" });
    } finally {
      setLoading(false);
    }
  }

  const partes = msg?.texto.split("|COMPROVANTE|");

  return (
    <Card>
      <CardHeader>
        <CardTitle>Nova transferência</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <Input
          type="email"
          placeholder="Email do destinatário"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
        <Input
          type="number"
          placeholder="Valor (R$)"
          min={0}
          step={0.01}
          value={valor}
          onChange={(e) => setValor(e.target.value)}
        />
        <Button onClick={transferir} disabled={loading} className="w-full">
          {loading ? "Transferindo..." : "Transferir"}
        </Button>
        {msg && (
          <p className={`text-xs mt-1 ${msg.tipo === "ok" ? "text-green-600" : "text-red-500"}`}>
            {partes?.[0]}
            {partes?.[1] && (
              <a href={partes[1]} target="_blank" rel="noreferrer" className="underline ml-1">
                Baixar comprovante (PDF)
              </a>
            )}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
