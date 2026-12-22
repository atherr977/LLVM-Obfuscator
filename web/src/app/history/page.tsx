"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Trash2, ExternalLink, RefreshCw, Search } from "lucide-react";
import { api, formatBytes } from "@/lib/api";
import type { JobListItem } from "@/lib/types";

export default function HistoryPage() {
  const [jobs, setJobs] = useState<JobListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      setJobs(await api.jobs());
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load history.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const handleDelete = async (id: string) => {
    try {
      await api.deleteJob(id);
      setJobs((prev) => prev.filter((j) => j.id !== id));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Delete failed.");
    }
  };

  const filtered = jobs.filter(
    (j) =>
      j.originalFileName.toLowerCase().includes(query.toLowerCase()) ||
      j.preset.toLowerCase().includes(query.toLowerCase()) ||
      j.id.toLowerCase().includes(query.toLowerCase())
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-50">Processing History</h1>
          <p className="mt-1 text-sm text-slate-400">
            Recent obfuscation &amp; analysis jobs with reproducible seeds, engine mode, and saved artifacts.
          </p>
        </div>

        <button
          onClick={() => void load()}
          className="inline-flex items-center gap-2 rounded-lg border border-border bg-elevated px-3.5 py-2 text-xs font-medium text-slate-200 hover:border-slate-600"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          Refresh
        </button>
      </div>

      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-500" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Filter by filename, preset, or job ID..."
          className="w-full rounded-lg border border-border bg-surface py-2 pl-9 pr-4 text-sm text-slate-200 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
        />
      </div>

      {error && (
        <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-300">{error}</div>
      )}

      <div className="overflow-x-auto rounded-xl border border-border bg-surface">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-border bg-elevated text-[11px] uppercase tracking-wider text-slate-400">
            <tr>
              <th className="px-4 py-3">File</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">Engine</th>
              <th className="px-4 py-3">Preset / Passes</th>
              <th className="px-4 py-3">Seed</th>
              <th className="px-4 py-3">Size</th>
              <th className="px-4 py-3">Created</th>
              <th className="px-4 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border/70">
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-4 py-12 text-center text-slate-500">
                  {loading ? "Loading jobs..." : "No jobs yet. Run a file in the Workspace to create one."}
                </td>
              </tr>
            ) : (
              filtered.map((job) => (
                <tr key={job.id} className="hover:bg-elevated/50">
                  <td className="px-4 py-3">
                    <Link href={`/jobs/${job.id}`} className="font-mono font-semibold text-sky-300 hover:underline">
                      {job.originalFileName}
                    </Link>
                    <div className="font-mono text-[10px] text-slate-500">{job.id.slice(0, 12)}</div>
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`rounded-full border px-2 py-0.5 font-mono text-[10px] ${
                        job.status === "Completed"
                          ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
                          : job.status === "Failed" || job.status === "TimedOut"
                            ? "border-rose-500/40 bg-rose-500/10 text-rose-300"
                            : "border-sky-500/40 bg-sky-500/10 text-sky-300"
                      }`}
                    >
                      {job.status}
                    </span>
                  </td>
                  <td className="px-4 py-3 font-mono text-slate-300">{job.engineMode}</td>
                  <td className="px-4 py-3 text-slate-300">
                    {job.preset} <span className="text-slate-500">({job.passCount})</span>
                  </td>
                  <td className="px-4 py-3 font-mono text-slate-400">{job.seed || "auto"}</td>
                  <td className="px-4 py-3 font-mono text-slate-400">{formatBytes(job.inputSizeBytes)}</td>
                  <td className="px-4 py-3 text-slate-400">{new Date(job.createdAt).toLocaleString()}</td>
                  <td className="px-4 py-3 text-right">
                    <div className="inline-flex items-center gap-1.5">
                      <Link
                        href={`/jobs/${job.id}`}
                        className="rounded border border-border bg-elevated p-1.5 text-slate-300 hover:text-sky-300"
                        title="Open Results"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                      </Link>
                      <button
                        onClick={() => void handleDelete(job.id)}
                        className="rounded border border-border bg-elevated p-1.5 text-slate-400 hover:border-rose-500/50 hover:text-rose-300"
                        title="Delete Job"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
