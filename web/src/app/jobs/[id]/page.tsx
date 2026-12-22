"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import {
  ArrowLeft,
  Download,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Loader2,
  Terminal,
  GitBranch,
  BarChart3,
  FileDiff,
  LayoutDashboard,
} from "lucide-react";
import { api, formatBytes } from "@/lib/api";
import type { CfgGraph, ObfuscationJob } from "@/lib/types";
import { LlvmIrDiff } from "@/components/LlvmIrDiff";
import { CfgViewer } from "@/components/CfgViewer";
import { MetricsCharts } from "@/components/MetricsCharts";

type Tab = "overview" | "diff" | "cfg" | "analytics" | "logs";

export default function JobDetailPage() {
  const params = useParams<{ id: string }>();
  const jobId = params.id;

  const [job, setJob] = useState<ObfuscationJob | null>(null);
  const [tab, setTab] = useState<Tab>("overview");
  const [error, setError] = useState<string | null>(null);

  const [irBefore, setIrBefore] = useState("");
  const [irAfter, setIrAfter] = useState("");
  const [irBinary, setIrBinary] = useState(false);

  const [cfgFn, setCfgFn] = useState("");
  const [cfgVariant, setCfgVariant] = useState<"before" | "after">("before");
  const [cfgGraph, setCfgGraph] = useState<CfgGraph | null>(null);

  // Load job & subscribe to SSE while running
  useEffect(() => {
    let es: EventSource | null = null;
    let active = true;

    const load = async () => {
      try {
        const data = await api.job(jobId);
        if (!active) return;
        setJob(data);
        if (!cfgFn && data.preflight?.functions?.[0]?.name) {
          setCfgFn(data.preflight.functions[0].name);
        }

        const terminal = ["Completed", "Failed", "TimedOut", "Cancelled"].includes(data.status);
        if (!terminal) {
          es = new EventSource(`/api/jobs/${jobId}/events`);
          es.onmessage = (ev) => {
            try {
              const evt = JSON.parse(ev.data);
              if (["Completed", "Failed", "TimedOut", "Cancelled"].includes(evt.status)) {
                es?.close();
                void api.job(jobId).then((updated) => active && setJob(updated));
              } else {
                setJob((prev) =>
                  prev
                    ? {
                        ...prev,
                        status: evt.status,
                        progress: evt.progress,
                        stageMessage: evt.stageMessage,
                        logs: evt.logLine ? [...prev.logs, evt.logLine] : prev.logs,
                      }
                    : prev
                );
              }
            } catch {
              // ignore malformed event
            }
          };
        }
      } catch (e) {
        if (active) setError(e instanceof Error ? e.message : "Failed to load job.");
      }
    };

    void load();
    return () => {
      active = false;
      es?.close();
    };
  }, [jobId]);

  // Lazy-load IR diff
  useEffect(() => {
    if (tab !== "diff" || !job || job.status !== "Completed") return;
    Promise.all([api.ir(jobId, "before"), api.ir(jobId, "after")])
      .then(([b, a]) => {
        setIrBefore(b.content);
        setIrAfter(a.content);
        setIrBinary(b.isBinary || a.isBinary);
      })
      .catch(() => {});
  }, [tab, job, jobId]);

  // Lazy-load CFG
  useEffect(() => {
    if (tab !== "cfg" || !job || !cfgFn) return;
    api
      .cfg(jobId, cfgFn, cfgVariant)
      .then(setCfgGraph)
      .catch(() => setCfgGraph(null));
  }, [tab, job, jobId, cfgFn, cfgVariant]);

  if (error) {
    return (
      <div className="space-y-4">
        <Link href="/workspace" className="inline-flex items-center gap-1.5 text-xs text-sky-400 hover:underline">
          <ArrowLeft className="h-3.5 w-3.5" /> Back to Workspace
        </Link>
        <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-4 text-sm text-rose-200">{error}</div>
      </div>
    );
  }

  if (!job) {
    return (
      <div className="flex items-center justify-center gap-2 py-24 text-sm text-slate-400">
        <Loader2 className="h-4 w-4 animate-spin text-sky-400" /> Loading job…
      </div>
    );
  }

  const m = job.metrics;
  const pct = (before: number, after: number) =>
    before <= 0 ? (after > 0 ? `+${after}` : "0.0%") : `${(((after - before) * 100) / before).toFixed(1)}%`;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <Link href="/history" className="mb-2 inline-flex items-center gap-1.5 text-xs text-slate-400 hover:text-sky-300">
            <ArrowLeft className="h-3.5 w-3.5" /> Processing History
          </Link>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="font-mono text-xl font-bold text-slate-50 sm:text-2xl">{job.originalFileName}</h1>
            <span
              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-mono text-[11px] ${
                job.status === "Completed"
                  ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
                  : job.status === "Failed" || job.status === "TimedOut"
                    ? "border-rose-500/40 bg-rose-500/10 text-rose-300"
                    : "border-sky-500/40 bg-sky-500/10 text-sky-300"
              }`}
            >
              {job.status === "Completed" ? (
                <CheckCircle2 className="h-3 w-3" />
              ) : job.status === "Failed" || job.status === "TimedOut" ? (
                <XCircle className="h-3 w-3" />
              ) : (
                <Loader2 className="h-3 w-3 animate-spin" />
              )}
              {job.status}
            </span>
          </div>
          <p className="mt-1 font-mono text-xs text-slate-500">
            Job {job.id.slice(0, 12)} · {formatBytes(job.inputSizeBytes)} · Input: {job.inputKind} ({job.detectedLanguage}) · Compiler:{" "}
            {job.compilerUsed || "Direct IR"} · Preset: {job.options.preset} · Seed:{" "}
            {m?.seed ?? (job.options.seed || "auto")} · Engine: {job.engineMode}
          </p>
        </div>

        {job.status === "Completed" && (
          <div className="flex flex-wrap gap-2">
            {job.hasGeneratedIrArtifact && (
              <a
                href={api.artifactUrl(job.id, "generated-ir")}
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3.5 py-2 text-xs font-medium text-emerald-300 hover:bg-emerald-500/20"
              >
                <Download className="h-3.5 w-3.5" /> Generated IR (.ll)
              </a>
            )}
            {job.hasOutputArtifact && (
              <a
                href={api.artifactUrl(job.id, "output")}
                className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400"
              >
                <Download className="h-3.5 w-3.5" /> Output ({job.options.outputFormat})
              </a>
            )}
            {job.hasReportArtifact && (
              <a
                href={api.artifactUrl(job.id, "report")}
                className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-elevated px-3.5 py-2 text-xs font-medium text-slate-200 hover:border-slate-600"
              >
                <Download className="h-3.5 w-3.5" /> Report (.txt)
              </a>
            )}
            {job.hasMetricsArtifact && (
              <a
                href={api.artifactUrl(job.id, "metrics")}
                className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-elevated px-3.5 py-2 text-xs font-medium text-slate-200 hover:border-slate-600"
              >
                <Download className="h-3.5 w-3.5" /> Metrics (.json)
              </a>
            )}
            <a
              href={api.artifactUrl(job.id, "logs")}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-elevated px-3.5 py-2 text-xs font-medium text-slate-200 hover:border-slate-600"
            >
              <Download className="h-3.5 w-3.5" /> Logs (.txt)
            </a>
          </div>
        )}
      </div>

      {/* Error Detail Banner */}
      {job.status === "Failed" && job.errorMessage && (
        <div className="flex items-start gap-2.5 rounded-lg border border-rose-500/40 bg-rose-500/10 p-3.5 text-xs text-rose-200">
          <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
          <div className="whitespace-pre-wrap font-mono">{job.errorMessage}</div>
        </div>
      )}

      {/* Honest Compiler Info Banner (for Option B source jobs) */}
      {job.inputKind === "source" && job.compilerStatus === "succeeded" && (
        <div className="flex items-start gap-2.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-3.5 text-xs text-emerald-200">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
          <div>
            <strong>Source Compiled Successfully:</strong> <code className="text-emerald-100">{job.originalFileName}</code>{" "}
            ({job.detectedLanguage}) → LLVM IR via <code className="text-emerald-100">{job.compilerUsed}</code> in{" "}
            <span className="font-mono">{job.compilationElapsedMs.toFixed(1)} ms</span>.
            {job.compilerDiagnostics && (
              <pre className="mt-1.5 whitespace-pre-wrap font-mono text-[11px] text-amber-200">{job.compilerDiagnostics}</pre>
            )}
          </div>
        </div>
      )}

      {/* Honest Analyzer-Only Banner */}
      {job.engineMode === "analyzer-only" && (
        <div className="flex items-start gap-2.5 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3.5 text-xs text-amber-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
          <div>
            <strong>Analyzer-Only Mode:</strong> The native C++ <code className="text-amber-100">llvm-obfuscator</code>{" "}
            binary is not built on this host yet, so the output IR was kept unmodified (no fake obfuscation metrics are
            reported). All real static analysis, IR validation, CFG visualization, opcode histograms, and artifact
            downloads are active. Build <code className="text-amber-100">docker/Dockerfile.engine</code> to run live C++
            passes inside a hardened sandbox.
          </div>
        </div>
      )}

      {/* Progress bar while active */}
      {!["Completed", "Failed", "TimedOut", "Cancelled"].includes(job.status) && (
        <div className="space-y-2 rounded-xl border border-border bg-surface p-5">
          <div className="flex justify-between text-xs">
            <span className="text-slate-200">{job.stageMessage}</span>
            <span className="font-mono text-sky-300">{job.progress}%</span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-elevated">
            <div className="h-full bg-sky-500 transition-all" style={{ width: `${job.progress}%` }} />
          </div>
        </div>
      )}

      {/* Tabs */}
      <div className="flex flex-wrap gap-1 border-b border-border pb-2">
        {(
          [
            ["overview", "Overview", LayoutDashboard],
            ["diff", "IR Diff", FileDiff],
            ["cfg", "CFG Graph", GitBranch],
            ["analytics", "Analytics", BarChart3],
            ["logs", "Logs", Terminal],
          ] as const
        ).map(([id, label, Icon]) => (
          <button
            key={id}
            onClick={() => setTab(id)}
            className={`inline-flex items-center gap-1.5 rounded-md px-3.5 py-2 text-xs font-medium transition ${
              tab === id
                ? "border border-border bg-elevated text-sky-300"
                : "border border-transparent text-slate-400 hover:bg-surface hover:text-slate-200"
            }`}
          >
            <Icon className="h-3.5 w-3.5" />
            {label}
          </button>
        ))}
      </div>

      {/* Tab Content */}
      {tab === "overview" && m && (
        <div className="space-y-6">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {[
              ["IR Verification", m.verificationPassed ? "PASSED" : "FAILED", m.verificationPassed ? "text-emerald-400" : "text-rose-400"],
              ["Basic Blocks", `${m.before.basicBlocks} → ${m.after.basicBlocks}`, "text-sky-300", pct(m.before.basicBlocks, m.after.basicBlocks)],
              ["Instructions", `${m.before.instructions} → ${m.after.instructions}`, "text-sky-300", pct(m.before.instructions, m.after.instructions)],
              ["Cyclomatic CC", `${m.before.cyclomaticComplexity} → ${m.after.cyclomaticComplexity}`, "text-violet-300", pct(m.before.cyclomaticComplexity, m.after.cyclomaticComplexity)],
            ].map(([label, val, color, sub]) => (
              <div key={String(label)} className="rounded-xl border border-border bg-surface p-4">
                <div className="text-[11px] uppercase tracking-wider text-slate-500">{label}</div>
                <div className={`mt-1 font-mono text-2xl font-bold ${color}`}>{val}</div>
                {sub && <div className="mt-1 font-mono text-[11px] text-slate-400">Delta: {sub}</div>}
              </div>
            ))}
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            <div className="rounded-xl border border-border bg-surface p-5">
              <h3 className="mb-3 text-sm font-semibold text-slate-100">Applied Transformation Counts</h3>
              <dl className="grid grid-cols-2 gap-2 font-mono text-xs">
                {[
                  ["String Encryptions", m.transformations.stringEncryptions],
                  ["Opaque Predicates", m.transformations.controlFlowObfuscations],
                  ["Bogus Instructions", m.transformations.bogusInstructions],
                  ["Fake Loops", m.transformations.fakeLoops],
                  ["Inst Substitutions", m.transformations.instructionSubstitutions],
                  ["MBA Rewrites", m.transformations.mbaTransformations],
                  ["Flattened Functions", m.transformations.flattenedFunctions],
                  ["Indirect Calls", m.transformations.indirectCalls],
                  ["Constants Masked", m.transformations.obfuscatedConstants],
                  ["Anti-Debug Checks", m.transformations.antiDebugChecks],
                ].map(([k, v]) => (
                  <div key={String(k)} className="flex justify-between rounded border border-border bg-elevated px-3 py-2">
                    <dt className="text-slate-400">{k}</dt>
                    <dd className="font-semibold text-slate-100">{v}</dd>
                  </div>
                ))}
              </dl>
            </div>

            <div className="rounded-xl border border-border bg-surface p-5 space-y-3">
              <h3 className="text-sm font-semibold text-slate-100">Pipeline Notes &amp; Skipped Passes</h3>
              <div className="font-mono text-xs text-slate-400">
                Enabled: <span className="text-sky-300">{job.options.enabledPasses.join(" → ")}</span>
              </div>
              {m.skippedPasses.length > 0 && (
                <div className="code-scroll max-h-40 space-y-1 overflow-auto rounded-lg border border-border bg-[#0b0f17] p-3 font-mono text-[11px] text-amber-300">
                  {m.skippedPasses.map((s, i) => (
                    <div key={i}>• {s}</div>
                  ))}
                </div>
              )}
              <div className="text-[11px] text-slate-500">SHA-256: <code className="text-slate-400">{job.inputSha256}</code></div>
            </div>
          </div>
        </div>
      )}

      {tab === "diff" && <LlvmIrDiff before={irBefore} after={irAfter} isBinary={irBinary} />}

      {tab === "cfg" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <select
              value={cfgFn}
              onChange={(e) => setCfgFn(e.target.value)}
              className="rounded-lg border border-border bg-surface px-3 py-1.5 font-mono text-xs text-slate-200 focus:border-sky-500 focus:outline-none"
            >
              {(job.preflight?.functions ?? []).map((f) => (
                <option key={f.name} value={f.name}>
                  @{f.name} ({f.basicBlocks} BB, CC={f.cyclomaticComplexity})
                </option>
              ))}
            </select>

            <div className="flex rounded-lg border border-border bg-surface p-0.5 text-xs">
              {(["before", "after"] as const).map((v) => (
                <button
                  key={v}
                  onClick={() => setCfgVariant(v)}
                  className={`rounded-md px-3 py-1 capitalize ${
                    cfgVariant === v ? "bg-elevated text-sky-300" : "text-slate-400 hover:text-slate-200"
                  }`}
                >
                  {v}
                </button>
              ))}
            </div>
          </div>

          {cfgGraph ? (
            <CfgViewer graph={cfgGraph} />
          ) : (
            <div className="rounded-lg border border-border bg-surface p-8 text-center text-xs text-slate-400">
              Select a text LLVM IR (.ll) function to visualize its control flow graph.
            </div>
          )}
        </div>
      )}

      {tab === "analytics" && m && <MetricsCharts before={m.before} after={m.after} />}

      {tab === "logs" && (
        <div className="code-scroll max-h-[500px] overflow-auto rounded-xl border border-border bg-[#0b0f17] p-4 font-mono text-xs leading-6 text-slate-300">
          {job.logs.length === 0 ? (
            <div className="text-slate-500">No log lines recorded.</div>
          ) : (
            job.logs.map((line, i) => <div key={i}>{line}</div>)
          )}
        </div>
      )}
    </div>
  );
}
