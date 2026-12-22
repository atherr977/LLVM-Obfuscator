import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { NoonChaiWidget } from "@/components/NoonChaiWidget";

const SPECS = [
  {
    index: "01",
    title: "Verifier-gated output",
    body: "Every pass pipeline runs through llvm::verifyModule with deterministic RNG seeds and structured JSON metrics — no fake strength scores.",
  },
  {
    index: "02",
    title: "Multi-language frontends",
    body: "Upload LLVM IR (.ll, .bc) directly or let Clang 21 and a static Python AST compiler lower .c, .cpp, and .py sources without executing user code.",
  },
  {
    index: "03",
    title: "Inspectable transforms",
    body: "Compare side-by-side IR diffs, inspect per-function control flow graphs, and check real McCabe complexity and opcode deltas.",
  },
];

const PIPELINE = [
  ["1", "Upload", ".ll / .bc or source"],
  ["2", "Validate", "Syntax & compiler check"],
  ["3", "Configure", "Pass order & RNG seed"],
  ["4", "Transform", "LLVM 21 engine queue"],
  ["5", "Inspect", "Diff, CFG & artifacts"],
];

export default function LandingPage() {
  return (
    <div className="space-y-16">
      {/* Hero */}
      <section className="grid items-start gap-10 pt-4 lg:grid-cols-[1.05fr_1fr] lg:gap-12">
        <div className="space-y-6">
          <div className="font-mono text-xs text-amber-400">
            LLVM 21 · C++17 pass engine
          </div>

          <h1 className="text-3xl font-semibold leading-[1.15] tracking-tight text-zinc-100 sm:text-5xl">
            Obfuscate LLVM IR.
            <br />
            <span className="text-zinc-400">Verify every instruction.</span>
          </h1>

          <p className="max-w-lg text-[15px] leading-relaxed text-zinc-400">
            A compiler-research workbench for running deterministic obfuscation passes on
            direct LLVM IR or compiled source files, with side-by-side diffs, CFG graphs,
            and real structural metrics.
          </p>

          <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px] text-zinc-400">
            {[".ll", ".bc", ".c", ".cpp", ".py"].map((ext) => (
              <span
                key={ext}
                className="rounded border border-border bg-surface px-2 py-0.5 text-zinc-300"
              >
                {ext}
              </span>
            ))}
            <span className="ml-1 text-zinc-500">static compilation only</span>
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <Link
              href="/workspace"
              className="inline-flex items-center gap-2 rounded-md bg-zinc-100 px-4 py-2 text-sm font-medium text-zinc-950 transition hover:bg-amber-400"
            >
              Open workspace
              <ArrowRight className="h-4 w-4" />
            </Link>
            <Link
              href="/docs"
              className="inline-flex items-center rounded-md border border-border px-4 py-2 text-sm font-medium text-zinc-300 transition hover:border-zinc-600 hover:text-zinc-100"
            >
              Documentation
            </Link>
          </div>
        </div>

        {/* Realistic editor diff frame */}
        <div className="overflow-hidden rounded-lg border border-border bg-surface">
          <div className="flex items-center justify-between border-b border-border bg-elevated px-3.5 py-2 font-mono text-[11px] text-zinc-400">
            <span className="truncate">add_key.ll — mba level 2</span>
            <span className="text-emerald-400">verify: ok</span>
          </div>

          <div className="divide-y divide-border font-mono text-[12px] leading-6">
            <div className="px-4 py-3 text-zinc-400">
              <div className="mb-1 text-[10px] uppercase tracking-wider text-zinc-600">before</div>
              <div className="flex gap-3">
                <span className="w-4 select-none text-right text-zinc-600">1</span>
                <span>define i32 @add_k(i32 %a, i32 %b) {"{"}</span>
              </div>
              <div className="flex gap-3 bg-rose-500/[0.06] text-rose-300/90">
                <span className="w-4 select-none text-right text-rose-500/70">-</span>
                <span>  %r = add i32 %a, %b</span>
              </div>
              <div className="flex gap-3">
                <span className="w-4 select-none text-right text-zinc-600">3</span>
                <span>  ret i32 %r</span>
              </div>
              <div className="flex gap-3">
                <span className="w-4 select-none text-right text-zinc-600">4</span>
                <span>{"}"}</span>
              </div>
            </div>

            <div className="px-4 py-3 text-zinc-200">
              <div className="mb-1 text-[10px] uppercase tracking-wider text-zinc-600">after</div>
              <div className="flex gap-3 text-zinc-400">
                <span className="w-4 select-none text-right text-zinc-600">1</span>
                <span>define i32 @add_k(i32 %a, i32 %b) {"{"}</span>
              </div>
              <div className="flex gap-3 bg-emerald-500/[0.07] text-emerald-300/90">
                <span className="w-4 select-none text-right text-emerald-500/70">+</span>
                <span>  %x = xor i32 %a, %b</span>
              </div>
              <div className="flex gap-3 bg-emerald-500/[0.07] text-emerald-300/90">
                <span className="w-4 select-none text-right text-emerald-500/70">+</span>
                <span>  %y = and i32 %a, %b</span>
              </div>
              <div className="flex gap-3 bg-emerald-500/[0.07] text-emerald-300/90">
                <span className="w-4 select-none text-right text-emerald-500/70">+</span>
                <span>  %s = shl i32 %y, 1</span>
              </div>
              <div className="flex gap-3 bg-emerald-500/[0.07] text-emerald-300/90">
                <span className="w-4 select-none text-right text-emerald-500/70">+</span>
                <span>  %r = add i32 %x, %s</span>
              </div>
              <div className="flex gap-3 text-zinc-400">
                <span className="w-4 select-none text-right text-zinc-600">6</span>
                <span>  ret i32 %r</span>
              </div>
              <div className="flex gap-3 text-zinc-400">
                <span className="w-4 select-none text-right text-zinc-600">7</span>
                <span>{"}"}</span>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-elevated px-3.5 py-2 font-mono text-[11px] text-zinc-500">
            <span>seed 12345</span>
            <span>--mba --mba-level=2</span>
            <span className="text-amber-400">2 → 5 instructions</span>
          </div>
        </div>
      </section>

      {/* Hairline 3-column spec section */}
      <section className="grid gap-8 border-t border-border pt-10 md:grid-cols-3">
        {SPECS.map((s) => (
          <div key={s.index} className="space-y-2">
            <div className="font-mono text-[11px] text-amber-400">{s.index}</div>
            <h2 className="text-base font-semibold text-zinc-100">{s.title}</h2>
            <p className="text-sm leading-relaxed text-zinc-400">{s.body}</p>
          </div>
        ))}
      </section>

      {/* Compact workflow strip */}
      <section className="border-t border-border pt-10">
        <div className="mb-4 font-mono text-[11px] uppercase tracking-wider text-zinc-500">
          Pipeline
        </div>
        <div className="grid gap-px overflow-hidden rounded-lg border border-border bg-border sm:grid-cols-5">
          {PIPELINE.map(([num, label, sub]) => (
            <div key={num} className="bg-surface px-4 py-3.5">
              <div className="font-mono text-[10px] text-zinc-500">step {num}</div>
              <div className="mt-1 text-sm font-medium text-zinc-100">{label}</div>
              <div className="mt-0.5 text-xs text-zinc-500">{sub}</div>
            </div>
          ))}
        </div>
      </section>

      {/* Noon Chai UPI Support Widget */}
      <section id="support" className="rounded-xl border border-border bg-surface p-6 sm:p-8">
        <NoonChaiWidget />
      </section>
    </div>
  );
}
