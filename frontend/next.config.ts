import type { NextConfig } from "next";
import { PHASE_DEVELOPMENT_SERVER } from "next/constants";

// Em dev o Next roda na 3000 e faz proxy de /api para o Express na 3001.
// No build ele vira export estatico (pasta out/), servido pelo proprio
// Express no App Service - rewrites nao existem em export estatico, e nem
// precisam: front e API ficam na mesma origem.
export default function nextConfig(phase: string): NextConfig {
  if (phase === PHASE_DEVELOPMENT_SERVER) {
    return {
      async rewrites() {
        return [
          {
            source: "/api/:path*",
            destination: "http://localhost:3001/api/:path*",
          },
        ];
      },
    };
  }

  return { output: "export" };
}
