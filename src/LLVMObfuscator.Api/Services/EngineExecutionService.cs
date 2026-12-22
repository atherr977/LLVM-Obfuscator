using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json;
using LLVMObfuscator.Core.Analysis;
using LLVMObfuscator.Core.Models;
using Microsoft.Extensions.Options;

namespace LLVMObfuscator.Api.Services;

public sealed record EngineAvailability(string Mode, bool NativeEngineAvailable, string Description);

public sealed class EngineExecutionService
{
    private readonly EngineSettings _settings;
    private readonly IWebHostEnvironment _env;
    private readonly ILogger<EngineExecutionService> _logger;

    public EngineExecutionService(
        IOptions<EngineSettings> settings,
        IWebHostEnvironment env,
        ILogger<EngineExecutionService> logger)
    {
        _settings = settings.Value;
        _env = env;
        _logger = logger;
    }

    public EngineAvailability ProbeAvailability()
    {
        var configured = _settings.Mode.Trim().ToLowerInvariant();

        if (configured == "docker")
        {
            var ok = IsDockerAvailable() && DoesDockerImageExist(_settings.DockerImage);
            return ok
                ? new("docker", true, $"Sandboxed Docker image '{_settings.DockerImage}' ready.")
                : new("analyzer-only", false, $"Docker mode configured, but Docker or image '{_settings.DockerImage}' is unavailable.");
        }

        if (configured == "local")
        {
            var path = ResolveLocalBinary();
            return path != null
                ? new("local", true, $"Native binary ready: {Path.GetFileName(path)}")
                : new("analyzer-only", false, "Local mode configured, but llvm-obfuscator binary was not found.");
        }

        if (configured == "analyzeronly")
        {
            return new("analyzer-only", false, "Configured in Analyzer-Only mode (preflight, IR diff, CFG & metrics active; C++ pass execution disabled).");
        }

        // Auto mode: prefer Docker sandbox -> Local binary -> Honest Analyzer-Only fallback
        if (IsDockerAvailable() && DoesDockerImageExist(_settings.DockerImage))
        {
            return new("docker", true, $"Sandboxed Docker image '{_settings.DockerImage}' ready.");
        }

        var localBin = ResolveLocalBinary();
        if (localBin != null)
        {
            return new("local", true, $"Local native binary detected: {Path.GetFileName(localBin)}");
        }

        return new(
            "analyzer-only",
            false,
            "Native C++ LLVM engine is not built on this host yet (build via docker/Dockerfile.engine or LLVM 21 dev SDK). Preflight IR validation, CFG extraction, opcode analytics, and job history are fully active."
        );
    }

