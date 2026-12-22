"use client";

import { useEffect, useState } from "react";
import { Shield, Server, Terminal, Code2 } from "lucide-react";
import { api } from "@/lib/api";
import type { LanguageStatusDto, PassDescriptor } from "@/lib/types";

export default function DocsPage() {
  const [passes, setPasses] = useState<PassDescriptor[]>([]);
  const [languages, setLanguages] = useState<LanguageStatusDto[]>([]);

  useEffect(() => {
    api.passes().then(setPasses).catch(() => setPasses([]));
    api.languages().then(setLanguages).catch(() => setLanguages([]));
  }, []);

  return (
    <div className="space-y-10">
      <div>
        <h1 className="text-2xl font-bold text-slate-50">Platform Documentation</h1>
        <p className="mt-1 text-sm text-slate-400">
          Multi-language compiler matrix, verified LLVM pass catalog, sandbox security architecture, REST API, and free cloud deployment guide.
        </p>
      </div>

      {/* Multi-Language Support Matrix */}
      <section className="space-y-3">
        <div className="flex items-center gap-2 text-emerald-400">
          <Code2 className="h-5 w-5" />
          <h2 className="text-lg font-semibold text-slate-100">Supported Input Languages &amp; Compiler Adapters</h2>
        </div>
        <div className="overflow-x-auto rounded-xl border border-border bg-surface">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-border bg-elevated text-[11px] uppercase tracking-wider text-slate-400">
              <tr>
                <th className="px-4 py-3">Language</th>
                <th className="px-4 py-3">Extensions</th>
                <th className="px-4 py-3">Compiler Adapter</th>
                <th className="px-4 py-3">Support Level</th>
                <th className="px-4 py-3">Host Status</th>
                <th className="px-4 py-3">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/70">
              {languages.map((l) => (
                <tr key={l.id}>
                  <td className="px-4 py-3 font-medium text-slate-100">{l.name}</td>
                  <td className="px-4 py-3 font-mono text-sky-300">{l.extensions.join(", ")}</td>
                  <td className="px-4 py-3 font-mono text-slate-300">{l.compilerName}</td>
                  <td className="px-4 py-3">
                    <span
                      className={`rounded-full border px-2 py-0.5 font-mono text-[10px] ${
                        l.supportLevel === "Full"
                          ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
                          : l.supportLevel === "Subset"
                            ? "border-sky-500/40 bg-sky-500/10 text-sky-300"
                            : "border-amber-500/40 bg-amber-500/10 text-amber-300"
                      }`}
                    >
                      {l.supportLevel}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`font-mono text-[11px] ${
                        l.availableOnHost ? "text-emerald-300" : "text-slate-500"
                      }`}
                    >
                      {l.availableOnHost ? "Available" : "Unavailable"}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-slate-400">
                    <div>{l.description}</div>
                    {l.notes && <div className="mt-1 text-[11px] text-amber-300/90">{l.notes}</div>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Security Model */}
      <section className="rounded-xl border border-border bg-surface p-6">
        <div className="mb-3 flex items-center gap-2 text-sky-400">
          <Shield className="h-5 w-5" />
          <h2 className="text-lg font-semibold text-slate-100">Security &amp; Sandboxing Architecture</h2>
        </div>
        <div className="grid gap-4 text-xs leading-5 text-slate-300 md:grid-cols-2">
          <ul className="list-disc space-y-1.5 pl-5">
            <li>Uploads are stored strictly under server-generated UUID directories.</li>
            <li>Uploaded C/C++/Python/Rust programs are <strong>never executed</strong>—only statically compiled to LLVM IR.</li>
            <li>Python uses a pure stdlib <code className="text-sky-300">ast.parse</code> compiler (<code className="text-sky-300">tools/py_to_ll.py</code>)—zero <code className="text-sky-300">exec</code>/<code className="text-sky-300">import</code>.</li>
            <li>Every compiler &amp; engine call uses <code className="text-sky-300">ProcessStartInfo.ArgumentList</code> (never shell strings).</li>
          </ul>
          <ul className="list-disc space-y-1.5 pl-5">
            <li>Standalone Docker worker enforces <code className="text-sky-300">--network=none --read-only --cap-drop=ALL</code>.</li>
            <li>Hard limits: <code className="text-sky-300">CompilerTimeoutSeconds=30</code>, <code className="text-sky-300">TimeoutSeconds=90</code>, max 10 MB upload.</li>
            <li>Downloads serve <code className="text-sky-300">application/octet-stream</code> with <code className="text-sky-300">nosniff</code>.</li>
            <li>Expired job artifacts are automatically purged by <code className="text-sky-300">ArtifactCleanupService</code>.</li>
          </ul>
        </div>
      </section>

      {/* Pass Catalog */}
      <section className="space-y-3">
        <h2 className="text-lg font-semibold text-slate-100">LLVM Pass Catalog</h2>
        <div className="overflow-x-auto rounded-xl border border-border bg-surface">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-border bg-elevated text-[11px] uppercase tracking-wider text-slate-400">
              <tr>
                <th className="px-4 py-3">Pass</th>
                <th className="px-4 py-3">Flag</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Protection</th>
                <th className="px-4 py-3">Overhead</th>
                <th className="px-4 py-3">Description</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/70">
              {passes.map((p) => (
                <tr key={p.id}>
                  <td className="px-4 py-3 font-medium text-slate-100">{p.name}</td>
                  <td className="px-4 py-3 font-mono text-sky-300">{p.shortFlag}</td>
                  <td className="px-4 py-3">
                    <span
                      className={`rounded-full border px-2 py-0.5 font-mono text-[10px] ${
                        p.status === "Verified"
                          ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
                          : p.status === "PlatformSpecific"
                            ? "border-amber-500/40 bg-amber-500/10 text-amber-300"
                            : "border-rose-500/40 bg-rose-500/10 text-rose-300"
                      }`}
                    >
                      {p.status}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-slate-300">{p.protectionImpact}</td>
                  <td className="px-4 py-3 text-slate-400">{p.performanceOverhead}</td>
                  <td className="px-4 py-3 text-slate-400">{p.description}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* REST API */}
      <section className="rounded-xl border border-border bg-surface p-6 space-y-3">
        <div className="flex items-center gap-2 text-sky-400">
          <Server className="h-5 w-5" />
          <h2 className="text-lg font-semibold text-slate-100">REST &amp; SSE API Endpoints</h2>
        </div>
        <div className="grid gap-2 font-mono text-xs text-slate-300">
          {[
            ["GET", "/api/health", "Engine mode, available languages, limits & queue depth"],
            ["GET", "/api/languages", "Live multi-language compiler adapter availability"],
            ["GET", "/api/passes", "Shared pass catalog metadata"],
            ["GET", "/api/samples", "Built-in LLVM IR, C, C++, and Python samples"],
            ["POST", "/api/preflight", "Detect language, validate IR or check compiler availability"],
            ["POST", "/api/jobs", "Create async compile + obfuscate job (Option A or B)"],
            ["GET", "/api/jobs/{id}/events", "Server-Sent Events live status & log stream"],
            ["GET", "/api/jobs/{id}/ir?variant=before|after", "Retrieve IR text for side-by-side diff"],
            ["GET", "/api/jobs/{id}/cfg?function=NAME&variant=before|after", "Extract per-function CFG graph"],
            ["GET", "/api/jobs/{id}/artifacts/{input|generated-ir|output|report|metrics|logs}", "Download job artifacts"],
          ].map(([method, path, desc]) => (
            <div key={path} className="flex flex-wrap items-center gap-3 rounded border border-border bg-elevated px-3 py-2">
              <span className="w-12 font-bold text-emerald-400">{method}</span>
              <span className="text-sky-300">{path}</span>
              <span className="font-sans text-slate-400">— {desc}</span>
            </div>
          ))}
        </div>
      </section>

      {/* Cloud Deployment */}
      <section className="rounded-xl border border-border bg-surface p-6 space-y-3">
        <div className="flex items-center gap-2 text-sky-400">
          <Terminal className="h-5 w-5" />
          <h2 className="text-lg font-semibold text-slate-100">Docker &amp; Free Cloud Deployment</h2>
        </div>
        <pre className="code-scroll overflow-x-auto rounded-lg border border-border bg-[#0b0f17] p-4 font-mono text-xs text-slate-300">
{`# All-in-one backend image for Render Free Tier (LLVM 21 + Clang + Rust + Python + .NET API)
docker build -f docker/Dockerfile.backend-allinone -t llvm-obfuscator-backend:latest .

# Hardened isolated engine image for local Docker / VPS sandboxing
docker build -f docker/Dockerfile.engine -t llvm-obfuscator-engine:latest .

# Local full stack
docker compose up --build`}
        </pre>
      </section>
    </div>
  );
}
