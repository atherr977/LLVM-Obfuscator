import Link from "next/link";
import {
  ArrowRight,
  ShieldCheck,
  GitBranch,
  BarChart3,
  Lock,
  Cpu,
  Layers,
  Terminal,
} from "lucide-react";

const FEATURES = [
  {
    icon: ShieldCheck,
    title: "Verifier-Gated Passes",
    desc: "Every transformation runs through llvm::verifyModule with deterministic RNG seeds and structured JSON metrics.",
  },
  {
    icon: GitBranch,
    title: "Interactive CFG Explorer",
    desc: "Inspect basic blocks, loop back-edges, true/false branches, and dispatcher nodes side-by-side before and after obfuscation.",
  },
  {
    icon: BarChart3,
    title: "Quantitative Analytics",
    desc: "Real McCabe cyclomatic complexity, edge/node deltas, and LLVM opcode distribution charts—zero fake strength percentages.",
  },
  {
    icon: Lock,
    title: "Hardened Docker Sandbox",
    desc: "Untrusted .ll/.bc uploads execute in non-root, read-only, network-disabled containers with CPU, RAM, and wall-clock caps.",
  },
  {
    icon: Layers,
    title: "Ordered Pass Pipeline",
    desc: "Enable, reorder, and tune verified passes (CFF, String Encryption, MBA, InstSub, BCF, Indirect Calls, Constant Obfuscation).",
  },
  {
    icon: Cpu,
    title: "Shared Hybrid Architecture",
    desc: "One C++17 LLVM engine and shared .NET 8 core library power the CLI, Avalonia Desktop GUI, and Web Platform.",
  },
];

export default function LandingPage() {
  return (
    <div className="space-y-16">
      {/* Hero */}
      <section className="grid-bg relative overflow-hidden rounded-2xl border border-border bg-surface p-8 sm:p-12">
        <div className="grid items-center gap-10 lg:grid-cols-[1.15fr_1fr]">
          <div className="space-y-6">
            <span className="inline-flex items-center gap-2 rounded-full border border-sky-500/30 bg-sky-500/10 px-3 py-1 font-mono text-xs text-sky-300">
              <Terminal className="h-3.5 w-3.5" />
              LLVM IR · Bitcode · Stage 1 Verified Core
            </span>

            <h1 className="text-3xl font-bold tracking-tight text-slate-50 sm:text-5xl">
              Modular LLVM IR Obfuscation &amp; Analysis Platform
            </h1>

            <p className="max-w-xl text-sm leading-6 text-slate-400 sm:text-base">
              Choose <strong>Direct LLVM IR</strong> (<code className="rounded bg-elevated px-1.5 py-0.5 font-mono text-xs text-sky-300">.ll</code> /{" "}
              <code className="rounded bg-elevated px-1.5 py-0.5 font-mono text-xs text-sky-300">.bc</code>) or{" "}
              <strong>Multi-Language Source Upload</strong> (<code className="rounded bg-elevated px-1.5 py-0.5 font-mono text-xs text-emerald-300">.c</code>,{" "}
              <code className="rounded bg-elevated px-1.5 py-0.5 font-mono text-xs text-emerald-300">.cpp</code>,{" "}
              <code className="rounded bg-elevated px-1.5 py-0.5 font-mono text-xs text-emerald-300">.py</code>,{" "}
              <code className="rounded bg-elevated px-1.5 py-0.5 font-mono text-xs text-emerald-300">.rs</code>, and more).
              Automatically compile to LLVM IR, configure deterministic passes, inspect diffs &amp; CFGs, and download verified outputs.
            </p>

            <div className="flex flex-wrap gap-3">
              <Link
                href="/workspace"
                className="inline-flex items-center gap-2 rounded-lg bg-sky-500 px-5 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-sky-400"
              >
                Launch Workspace
                <ArrowRight className="h-4 w-4" />
              </Link>
              <Link
                href="/docs"
                className="inline-flex items-center gap-2 rounded-lg border border-border bg-elevated px-5 py-2.5 text-sm font-medium text-slate-200 transition hover:border-slate-600 hover:text-white"
              >
                Architecture &amp; Docs
              </Link>
            </div>
          </div>

          {/* Mini IR Preview Card */}
          <div className="overflow-hidden rounded-xl border border-border bg-[#0b0f17] shadow-2xl shadow-black/40">
            <div className="flex items-center justify-between border-b border-border bg-elevated px-4 py-2 text-[11px] font-mono text-slate-400">
              <span>license_check.ll → obfuscated.ll</span>
              <span className="text-emerald-400">verifyModule: PASS</span>
            </div>
            <div className="grid divide-y divide-border font-mono text-[11px] leading-5 sm:grid-cols-2 sm:divide-x sm:divide-y-0">
              <pre className="overflow-x-auto p-4 text-slate-400">
{`define i32 @add_k(i32 %a, i32 %b) {
entry:
  %r = add i32 %a, %b
  ret i32 %r
}`}
              </pre>
              <pre className="overflow-x-auto bg-emerald-500/[0.03] p-4 text-slate-300">
{`define i32 @add_k(i32 %a, i32 %b) {
entry:
  %x = xor i32 %a, %b
  %y = and i32 %a, %b
  %s = shl i32 %y, 1
  %r = add i32 %x, %s ; MBA
  ret i32 %r
}`}
              </pre>
            </div>
            <div className="flex flex-wrap justify-between gap-2 border-t border-border bg-surface px-4 py-2 font-mono text-[10px] text-slate-400">
              <span>Seed: 12345</span>
              <span>Pass: --mba --mba-level=2</span>
              <span className="text-sky-300">Instr: 2 → 5 (+150%)</span>
            </div>
          </div>
        </div>
      </section>

      {/* Feature Grid */}
      <section className="space-y-6">
        <div>
          <h2 className="text-xl font-semibold text-slate-100">Built for Compiler Research &amp; Security Engineering</h2>
          <p className="mt-1 text-sm text-slate-400">
            Designed around verifiable transformations, reproducible experiments, and strict upload isolation.
          </p>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map(({ icon: Icon, title, desc }) => (
            <div
              key={title}
              className="rounded-xl border border-border bg-surface p-5 transition hover:border-slate-700"
            >
              <span className="mb-3 inline-flex h-9 w-9 items-center justify-center rounded-lg border border-sky-500/30 bg-sky-500/10 text-sky-400">
                <Icon className="h-4 w-4" />
              </span>
              <h3 className="text-sm font-semibold text-slate-100">{title}</h3>
              <p className="mt-1.5 text-xs leading-5 text-slate-400">{desc}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Pipeline Workflow Strip */}
      <section className="rounded-xl border border-border bg-surface p-6">
        <p className="mb-4 font-mono text-xs uppercase tracking-wider text-slate-400">Standard Execution Workflow</p>
        <div className="grid gap-3 sm:grid-cols-5">
          {[
            ["01", "Upload IR", ".ll or .bc file / built-in sample"],
            ["02", "Preflight", "Validate syntax, magic bytes & metrics"],
            ["03", "Configure", "Presets, ordered passes & RNG seed"],
            ["04", "Execute", "Async queue with live SSE log stream"],
            ["05", "Inspect", "Diff, CFG, charts & artifact downloads"],
          ].map(([num, label, sub]) => (
            <div key={num} className="rounded-lg border border-border bg-elevated p-3.5">
              <div className="font-mono text-[11px] font-bold text-sky-400">{num}</div>
              <div className="mt-1 text-sm font-semibold text-slate-100">{label}</div>
              <div className="mt-0.5 text-[11px] text-slate-400">{sub}</div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
