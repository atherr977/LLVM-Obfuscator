"use client";

import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
  Legend,
} from "recharts";
import type { ModuleMetricsDto } from "@/lib/types";

interface Props {
  before: ModuleMetricsDto;
  after: ModuleMetricsDto;
}

export function MetricsCharts({ before, after }: Props) {
  const comparisonData = [
    { metric: "Functions", Before: before.functions, After: after.functions },
    { metric: "Basic Blocks", Before: before.basicBlocks, After: after.basicBlocks },
    { metric: "CFG Edges", Before: before.edges, After: after.edges },
    { metric: "Instructions", Before: before.instructions, After: after.instructions },
    { metric: "Cyclomatic CC", Before: before.cyclomaticComplexity, After: after.cyclomaticComplexity },
  ];

  const opcodeKeys = Array.from(
    new Set([...Object.keys(before.opcodeCounts || {}), ...Object.keys(after.opcodeCounts || {})])
  );

  const opcodeData = opcodeKeys
    .map((op) => ({
      opcode: op,
      Before: before.opcodeCounts?.[op] ?? 0,
      After: after.opcodeCounts?.[op] ?? 0,
    }))
    .sort((a, b) => Math.max(b.Before, b.After) - Math.max(a.Before, a.After))
    .slice(0, 12);

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <div className="rounded-lg border border-border bg-surface p-5">
        <h3 className="mb-1 text-sm font-semibold text-slate-100">Structural Metrics Comparison</h3>
        <p className="mb-4 text-xs text-slate-400">Before vs. After LLVM IR module complexity</p>
        <div className="h-72 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={comparisonData} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
              <XAxis dataKey="metric" stroke="#94a3b8" fontSize={11} />
              <YAxis stroke="#94a3b8" fontSize={11} />
              <Tooltip
                contentStyle={{ backgroundColor: "#0f141e", borderColor: "#334155", fontSize: 12 }}
                itemStyle={{ color: "#e2e8f0" }}
              />
              <Legend wrapperStyle={{ fontSize: 12 }} />
              <Bar dataKey="Before" fill="#38bdf8" radius={[4, 4, 0, 0]} />
              <Bar dataKey="After" fill="#34d399" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      <div className="rounded-lg border border-border bg-surface p-5">
        <h3 className="mb-1 text-sm font-semibold text-slate-100">LLVM Opcode Distribution (Top 12)</h3>
        <p className="mb-4 text-xs text-slate-400">Instruction frequency shifts across transformations</p>
        <div className="h-72 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={opcodeData} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
              <XAxis dataKey="opcode" stroke="#94a3b8" fontSize={10} />
              <YAxis stroke="#94a3b8" fontSize={11} />
              <Tooltip
                contentStyle={{ backgroundColor: "#0f141e", borderColor: "#334155", fontSize: 12 }}
                itemStyle={{ color: "#e2e8f0" }}
              />
              <Legend wrapperStyle={{ fontSize: 12 }} />
              <Bar dataKey="Before" fill="#818cf8" radius={[4, 4, 0, 0]} />
              <Bar dataKey="After" fill="#f59e0b" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
    </div>
  );
}
