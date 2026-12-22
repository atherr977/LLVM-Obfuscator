using System.Threading.Channels;
using LLVMObfuscator.Core.Analysis;
using LLVMObfuscator.Core.Models;
using Microsoft.Extensions.Options;

namespace LLVMObfuscator.Api.Services;

public sealed class JobQueue
{
    private readonly Channel<string> _channel;

    public JobQueue(int capacity = 64)
    {
        _channel = Channel.CreateBounded<string>(new BoundedChannelOptions(capacity)
        {
            FullMode = BoundedChannelFullMode.Wait
        });
    }

    public int ApproximateDepth => _channel.Reader.CanCount ? _channel.Reader.Count : 0;

    public ValueTask EnqueueAsync(string jobId, CancellationToken ct = default)
        => _channel.Writer.WriteAsync(jobId, ct);

    public IAsyncEnumerable<string> DequeueAllAsync(CancellationToken ct)
        => _channel.Reader.ReadAllAsync(ct);
}

public sealed class ObfuscationWorker : BackgroundService
{
    private readonly JobQueue _queue;
    private readonly JobStore _store;
    private readonly CompilerAdapterService _compiler;
    private readonly EngineExecutionService _engine;
    private readonly EngineSettings _settings;
    private readonly ILogger<ObfuscationWorker> _logger;

    public ObfuscationWorker(
        JobQueue queue,
        JobStore store,
        CompilerAdapterService compiler,
        EngineExecutionService engine,
        IOptions<EngineSettings> settings,
        ILogger<ObfuscationWorker> logger)
    {
        _queue = queue;
        _store = store;
        _compiler = compiler;
        _engine = engine;
        _settings = settings.Value;
        _logger = logger;
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        var maxWorkers = Math.Clamp(_settings.MaxConcurrentJobs, 1, 4);
        var semaphore = new SemaphoreSlim(maxWorkers, maxWorkers);

        await foreach (var jobId in _queue.DequeueAllAsync(stoppingToken))
        {
            await semaphore.WaitAsync(stoppingToken);
            _ = Task.Run(async () =>
            {
                try
                {
                    await ProcessJobAsync(jobId, stoppingToken);
                }
                finally
                {
                    semaphore.Release();
                }
            }, stoppingToken);
        }
    }

