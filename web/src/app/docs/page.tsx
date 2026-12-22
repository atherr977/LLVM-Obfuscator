"use client";

import { useEffect, useState } from "react";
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
    <div className="space-y-12">
      <div className="border-b border-border pb-5">
        <h1 className="text-2xl font-semibold tracking-tight text-zinc-100">Documentation</h1>
        <p className="mt-1 text-sm text-zinc-400">
          Language adapters, LLVM 21 pass catalog, sandboxing rules, API endpoints, and Docker build commands.
        </p>
      </div>

      {/* Multi-Language Support Matrix */}
      <section className="space-y-3">
        <h2 className="text-base font-semibold text-zinc-100">Supported languages &amp; compilers</h2>
        <div className="overflow-x-auto rounded-lg border border-border bg-surface">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-border bg-elevated font-mono text-[10px] uppercase tracking-wider text-zinc-500">
              <tr>
                <th className="px-4 py-3">Language</th>
                <th className="px-4 py-3">Extensions</th>
                <th className="px-4 py-3">Adapter</th>
                <th className="px-4 py-3">Support</th>
                <th className="px-4 py-3">Host</th>
                <th className="px-4 py-3">Notes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/70">
              {languages.map((l) => (
                <tr key={l.id}>
                  <td className="px-4 py-3 font-medium text-zinc-100">{l.name}</td>
                  <td className="px-4 py-3 font-mono text-amber-400">{l.extensions.join(", ")}</td>
                  <td className="px-4 py-3 font-mono text-zinc-300">{l.compilerName}</td>
                  <td className="px-4 py-3 font-mono text-[11px] text-zinc-300">{l.supportLevel}</td>
                  <td className="px-4 py-3 font-mono text-[11px]">
                    <span className={l.availableOnHost ? "text-emerald-400" : "text-zinc-500"}>
                      {l.availableOnHost ? "available" : "unavailable"}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-zinc-400">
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
      <section className="rounded-lg border border-border bg-surface p-6">
        <h2 className="mb-3 text-base font-semibold text-zinc-100">Security &amp; sandboxing</h2>
        <div className="grid gap-4 text-xs leading-6 text-zinc-300 md:grid-cols-2">
          <ul className="list-disc space-y-1 pl-5 marker:text-zinc-600">
            <li>Uploads live strictly inside server-generated UUID directories.</li>
            <li>Uploaded C/C++/Python/Rust files are <strong>never executed</strong> — only statically lowered to LLVM IR.</li>
            <li>Python uses a pure stdlib <code className="text-amber-400">ast.parse</code> compiler (<code className="text-amber-400">tools/py_to_ll.py</code>).</li>
            <li>Every compiler &amp; engine call uses <code className="text-amber-400">ArgumentList</code> (no shell strings).</li>
          </ul>
          <ul className="list-disc space-y-1 pl-5 marker:text-zinc-600">
            <li>Standalone Docker worker enforces <code className="text-amber-400">--network=none --read-only --cap-drop=ALL</code>.</li>
            <li>Hard wall-clock timeouts and per-upload size limits apply to every job.</li>
            <li>Downloads return <code className="text-amber-400">application/octet-stream</code> with <code className="text-amber-400">nosniff</code>.</li>
            <li>Expired artifacts are automatically purged by <code className="text-amber-400">ArtifactCleanupService</code>.</li>
          </ul>
        </div>
      </section>

      {/* Pass Catalog */}
      <section className="space-y-3">
        <h2 className="text-base font-semibold text-zinc-100">LLVM pass catalog</h2>
        <div className="overflow-x-auto rounded-lg border border-border bg-surface">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-border bg-elevated font-mono text-[10px] uppercase tracking-wider text-zinc-500">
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
                  <td className="px-4 py-3 font-medium text-zinc-100">{p.name}</td>
                  <td className="px-4 py-3 font-mono text-amber-400">{p.shortFlag}</td>
                  <td className="px-4 py-3 font-mono text-[11px]">
                    <span
                      className={
                        p.status === "Verified"
                          ? "text-emerald-400"
                          : p.status === "PlatformSpecific"
                            ? "text-amber-400"
                            : "text-rose-400"
                      }
                    >
                      {p.status}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-zinc-300">{p.protectionImpact}</td>
                  <td className="px-4 py-3 text-zinc-400">{p.performanceOverhead}</td>
                  <td className="px-4 py-3 text-zinc-400">{p.description}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* REST API */}
      <section className="space-y-3">
        <h2 className="text-base font-semibold text-zinc-100">REST &amp; SSE API</h2>
        <div className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-surface font-mono text-xs">
          {[
            ["GET", "/api/health", "Engine mode, available languages, limits & queue depth"],
            ["GET", "/api/languages", "Live multi-language compiler adapter availability"],
            ["GET", "/api/passes", "Shared pass catalog metadata"],
            ["GET", "/api/samples", "Built-in LLVM IR, C, C++, and Python samples"],
            ["POST", "/api/preflight", "Detect language, validate IR or check compiler availability"],
            ["POST", "/api/jobs", "Create async compile + obfuscate job"],
            ["GET", "/api/jobs/{id}/events", "Server-Sent Events live status & log stream"],
            ["GET", "/api/jobs/{id}/ir?variant=before|after", "Retrieve IR text for side-by-side diff"],
            ["GET", "/api/jobs/{id}/cfg?function=NAME&variant=before|after", "Extract per-function CFG graph"],
            ["GET", "/api/jobs/{id}/artifacts/{kind}", "Download input, generated-ir, output, report, metrics, or logs"],
          ].map(([method, path, desc]) => (
            <div key={path} className="flex flex-wrap items-baseline gap-3 px-4 py-2.5">
              <span className="w-11 shrink-0 font-semibold text-emerald-400">{method}</span>
              <span className="text-zinc-200">{path}</span>
              <span className="font-sans text-zinc-500">— {desc}</span>
            </div>
          ))}
        </div>
      </section>

      {/* Docker commands */}
      <section className="space-y-3">
        <h2 className="text-base font-semibold text-zinc-100">Docker builds</h2>
        <pre className="code-scroll overflow-x-auto rounded-lg border border-border bg-surface p-4 font-mono text-xs leading-6 text-zinc-300">
{`# All-in-one backend image (LLVM 21 + Clang + Python 3 + ASP.NET Core 8 API)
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
