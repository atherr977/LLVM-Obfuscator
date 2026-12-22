"use client";

import { useMemo, useState } from "react";

const LLVM_KEYWORDS = new Set([
  "define", "declare", "ret", "br", "switch", "indirectbr", "invoke", "unreachable",
  "add", "sub", "mul", "udiv", "sdiv", "urem", "srem", "and", "or", "xor", "shl", "lshr", "ashr",
  "alloca", "load", "store", "getelementptr", "inbounds", "icmp", "fcmp", "select", "phi", "call",
  "bitcast", "zext", "sext", "trunc", "private", "internal", "constant", "global", "unnamed_addr",
  "dso_local", "linkonce_odr", "comdat", "align", "noundef", "nsw", "nuw", "label", "to", "volatile",
  "target", "triple", "datalayout", "source_filename", "attributes", "entry"
]);

function highlightLlvmLine(line: string) {
  const commentIdx = line.indexOf(";");
  const code = commentIdx >= 0 ? line.slice(0, commentIdx) : line;
  const comment = commentIdx >= 0 ? line.slice(commentIdx) : "";

  const tokens = code.split(/(\s+|[,(){}[\]=*:"])/);
  return (
    <>
      {tokens.map((tok, i) => {
        if (!tok) return null;
        if (/^%[A-Za-z0-9_.$"]+$/.test(tok)) {
          return <span key={i} className="text-sky-300">{tok}</span>;
        }
        if (/^@[A-Za-z0-9_.$"]+$/.test(tok)) {
          return <span key={i} className="text-amber-300">{tok}</span>;
        }
        if (/^(i1|i8|i16|i32|i64|i128|ptr|void|float|double)$/.test(tok)) {
          return <span key={i} className="text-emerald-300">{tok}</span>;
        }
        if (LLVM_KEYWORDS.has(tok)) {
          return <span key={i} className="text-violet-300">{tok}</span>;
        }
        if (/^-?\d+$/.test(tok)) {
          return <span key={i} className="text-rose-300">{tok}</span>;
        }
        if (/^[A-Za-z0-9_.$]+:$/.test(tok)) {
          return <span key={i} className="font-semibold text-cyan-300">{tok}</span>;
        }
        return <span key={i} className="text-slate-300">{tok}</span>;
      })}
      {comment && <span className="italic text-slate-500">{comment}</span>}
    </>
  );
}

interface Props {
  before: string;
  after: string;
  isBinary?: boolean;
}

export function LlvmIrDiff({ before, after, isBinary }: Props) {
  const [onlyChanges, setOnlyChanges] = useState(false);

  const rows = useMemo(() => {
    const bLines = before.replace(/\r\n/g, "\n").split("\n");
    const aLines = after.replace(/\r\n/g, "\n").split("\n");
    const maxLen = Math.max(bLines.length, aLines.length);
    const out: { idx: number; left: string; right: string; changed: boolean }[] = [];
    for (let i = 0; i < maxLen; i++) {
      const l = bLines[i] ?? "";
      const r = aLines[i] ?? "";
      out.push({ idx: i + 1, left: l, right: r, changed: l !== r });
    }
    return out;
  }, [before, after]);

  const changedCount = useMemo(() => rows.filter((r) => r.changed).length, [rows]);
  const visibleRows = onlyChanges ? rows.filter((r) => r.changed) : rows;

  if (isBinary) {
    return (
      <div className="rounded-lg border border-border bg-surface p-8 text-center text-sm text-slate-400">
        Output format is binary LLVM Bitcode (<code className="text-sky-300">.bc</code>). Download the artifact or disassemble with{" "}
        <code className="text-sky-300">llvm-dis</code> to inspect text IR.
      </div>
    );
  }

  return (
    <div className="overflow-hidden rounded-lg border border-border bg-surface">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-elevated px-4 py-2.5">
        <div className="flex items-center gap-3 text-xs">
          <span className="font-mono text-slate-300">{rows.length} lines</span>
          <span
            className={`rounded-full border px-2 py-0.5 font-mono text-[11px] ${
              changedCount > 0
                ? "border-amber-500/30 bg-amber-500/10 text-amber-300"
                : "border-border bg-surface text-slate-400"
            }`}
          >
            {changedCount} differing lines
          </span>
        </div>

        <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-300">
          <input
            type="checkbox"
            checked={onlyChanges}
            onChange={(e) => setOnlyChanges(e.target.checked)}
            className="h-3.5 w-3.5 rounded border-slate-600 bg-surface accent-sky-400"
          />
          Show differing lines only
        </label>
      </div>

      <div className="grid grid-cols-2 border-b border-border bg-[#0c111b] font-mono text-[11px] text-slate-400">
        <div className="border-r border-border px-4 py-1.5">Before (Input LLVM IR)</div>
        <div className="px-4 py-1.5">After (Output LLVM IR)</div>
      </div>

      <div className="code-scroll max-h-[560px] overflow-auto font-mono text-[12px] leading-5">
        {visibleRows.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            No differing lines between Before and After IR (identical modules).
          </div>
        ) : (
          visibleRows.map((row) => (
            <div
              key={row.idx}
              className={`grid grid-cols-2 border-b border-slate-800/40 ${
                row.changed ? "bg-amber-500/[0.04]" : ""
              }`}
            >
              <div
                className={`flex min-w-0 border-r border-border px-2 py-0.5 ${
                  row.changed ? "bg-rose-500/[0.06]" : ""
                }`}
              >
                <span className="mr-3 w-8 shrink-0 select-none text-right text-slate-600">{row.idx}</span>
                <span className="whitespace-pre">{highlightLlvmLine(row.left)}</span>
              </div>
              <div className={`flex min-w-0 px-2 py-0.5 ${row.changed ? "bg-emerald-500/[0.06]" : ""}`}>
                <span className="mr-3 w-8 shrink-0 select-none text-right text-slate-600">{row.idx}</span>
                <span className="whitespace-pre">{highlightLlvmLine(row.right)}</span>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
