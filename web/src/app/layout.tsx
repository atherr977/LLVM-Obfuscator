import type { Metadata } from "next";
import { IBM_Plex_Sans, JetBrains_Mono } from "next/font/google";
import "./globals.css";
import { Navbar } from "@/components/Navbar";

const ibmPlexSans = IBM_Plex_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-sans",
});
const jetbrainsMono = JetBrains_Mono({ subsets: ["latin"], variable: "--font-mono" });

export const metadata: Metadata = {
  title: "llvm-obfuscator — IR Obfuscation & Analysis Workbench",
  description: "Verifiable LLVM 21 IR obfuscation, CFG explorer, and quantitative metrics for C, C++, Python, and bitcode.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${ibmPlexSans.variable} ${jetbrainsMono.variable} dark`}>
      <body className="min-h-screen bg-canvas font-sans text-zinc-200 antialiased">
        <Navbar />
        <main className="mx-auto max-w-6xl px-4 py-10 sm:px-6">{children}</main>
        <footer className="mt-20 border-t border-border py-6">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 px-4 font-mono text-[11px] text-zinc-500 sm:px-6">
            <span>llvm-obfuscator · LLVM 21 · .NET 8 · Next.js</span>
            <span>Static compilation only · verified IR output</span>
          </div>
        </footer>
      </body>
    </html>
  );
}
