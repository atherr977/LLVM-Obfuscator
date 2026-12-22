"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import type { HealthResponse } from "@/lib/types";
import { NoonChaiModal } from "@/components/NoonChaiWidget";

const NAV_ITEMS = [
  { href: "/", label: "Overview" },
  { href: "/workspace", label: "Workspace" },
  { href: "/history", label: "History" },
  { href: "/docs", label: "Docs" },
];

export function Navbar() {
  const pathname = usePathname();
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [chaiOpen, setChaiOpen] = useState(false);

  useEffect(() => {
    api.health().then(setHealth).catch(() => setHealth(null));
  }, []);

  const dotColor = health?.nativeEngineAvailable
    ? "bg-emerald-400"
    : health
      ? "bg-amber-400"
      : "bg-zinc-500";

  const statusText = health?.nativeEngineAvailable
    ? `${health.engineMode} · ready`
    : health
      ? "analyzer only"
      : "api offline";

  return (
    <>
      <header className="sticky top-0 z-40 border-b border-border bg-canvas/95 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-2.5 sm:px-6">
          <div className="flex min-w-0 items-center gap-4 sm:gap-7">
            <Link href="/" className="flex shrink-0 items-center gap-2 text-sm font-semibold tracking-tight text-zinc-100">
              <span className="flex h-6 w-6 items-center justify-center rounded border border-amber-500/50 bg-amber-500/10 font-mono text-[10px] font-bold text-amber-400">
                IR
              </span>
              <span className="hidden font-mono text-[13px] font-semibold sm:inline">llvm-obfuscator</span>
            </Link>

            <nav className="flex items-center gap-0.5 overflow-x-auto">
              {NAV_ITEMS.map(({ href, label }) => {
                const active = href === "/" ? pathname === "/" : pathname.startsWith(href);
                return (
                  <Link
                    key={href}
                    href={href}
                    className={`shrink-0 rounded px-2 py-1 text-xs font-medium transition-colors sm:px-2.5 ${
                      active
                        ? "bg-elevated text-zinc-100"
                        : "text-zinc-400 hover:bg-surface hover:text-zinc-200"
                    }`}
                  >
                    {label}
                  </Link>
                );
              })}
            </nav>
          </div>

          <div className="flex shrink-0 items-center gap-3">
            <span
              title={health?.engineDescription ?? "Backend API is starting up or unreachable"}
              className="hidden items-center gap-2 font-mono text-[11px] text-zinc-400 md:inline-flex"
            >
              <span className={`h-1.5 w-1.5 rounded-full ${dotColor}`} />
              <span>{statusText}</span>
            </span>

            <button
              type="button"
              onClick={() => setChaiOpen(true)}
              aria-label="Buy Me a Noon Chai Cup"
              className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-[#FFDD00] to-[#FFB800] px-2.5 py-1.5 text-xs font-bold text-zinc-950 shadow-sm transition-all duration-150 hover:scale-[1.03] hover:brightness-105 hover:shadow-md hover:shadow-amber-500/30 active:scale-[0.98] sm:px-3"
            >
              <span aria-hidden="true">☕</span>
              <span className="hidden lg:inline">Buy Me a Noon Chai Cup</span>
              <span className="lg:hidden">Noon Chai</span>
            </button>
          </div>
        </div>
      </header>

      <NoonChaiModal open={chaiOpen} onClose={() => setChaiOpen(false)} />
    </>
  );
}
