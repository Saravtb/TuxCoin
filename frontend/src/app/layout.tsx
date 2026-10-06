import type { Metadata } from "next";
import { Geist } from "next/font/google";
import { ClientLayout } from "@/components/ClientLayout";
import "./globals.css";

const geist = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "TuxCoin",
  description: "Banco digital simulado",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="pt-BR" className={`${geist.variable} h-full antialiased`}>
      <body className="min-h-full"><ClientLayout>{children}</ClientLayout></body>
    </html>
  );
}