    public async Task ExecuteJobAsync(ObfuscationJob job, string jobDir, Action<string> log, CancellationToken ct)
    {
        var avail = ProbeAvailability();
        job.EngineMode = avail.Mode;

        var isSourceInput = string.Equals(job.InputKind, "source", StringComparison.OrdinalIgnoreCase);
        var effectiveInFileName = isSourceInput ? "generated.ll" : $"input{job.InputExtension}";
        var inputFile = Path.Combine(jobDir, "in", effectiveInFileName);
        var outExt = job.Options.OutputFormat == "bc" ? ".bc" : ".ll";
        var outputFile = Path.Combine(jobDir, "out", $"output{outExt}");
        var reportFile = Path.Combine(jobDir, "out", "report.txt");
        var metricsFile = Path.Combine(jobDir, "out", "metrics.json");

        log($"Engine probe: mode={avail.Mode} ({avail.Description})");

        if (avail.Mode == "docker")
        {
            await RunInDockerSandboxAsync(job, jobDir, effectiveInFileName, outputFile, reportFile, metricsFile, log, ct);
            return;
        }

        if (avail.Mode == "local")
        {
            var binPath = ResolveLocalBinary()!;
            await RunLocalBinaryAsync(binPath, job, inputFile, outputFile, reportFile, metricsFile, log, ct);
            return;
        }

        if (!_settings.AllowAnalyzerOnlyFallback)
        {
            throw new InvalidOperationException("Native LLVM obfuscation engine is not available on this host.");
        }

        // Honest Analyzer-Only mode: NEVER fabricate fake obfuscation counts!
        // Performs full static IR preflight, copies unmodified input as preview artifact,
        // and records exact baseline metrics with explicit warning.
        log("[INFO] Native llvm-obfuscator binary not found; running in Analyzer-Only preview mode.");
        log("[INFO] Output IR is kept unmodified — no fake obfuscation metrics are generated.");

        await Task.Delay(250, ct);
        File.Copy(inputFile, outputFile, overwrite: true);

        var baseline = job.Preflight?.Metrics ?? new ModuleMetricsDto();
        var report = new ObfuscationMetricsReport
        {
            SchemaVersion = "1.0",
            ModuleName = job.Preflight?.ModuleId ?? job.OriginalFileName,
            TargetTriple = job.Preflight?.TargetTriple ?? "",
            InputFile = job.OriginalFileName,
            OutputFile = job.OutputFileName,
            Seed = job.Options.Seed == 0 ? 1 : job.Options.Seed,
            ElapsedMs = 0,
            VerificationPassed = job.Preflight?.IsValid ?? false,
            VerificationError = job.Preflight?.ErrorMessage ?? "",
            Before = baseline,
            After = baseline,
            Transformations = new TransformationCountsDto(),
            Warnings =
            {
                "Native C++ LLVM obfuscation engine is not built on this server yet.",
                "Real static IR validation, CFG extraction, opcode histogram, and downloads executed successfully.",
                "To run live C++ obfuscation passes, build docker/Dockerfile.engine (LLVM 21) and restart with Docker available."
            },
            SkippedPasses = job.Options.EnabledPasses.Select(p => $"{p}: native engine unavailable on host").ToList()
        };

        job.Metrics = report;
        await File.WriteAllTextAsync(metricsFile, JsonSerializer.Serialize(report, new JsonSerializerOptions { WriteIndented = true }), ct);
        await File.WriteAllTextAsync(reportFile, BuildAnalyzerOnlyTextReport(job, report), ct);

        job.HasOutputArtifact = File.Exists(outputFile);
        job.HasReportArtifact = File.Exists(reportFile);
        job.HasMetricsArtifact = File.Exists(metricsFile);
        log("Static IR analysis, CFG extraction, and JSON report complete.");
    }

    private async Task RunInDockerSandboxAsync(
        ObfuscationJob job,
        string jobDir,
        string effectiveInFileName,
        string outputFile,
        string reportFile,
        string metricsFile,
        Action<string> log,
        CancellationToken ct)
    {
        var inDir = Path.Combine(jobDir, "in");
        var outDir = Path.Combine(jobDir, "out");
        var outExt = job.Options.OutputFormat == "bc" ? ".bc" : ".ll";

        var psi = new ProcessStartInfo
        {
            FileName = "docker",
            UseShellExecute = false,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            CreateNoWindow = true
        };

        // Hardened ephemeral container flags
        var dockerArgs = new[]
        {
            "run", "--rm",
            "--network=none",
            "--read-only",
            "--cap-drop=ALL",
            "--security-opt=no-new-privileges",
            "--cpus=1",
            "--memory=1g",
            "--memory-swap=1g",
            "--pids-limit=64",
            "--tmpfs", "/tmp:rw,noexec,nosuid,size=128m",
            "-v", $"{inDir}:/work/in:ro",
            "-v", $"{outDir}:/work/out:rw",
            _settings.DockerImage,
            $"/work/in/{effectiveInFileName}",
            "-o", $"/work/out/output{outExt}",
            "--report=/work/out/report.txt",
            "--metrics-json=/work/out/metrics.json"
        };

        foreach (var a in dockerArgs) psi.ArgumentList.Add(a);
        foreach (var a in BuildEngineFlags(job.Options)) psi.ArgumentList.Add(a);

        log("Launching hardened Docker sandbox container...");
        await RunProcessWithTimeoutAsync(psi, log, ct);

        await AttachOutputsAsync(job, outputFile, reportFile, metricsFile, ct);
    }

