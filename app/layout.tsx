import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Monex | Controle Financeiro",
  description:
    "Sistema completo de finanças pessoais com fluxo de caixa, contas, cartões de crédito, orçamento anual, reservas e planejamento.",
  icons: {
    icon: [
      { url: "/monex-favicon.svg", type: "image/svg+xml" },
      { url: "/monex-favicon.png", type: "image/png" },
    ],
    apple: "/monex-favicon.png",
  },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="pt-BR"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
