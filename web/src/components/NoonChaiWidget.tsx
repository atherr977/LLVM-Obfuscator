"use client";

import { useEffect, useMemo, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { Check, Copy, ExternalLink, Heart, Loader2, X } from "lucide-react";
import { api } from "@/lib/api";
import type { PublicSupporter } from "@/lib/types";

export const UPI_CONFIG = {
  upiId: "atherr977-1@okicici",
  payeeName: "Athar Ashraf",
  currency: "INR",
};

const TIERS = [
  { amount: 1, title: "Token of Love", badge: null },
  { amount: 35, title: "One Cup of Noon Chai", badge: "Most Popular" },
  { amount: 50, title: "Extra Strong Noon Chai", badge: null },
] as const;

function buildUpiDeepLink(amount: number): string {
  const params = new URLSearchParams({
    pa: UPI_CONFIG.upiId,
    pn: UPI_CONFIG.payeeName,
    am: String(amount),
    cu: UPI_CONFIG.currency,
    tn: `Noon Chai Cup Support (INR ${amount})`,
  });
  return `upi://pay?${params.toString()}`;
}

export function NoonChaiWidget({ compact = false }: { compact?: boolean }) {
  const [selectedAmount, setSelectedAmount] = useState<number>(35);
  const [copied, setCopied] = useState(false);

  const [name, setName] = useState("");
  const [amountPaid, setAmountPaid] = useState("35");
  const [utr, setUtr] = useState("");
  const [note, setNote] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitMessage, setSubmitMessage] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const [supporters, setSupporters] = useState<PublicSupporter[]>([]);
  const [loadingSupporters, setLoadingSupporters] = useState(true);

  const upiLink = useMemo(() => buildUpiDeepLink(selectedAmount), [selectedAmount]);

  useEffect(() => {
    setAmountPaid(String(selectedAmount));
  }, [selectedAmount]);

  useEffect(() => {
    api
      .supporters()
      .then((list) => setSupporters(list))
      .catch(() => setSupporters([]))
      .finally(() => setLoadingSupporters(false));
  }, []);

  const handleCopyUpi = async () => {
    try {
      await navigator.clipboard.writeText(UPI_CONFIG.upiId);
    } catch {
      const el = document.createElement("textarea");
      el.value = UPI_CONFIG.upiId;
      document.body.appendChild(el);
      el.select();
      document.execCommand("copy");
      document.body.removeChild(el);
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2400);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);
    setSubmitMessage(null);

    const trimmedName = name.trim();
    if (!trimmedName) {
      setSubmitError("Please enter your name.");
      return;
    }

    const parsedAmount = Number.parseFloat(amountPaid);
    if (!Number.isFinite(parsedAmount) || parsedAmount < 1) {
      setSubmitError("Please enter a valid amount (minimum ₹1).");
      return;
    }

    setSubmitting(true);
    try {
      const res = await api.submitSupporter({
        name: trimmedName,
        amount: parsedAmount,
        utr: utr.trim() || undefined,
        note: note.trim() || undefined,
      });
      setSubmitMessage(
        res.message || "Thanks! Your entry is saved as pending and will appear after manual UPI verification."
      );
      setName("");
      setUtr("");
      setNote("");
      setAmountPaid(String(selectedAmount));
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : "Could not submit your details right now.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className={`${compact ? "text-xl" : "text-2xl"} font-semibold tracking-tight text-zinc-100`}>
            Buy Me a Noon Chai Cup ☕
          </h2>
          <p className="mt-1 text-xs text-zinc-400 sm:text-sm">
            If this LLVM obfuscator helped your research or project, fuel the next pass via UPI.
          </p>
        </div>
        <span className="font-mono text-[11px] text-zinc-500">
          {UPI_CONFIG.payeeName} · UPI
        </span>
      </div>

      {/* Tier selector */}
      <div className="grid gap-3 sm:grid-cols-3">
        {TIERS.map((tier) => {
          const active = selectedAmount === tier.amount;
          return (
            <button
              key={tier.amount}
              type="button"
              onClick={() => setSelectedAmount(tier.amount)}
              className={`group relative rounded-lg border p-4 text-left transition-all duration-150 ${
                active
                  ? "border-amber-400 bg-gradient-to-br from-[#FFDD00] to-[#FFB800] text-zinc-950 shadow-lg shadow-amber-500/20"
                  : "border-border bg-canvas text-zinc-200 hover:-translate-y-0.5 hover:border-amber-400/60"
              }`}
            >
              {tier.badge && (
                <span
                  className={`absolute right-2.5 top-2.5 rounded px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase tracking-wider ${
                    active
                      ? "bg-zinc-950 text-[#FFDD00]"
                      : "border border-amber-400/40 bg-amber-400/10 text-amber-300"
                  }`}
                >
                  {tier.badge}
                </span>
              )}
              <div className={`text-2xl font-bold tracking-tight ${active ? "text-zinc-950" : "text-zinc-100"}`}>
                ₹{tier.amount}
              </div>
              <div className={`mt-1 text-xs font-medium ${active ? "text-zinc-900" : "text-zinc-400"}`}>
                {tier.title}
              </div>
            </button>
          );
        })}
      </div>

      {/* Payment QR + Supporter Form */}
      <div className="grid gap-5 lg:grid-cols-[0.95fr_1.15fr]">
        {/* QR & Actions */}
        <div className="flex flex-col items-center justify-between gap-4 rounded-lg border border-border bg-canvas p-5">
          <div className="text-center">
            <div className="font-mono text-[10px] uppercase tracking-wider text-zinc-500">
              Scan with GPay / PhonePe / Paytm / BHIM
            </div>
            <div className="mt-1 text-sm font-semibold text-zinc-100">
              Paying ₹{selectedAmount} to {UPI_CONFIG.payeeName}
            </div>
          </div>

          <div className="rounded-xl bg-white p-3 shadow-md">
            <QRCodeSVG
              value={upiLink}
              size={compact ? 168 : 188}
              level="M"
              includeMargin={false}
              bgColor="#ffffff"
              fgColor="#111111"
            />
          </div>

          <div className="w-full space-y-2.5">
            <div className="flex items-center justify-between gap-2 rounded-md border border-border bg-surface px-3 py-2">
              <span className="truncate font-mono text-xs text-zinc-300">{UPI_CONFIG.upiId}</span>
              <button
                type="button"
                onClick={() => void handleCopyUpi()}
                className="inline-flex shrink-0 items-center gap-1 rounded border border-border bg-elevated px-2 py-1 text-[11px] font-medium text-zinc-200 transition hover:border-amber-400/60 hover:text-amber-300"
              >
                {copied ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
                {copied ? "Copied!" : "Copy UPI ID"}
              </button>
            </div>

            <a
              href={upiLink}
              className="flex w-full items-center justify-center gap-2 rounded-md bg-gradient-to-r from-[#FFDD00] to-[#FFB800] px-4 py-2.5 text-sm font-bold text-zinc-950 transition hover:brightness-105 hover:shadow-md hover:shadow-amber-500/25"
            >
              Pay ₹{selectedAmount} via UPI App
              <ExternalLink className="h-4 w-4" />
            </a>
          </div>
        </div>

        {/* Supporter Submission Form */}
        <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col justify-between gap-4 rounded-lg border border-border bg-canvas p-5">
          <div className="space-y-3.5">
            <div>
              <h3 className="text-sm font-semibold text-zinc-100">I&apos;ve Paid – Add Me to Supporters</h3>
              <p className="mt-0.5 text-[11px] text-zinc-500">
                Submissions are stored as <span className="font-mono text-amber-400">pending</span> and shown publicly only after manual UPI verification.
              </p>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <label className="space-y-1 text-xs">
                <span className="text-zinc-400">
                  Name <span className="text-amber-400">*</span>
                </span>
                <input
                  required
                  maxLength={80}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Your name"
                  className="w-full rounded-md border border-border bg-surface px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-amber-400 focus:outline-none"
                />
              </label>

              <label className="space-y-1 text-xs">
                <span className="text-zinc-400">Amount Paid (₹)</span>
                <input
                  type="number"
                  min={1}
                  max={100000}
                  step="1"
                  required
                  value={amountPaid}
                  onChange={(e) => setAmountPaid(e.target.value)}
                  className="w-full rounded-md border border-border bg-surface px-3 py-2 font-mono text-xs text-zinc-100 focus:border-amber-400 focus:outline-none"
                />
              </label>
            </div>

            <label className="block space-y-1 text-xs">
              <span className="text-zinc-400">UPI Reference / UTR (optional)</span>
              <input
                maxLength={64}
                value={utr}
                onChange={(e) => setUtr(e.target.value)}
                placeholder="e.g. 435612345678 (helps verify faster)"
                className="w-full rounded-md border border-border bg-surface px-3 py-2 font-mono text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-amber-400 focus:outline-none"
              />
            </label>

            <label className="block space-y-1 text-xs">
              <span className="text-zinc-400">Short Note (optional)</span>
              <textarea
                rows={2}
                maxLength={200}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Say hi or leave feedback…"
                className="w-full resize-none rounded-md border border-border bg-surface px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-amber-400 focus:outline-none"
              />
            </label>

            {submitError && (
              <div className="rounded-md border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                {submitError}
              </div>
            )}

            {submitMessage && (
              <div className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                {submitMessage}
              </div>
            )}
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="flex w-full items-center justify-center gap-2 rounded-md border border-amber-400/50 bg-elevated px-4 py-2 text-xs font-semibold text-amber-300 transition hover:bg-amber-400 hover:text-zinc-950 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {submitting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Heart className="h-3.5 w-3.5" />}
            {submitting ? "Submitting…" : "I've Paid – Add Me to Supporters"}
          </button>
        </form>
      </div>

      {/* Verified Supporters List */}
      <div className="space-y-2.5 border-t border-border pt-4">
        <div className="flex items-center justify-between">
          <h3 className="font-mono text-[11px] uppercase tracking-wider text-zinc-400">
            Verified supporters
          </h3>
          {!loadingSupporters && (
            <span className="font-mono text-[11px] text-zinc-500">
              {supporters.length} verified
            </span>
          )}
        </div>

        {loadingSupporters ? (
          <p className="text-xs text-zinc-500">Loading supporters…</p>
        ) : supporters.length === 0 ? (
          <p className="rounded-md border border-border/70 bg-canvas px-3.5 py-2.5 text-xs text-zinc-500">
            No verified supporters yet — be the first to buy a Noon Chai cup ☕
          </p>
        ) : (
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {supporters.map((s) => (
              <div key={s.id} className="rounded-md border border-border bg-canvas px-3.5 py-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-xs font-semibold text-zinc-100">{s.name}</span>
                  <span className="shrink-0 font-mono text-xs font-semibold text-amber-400">
                    ₹{s.amount}
                  </span>
                </div>
                {s.note && <p className="mt-1 line-clamp-2 text-[11px] text-zinc-400">{s.note}</p>}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Toast confirmation */}
      {copied && (
        <div className="fixed bottom-5 right-5 z-[60] flex items-center gap-2 rounded-md border border-emerald-500/40 bg-zinc-900 px-3.5 py-2 text-xs font-medium text-emerald-300 shadow-xl">
          <Check className="h-3.5 w-3.5" />
          UPI ID copied: {UPI_CONFIG.upiId}
        </div>
      )}
    </div>
  );
}

export function NoonChaiModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/75 p-4 backdrop-blur-sm sm:items-center"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Buy Me a Noon Chai Cup"
    >
      <div
        className="relative my-6 w-full max-w-3xl rounded-xl border border-border bg-surface p-5 shadow-2xl sm:p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Close modal"
          className="absolute right-4 top-4 rounded-md border border-border bg-elevated p-1.5 text-zinc-400 transition hover:border-zinc-500 hover:text-zinc-100"
        >
          <X className="h-4 w-4" />
        </button>

        <NoonChaiWidget compact />
      </div>
    </div>
  );
}
