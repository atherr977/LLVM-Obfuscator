"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import type { HealthResponse } from "@/lib/types";

const NAV_ITEMS = [
  { href: "/", label: "Overview" },
  { href: "/workspace", label: "Workspace" },
  { href: "/history", label: "History" },
  { href: "/docs", label: "Docs" },
];

export function Navbar() {
  const pathname = usePathname();
  const [health, setHealth] = useState<HealthResponse | null>(null);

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
    <header className="sticky top-0 z-40 border-b border-border bg-canvas/95 backdrop-blur">
      <div className="mx-auto flex h-13 max-w-6xl items-center justify-between px-4 py-2.5 sm:px-6">
        <div className="flex items-center gap-7">
          <Link href="/" className="flex items-center gap-2.5 text-sm font-semibold tracking-tight text-zinc-100">
            <span className="flex h-6 w-6 items-center justify-center rounded border border-amber-500/50 bg-amber-500/10 font-mono text-[10px] font-bold text-amber-400">
              IR
            </span>
            <span className="font-mono text-[13px] font-semibold">llvm-obfuscator</span>
          </Link>

          <nav className="flex items-center gap-0.5">
            {NAV_ITEMS.map(({ href, label }) => {
              const active = href === "/" ? pathname === "/" : pathname.startsWith(href);
              return (
                <Link
                  key={href}
                  href={href}
                  className={`rounded px-2.5 py-1 text-xs font-medium transition-colors ${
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

        <span
          title={health?.engineDescription ?? "Backend API is starting up or unreachable"}
          className="hidden items-center gap-2 font-mono text-[11px] text-zinc-400 sm:inline-flex"
        >
          <span className={`h-1.5 w-1.5 rounded-full ${dotColor}`} />
          <span>{statusText}</span>
        </span>
      </div>
    </header>
  );
}
