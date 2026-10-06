"use client";
import { useRef, useState } from "react";
import { api } from "@/lib/api";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

const AVATAR_PADRAO = `data:image/svg+xml;utf8,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><rect width="80" height="80" rx="40" fill="#cfd8d4"/><text x="40" y="48" font-size="30" text-anchor="middle" fill="#555">?</text></svg>'
)}`;

interface ProfileCardProps {
  avatarUrl?: string;
  onAvatarAtualizado: () => void;
}

export function ProfileCard({ avatarUrl, onAvatarAtualizado }: ProfileCardProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [msg, setMsg] = useState<{ texto: string; tipo: "ok" | "erro" } | null>(null);
  const [loading, setLoading] = useState(false);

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
    <Card>
      <CardHeader>
        <CardTitle>Meu perfil</CardTitle>
      </CardHeader>
      <CardContent className="flex items-center gap-4">
        <img
          src={avatarUrl ?? AVATAR_PADRAO}
          alt="Avatar"
          className="w-[72px] h-[72px] rounded-full object-cover bg-[#e5e5e5] flex-shrink-0"
        />
        <div>
          <Button
            size="sm"
            onClick={() => inputRef.current?.click()}
            disabled={loading}
          >
            {loading ? "Enviando..." : "Trocar foto"}
          </Button>
          <input
            ref={inputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="hidden"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) enviarAvatar(f); }}
          />
          <p className="text-xs text-[--muted-foreground] mt-1.5">JPG, PNG ou WEBP, até 3MB.</p>
          {msg && (
            <p className={`text-xs mt-1 ${msg.tipo === "ok" ? "text-green-600" : "text-red-500"}`}>
              {msg.texto}
            </p>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
