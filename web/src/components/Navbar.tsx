"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Shield, Terminal, History, BookOpen, Home } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import type { HealthResponse } from "@/lib/types";

const NAV_ITEMS = [
  { href: "/", label: "Overview", icon: Home },
  { href: "/workspace", label: "Workspace", icon: Terminal },
  { href: "/history", label: "History", icon: History },
  { href: "/docs", label: "Docs", icon: BookOpen },
];

export function Navbar() {
  const pathname = usePathname();
  const [health, setHealth] = useState<HealthResponse | null>(null);

  useEffect(() => {
    api.health().then(setHealth).catch(() => setHealth(null));
  }, []);

  const badgeColor =
    health?.nativeEngineAvailable
      ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
      : health
        ? "border-amber-500/40 bg-amber-500/10 text-amber-300"
        : "border-rose-500/40 bg-rose-500/10 text-rose-300";

  const badgeText = health?.nativeEngineAvailable
    ? `Engine: ${health.engineMode}`
    : health
      ? "Analyzer Mode"
      : "API Offline";

  return (
    <header className="sticky top-0 z-40 border-b border-border bg-canvas/85 backdrop-blur-md">
      <div className="mx-auto flex h-14 max-w-7xl items-center justify-between px-4 sm:px-6">
        <div className="flex items-center gap-6">
          <Link href="/" className="flex items-center gap-2.5 text-sm font-semibold tracking-tight text-slate-100">
            <span className="flex h-7 w-7 items-center justify-center rounded-md border border-sky-400/40 bg-sky-500/15 text-sky-400">
              <Shield className="h-4 w-4" />
            </span>
            <span>LLVM Obfuscator</span>
            <span className="rounded border border-border bg-elevated px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
              v1.0
            </span>
          </Link>

          <nav className="hidden items-center gap-1 md:flex">
            {NAV_ITEMS.map(({ href, label, icon: Icon }) => {
              const active = href === "/" ? pathname === "/" : pathname.startsWith(href);
              return (
                <Link
                  key={href}
                  href={href}
                  className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                    active
                      ? "bg-elevated text-sky-300 border border-border"
                      : "text-slate-400 hover:bg-surface hover:text-slate-200 border border-transparent"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {label}
                </Link>
              );
            })}
          </nav>
        </div>

        <div className="flex items-center gap-3">
          <span
            title={health?.engineDescription ?? "Start ASP.NET Core API on port 5080"}
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-mono text-[11px] ${badgeColor}`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                health?.nativeEngineAvailable
                  ? "bg-emerald-400"
                  : health
                    ? "bg-amber-400"
                    : "bg-rose-400"
              }`}
            />
            {badgeText}
          </span>
        </div>
      </div>
    </header>
  );
}
