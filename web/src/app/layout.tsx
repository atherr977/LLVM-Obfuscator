import type { Metadata } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import "./globals.css";
import { Navbar } from "@/components/Navbar";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter" });
const jetbrainsMono = JetBrains_Mono({ subsets: ["latin"], variable: "--font-mono" });

export const metadata: Metadata = {
  title: "LLVM Obfuscator Platform",
  description: "Modular, verifiable LLVM IR obfuscation, CFG visualization, and quantitative analysis platform.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${inter.variable} ${jetbrainsMono.variable} dark`}>
      <body className="min-h-screen bg-canvas font-sans text-slate-200 antialiased">
        <Navbar />
        <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6">{children}</main>
        <footer className="mt-16 border-t border-border py-6 text-center text-xs text-slate-500">
          LLVM Obfuscator Platform · Shared .NET 8 Core · ASP.NET Core Web API · Docker Sandbox Ready · Next.js
        </footer>
      </body>
    </html>
  );
}