    private async Task ProcessJobAsync(string jobId, CancellationToken hostCt)
    {
        var job = _store.Get(jobId);
        if (job == null) return;

        var jobCt = _store.RegisterCancellation(jobId);
        using var linked = CancellationTokenSource.CreateLinkedTokenSource(hostCt, jobCt);
        var jobDir = _store.GetJobDirectory(job.Id);

        try
        {
            job.StartedAt = DateTimeOffset.UtcNow;
            job.Status = JobStatus.Validating;
            job.Progress = 10;
            job.StageMessage = "Upload completed — inspecting input";
            _store.UpdateAndPublish(job, $"Started job {job.Id} ({job.OriginalFileName}, kind={job.InputKind}, lang={job.DetectedLanguage})");

            // Step A (Option B): Compile source code -> LLVM IR (.ll)
            if (string.Equals(job.InputKind, "source", StringComparison.OrdinalIgnoreCase))
            {
                var srcPath = Path.Combine(jobDir, "in", $"source{job.InputExtension}");
                var genIrPath = Path.Combine(jobDir, "in", "generated.ll");

                job.StageMessage = $"Language detected: {job.DetectedLanguage} — compiling to LLVM IR...";
                job.Progress = 25;
                _store.UpdateAndPublish(job, $"Compilation started ({job.DetectedLanguage} -> LLVM IR)");

                var compile = await _compiler.CompileToLlvmIrAsync(job.DetectedLanguage, srcPath, genIrPath, linked.Token);
                job.CompilerUsed = compile.CompilerUsed;
                job.CompilerDiagnostics = compile.Diagnostics;
                job.CompilationElapsedMs = compile.ElapsedMs;

                if (!compile.Success)
                {
                    job.CompilerStatus = "failed";
                    throw new InvalidOperationException(compile.ErrorMessage ?? "Compilation failed.");
                }

                job.CompilerStatus = "succeeded";
                job.HasGeneratedIrArtifact = true;
                job.Progress = 40;
                job.StageMessage = $"LLVM IR generated via {compile.CompilerUsed} ({compile.ElapsedMs:0} ms)";
                _store.UpdateAndPublish(job, $"Compilation succeeded using {compile.CompilerUsed} in {compile.ElapsedMs:0.0} ms");

                if (!string.IsNullOrWhiteSpace(compile.Diagnostics))
                {
                    _store.UpdateAndPublish(job, $"Compiler diagnostics: {compile.Diagnostics}");
                }

                // Validate generated IR
                var genBytes = await File.ReadAllBytesAsync(genIrPath, linked.Token);
                var preflight = IrAnalyzer.AnalyzeBytes(genBytes, "generated.ll");
                job.Preflight = preflight;
                if (!preflight.IsValid)
                {
                    throw new InvalidOperationException($"Generated LLVM IR failed validation: {preflight.ErrorMessage}");
                }

                job.Progress = 50;
                job.StageMessage = "Generated LLVM IR validated";
                _store.UpdateAndPublish(job, $"IR validated: {preflight.Metrics.Functions} functions, {preflight.Metrics.BasicBlocks} blocks, {preflight.Metrics.Instructions} instructions, CC={preflight.Metrics.CyclomaticComplexity}");
            }
            else
            {
                job.CompilerStatus = "not-needed";
                job.CompilerUsed = "Direct IR";
                job.Progress = 30;
                job.StageMessage = "LLVM IR validation completed";
                _store.UpdateAndPublish(job, "Direct LLVM IR upload validated — skipping frontend compilation.");
            }

            // Step B (Unified Pipeline): Execute obfuscation engine
            job.Status = JobStatus.Running;
            job.Progress = 60;
            job.StageMessage = "Obfuscation started";
            _store.UpdateAndPublish(job, $"Passes: {string.Join(" -> ", job.Options.EnabledPasses)}");

            await _engine.ExecuteJobAsync(
                job,
                jobDir,
                line =>
                {
                    job.Progress = Math.Min(90, job.Progress + 4);
                    _store.UpdateAndPublish(job, line);
                },
                linked.Token);

            // Step C: Verification & completion
            job.Status = JobStatus.Verifying;
            job.Progress = 95;
            job.StageMessage = "Output verification completed";
            _store.UpdateAndPublish(job, $"Verification status: {(job.Metrics?.VerificationPassed == true ? "PASSED" : "CHECK")}");

            job.Status = JobStatus.Completed;
            job.Progress = 100;
            job.CompletedAt = DateTimeOffset.UtcNow;
            job.StageMessage = job.EngineMode == "analyzer-only"
                ? "Completed (IR analyzed — native engine not built on host)"
                : "Completed successfully";
            _store.UpdateAndPublish(job, "Job finished.");
        }
        catch (OperationCanceledException)
        {
            job.Status = JobStatus.Cancelled;
            job.StageMessage = "Cancelled by user";
            job.CompletedAt = DateTimeOffset.UtcNow;
            _store.UpdateAndPublish(job, "Job cancelled.");
        }
        catch (TimeoutException ex)
        {
            job.Status = JobStatus.TimedOut;
            job.ErrorMessage = ex.Message;
            job.StageMessage = "Execution timed out";
            job.CompletedAt = DateTimeOffset.UtcNow;
            _store.UpdateAndPublish(job, $"[ERROR] {ex.Message}");
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Job {JobId} failed", jobId);
            job.Status = JobStatus.Failed;
            job.ErrorMessage = ex.Message;
            job.StageMessage = "Failed";
            job.CompletedAt = DateTimeOffset.UtcNow;
            _store.UpdateAndPublish(job, $"[ERROR] {ex.Message}");
        }
        finally
        {
            _store.CleanupCancellation(jobId);
        }
    }
}

public sealed class ArtifactCleanupService : BackgroundService
{
    private readonly JobStore _store;
    private readonly EngineSettings _settings;
    private readonly ILogger<ArtifactCleanupService> _logger;

    public ArtifactCleanupService(JobStore store, IOptions<EngineSettings> settings, ILogger<ArtifactCleanupService> logger)
    {
        _store = store;
        _settings = settings.Value;
        _logger = logger;
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        var ttl = TimeSpan.FromMinutes(Math.Max(15, _settings.ArtifactTtlMinutes));
        while (!stoppingToken.IsCancellationRequested)
        {
            await Task.Delay(TimeSpan.FromMinutes(10), stoppingToken);
            var purged = _store.PurgeExpired(ttl);
            if (purged > 0)
            {
                _logger.LogInformation("Purged {Count} expired job directories", purged);
            }
        }
    }
}
