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
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-border pb-5">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-zinc-100">History</h1>
          <p className="mt-1 text-sm text-zinc-400">
            Recent runs with reproducible seeds, engine mode, and saved artifacts.
          </p>
        </div>

        <button
          onClick={() => void load()}
          className="inline-flex items-center gap-2 rounded-md border border-border bg-surface px-3 py-1.5 text-xs font-medium text-zinc-300 hover:border-zinc-500 hover:text-zinc-100"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          Refresh
        </button>
      </div>

      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-zinc-500" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Filter by filename, preset, or job ID…"
          className="w-full rounded-md border border-border bg-surface py-2 pl-9 pr-4 text-sm text-zinc-200 placeholder:text-zinc-500 focus:border-amber-500 focus:outline-none"
        />
      </div>

      {error && (
        <div className="rounded-md border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-300">{error}</div>
      )}

      <div className="overflow-x-auto rounded-lg border border-border bg-surface">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-border bg-elevated font-mono text-[10px] uppercase tracking-wider text-zinc-500">
            <tr>
              <th className="px-4 py-3">File</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">Engine</th>
              <th className="px-4 py-3">Preset</th>
              <th className="px-4 py-3">Seed</th>
              <th className="px-4 py-3">Size</th>
              <th className="px-4 py-3">Created</th>
              <th className="px-4 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border/70">
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-4 py-12 text-center text-zinc-500">
                  {loading ? "Loading jobs…" : "No jobs yet. Upload a file in Workspace to start."}
                </td>
              </tr>
            ) : (
              filtered.map((job) => (
                <tr key={job.id} className="hover:bg-elevated/60">
                  <td className="px-4 py-3">
                    <Link href={`/jobs/${job.id}`} className="font-mono font-medium text-amber-400 hover:underline">
                      {job.originalFileName}
                    </Link>
                    <div className="font-mono text-[10px] text-zinc-500">{job.id.slice(0, 12)}</div>
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`inline-flex items-center gap-1.5 font-mono text-[11px] ${
                        job.status === "Completed"
                          ? "text-emerald-400"
                          : job.status === "Failed" || job.status === "TimedOut"
                            ? "text-rose-400"
                            : "text-amber-400"
                      }`}
                    >
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          job.status === "Completed"
                            ? "bg-emerald-400"
                            : job.status === "Failed" || job.status === "TimedOut"
                              ? "bg-rose-400"
                              : "bg-amber-400"
                        }`}
                      />
                      {job.status}
                    </span>
                  </td>
                  <td className="px-4 py-3 font-mono text-zinc-400">{job.engineMode}</td>
                  <td className="px-4 py-3 text-zinc-300">
                    {job.preset} <span className="text-zinc-500">({job.passCount})</span>
                  </td>
                  <td className="px-4 py-3 font-mono text-zinc-400">{job.seed || "auto"}</td>
                  <td className="px-4 py-3 font-mono text-zinc-400">{formatBytes(job.inputSizeBytes)}</td>
                  <td className="px-4 py-3 text-zinc-400">{new Date(job.createdAt).toLocaleString()}</td>
                  <td className="px-4 py-3 text-right">
                    <div className="inline-flex items-center gap-1.5">
                      <Link
                        href={`/jobs/${job.id}`}
                        className="rounded border border-border bg-elevated p-1.5 text-zinc-300 hover:border-zinc-500 hover:text-zinc-100"
                        title="Open Results"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                      </Link>
                      <button
                        onClick={() => void handleDelete(job.id)}
                        className="rounded border border-border bg-elevated p-1.5 text-zinc-400 hover:border-rose-500/50 hover:text-rose-300"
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
