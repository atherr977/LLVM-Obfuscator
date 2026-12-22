using System.Collections.Concurrent;
using System.Runtime.CompilerServices;
using System.Text.Json;
using System.Threading.Channels;
using LLVMObfuscator.Core.Models;

namespace LLVMObfuscator.Api.Services;

public sealed class JobStore
{
    private readonly string _jobsRoot;
    private readonly ConcurrentDictionary<string, ObfuscationJob> _jobs = new();
    private readonly ConcurrentDictionary<string, CancellationTokenSource> _cancellations = new();
    private readonly ConcurrentDictionary<string, ConcurrentBag<Channel<JobProgressEvent>>> _subscribers = new();
    private readonly JsonSerializerOptions _jsonOptions = new() { WriteIndented = true, PropertyNameCaseInsensitive = true };

    public string JobsRoot => _jobsRoot;

    public JobStore(IWebHostEnvironment env)
    {
        _jobsRoot = Path.Combine(env.ContentRootPath, "App_Data", "jobs");
        Directory.CreateDirectory(_jobsRoot);
        LoadExistingJobs();
    }

    public string GetJobDirectory(string jobId)
    {
        if (!IsSafeJobId(jobId))
            throw new ArgumentException("Invalid job identifier.");
        return Path.Combine(_jobsRoot, jobId);
    }

    public static bool IsSafeJobId(string jobId)
        => jobId.Length is >= 8 and <= 64 && jobId.All(c => char.IsLetterOrDigit(c));

    public ObfuscationJob CreateJob(ObfuscationJob job)
    {
        var dir = GetJobDirectory(job.Id);
        Directory.CreateDirectory(Path.Combine(dir, "in"));
        Directory.CreateDirectory(Path.Combine(dir, "out"));
        _jobs[job.Id] = job;
        PersistJob(job);
        return job;
    }

    public ObfuscationJob? Get(string jobId)
        => IsSafeJobId(jobId) && _jobs.TryGetValue(jobId, out var job) ? job : null;

    public IReadOnlyList<ObfuscationJob> ListRecent(int take = 50)
        => _jobs.Values
            .OrderByDescending(j => j.CreatedAt)
            .Take(Math.Clamp(take, 1, 200))
            .ToList();

    public void UpdateAndPublish(ObfuscationJob job, string? logLine = null)
    {
        if (!string.IsNullOrEmpty(logLine))
        {
            lock (job.Logs)
            {
                if (job.Logs.Count < 300)
                {
                    job.Logs.Add($"[{DateTimeOffset.UtcNow:HH:mm:ss}] {logLine}");
                }
            }
        }

        PersistJob(job);

        var evt = new JobProgressEvent(job.Id, job.Status, job.Progress, job.StageMessage, logLine, DateTimeOffset.UtcNow);
        if (_subscribers.TryGetValue(job.Id, out var bag))
        {
            foreach (var ch in bag)
            {
                ch.Writer.TryWrite(evt);
                if (job.Status is JobStatus.Completed or JobStatus.Failed or JobStatus.TimedOut or JobStatus.Cancelled)
                {
                    ch.Writer.TryComplete();
                }
            }
        }
    }

    public async IAsyncEnumerable<JobProgressEvent> SubscribeAsync(
        string jobId,
        [EnumeratorCancellation] CancellationToken ct)
    {
        var job = Get(jobId);
        if (job == null) yield break;

        yield return new JobProgressEvent(job.Id, job.Status, job.Progress, job.StageMessage, null, DateTimeOffset.UtcNow);

        if (job.Status is JobStatus.Completed or JobStatus.Failed or JobStatus.TimedOut or JobStatus.Cancelled)
            yield break;

        var channel = Channel.CreateUnbounded<JobProgressEvent>();
        var bag = _subscribers.GetOrAdd(jobId, _ => new ConcurrentBag<Channel<JobProgressEvent>>());
        bag.Add(channel);

        await foreach (var item in channel.Reader.ReadAllAsync(ct))
        {
            yield return item;
        }
    }

    public CancellationToken RegisterCancellation(string jobId)
    {
        var cts = new CancellationTokenSource();
        _cancellations[jobId] = cts;
        return cts.Token;
    }

    public bool Cancel(string jobId)
    {
        if (_cancellations.TryGetValue(jobId, out var cts))
        {
            cts.Cancel();
            return true;
        }
        return false;
    }

    public void CleanupCancellation(string jobId)
    {
        if (_cancellations.TryRemove(jobId, out var cts))
        {
            cts.Dispose();
        }
    }

    public bool Delete(string jobId)
    {
        if (!IsSafeJobId(jobId)) return false;
        Cancel(jobId);
        _jobs.TryRemove(jobId, out _);
        _subscribers.TryRemove(jobId, out _);
        var dir = GetJobDirectory(jobId);
        if (Directory.Exists(dir))
        {
            Directory.Delete(dir, recursive: true);
        }
        return true;
    }

    public int PurgeExpired(TimeSpan ttl)
    {
        var cutoff = DateTimeOffset.UtcNow - ttl;
        var expired = _jobs.Values
            .Where(j => j.CompletedAt != null && j.CompletedAt < cutoff)
            .Select(j => j.Id)
            .ToList();

        foreach (var id in expired)
        {
            Delete(id);
        }
        return expired.Count;
    }

    private void PersistJob(ObfuscationJob job)
    {
        try
        {
            var metaPath = Path.Combine(GetJobDirectory(job.Id), "job.json");
            var json = JsonSerializer.Serialize(job, _jsonOptions);
            File.WriteAllText(metaPath, json);
        }
        catch
        {
            // Non-fatal in transient cleanup races
        }
    }

    private void LoadExistingJobs()
    {
        foreach (var dir in Directory.GetDirectories(_jobsRoot))
        {
            var metaPath = Path.Combine(dir, "job.json");
            if (!File.Exists(metaPath)) continue;
            try
            {
                var job = JsonSerializer.Deserialize<ObfuscationJob>(File.ReadAllText(metaPath), _jsonOptions);
                if (job != null && IsSafeJobId(job.Id))
                {
                    _jobs[job.Id] = job;
                }
            }
            catch
            {
                // Skip corrupted metadata files
            }
        }
    }
}

