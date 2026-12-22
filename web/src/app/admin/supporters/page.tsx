"use client";

import { useState } from "react";
import { Check, Lock, Trash2, X } from "lucide-react";
import { api } from "@/lib/api";
import type { AdminSupporter } from "@/lib/types";

export default function AdminSupportersPage() {
  const [adminKey, setAdminKey] = useState("");
  const [items, setItems] = useState<AdminSupporter[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const data = await api.adminSupporters(adminKey);
      setItems(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load supporter submissions.");
      setItems(null);
    } finally {
      setLoading(false);
    }
  };

  const act = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Action failed.");
    }
  };

  return (
    <div className="space-y-6">
      <div className="border-b border-border pb-5">
        <h1 className="text-2xl font-semibold tracking-tight text-zinc-100">Supporter verification</h1>
        <p className="mt-1 text-sm text-zinc-400">
          Enter your <code className="text-amber-400">SUPPORTERS_ADMIN_KEY</code> (from Render env vars) to manually verify UPI payments against your bank/UPI app.
        </p>
      </div>

      <form onSubmit={(e) => void load(e)} className="flex flex-wrap gap-2">
        <div className="relative min-w-[260px] flex-1">
          <Lock className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-zinc-500" />
          <input
            type="password"
            required
            value={adminKey}
            onChange={(e) => setAdminKey(e.target.value)}
            placeholder="SUPPORTERS_ADMIN_KEY"
            className="w-full rounded-md border border-border bg-surface py-2 pl-9 pr-3 font-mono text-xs text-zinc-100 focus:border-amber-400 focus:outline-none"
          />
        </div>
        <button
          type="submit"
          disabled={loading}
          className="rounded-md bg-zinc-100 px-4 py-2 text-xs font-semibold text-zinc-950 transition hover:bg-amber-400 disabled:opacity-50"
        >
          {loading ? "Loading…" : "Load submissions"}
        </button>
      </form>

      {error && (
        <div className="rounded-md border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
          {error}
        </div>
      )}

      {items && (
        <div className="overflow-x-auto rounded-lg border border-border bg-surface">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-border bg-elevated font-mono text-[10px] uppercase tracking-wider text-zinc-500">
              <tr>
                <th className="px-4 py-3">Name</th>
                <th className="px-4 py-3">Amount</th>
                <th className="px-4 py-3">UTR / Ref</th>
                <th className="px-4 py-3">Note</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Submitted</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/70">
              {items.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-zinc-500">
                    No submissions yet.
                  </td>
                </tr>
              ) : (
                items.map((s) => (
                  <tr key={s.id}>
                    <td className="px-4 py-3 font-medium text-zinc-100">{s.name}</td>
                    <td className="px-4 py-3 font-mono text-amber-400">₹{s.amount}</td>
                    <td className="px-4 py-3 font-mono text-zinc-300">{s.utr || "—"}</td>
                    <td className="max-w-[220px] truncate px-4 py-3 text-zinc-400">{s.note || "—"}</td>
                    <td className="px-4 py-3 font-mono text-[11px]">
                      <span
                        className={
                          s.status === "verified"
                            ? "text-emerald-400"
                            : s.status === "rejected"
                              ? "text-rose-400"
                              : "text-amber-400"
                        }
                      >
                        {s.status}
                      </span>
                    </td>
                    <td className="px-4 py-3 font-mono text-[11px] text-zinc-500">
                      {new Date(s.createdAt).toLocaleString()}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        {s.status !== "verified" && (
                          <button
                            type="button"
                            onClick={() => void act(() => api.adminVerifySupporter(s.id, adminKey))}
                            className="inline-flex items-center gap-1 rounded border border-emerald-500/40 bg-emerald-500/10 px-2 py-1 text-[11px] font-medium text-emerald-300 hover:bg-emerald-500/20"
                          >
                            <Check className="h-3 w-3" /> Verify
                          </button>
                        )}
                        {s.status === "pending" && (
                          <button
                            type="button"
                            onClick={() => void act(() => api.adminRejectSupporter(s.id, adminKey))}
                            className="inline-flex items-center gap-1 rounded border border-border bg-elevated px-2 py-1 text-[11px] text-zinc-300 hover:border-amber-400/50"
                          >
                            <X className="h-3 w-3" /> Reject
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void act(() => api.adminDeleteSupporter(s.id, adminKey))}
                          className="rounded border border-border bg-elevated p-1 text-zinc-400 hover:border-rose-500/50 hover:text-rose-300"
                          title="Delete"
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
      )}
    </div>
  );
}
