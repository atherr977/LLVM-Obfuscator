"use client";

import { useMemo, useState } from "react";
import type { CfgGraph, CfgNode } from "@/lib/types";
import { ZoomIn, ZoomOut, RotateCcw } from "lucide-react";

const NODE_W = 190;
const NODE_H = 56;
const COL_GAP = 46;
const ROW_GAP = 64;

const NODE_STYLES: Record<CfgNode["kind"], { fill: string; stroke: string; badge: string }> = {
  entry: { fill: "#0f2230", stroke: "#38bdf8", badge: "ENTRY" },
  branch: { fill: "#1d1b2e", stroke: "#a78bfa", badge: "BRANCH" },
  exit: { fill: "#102821", stroke: "#34d399", badge: "EXIT" },
  dispatch: { fill: "#2a1a12", stroke: "#fb923c", badge: "DISPATCH" },
  fake: { fill: "#2a141b", stroke: "#f43f5e", badge: "FAKE" },
  body: { fill: "#131b29", stroke: "#475569", badge: "BLOCK" },
};

export function CfgViewer({ graph }: { graph: CfgGraph }) {
  const [zoom, setZoom] = useState(1);
  const [selected, setSelected] = useState<CfgNode | null>(null);

  const layout = useMemo(() => {
    if (!graph.nodes.length) return { width: 400, height: 200, positions: new Map<string, { x: number; y: number }>() };

    // Simple deterministic BFS layering
    const adj = new Map<string, string[]>();
    for (const n of graph.nodes) adj.set(n.id, []);
    for (const e of graph.edges) adj.get(e.from)?.push(e.to);

    const depth = new Map<string, number>();
    const root = graph.nodes[0].id;
    const queue = [root];
    depth.set(root, 0);

    while (queue.length > 0) {
      const cur = queue.shift()!;
      const d = depth.get(cur) ?? 0;
      for (const next of adj.get(cur) ?? []) {
        if (!depth.has(next)) {
          depth.set(next, d + 1);
          queue.push(next);
        }
      }
    }

    let maxD = 0;
    for (const n of graph.nodes) {
      if (!depth.has(n.id)) depth.set(n.id, ++maxD);
      else maxD = Math.max(maxD, depth.get(n.id)!);
    }

    const layers = new Map<number, CfgNode[]>();
    for (const n of graph.nodes) {
      const d = depth.get(n.id) ?? 0;
      if (!layers.has(d)) layers.set(d, []);
      layers.get(d)!.push(n);
    }

    let maxCols = 1;
    for (const arr of layers.values()) maxCols = Math.max(maxCols, arr.length);

    const width = Math.max(520, maxCols * NODE_W + (maxCols - 1) * COL_GAP + 80);
    const height = Math.max(260, (maxD + 1) * NODE_H + maxD * ROW_GAP + 80);

    const positions = new Map<string, { x: number; y: number }>();
    for (const [d, arr] of layers.entries()) {
      const totalRowW = arr.length * NODE_W + (arr.length - 1) * COL_GAP;
      const startX = (width - totalRowW) / 2;
      arr.forEach((n, idx) => {
        positions.set(n.id, {
          x: startX + idx * (NODE_W + COL_GAP),
          y: 40 + d * (NODE_H + ROW_GAP),
        });
      });
    }

    return { width, height, positions };
  }, [graph]);

  if (!graph.nodes.length) {
    return (
      <div className="rounded-lg border border-border bg-surface p-8 text-center text-sm text-slate-400">
        No basic blocks extracted for <code className="text-sky-300">@{graph.functionName}</code>.
      </div>
    );
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_280px]">
      <div className="overflow-hidden rounded-lg border border-border bg-[#0b0f17]">
        <div className="flex items-center justify-between border-b border-border bg-elevated px-4 py-2 text-xs">
          <div className="flex items-center gap-3">
            <span className="font-mono font-semibold text-sky-300">@{graph.functionName}</span>
            <span className="text-slate-400">
              {graph.nodes.length} blocks · {graph.edges.length} edges
            </span>
          </div>
          <div className="flex items-center gap-1">
            <button
              onClick={() => setZoom((z) => Math.max(0.5, z - 0.15))}
              className="rounded p-1 text-slate-400 hover:bg-surface hover:text-slate-100"
              title="Zoom out"
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
            <span className="w-10 text-center font-mono text-[11px] text-slate-400">
              {Math.round(zoom * 100)}%
            </span>
            <button
              onClick={() => setZoom((z) => Math.min(1.8, z + 0.15))}
              className="rounded p-1 text-slate-400 hover:bg-surface hover:text-slate-100"
              title="Zoom in"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>
            <button
              onClick={() => setZoom(1)}
              className="rounded p-1 text-slate-400 hover:bg-surface hover:text-slate-100"
              title="Reset zoom"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        <div className="code-scroll max-h-[540px] overflow-auto p-4">
          <svg
            width={layout.width * zoom}
            height={layout.height * zoom}
            viewBox={`0 0 ${layout.width} ${layout.height}`}
            className="mx-auto block"
          >
            <defs>
              <marker id="arrow-uncond" markerWidth="8" markerHeight="6" refX="7" refY="3" orient="auto">
                <polygon points="0 0, 8 3, 0 6" fill="#64748b" />
              </marker>
              <marker id="arrow-true" markerWidth="8" markerHeight="6" refX="7" refY="3" orient="auto">
                <polygon points="0 0, 8 3, 0 6" fill="#34d399" />
              </marker>
              <marker id="arrow-false" markerWidth="8" markerHeight="6" refX="7" refY="3" orient="auto">
                <polygon points="0 0, 8 3, 0 6" fill="#f87171" />
              </marker>
              <marker id="arrow-switch" markerWidth="8" markerHeight="6" refX="7" refY="3" orient="auto">
                <polygon points="0 0, 8 3, 0 6" fill="#fb923c" />
              </marker>
            </defs>

            {/* Edges */}
            {graph.edges.map((edge, idx) => {
              const from = layout.positions.get(edge.from);
              const to = layout.positions.get(edge.to);
              if (!from || !to) return null;

              const x1 = from.x + NODE_W / 2;
              const y1 = from.y + NODE_H;
              const x2 = to.x + NODE_W / 2;
              const y2 = to.y;

              const stroke =
                edge.kind === "true"
                  ? "#34d399"
                  : edge.kind === "false"
                    ? "#f87171"
                    : edge.kind === "switch"
                      ? "#fb923c"
                      : "#64748b";

              const isBackEdge = y2 <= y1;
              const d = isBackEdge
                ? `M ${from.x + NODE_W} ${from.y + NODE_H / 2} C ${from.x + NODE_W + 65} ${from.y + NODE_H / 2}, ${to.x + NODE_W + 65} ${to.y + NODE_H / 2}, ${to.x + NODE_W} ${to.y + NODE_H / 2}`
                : `M ${x1} ${y1} C ${x1} ${(y1 + y2) / 2}, ${x2} ${(y1 + y2) / 2}, ${x2} ${y2}`;

              return (
                <path
                  key={`${edge.from}-${edge.to}-${idx}`}
                  d={d}
                  fill="none"
                  stroke={stroke}
                  strokeWidth={1.6}
                  strokeDasharray={isBackEdge ? "4 3" : undefined}
                  markerEnd={`url(#arrow-${edge.kind})`}
                  opacity={0.9}
                />
              );
            })}

            {/* Nodes */}
            {graph.nodes.map((node) => {
              const pos = layout.positions.get(node.id);
              if (!pos) return null;
              const st = NODE_STYLES[node.kind] ?? NODE_STYLES.body;
              const isSelected = selected?.id === node.id;

              return (
                <g
                  key={node.id}
                  transform={`translate(${pos.x}, ${pos.y})`}
                  className="cursor-pointer"
                  onClick={() => setSelected(node)}
                >
                  <rect
                    width={NODE_W}
                    height={NODE_H}
                    rx={8}
                    fill={st.fill}
                    stroke={isSelected ? "#e2e8f0" : st.stroke}
                    strokeWidth={isSelected ? 2 : 1.4}
                  />
                  <text
                    x={12}
                    y={20}
                    fill={st.stroke}
                    fontSize={9}
                    fontFamily="ui-monospace, monospace"
                    fontWeight={700}
                  >
                    {st.badge}
                  </text>
                  <text
                    x={NODE_W - 12}
                    y={20}
                    fill="#94a3b8"
                    fontSize={10}
                    fontFamily="ui-monospace, monospace"
                    textAnchor="end"
                  >
                    {node.instructionCount} instr
                  </text>
                  <text
                    x={12}
                    y={40}
                    fill="#f1f5f9"
                    fontSize={12}
                    fontFamily="ui-monospace, monospace"
                    fontWeight={600}
                  >
                    {node.label.length > 21 ? `${node.label.slice(0, 20)}…` : node.label}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>

        <div className="flex flex-wrap gap-4 border-t border-border bg-elevated px-4 py-2 text-[11px] text-slate-400">
          <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-emerald-400" /> True branch</span>
          <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-rose-400" /> False branch</span>
          <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-slate-500" /> Unconditional</span>
          <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-orange-400" /> Switch / Indirect</span>
          <span className="text-slate-500">Dashed = back-edge / loop</span>
        </div>
      </div>

      {/* Block Inspector */}
      <aside className="rounded-lg border border-border bg-surface p-4">
        <h4 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
          Basic Block Inspector
        </h4>
        {selected ? (
          <div className="space-y-3">
            <div>
              <p className="font-mono text-sm font-semibold text-sky-300">%{selected.label}</p>
              <p className="text-xs text-slate-400">
                Kind: <span className="text-slate-200">{selected.kind}</span> · {selected.instructionCount} instructions
              </p>
            </div>
            <div className="code-scroll max-h-80 overflow-auto rounded border border-border bg-[#0b0f17] p-2.5 font-mono text-[11px] leading-5 text-slate-300">
              {selected.previewLines.map((line, idx) => (
                <div key={idx} className="whitespace-pre-wrap break-all">
                  {line}
                </div>
              ))}
              {selected.instructionCount > selected.previewLines.length && (
                <div className="mt-1 text-slate-500">
                  … +{selected.instructionCount - selected.previewLines.length} more instructions
                </div>
              )}
            </div>
          </div>
        ) : (
          <p className="text-xs leading-5 text-slate-500">
            Click any basic block node in the graph to inspect its LLVM IR instructions and terminator.
          </p>
        )}
      </aside>
    </div>
  );
}