    private async Task RunLocalBinaryAsync(
        string binPath,
        ObfuscationJob job,
        string inputFile,
        string outputFile,
        string reportFile,
        string metricsFile,
        Action<string> log,
        CancellationToken ct)
    {
        var psi = new ProcessStartInfo
        {
            FileName = binPath,
            UseShellExecute = false,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            CreateNoWindow = true
        };

        psi.ArgumentList.Add(inputFile);
        psi.ArgumentList.Add("-o");
        psi.ArgumentList.Add(outputFile);
        psi.ArgumentList.Add($"--report={reportFile}");
        psi.ArgumentList.Add($"--metrics-json={metricsFile}");
        foreach (var a in BuildEngineFlags(job.Options)) psi.ArgumentList.Add(a);

        log($"Executing native binary: {Path.GetFileName(binPath)}");
        await RunProcessWithTimeoutAsync(psi, log, ct);

        await AttachOutputsAsync(job, outputFile, reportFile, metricsFile, ct);
    }

    private static List<string> BuildEngineFlags(ObfuscationRequestOptions opts)
    {
        var set = opts.EnabledPasses.ToHashSet(StringComparer.OrdinalIgnoreCase);
        var flags = new List<string>
        {
            set.Contains("cf") ? "--cf=true" : "--cf=false",
            set.Contains("str") ? "--str=true" : "--str=false",
            set.Contains("bogus") ? "--bogus=true" : "--bogus=false",
            set.Contains("loops") ? "--loops=true" : "--loops=false",
            opts.DecryptStringsAtStartup ? "--decrypt-startup=true" : "--decrypt-startup=false",
            $"--cycles={opts.Cycles}",
            $"--bogus-percent={opts.BogusCodePercentage}",
            $"--fake-loops={opts.FakeLoopCount}",
            $"--mba-level={opts.MbaComplexity}",
            $"--flatten-prob={opts.FlatteningProbability}"
        };

        if (set.Contains("subs")) flags.Add("--subs");
        if (set.Contains("flatten")) flags.Add("--flatten");
        if (set.Contains("mba")) flags.Add("--mba");
        if (set.Contains("indirect")) flags.Add("--indirect");
        if (set.Contains("const-obf")) flags.Add("--const-obf");
        if (set.Contains("anti-debug")) flags.Add("--anti-debug");
        if (!opts.VerifyIr) flags.Add("--no-verify");
        if (opts.Seed > 0) flags.Add($"--seed={opts.Seed}");
        if (opts.TargetFunctions.Count > 0)
            flags.Add($"--functions={string.Join(",", opts.TargetFunctions)}");

        return flags;
    }

    private async Task RunProcessWithTimeoutAsync(ProcessStartInfo psi, Action<string> log, CancellationToken ct)
    {
        using var proc = new Process { StartInfo = psi };
        var stderr = new StringBuilder();

        proc.OutputDataReceived += (_, e) => { if (!string.IsNullOrEmpty(e.Data)) log(e.Data); };
        proc.ErrorDataReceived += (_, e) =>
        {
            if (!string.IsNullOrEmpty(e.Data))
            {
                stderr.AppendLine(e.Data);
                log($"[stderr] {e.Data}");
            }
        };

        proc.Start();
        proc.BeginOutputReadLine();
        proc.BeginErrorReadLine();

        using var timeoutCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeoutCts.CancelAfter(TimeSpan.FromSeconds(Math.Clamp(_settings.TimeoutSeconds, 10, 300)));

        try
        {
            await proc.WaitForExitAsync(timeoutCts.Token);
        }
        catch (OperationCanceledException)
        {
            try { proc.Kill(entireProcessTree: true); } catch { }
            if (ct.IsCancellationRequested) throw;
            throw new TimeoutException($"Engine exceeded {_settings.TimeoutSeconds}s execution limit.");
        }

        if (proc.ExitCode == 2)
        {
            throw new InvalidOperationException($"LLVM IR verification failed after transformation (exit code 2). {stderr}");
        }
        if (proc.ExitCode != 0)
        {
            throw new InvalidOperationException($"Engine exited with code {proc.ExitCode}. {stderr}");
        }
    }

