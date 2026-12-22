"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  Upload,
  FileCode2,
  Code2,
  Play,
  ArrowUp,
  ArrowDown,
  AlertTriangle,
  CheckCircle2,
  Sparkles,
  Loader2,
  Cpu,
} from "lucide-react";
import { api, formatBytes } from "@/lib/api";
import type { LanguageStatusDto, PassDescriptor, PreflightEnvelope, SampleListItem } from "@/lib/types";

const PRESETS: Record<string, { passes: string[]; cycles: number; bogus: number; loops: number; mba: number }> = {
  Basic: { passes: ["cf", "str"], cycles: 1, bogus: 15, loops: 1, mba: 1 },
  Standard: { passes: ["cf", "str", "bogus", "loops", "subs"], cycles: 1, bogus: 25, loops: 2, mba: 2 },
  Aggressive: {
    passes: ["cf", "str", "bogus", "loops", "subs", "flatten", "mba", "indirect", "const-obf"],
    cycles: 2,
    bogus: 40,
    loops: 4,
    mba: 3,
  },
};

export default function WorkspacePage() {
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [inputMode, setInputMode] = useState<"llvm-ir" | "source">("llvm-ir");
  const [languages, setLanguages] = useState<LanguageStatusDto[]>([]);
  const [passes, setPasses] = useState<PassDescriptor[]>([]);
  const [samples, setSamples] = useState<SampleListItem[]>([]);
  const [orderedPassIds, setOrderedPassIds] = useState<string[]>([]);
  const [enabledPasses, setEnabledPasses] = useState<Set<string>>(new Set(PRESETS.Standard.passes));
  const [preset, setPreset] = useState("Standard");

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [selectedSampleId, setSelectedSampleId] = useState<string | null>(null);
  const [preflight, setPreflight] = useState<PreflightEnvelope | null>(null);
  const [preflightLoading, setPreflightLoading] = useState(false);

  const [cycles, setCycles] = useState(1);
  const [bogusPct, setBogusPct] = useState(25);
  const [fakeLoops, setFakeLoops] = useState(2);
  const [mbaLevel, setMbaLevel] = useState(2);
  const [seed, setSeed] = useState("12345");
  const [outputFormat, setOutputFormat] = useState<"ll" | "bc">("ll");
  const [verifyIr, setVerifyIr] = useState(true);
  const [targetFunctions, setTargetFunctions] = useState<Set<string>>(new Set());

  const [dragging, setDragging] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([api.passes(), api.samples(), api.languages()])
      .then(([p, s, l]) => {
        setPasses(p);
        setOrderedPassIds(p.map((x) => x.id));
        setSamples(s);
        setLanguages(l);
      })
      .catch((e) => setError(e instanceof Error ? e.message : "Failed to connect to API on port 5080."));
  }, []);

  const switchMode = (mode: "llvm-ir" | "source") => {
    setInputMode(mode);
    setSelectedFile(null);
    setSelectedSampleId(null);
    setPreflight(null);
    setTargetFunctions(new Set());
    setError(null);
  };

  const runPreflight = async (payload: { file?: File; sampleId?: string }) => {
    setPreflightLoading(true);
    setError(null);
    setPreflight(null);
    setTargetFunctions(new Set());
    try {
      const env = await api.preflight(payload);
      setPreflight(env);
      if (env.inputKind === "llvm-ir" || env.inputKind === "source") {
        setInputMode(env.inputKind);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Preflight validation failed.");
    } finally {
      setPreflightLoading(false);
    }
  };

  const handleFilePick = (file: File) => {
    setSelectedSampleId(null);
    setSelectedFile(file);
    void runPreflight({ file });
  };

  const handleSamplePick = (sampleId: string) => {
    setSelectedFile(null);
    setSelectedSampleId(sampleId);
    void runPreflight({ sampleId });
  };

  const applyPreset = (name: string) => {
    setPreset(name);
    const cfg = PRESETS[name];
    if (!cfg) return;
    setEnabledPasses(new Set(cfg.passes));
    setCycles(cfg.cycles);
    setBogusPct(cfg.bogus);
    setFakeLoops(cfg.loops);
    setMbaLevel(cfg.mba);
  };

  const togglePass = (id: string, quarantined: boolean) => {
    if (quarantined) return;
    setPreset("Custom");
    setEnabledPasses((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const movePass = (idx: number, dir: -1 | 1) => {
    const swap = idx + dir;
    if (swap < 0 || swap >= orderedPassIds.length) return;
    setOrderedPassIds((prev) => {
      const copy = [...prev];
      [copy[idx], copy[swap]] = [copy[swap], copy[idx]];
      return copy;
    });
  };

  const toggleFunction = (fnName: string) => {
    setTargetFunctions((prev) => {
      const next = new Set(prev);
      if (next.has(fnName)) next.delete(fnName);
      else next.add(fnName);
      return next;
    });
  };

  const handleSubmit = async () => {
    if (!selectedFile && !selectedSampleId) {
      setError("Upload a file or select a built-in sample first.");
      return;
    }
    if (!preflight || !preflight.compilerAvailable || !preflight.summary.isValid) {
      setError(preflight?.summary.errorMessage ?? "Input is not valid or required compiler is unavailable.");
      return;
    }
    const pipeline = orderedPassIds.filter((id) => enabledPasses.has(id));
    if (pipeline.length === 0) {
      setError("Enable at least one obfuscation pass.");
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const parsedSeed = Number.parseInt(seed || "0", 10);
      const res = await api.createJob({
        file: selectedFile ?? undefined,
        sampleId: selectedSampleId ?? undefined,
        options: {
          preset,
          enabledPasses: pipeline,
          decryptStringsAtStartup: true,
          verifyIr,
          seed: Number.isFinite(parsedSeed) && parsedSeed >= 0 ? parsedSeed : 0,
          cycles,
          bogusCodePercentage: bogusPct,
          fakeLoopCount: fakeLoops,
          mbaComplexity: mbaLevel,
          flatteningProbability: 80,
          targetFunctions: Array.from(targetFunctions),
          outputFormat,
        },
      });
      router.push(`/jobs/${res.jobId}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to submit job.");
      setSubmitting(false);
    }
  };

  const acceptExt =
    inputMode === "llvm-ir"
      ? ".ll,.bc"
      : languages
          .filter((l) => l.id !== "llvm-ir")
          .flatMap((l) => l.extensions)
          .join(",") || ".c,.cpp,.cc,.cxx,.py,.rs,.m,.mm,.cu,.f,.f90";

  const filteredSamples = samples.filter((s) => s.kind === inputMode);
  const passMap = new Map(passes.map((p) => [p.id, p]));
  const sourceLangs = languages.filter((l) => l.id !== "llvm-ir");

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-bold text-slate-50">Obfuscation Workspace</h1>
        <p className="mt-1 text-sm text-slate-400">
          Choose either <strong>Direct LLVM IR upload</strong> or <strong>Multi-Language Source Code upload</strong>.
          Both workflows feed into the exact same unified obfuscation pipeline.
        </p>
      </div>

      {/* Prominent Dual Input Selector */}
      <div className="grid gap-4 sm:grid-cols-2">
        <button
          type="button"
          onClick={() => switchMode("llvm-ir")}
          className={`flex items-start gap-4 rounded-xl border p-5 text-left transition ${
            inputMode === "llvm-ir"
              ? "border-sky-400 bg-sky-500/10 shadow-lg shadow-sky-950/30"
              : "border-border bg-surface hover:border-slate-600"
          }`}
        >
          <span
            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border ${
              inputMode === "llvm-ir"
                ? "border-sky-400/50 bg-sky-500/20 text-sky-300"
                : "border-border bg-elevated text-slate-400"
            }`}
          >
            <FileCode2 className="h-5 w-5" />
          </span>
          <div>
            <div className="flex items-center gap-2">
              <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-sky-400">
                Option A
              </span>
              <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-mono text-[10px] text-emerald-300">
                Direct
              </span>
            </div>
            <h2 className="mt-1 text-base font-semibold text-slate-100">Upload LLVM IR</h2>
            <p className="mt-1 text-xs text-slate-400">
              Upload pre-compiled <code className="text-sky-300">.ll</code> or{" "}
              <code className="text-sky-300">.bc</code> files directly into validation &amp; obfuscation.
            </p>
          </div>
        </button>

        <button
          type="button"
          onClick={() => switchMode("source")}
          className={`flex items-start gap-4 rounded-xl border p-5 text-left transition ${
            inputMode === "source"
              ? "border-emerald-400 bg-emerald-500/10 shadow-lg shadow-emerald-950/30"
              : "border-border bg-surface hover:border-slate-600"
          }`}
        >
          <span
            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border ${
              inputMode === "source"
                ? "border-emerald-400/50 bg-emerald-500/20 text-emerald-300"
                : "border-border bg-elevated text-slate-400"
            }`}
          >
            <Code2 className="h-5 w-5" />
          </span>
          <div>
            <div className="flex items-center gap-2">
              <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-emerald-400">
                Option B
              </span>
              <span className="rounded-full border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 font-mono text-[10px] text-sky-300">
                Auto-Compile
              </span>
            </div>
            <h2 className="mt-1 text-base font-semibold text-slate-100">Upload Source Code</h2>
            <p className="mt-1 text-xs text-slate-400">
              Upload <code className="text-emerald-300">.c</code>, <code className="text-emerald-300">.cpp</code>,{" "}
              <code className="text-emerald-300">.py</code>, <code className="text-emerald-300">.rs</code>, etc. —
              auto-compiled to LLVM IR, validated, and obfuscated.
            </p>
          </div>
        </button>
      </div>

      {error && (
        <div className="flex items-start gap-2.5 rounded-lg border border-rose-500/40 bg-rose-500/10 p-3.5 text-xs text-rose-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
          <span>{error}</span>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[1.05fr_1.2fr]">
        {/* Left column: Upload + Languages + Preflight */}
        <div className="space-y-6">
          <section className="rounded-xl border border-border bg-surface p-5 space-y-4">
            <h2 className="text-sm font-semibold text-slate-100">
              1. {inputMode === "llvm-ir" ? "Upload LLVM IR / Bitcode" : "Upload Source File"}
            </h2>

            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                const f = e.dataTransfer.files?.[0];
                if (f) handleFilePick(f);
              }}
              onClick={() => fileInputRef.current?.click()}
              className={`flex cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed p-8 text-center transition ${
                dragging
                  ? "border-sky-400 bg-sky-500/10"
                  : "border-border bg-[#0b0f17] hover:border-slate-600"
              }`}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept={acceptExt}
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleFilePick(f);
                }}
              />
              <Upload className="mb-3 h-7 w-7 text-sky-400" />
              <p className="text-sm font-medium text-slate-200">
                {inputMode === "llvm-ir" ? (
                  <>
                    Drop <code className="text-sky-300">.ll</code> or <code className="text-sky-300">.bc</code> file
                    here
                  </>
                ) : (
                  <>
                    Drop <code className="text-emerald-300">.c</code>, <code className="text-emerald-300">.cpp</code>,{" "}
                    <code className="text-emerald-300">.py</code>, <code className="text-emerald-300">.rs</code>, or
                    other supported source
                  </>
                )}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                {inputMode === "llvm-ir"
                  ? "Validated via magic bytes & IR syntax · Max 10 MB"
                  : "Static compilation only — uploaded programs are never executed"}
              </p>
            </div>

            {inputMode === "source" && sourceLangs.length > 0 && (
              <div className="space-y-2">
                <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-slate-400">
                  <Cpu className="h-3.5 w-3.5 text-emerald-400" />
                  Server Compiler Availability
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {sourceLangs.map((l) => (
                    <span
                      key={l.id}
                      title={`${l.compilerName}: ${l.compilerPath}${l.notes ? ` — ${l.notes}` : ""}`}
                      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-mono text-[10px] ${
                        l.availableOnHost
                          ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
                          : "border-border bg-elevated text-slate-500"
                      }`}
                    >
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${l.availableOnHost ? "bg-emerald-400" : "bg-slate-600"}`}
                      />
                      {l.name} ({l.extensions.join(", ")})
                    </span>
                  ))}
                </div>
              </div>
            )}

            {filteredSamples.length > 0 && (
              <div className="space-y-2">
                <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-slate-400">
                  <Sparkles className="h-3.5 w-3.5 text-sky-400" />
                  Built-in {inputMode === "llvm-ir" ? "IR" : "Source"} Samples
                </div>
                <div className="grid gap-2 sm:grid-cols-2">
                  {filteredSamples.map((s) => (
                    <button
                      key={s.id}
                      onClick={() => handleSamplePick(s.id)}
                      className={`rounded-lg border p-3 text-left transition ${
                        selectedSampleId === s.id
                          ? "border-sky-400 bg-sky-500/10"
                          : "border-border bg-elevated hover:border-slate-600"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="flex items-center gap-1.5 font-mono text-xs font-semibold text-slate-100">
                          <FileCode2 className="h-3.5 w-3.5 text-sky-400" />
                          {s.fileName}
                        </span>
                        <span className="font-mono text-[10px] text-slate-500">{formatBytes(s.sizeBytes)}</span>
                      </div>
                      <p className="mt-1 text-[11px] leading-4 text-slate-400">{s.description}</p>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </section>

          {/* Preflight Card */}
          <section className="rounded-xl border border-border bg-surface p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-100">2. Detection &amp; Validation</h2>
              {preflightLoading && <Loader2 className="h-4 w-4 animate-spin text-sky-400" />}
              {preflight && preflight.summary.isValid && (
                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/40 bg-emerald-500/10 px-2 py-0.5 font-mono text-[11px] text-emerald-300">
                  <CheckCircle2 className="h-3 w-3" /> Ready ({preflight.languageName})
                </span>
              )}
            </div>

            {!preflight ? (
              <p className="text-xs text-slate-500">
                Upload a file or pick a sample to detect its language, verify compiler availability, and inspect metrics.
              </p>
            ) : (
              <div className="space-y-4">
                <div className="space-y-1 rounded-lg border border-border bg-[#0b0f17] p-3 font-mono text-[11px] text-slate-400">
                  <div>
                    File: <span className="text-slate-200">{preflight.summary.moduleId}</span> (
                    {formatBytes(preflight.summary.sizeBytes)}, {preflight.summary.lineCount} lines)
                  </div>
                  <div>
                    Language: <span className="text-emerald-300">{preflight.languageName}</span> · Compiler:{" "}
                    <span className="text-sky-300">{preflight.compilerName}</span>
                  </div>
                  {preflight.summary.targetTriple && (
                    <div>
                      Triple: <span className="text-sky-300">{preflight.summary.targetTriple}</span>
                    </div>
                  )}
                </div>

                {preflight.inputKind === "llvm-ir" && (
                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                    {[
                      ["Functions", preflight.summary.metrics.functions],
                      ["Basic Blocks", preflight.summary.metrics.basicBlocks],
                      ["Instructions", preflight.summary.metrics.instructions],
                      ["Cyclomatic CC", preflight.summary.metrics.cyclomaticComplexity],
                    ].map(([label, val]) => (
                      <div key={String(label)} className="rounded-lg border border-border bg-elevated p-2.5">
                        <div className="text-[10px] uppercase tracking-wider text-slate-500">{label}</div>
                        <div className="mt-0.5 font-mono text-lg font-bold text-slate-100">{val}</div>
                      </div>
                    ))}
                  </div>
                )}

                {preflight.summary.functions.length > 0 && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-slate-300">Function Targeting (optional)</span>
                      <span className="text-[11px] text-slate-500">
                        {targetFunctions.size === 0 ? "All functions" : `${targetFunctions.size} selected`}
                      </span>
                    </div>
                    <div className="code-scroll max-h-40 space-y-1 overflow-auto rounded-lg border border-border bg-[#0b0f17] p-2">
                      {preflight.summary.functions.map((fn) => (
                        <label
                          key={fn.name}
                          className="flex cursor-pointer items-center justify-between rounded px-2 py-1.5 text-xs hover:bg-elevated"
                        >
                          <span className="flex items-center gap-2 font-mono text-slate-200">
                            <input
                              type="checkbox"
                              checked={targetFunctions.has(fn.name)}
                              onChange={() => toggleFunction(fn.name)}
                              className="h-3.5 w-3.5 accent-sky-400"
                            />
                            @{fn.name}
                          </span>
                          <span className="font-mono text-[10px] text-slate-500">
                            {fn.basicBlocks} BB · {fn.instructions} instr · CC={fn.cyclomaticComplexity}
                          </span>
                        </label>
                      ))}
                    </div>
                  </div>
                )}

                {preflight.summary.warnings.map((w, i) => (
                  <div
                    key={i}
                    className="rounded border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200"
                  >
                    {w}
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>

        {/* Right column: Shared Configuration Pipeline */}
        <div className="space-y-6">
          <section className="rounded-xl border border-border bg-surface p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-slate-100">3. Obfuscation Pipeline</h2>
              <div className="flex gap-1.5">
                {["Basic", "Standard", "Aggressive", "Custom"].map((name) => (
                  <button
                    key={name}
                    onClick={() => applyPreset(name)}
                    className={`rounded-md border px-2.5 py-1 text-[11px] font-medium transition ${
                      preset === name
                        ? "border-sky-400 bg-sky-500/15 text-sky-300"
                        : "border-border bg-elevated text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    {name}
                  </button>
                ))}
              </div>
            </div>

            <div className="code-scroll max-h-[360px] space-y-1.5 overflow-auto pr-1">
              {orderedPassIds.map((id, idx) => {
                const p = passMap.get(id);
                if (!p) return null;
                const quarantined = p.status === "Quarantined";
                const enabled = enabledPasses.has(p.id);
                return (
                  <div
                    key={p.id}
                    className={`flex items-center justify-between gap-3 rounded-lg border px-3 py-2.5 transition ${
                      quarantined
                        ? "border-border/50 bg-[#0b0f17] opacity-55"
                        : enabled
                          ? "border-sky-500/40 bg-sky-500/[0.06]"
                          : "border-border bg-elevated/60"
                    }`}
                  >
                    <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-2.5">
                      <input
                        type="checkbox"
                        disabled={quarantined}
                        checked={enabled && !quarantined}
                        onChange={() => togglePass(p.id, quarantined)}
                        className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-sky-400"
                      />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-semibold text-slate-100">{p.name}</span>
                          <code className="font-mono text-[10px] text-sky-400">{p.shortFlag}</code>
                          {p.status !== "Verified" && (
                            <span
                              className={`rounded-full border px-1.5 font-mono text-[9px] ${
                                quarantined
                                  ? "border-rose-500/40 bg-rose-500/10 text-rose-300"
                                  : "border-amber-500/40 bg-amber-500/10 text-amber-300"
                              }`}
                            >
                              {p.status}
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 text-[11px] text-slate-400">{p.description}</p>
                      </div>
                    </label>

                    <div className="flex shrink-0 flex-col gap-0.5">
                      <button
                        type="button"
                        onClick={() => movePass(idx, -1)}
                        disabled={idx === 0}
                        className="rounded border border-border bg-surface p-0.5 text-slate-400 hover:text-slate-100 disabled:opacity-30"
                        title="Move up"
                      >
                        <ArrowUp className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => movePass(idx, 1)}
                        disabled={idx === orderedPassIds.length - 1}
                        className="rounded border border-border bg-surface p-0.5 text-slate-400 hover:text-slate-100 disabled:opacity-30"
                        title="Move down"
                      >
                        <ArrowDown className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          <section className="rounded-xl border border-border bg-surface p-5 space-y-4">
            <h2 className="text-sm font-semibold text-slate-100">4. Parameters &amp; Output</h2>

            <div className="grid gap-4 sm:grid-cols-2">
              <label className="space-y-1 text-xs">
                <div className="flex justify-between text-slate-300">
                  <span>Cycles</span>
                  <span className="font-mono text-sky-300">{cycles}</span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={5}
                  value={cycles}
                  onChange={(e) => setCycles(Number(e.target.value))}
                  className="w-full accent-sky-400"
                />
              </label>

              <label className="space-y-1 text-xs">
                <div className="flex justify-between text-slate-300">
                  <span>Bogus Code %</span>
                  <span className="font-mono text-sky-300">{bogusPct}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={bogusPct}
                  onChange={(e) => setBogusPct(Number(e.target.value))}
                  className="w-full accent-sky-400"
                />
              </label>

              <label className="space-y-1 text-xs">
                <div className="flex justify-between text-slate-300">
                  <span>Fake Loops / Function</span>
                  <span className="font-mono text-sky-300">{fakeLoops}</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={15}
                  value={fakeLoops}
                  onChange={(e) => setFakeLoops(Number(e.target.value))}
                  className="w-full accent-sky-400"
                />
              </label>

              <label className="space-y-1 text-xs">
                <div className="flex justify-between text-slate-300">
                  <span>MBA Complexity Level</span>
                  <span className="font-mono text-sky-300">{mbaLevel}</span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={5}
                  value={mbaLevel}
                  onChange={(e) => setMbaLevel(Number(e.target.value))}
                  className="w-full accent-sky-400"
                />
              </label>
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <label className="space-y-1 text-xs">
                <span className="text-slate-300">RNG Seed (0 = auto)</span>
                <input
                  value={seed}
                  onChange={(e) => setSeed(e.target.value.replace(/\D/g, ""))}
                  className="w-full rounded-md border border-border bg-[#0b0f17] px-3 py-1.5 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                />
              </label>

              <label className="space-y-1 text-xs">
                <span className="text-slate-300">Output Format</span>
                <select
                  value={outputFormat}
                  onChange={(e) => setOutputFormat(e.target.value as "ll" | "bc")}
                  className="w-full rounded-md border border-border bg-[#0b0f17] px-3 py-1.5 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                >
                  <option value="ll">.ll (LLVM IR Text)</option>
                  <option value="bc">.bc (LLVM Bitcode)</option>
                </select>
              </label>

              <label className="flex cursor-pointer items-center gap-2 self-end pb-1.5 text-xs text-slate-300">
                <input
                  type="checkbox"
                  checked={verifyIr}
                  onChange={(e) => setVerifyIr(e.target.checked)}
                  className="h-3.5 w-3.5 accent-sky-400"
                />
                Verify Output IR
              </label>
            </div>

            <button
              onClick={() => void handleSubmit()}
              disabled={submitting || !preflight || !preflight.compilerAvailable || !preflight.summary.isValid}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-sky-500 px-5 py-3 text-sm font-semibold text-slate-950 transition hover:bg-sky-400 disabled:cursor-not-allowed disabled:opacity-45"
            >
              {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
              {submitting
                ? "Submitting Job..."
                : inputMode === "source"
                  ? "Compile to LLVM IR & Run Pipeline"
                  : "Validate & Run Obfuscation Pipeline"}
            </button>
          </section>
        </div>
      </div>
    </div>
  );
}
