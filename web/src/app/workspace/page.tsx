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
  Loader2,
  X,
  RefreshCw,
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
      .catch((e) => setError(e instanceof Error ? e.message : "Failed to connect to backend API."));
  }, []);

  const clearSelection = () => {
    setSelectedFile(null);
    setSelectedSampleId(null);
    setPreflight(null);
    setTargetFunctions(new Set());
    setError(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const switchMode = (mode: "llvm-ir" | "source") => {
    setInputMode(mode);
    clearSelection();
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
    if (fileInputRef.current) fileInputRef.current.value = "";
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
      setError("Upload a file or select a sample first.");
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
  const selectedSample = selectedSampleId ? samples.find((s) => s.id === selectedSampleId) ?? null : null;
  const activeFileName = selectedFile?.name ?? selectedSample?.fileName ?? null;
  const activeFileSize = selectedFile?.size ?? selectedSample?.sizeBytes ?? null;

  const passMap = new Map(passes.map((p) => [p.id, p]));
  const sourceLangs = languages.filter((l) => l.id !== "llvm-ir");

  const validationState = preflightLoading
    ? "validating"
    : preflight?.summary.isValid && preflight.compilerAvailable
      ? "ready"
      : preflight || error
        ? "invalid"
        : "idle";

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-border pb-5">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-zinc-100">Workspace</h1>
          <p className="mt-1 text-sm text-zinc-400">
            Pick direct LLVM IR or a source file, order your passes, and run a verified job.
          </p>
        </div>

        {/* Clean segmented mode toggle */}
        <div className="inline-flex rounded-md border border-border bg-surface p-0.5 text-xs">
          <button
            type="button"
            onClick={() => switchMode("llvm-ir")}
            className={`inline-flex items-center gap-1.5 rounded px-3 py-1.5 font-medium transition ${
              inputMode === "llvm-ir"
                ? "bg-elevated text-zinc-100"
                : "text-zinc-400 hover:text-zinc-200"
            }`}
          >
            <FileCode2 className="h-3.5 w-3.5" />
            LLVM IR (.ll / .bc)
          </button>
          <button
            type="button"
            onClick={() => switchMode("source")}
            className={`inline-flex items-center gap-1.5 rounded px-3 py-1.5 font-medium transition ${
              inputMode === "source"
                ? "bg-elevated text-zinc-100"
                : "text-zinc-400 hover:text-zinc-200"
            }`}
          >
            <Code2 className="h-3.5 w-3.5" />
            Source (.c / .cpp / .py)
          </button>
        </div>
      </div>

      {error && (
        <div className="flex items-start gap-2.5 rounded-md border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
          <span className="break-words">{error}</span>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[1.02fr_1.2fr]">
        {/* Left column: Input + Validation */}
        <div className="space-y-6">
          <section className="rounded-lg border border-border bg-surface p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-zinc-100">
                1. {inputMode === "llvm-ir" ? "Input IR file" : "Input source file"}
              </h2>
              {activeFileName && (
                <span className="font-mono text-[11px] text-amber-400">
                  {selectedFile ? "file attached" : "sample selected"}
                </span>
              )}
            </div>

            <input
              ref={fileInputRef}
              type="file"
              accept={acceptExt}
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleFilePick(f);
                // Reset input value so re-uploading the same file triggers onChange
                e.target.value = "";
              }}
            />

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
              className={`cursor-pointer rounded-md border border-dashed transition ${
                dragging
                  ? "border-amber-400 bg-amber-500/10 p-7"
                  : activeFileName
                    ? validationState === "ready"
                      ? "border-emerald-500/50 bg-emerald-500/[0.04] p-4"
                      : validationState === "invalid"
                        ? "border-rose-500/50 bg-rose-500/[0.04] p-4"
                        : "border-amber-500/50 bg-amber-500/[0.04] p-4"
                    : "border-border bg-canvas p-7 text-center hover:border-zinc-500"
              }`}
            >
              {activeFileName ? (
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <span
                      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded border ${
                        validationState === "ready"
                          ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-400"
                          : validationState === "invalid"
                            ? "border-rose-500/40 bg-rose-500/10 text-rose-400"
                            : "border-amber-500/40 bg-amber-500/10 text-amber-400"
                      }`}
                    >
                      {validationState === "validating" ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : validationState === "ready" ? (
                        <CheckCircle2 className="h-4 w-4" />
                      ) : validationState === "invalid" ? (
                        <AlertTriangle className="h-4 w-4" />
                      ) : (
                        <FileCode2 className="h-4 w-4" />
                      )}
                    </span>

                    <div className="min-w-0">
                      <p className="truncate font-mono text-sm font-medium text-zinc-100" title={activeFileName}>
                        {activeFileName}
                      </p>
                      <p className="font-mono text-[11px] text-zinc-400">
                        {activeFileSize !== null ? formatBytes(activeFileSize) : "—"} ·{" "}
                        {validationState === "validating" ? (
                          <span className="text-amber-300">uploaded · validating…</span>
                        ) : validationState === "ready" ? (
                          <span className="text-emerald-400">uploaded · ready</span>
                        ) : validationState === "invalid" ? (
                          <span className="text-rose-400">uploaded · check error below</span>
                        ) : (
                          "uploaded"
                        )}
                      </p>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        fileInputRef.current?.click();
                      }}
                      className="inline-flex items-center gap-1 rounded border border-border bg-elevated px-2.5 py-1 text-[11px] font-medium text-zinc-300 hover:border-zinc-500 hover:text-zinc-100"
                    >
                      <RefreshCw className="h-3 w-3" />
                      Replace
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        clearSelection();
                      }}
                      className="inline-flex items-center justify-center rounded border border-border bg-elevated p-1 text-zinc-400 hover:border-rose-500/50 hover:text-rose-300"
                      title="Remove file"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-col items-center">
                  <Upload className="mb-2.5 h-6 w-6 text-zinc-400" />
                  <p className="text-sm font-medium text-zinc-200">
                    Drop a file here, or <span className="text-amber-400 underline underline-offset-2">browse</span>
                  </p>
                  <p className="mt-1 font-mono text-[11px] text-zinc-500">
                    {inputMode === "llvm-ir"
                      ? ".ll, .bc · static validation only"
                      : ".c, .cpp, .py, .rs, .m, .mm, .cu · never executed"}
                  </p>
                </div>
              )}
            </div>

            {inputMode === "source" && sourceLangs.length > 0 && (
              <div className="space-y-2 pt-1">
                <div className="font-mono text-[10px] uppercase tracking-wider text-zinc-500">
                  Compiler availability
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {sourceLangs.map((l) => (
                    <span
                      key={l.id}
                      title={`${l.compilerName}: ${l.compilerPath}${l.notes ? ` — ${l.notes}` : ""}`}
                      className={`inline-flex items-center gap-1.5 rounded border px-2 py-0.5 font-mono text-[10px] ${
                        l.availableOnHost
                          ? "border-border bg-elevated text-zinc-300"
                          : "border-border/60 bg-canvas text-zinc-600"
                      }`}
                    >
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${l.availableOnHost ? "bg-emerald-400" : "bg-zinc-600"}`}
                      />
                      {l.name}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {filteredSamples.length > 0 && (
              <div className="space-y-2 pt-1">
                <div className="font-mono text-[10px] uppercase tracking-wider text-zinc-500">
                  Sample files
                </div>
                <div className="grid gap-2 sm:grid-cols-2">
                  {filteredSamples.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => handleSamplePick(s.id)}
                      className={`rounded-md border p-2.5 text-left transition ${
                        selectedSampleId === s.id
                          ? "border-amber-500/70 bg-amber-500/[0.06]"
                          : "border-border bg-canvas hover:border-zinc-600"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate font-mono text-xs font-medium text-zinc-200">{s.fileName}</span>
                        <span className="shrink-0 font-mono text-[10px] text-zinc-500">
                          {formatBytes(s.sizeBytes)}
                        </span>
                      </div>
                      <p className="mt-1 line-clamp-2 text-[11px] leading-4 text-zinc-500">{s.description}</p>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </section>

          {/* Validation Card */}
          <section className="rounded-lg border border-border bg-surface p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-zinc-100">2. Detection &amp; validation</h2>
              {preflightLoading && (
                <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-amber-400">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" /> checking…
                </span>
              )}
              {!preflightLoading && preflight && preflight.summary.isValid && preflight.compilerAvailable && (
                <span className="font-mono text-[11px] text-emerald-400">ready · {preflight.languageName}</span>
              )}
            </div>

            {!activeFileName && !preflight ? (
              <p className="text-xs text-zinc-500">
                Upload a file or choose a sample to detect its language, check compiler availability, and inspect metrics.
              </p>
            ) : !preflight ? (
              <div className="rounded-md border border-border bg-canvas p-3 font-mono text-[11px] text-zinc-400">
                <div>
                  file: <span className="text-zinc-100">{activeFileName}</span>{" "}
                  {activeFileSize !== null && <span>({formatBytes(activeFileSize)})</span>}
                </div>
                <div className="mt-1 text-zinc-500">
                  {preflightLoading ? "running server preflight…" : "waiting for valid preflight response"}
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="space-y-1 rounded-md border border-border bg-canvas p-3 font-mono text-[11px] text-zinc-400">
                  <div className="truncate">
                    file: <span className="text-zinc-100">{activeFileName ?? preflight.summary.moduleId}</span> (
                    {formatBytes(preflight.summary.sizeBytes)}, {preflight.summary.lineCount} lines)
                  </div>
                  <div>
                    language: <span className="text-zinc-200">{preflight.languageName}</span> · adapter:{" "}
                    <span className="text-amber-400">{preflight.compilerName}</span>
                  </div>
                  {preflight.summary.targetTriple && (
                    <div>
                      triple: <span className="text-zinc-300">{preflight.summary.targetTriple}</span>
                    </div>
                  )}
                </div>

                {preflight.inputKind === "llvm-ir" && (
                  <div className="grid grid-cols-2 gap-px overflow-hidden rounded-md border border-border bg-border sm:grid-cols-4">
                    {[
                      ["functions", preflight.summary.metrics.functions],
                      ["blocks", preflight.summary.metrics.basicBlocks],
                      ["instructions", preflight.summary.metrics.instructions],
                      ["cyclomatic cc", preflight.summary.metrics.cyclomaticComplexity],
                    ].map(([label, val]) => (
                      <div key={String(label)} className="bg-canvas px-3 py-2.5">
                        <div className="font-mono text-[10px] text-zinc-500">{label}</div>
                        <div className="mt-0.5 font-mono text-lg font-semibold text-zinc-100">{val}</div>
                      </div>
                    ))}
                  </div>
                )}

                {preflight.summary.functions.length > 0 && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-zinc-300">Target functions (optional)</span>
                      <span className="font-mono text-[11px] text-zinc-500">
                        {targetFunctions.size === 0 ? "all" : `${targetFunctions.size} selected`}
                      </span>
                    </div>
                    <div className="code-scroll max-h-40 space-y-0.5 overflow-auto rounded-md border border-border bg-canvas p-1.5">
                      {preflight.summary.functions.map((fn) => (
                        <label
                          key={fn.name}
                          className="flex cursor-pointer items-center justify-between rounded px-2 py-1.5 text-xs hover:bg-elevated"
                        >
                          <span className="flex items-center gap-2 font-mono text-zinc-200">
                            <input
                              type="checkbox"
                              checked={targetFunctions.has(fn.name)}
                              onChange={() => toggleFunction(fn.name)}
                              className="h-3.5 w-3.5 accent-amber-500"
                            />
                            @{fn.name}
                          </span>
                          <span className="font-mono text-[10px] text-zinc-500">
                            {fn.basicBlocks} bb · {fn.instructions} op · cc={fn.cyclomaticComplexity}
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

        {/* Right column: Passes + Parameters */}
        <div className="space-y-6">
          <section className="rounded-lg border border-border bg-surface p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-zinc-100">3. Pass pipeline</h2>
              <div className="flex gap-1">
                {["Basic", "Standard", "Aggressive", "Custom"].map((name) => (
                  <button
                    key={name}
                    type="button"
                    onClick={() => applyPreset(name)}
                    className={`rounded border px-2 py-1 text-[11px] font-medium transition ${
                      preset === name
                        ? "border-amber-500/60 bg-amber-500/10 text-amber-300"
                        : "border-border bg-canvas text-zinc-400 hover:text-zinc-200"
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
                    className={`flex items-center justify-between gap-3 rounded-md border px-3 py-2.5 transition ${
                      quarantined
                        ? "border-border/50 bg-canvas opacity-50"
                        : enabled
                          ? "border-zinc-600 bg-elevated"
                          : "border-border bg-canvas/60"
                    }`}
                  >
                    <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-2.5">
                      <input
                        type="checkbox"
                        disabled={quarantined}
                        checked={enabled && !quarantined}
                        onChange={() => togglePass(p.id, quarantined)}
                        className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-amber-500"
                      />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-medium text-zinc-100">{p.name}</span>
                          <code className="font-mono text-[10px] text-amber-400/90">{p.shortFlag}</code>
                          {p.status !== "Verified" && (
                            <span
                              className={`rounded border px-1.5 font-mono text-[9px] ${
                                quarantined
                                  ? "border-rose-500/30 bg-rose-500/10 text-rose-300"
                                  : "border-amber-500/30 bg-amber-500/10 text-amber-300"
                              }`}
                            >
                              {p.status}
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 text-[11px] text-zinc-500">{p.description}</p>
                      </div>
                    </label>

                    <div className="flex shrink-0 flex-col gap-0.5">
                      <button
                        type="button"
                        onClick={() => movePass(idx, -1)}
                        disabled={idx === 0}
                        className="rounded border border-border bg-surface p-0.5 text-zinc-400 hover:text-zinc-100 disabled:opacity-25"
                        title="Move up"
                      >
                        <ArrowUp className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => movePass(idx, 1)}
                        disabled={idx === orderedPassIds.length - 1}
                        className="rounded border border-border bg-surface p-0.5 text-zinc-400 hover:text-zinc-100 disabled:opacity-25"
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

          <section className="rounded-lg border border-border bg-surface p-5 space-y-4">
            <h2 className="text-sm font-semibold text-zinc-100">4. Parameters &amp; output</h2>

            <div className="grid gap-4 sm:grid-cols-2">
              <label className="space-y-1 text-xs">
                <div className="flex justify-between text-zinc-400">
                  <span>Cycles</span>
                  <span className="font-mono text-zinc-200">{cycles}</span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={5}
                  value={cycles}
                  onChange={(e) => setCycles(Number(e.target.value))}
                  className="w-full accent-amber-500"
                />
              </label>

              <label className="space-y-1 text-xs">
                <div className="flex justify-between text-zinc-400">
                  <span>Bogus code %</span>
                  <span className="font-mono text-zinc-200">{bogusPct}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={bogusPct}
                  onChange={(e) => setBogusPct(Number(e.target.value))}
                  className="w-full accent-amber-500"
                />
              </label>

              <label className="space-y-1 text-xs">
                <div className="flex justify-between text-zinc-400">
                  <span>Fake loops / function</span>
                  <span className="font-mono text-zinc-200">{fakeLoops}</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={15}
                  value={fakeLoops}
                  onChange={(e) => setFakeLoops(Number(e.target.value))}
                  className="w-full accent-amber-500"
                />
              </label>

              <label className="space-y-1 text-xs">
                <div className="flex justify-between text-zinc-400">
                  <span>MBA level</span>
                  <span className="font-mono text-zinc-200">{mbaLevel}</span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={5}
                  value={mbaLevel}
                  onChange={(e) => setMbaLevel(Number(e.target.value))}
                  className="w-full accent-amber-500"
                />
              </label>
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <label className="space-y-1 text-xs">
                <span className="text-zinc-400">Seed (0 = auto)</span>
                <input
                  value={seed}
                  onChange={(e) => setSeed(e.target.value.replace(/\D/g, ""))}
                  className="w-full rounded border border-border bg-canvas px-3 py-1.5 font-mono text-xs text-zinc-100 focus:border-amber-500 focus:outline-none"
                />
              </label>

              <label className="space-y-1 text-xs">
                <span className="text-zinc-400">Output</span>
                <select
                  value={outputFormat}
                  onChange={(e) => setOutputFormat(e.target.value as "ll" | "bc")}
                  className="w-full rounded border border-border bg-canvas px-3 py-1.5 font-mono text-xs text-zinc-100 focus:border-amber-500 focus:outline-none"
                >
                  <option value="ll">.ll (text IR)</option>
                  <option value="bc">.bc (bitcode)</option>
                </select>
              </label>

              <label className="flex cursor-pointer items-center gap-2 self-end pb-1.5 text-xs text-zinc-300">
                <input
                  type="checkbox"
                  checked={verifyIr}
                  onChange={(e) => setVerifyIr(e.target.checked)}
                  className="h-3.5 w-3.5 accent-amber-500"
                />
                verifyModule
              </label>
            </div>

            <button
              type="button"
              onClick={() => void handleSubmit()}
              disabled={submitting || !preflight || !preflight.compilerAvailable || !preflight.summary.isValid}
              className="flex w-full items-center justify-center gap-2 rounded-md bg-zinc-100 px-5 py-2.5 text-sm font-medium text-zinc-950 transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
              {submitting
                ? "Submitting…"
                : inputMode === "source"
                  ? "Compile & run obfuscation"
                  : "Run obfuscation pipeline"}
            </button>
          </section>
        </div>
      </div>
    </div>
  );
}