    private static async Task AttachOutputsAsync(
        ObfuscationJob job,
        string outputFile,
        string reportFile,
        string metricsFile,
        CancellationToken ct)
    {
        job.HasOutputArtifact = File.Exists(outputFile);
        job.HasReportArtifact = File.Exists(reportFile);
        job.HasMetricsArtifact = File.Exists(metricsFile);

        if (job.HasMetricsArtifact)
        {
            var json = await File.ReadAllTextAsync(metricsFile, ct);
            job.Metrics = JsonSerializer.Deserialize<ObfuscationMetricsReport>(json, new JsonSerializerOptions
            {
                PropertyNameCaseInsensitive = true
            });
        }
    }

    private string? ResolveLocalBinary()
    {
        if (!string.IsNullOrWhiteSpace(_settings.LocalBinaryPath) && File.Exists(_settings.LocalBinaryPath))
            return Path.GetFullPath(_settings.LocalBinaryPath);

        var exeName = RuntimeInformation.IsOSPlatform(OSPlatform.Windows) ? "llvm-obfuscator.exe" : "llvm-obfuscator";
        var candidates = new[]
        {
            Path.Combine(_env.ContentRootPath, exeName),
            Path.Combine(_env.ContentRootPath, "..", "..", "output", exeName),
            Path.Combine(_env.ContentRootPath, "..", "..", "build", "bin", exeName)
        };

        foreach (var c in candidates)
        {
            var full = Path.GetFullPath(c);
            if (File.Exists(full)) return full;
        }
        return null;
    }

    private static bool IsDockerAvailable()
    {
        try
        {
            using var p = Process.Start(new ProcessStartInfo("docker", "version --format {{.Server.Version}}")
            {
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                UseShellExecute = false,
                CreateNoWindow = true
            });
            if (p == null) return false;
            return p.WaitForExit(1500) && p.ExitCode == 0;
        }
        catch
        {
            return false;
        }
    }

    private static bool DoesDockerImageExist(string image)
    {
        try
        {
            var psi = new ProcessStartInfo("docker")
            {
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                UseShellExecute = false,
                CreateNoWindow = true
            };
            psi.ArgumentList.Add("image");
            psi.ArgumentList.Add("inspect");
            psi.ArgumentList.Add(image);
            using var p = Process.Start(psi);
            if (p == null) return false;
            return p.WaitForExit(2000) && p.ExitCode == 0;
        }
        catch
        {
            return false;
        }
    }

    private static string BuildAnalyzerOnlyTextReport(ObfuscationJob job, ObfuscationMetricsReport r)
    {
        return $"""
            ==============================================================================
                           LLVM OBFUSCATOR WEB PLATFORM — ANALYSIS REPORT
            ==============================================================================
            Mode:                    ANALYZER-ONLY (Native C++ engine not built on host)
            Input File:              {job.OriginalFileName}
            Target Triple:           {r.TargetTriple}
            SHA-256:                 {job.InputSha256}
            Preset / Passes:         {job.Options.Preset} [{string.Join(", ", job.Options.EnabledPasses)}]
            IR Preflight Valid:      {r.VerificationPassed}
            ------------------------------------------------------------------------------
            BASELINE MODULE METRICS
            ------------------------------------------------------------------------------
            Functions:               {r.Before.Functions}
            Basic Blocks:            {r.Before.BasicBlocks}
            CFG Edges:               {r.Before.Edges}
            Instructions:            {r.Before.Instructions}
            Cyclomatic Complexity:   {r.Before.CyclomaticComplexity}
            Global Variables:        {r.Before.Globals}
            String Globals:          {r.Before.StringGlobals}
            ------------------------------------------------------------------------------
            NOTES
            ------------------------------------------------------------------------------
            To execute real C++ LLVM IR obfuscation passes inside a Docker sandbox:
              docker build -f docker/Dockerfile.engine -t llvm-obfuscator-engine:latest .
            ==============================================================================
            """;
    }
}
