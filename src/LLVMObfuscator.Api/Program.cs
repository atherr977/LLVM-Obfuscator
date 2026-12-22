using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Threading.RateLimiting;
using FluentValidation;
using LLVMObfuscator.Api.Services;
using LLVMObfuscator.Core.Analysis;
using LLVMObfuscator.Core.Models;
using LLVMObfuscator.Core.Validation;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.Extensions.Options;
using Serilog;

var builder = WebApplication.CreateBuilder(args);

builder.Host.UseSerilog((ctx, lc) => lc
    .ReadFrom.Configuration(ctx.Configuration)
    .WriteTo.Console());

// Honor Render/cloud PORT env var automatically when running in containers
var portEnv = Environment.GetEnvironmentVariable("PORT");
if (!string.IsNullOrWhiteSpace(portEnv) && int.TryParse(portEnv, out var cloudPort))
{
    builder.WebHost.UseUrls($"http://0.0.0.0:{cloudPort}");
}

builder.Services.Configure<EngineSettings>(builder.Configuration.GetSection(EngineSettings.SectionName));
builder.Services.Configure<FormOptions>(o => o.MultipartBodyLengthLimit = 12 * 1024 * 1024);

builder.Services.AddEndpointsApiExplorer();
builder.Services.AddSwaggerGen(o =>
{
    o.SwaggerDoc("v1", new() { Title = "LLVM Obfuscator Multi-Language API", Version = "v2" });
});

builder.Services.ConfigureHttpJsonOptions(o =>
{
    o.SerializerOptions.PropertyNamingPolicy = JsonNamingPolicy.CamelCase;
    o.SerializerOptions.Converters.Add(new JsonStringEnumConverter());
});

var allowedOrigins = builder.Configuration.GetSection("Cors:AllowedOrigins").Get<string[]>()
    ?? new[] { "http://localhost:3000", "http://127.0.0.1:3000" };

builder.Services.AddCors(options =>
{
    options.AddPolicy("FrontendPolicy", policy =>
    {
        if (allowedOrigins.Contains("*"))
        {
            policy.AllowAnyOrigin().AllowAnyHeader().AllowAnyMethod();
        }
        else
        {
            policy.WithOrigins(allowedOrigins)
                  .AllowAnyHeader()
                  .AllowAnyMethod();
        }
    });
});

builder.Services.AddRateLimiter(options =>
{
    options.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
    options.AddPolicy("api-write", ctx =>
        RateLimitPartition.GetFixedWindowLimiter(
            ctx.Connection.RemoteIpAddress?.ToString() ?? "unknown",
            _ => new FixedWindowRateLimiterOptions
            {
                PermitLimit = 30,
                Window = TimeSpan.FromMinutes(1),
                QueueLimit = 0
            }));
});

builder.Services.AddSingleton<IValidator<ObfuscationRequestOptions>, ObfuscationRequestOptionsValidator>();
builder.Services.AddSingleton<JobStore>();
builder.Services.AddSingleton<SupporterStore>();
builder.Services.AddSingleton<JobQueue>();
builder.Services.AddSingleton<CompilerAdapterService>();
builder.Services.AddSingleton<EngineExecutionService>();
builder.Services.AddHostedService<ObfuscationWorker>();
builder.Services.AddHostedService<ArtifactCleanupService>();

var app = builder.Build();

app.UseSerilogRequestLogging();
app.UseCors("FrontendPolicy");
app.UseRateLimiter();

app.Use(async (ctx, next) =>
{
    ctx.Response.Headers["X-Content-Type-Options"] = "nosniff";
    ctx.Response.Headers["X-Frame-Options"] = "DENY";
    ctx.Response.Headers["Referrer-Policy"] = "strict-origin-when-cross-origin";
    await next();
});

app.UseSwagger();
app.UseSwaggerUI();

var jsonOpts = new JsonSerializerOptions
{
    PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
    Converters = { new JsonStringEnumConverter() }
};

// GET /api/health
app.MapGet("/api/health", (
    EngineExecutionService engine,
    CompilerAdapterService compiler,
    JobQueue queue,
    IOptions<EngineSettings> settings) =>
{
    var avail = engine.ProbeAvailability();
    var langs = compiler.ProbeLanguages();
    return Results.Ok(new
    {
        status = "ok",
        version = "2.0.0",
        engineMode = avail.Mode,
        nativeEngineAvailable = avail.NativeEngineAvailable,
        engineDescription = avail.Description,
        availableLanguages = langs.Where(l => l.AvailableOnHost).Select(l => l.Id).ToList(),
        queueDepth = queue.ApproximateDepth,
        maxFileSizeBytes = settings.Value.MaxFileSizeBytes,
        timeoutSeconds = settings.Value.TimeoutSeconds,
        compilerTimeoutSeconds = settings.Value.CompilerTimeoutSeconds,
        maxConcurrentJobs = settings.Value.MaxConcurrentJobs,
        artifactTtlMinutes = settings.Value.ArtifactTtlMinutes
    });
}).WithTags("System");

// GET /api/languages
app.MapGet("/api/languages", (CompilerAdapterService compiler) => Results.Ok(compiler.ProbeLanguages()))
   .WithTags("Languages");

// GET /api/passes
app.MapGet("/api/passes", () => Results.Ok(PassCatalog.All))
   .WithTags("Passes");

// GET /api/samples
app.MapGet("/api/samples", (IWebHostEnvironment env) =>
{
    var samples = SampleLibrary.GetSamples(env.ContentRootPath).Select(s => new
    {
        s.Id,
        s.Name,
        s.Kind,
        s.LanguageId,
        s.Description,
        s.FileName,
        sizeBytes = Encoding.UTF8.GetByteCount(s.Content)
    });
    return Results.Ok(samples);
}).WithTags("Samples");

// GET /api/samples/{id}
app.MapGet("/api/samples/{id}", (string id, IWebHostEnvironment env) =>
{
    var sample = SampleLibrary.Find(id, env.ContentRootPath);
    if (sample == null) return Results.NotFound(new { error = "Sample not found." });
    return Results.Ok(new
    {
        sample.Id,
        sample.Name,
        sample.Kind,
        sample.LanguageId,
        sample.Description,
        sample.FileName,
        content = sample.Content
    });
}).WithTags("Samples");

// POST /api/preflight (supports BOTH direct LLVM IR and source files!)
app.MapPost("/api/preflight", async (
    HttpRequest req,
    IOptions<EngineSettings> settings,
    CompilerAdapterService compiler,
    IWebHostEnvironment env) =>
{
    if (!req.HasFormContentType)
        return Results.BadRequest(new { error = "Expected multipart/form-data request." });

    var form = await req.ReadFormAsync();
    var sampleId = form["sampleId"].FirstOrDefault();

    byte[] bytes;
    string fileName;

    if (!string.IsNullOrWhiteSpace(sampleId))
    {
        var sample = SampleLibrary.Find(sampleId, env.ContentRootPath);
        if (sample == null) return Results.NotFound(new { error = "Sample not found." });
        bytes = Encoding.UTF8.GetBytes(sample.Content);
        fileName = sample.FileName;
    }
    else
    {
        var file = form.Files.GetFile("file");
        if (file == null || file.Length == 0)
            return Results.BadRequest(new { error = "Upload a non-empty supported file." });
        if (file.Length > settings.Value.MaxFileSizeBytes)
            return Results.BadRequest(new { error = $"File exceeds max limit ({settings.Value.MaxFileSizeBytes / (1024 * 1024)} MB)." });

        fileName = Path.GetFileName(file.FileName);
        using var ms = new MemoryStream();
        await file.CopyToAsync(ms);
        bytes = ms.ToArray();
    }

    var detected = LanguageRegistry.DetectByFileName(fileName);
    if (detected == null)
    {
        return Results.BadRequest(new
        {
            error = $"Unsupported file extension '{Path.GetExtension(fileName)}'. Supported: {string.Join(", ", LanguageRegistry.All.SelectMany(l => l.Extensions))}"
        });
    }

    // Direct LLVM IR / Bitcode
    if (detected.Id == "llvm-ir")
    {
        var summary = IrAnalyzer.AnalyzeBytes(bytes, fileName);
        if (!summary.IsValid)
            return Results.BadRequest(new { error = summary.ErrorMessage, inputKind = "llvm-ir", language = detected.Id, summary });

        return Results.Ok(new
        {
            inputKind = "llvm-ir",
            language = detected.Id,
            languageName = detected.Name,
            compilerName = detected.CompilerName,
            compilerAvailable = true,
            supportLevel = detected.SupportLevel.ToString(),
            summary
        });
    }

    // Source code upload — detect language, verify compiler availability & reject binary files
    if (bytes.AsSpan().IndexOf((byte)0) >= 0)
        return Results.BadRequest(new { error = "Source file contains binary NUL bytes." });

    var langStatus = compiler.ProbeLanguages().FirstOrDefault(l => l.Id == detected.Id);
    var lineCount = Encoding.UTF8.GetString(bytes).Replace("\r\n", "\n").Split('\n').Length;

    return Results.Ok(new
    {
        inputKind = "source",
        language = detected.Id,
        languageName = detected.Name,
        compilerName = detected.CompilerName,
        compilerAvailable = langStatus?.AvailableOnHost ?? false,
        supportLevel = detected.SupportLevel.ToString(),
        notes = detected.Notes,
        summary = new IrPreflightSummary
        {
            IsValid = langStatus?.AvailableOnHost ?? false,
            FileType = $"source:{detected.Id}",
            ModuleId = fileName,
            SizeBytes = bytes.Length,
            LineCount = lineCount,
            Warnings = langStatus?.AvailableOnHost == true
                ? (detected.Notes != null ? new List<string> { detected.Notes } : new List<string>())
                : new List<string> { $"Compiler '{detected.CompilerName}' is not installed on this server." },
            ErrorMessage = langStatus?.AvailableOnHost == true
                ? null
                : $"Compiler '{detected.CompilerName}' for {detected.Name} is unavailable on this host."
        }
    });
}).RequireRateLimiting("api-write").WithTags("Analysis");

// POST /api/jobs (unified endpoint for Option A: Direct IR & Option B: Source Code)
app.MapPost("/api/jobs", async (
    HttpRequest req,
    IValidator<ObfuscationRequestOptions> validator,
    IOptions<EngineSettings> settings,
    CompilerAdapterService compiler,
    IWebHostEnvironment env,
    JobStore store,
    JobQueue queue) =>
{
    if (!req.HasFormContentType)
        return Results.BadRequest(new { error = "Expected multipart/form-data request." });

    var form = await req.ReadFormAsync();
    var sampleId = form["sampleId"].FirstOrDefault();
    var optionsJson = form["options"].FirstOrDefault();

    ObfuscationRequestOptions options;
    try
    {
        options = string.IsNullOrWhiteSpace(optionsJson)
            ? new ObfuscationRequestOptions()
            : JsonSerializer.Deserialize<ObfuscationRequestOptions>(optionsJson, jsonOpts) ?? new ObfuscationRequestOptions();
    }
    catch (JsonException ex)
    {
        return Results.BadRequest(new { error = $"Invalid options JSON: {ex.Message}" });
    }

    var validation = await validator.ValidateAsync(options);
    if (!validation.IsValid)
    {
        return Results.BadRequest(new
        {
            error = "Invalid obfuscation configuration.",
            details = validation.Errors.Select(e => e.ErrorMessage).ToList()
        });
    }

    byte[] bytes;
    string safeDisplayName;

    if (!string.IsNullOrWhiteSpace(sampleId))
    {
        var sample = SampleLibrary.Find(sampleId, env.ContentRootPath);
        if (sample == null) return Results.NotFound(new { error = "Sample not found." });
        bytes = Encoding.UTF8.GetBytes(sample.Content);
        safeDisplayName = sample.FileName;
    }
    else
    {
        var file = form.Files.GetFile("file");
        if (file == null || file.Length == 0)
            return Results.BadRequest(new { error = "Upload a non-empty supported file." });
        if (file.Length > settings.Value.MaxFileSizeBytes)
            return Results.BadRequest(new { error = $"File exceeds max limit ({settings.Value.MaxFileSizeBytes / (1024 * 1024)} MB)." });

        safeDisplayName = Path.GetFileName(file.FileName);
        using var ms = new MemoryStream();
        await file.CopyToAsync(ms);
        bytes = ms.ToArray();
    }

    var detected = LanguageRegistry.DetectByFileName(safeDisplayName);
    if (detected == null)
    {
        return Results.BadRequest(new
        {
            error = $"Unsupported file extension '{Path.GetExtension(safeDisplayName)}'."
        });
    }

    var ext = Path.GetExtension(safeDisplayName).ToLowerInvariant();
    var stem = Path.GetFileNameWithoutExtension(safeDisplayName);
    var outExt = options.OutputFormat == "bc" ? ".bc" : ".ll";
    var sha256 = Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant();

    IrPreflightSummary? preflight = null;
    var inputKind = detected.Id == "llvm-ir" ? "llvm-ir" : "source";

    if (inputKind == "llvm-ir")
    {
        preflight = IrAnalyzer.AnalyzeBytes(bytes, safeDisplayName);
        if (!preflight.IsValid)
            return Results.BadRequest(new { error = preflight.ErrorMessage, preflight });
    }
    else
    {
        if (bytes.AsSpan().IndexOf((byte)0) >= 0)
            return Results.BadRequest(new { error = "Source file contains binary NUL bytes." });

        var langStatus = compiler.ProbeLanguages().FirstOrDefault(l => l.Id == detected.Id);
        if (langStatus?.AvailableOnHost != true)
        {
            return Results.BadRequest(new
            {
                error = $"Compiler '{detected.CompilerName}' for {detected.Name} is not installed on this server."
            });
        }
    }

    var job = new ObfuscationJob
    {
        OriginalFileName = safeDisplayName,
        InputKind = inputKind,
        DetectedLanguage = detected.Id,
        CompilerUsed = inputKind == "llvm-ir" ? "Direct IR" : detected.CompilerName,
        CompilerStatus = inputKind == "llvm-ir" ? "not-needed" : "pending",
        InputExtension = ext,
        InputSizeBytes = bytes.Length,
        InputSha256 = sha256,
        OutputFileName = $"{stem}_obfuscated{outExt}",
        Status = JobStatus.Queued,
        Progress = 5,
        StageMessage = inputKind == "source"
            ? $"Queued for {detected.Name} compilation & obfuscation"
            : "Queued for LLVM IR validation & obfuscation",
        Options = options,
        Preflight = preflight
    };

    store.CreateJob(job);
    var inFileName = inputKind == "source" ? $"source{ext}" : $"input{ext}";
    var inputPath = Path.Combine(store.GetJobDirectory(job.Id), "in", inFileName);
    await File.WriteAllBytesAsync(inputPath, bytes);
    store.UpdateAndPublish(job, $"Upload completed: {safeDisplayName} ({bytes.Length} bytes, lang={detected.Name}, sha256={sha256[..12]}...)");

    await queue.EnqueueAsync(job.Id);
    return Results.Accepted($"/api/jobs/{job.Id}", new { jobId = job.Id, status = job.Status, job });
}).RequireRateLimiting("api-write").WithTags("Jobs");

// GET /api/jobs
app.MapGet("/api/jobs", (int? take, JobStore store) =>
{
    var jobs = store.ListRecent(take ?? 50).Select(j => new
    {
        j.Id,
        j.OriginalFileName,
        j.OutputFileName,
        j.InputKind,
        j.DetectedLanguage,
        j.CompilerStatus,
        j.InputSizeBytes,
        j.Status,
        j.Progress,
        j.StageMessage,
        j.EngineMode,
        j.CreatedAt,
        j.CompletedAt,
        preset = j.Options.Preset,
        seed = j.Metrics?.Seed ?? j.Options.Seed,
        passCount = j.Options.EnabledPasses.Count,
        verificationPassed = j.Metrics?.VerificationPassed
    });
    return Results.Ok(jobs);
}).WithTags("Jobs");

// GET /api/jobs/{id}
app.MapGet("/api/jobs/{id}", (string id, JobStore store) =>
{
    var job = store.Get(id);
    return job != null ? Results.Ok(job) : Results.NotFound(new { error = "Job not found." });
}).WithTags("Jobs");

// GET /api/jobs/{id}/events (SSE)
app.MapGet("/api/jobs/{id}/events", async (string id, HttpContext ctx, JobStore store, CancellationToken ct) =>
{
    if (store.Get(id) == null)
    {
        ctx.Response.StatusCode = StatusCodes.Status404NotFound;
        return;
    }

    ctx.Response.Headers.ContentType = "text/event-stream";
    ctx.Response.Headers.CacheControl = "no-cache";
    ctx.Response.Headers["X-Accel-Buffering"] = "no";

    await foreach (var evt in store.SubscribeAsync(id, ct))
    {
        var payload = JsonSerializer.Serialize(evt, jsonOpts);
        await ctx.Response.WriteAsync($"data: {payload}\n\n", ct);
        await ctx.Response.Body.FlushAsync(ct);
    }
}).WithTags("Jobs");

// GET /api/jobs/{id}/ir?variant=before|after
app.MapGet("/api/jobs/{id}/ir", async (string id, string? variant, JobStore store) =>
{
    var job = store.Get(id);
    if (job == null) return Results.NotFound(new { error = "Job not found." });

    var dir = store.GetJobDirectory(id);
    var isAfter = string.Equals(variant, "after", StringComparison.OrdinalIgnoreCase);
    var beforePath = job.InputKind == "source"
        ? Path.Combine(dir, "in", "generated.ll")
        : Path.Combine(dir, "in", $"input{job.InputExtension}");
    var path = isAfter
        ? Path.Combine(dir, "out", $"output{(job.Options.OutputFormat == "bc" ? ".bc" : ".ll")}")
        : beforePath;

    if (!File.Exists(path)) return Results.NotFound(new { error = "Requested IR artifact not found." });

    if (path.EndsWith(".bc", StringComparison.OrdinalIgnoreCase))
    {
        return Results.Ok(new
        {
            variant = isAfter ? "after" : "before",
            isBinary = true,
            content = "; Binary LLVM bitcode (.bc) — download artifact to inspect or disassemble with llvm-dis."
        });
    }

    const int maxPreviewBytes = 512 * 1024;
    var bytes = await File.ReadAllBytesAsync(path);
    var truncated = bytes.Length > maxPreviewBytes;
    var content = Encoding.UTF8.GetString(bytes, 0, Math.Min(bytes.Length, maxPreviewBytes));

    return Results.Ok(new
    {
        variant = isAfter ? "after" : "before",
        isBinary = false,
        truncated,
        totalBytes = bytes.Length,
        content
    });
}).WithTags("Analysis");

// GET /api/jobs/{id}/cfg?function=main&variant=before|after
app.MapGet("/api/jobs/{id}/cfg", async (string id, string? function, string? variant, JobStore store) =>
{
    var job = store.Get(id);
    if (job == null) return Results.NotFound(new { error = "Job not found." });

    var dir = store.GetJobDirectory(id);
    var isAfter = string.Equals(variant, "after", StringComparison.OrdinalIgnoreCase);
    var beforePath = job.InputKind == "source"
        ? Path.Combine(dir, "in", "generated.ll")
        : Path.Combine(dir, "in", "input.ll");
    var path = isAfter ? Path.Combine(dir, "out", "output.ll") : beforePath;

    if (!File.Exists(path))
        return Results.NotFound(new { error = "Text LLVM IR (.ll) not available for CFG extraction." });

    var text = await File.ReadAllTextAsync(path);
    var graph = IrAnalyzer.ExtractCfg(text, function);
    return Results.Ok(graph);
}).WithTags("Analysis");

// GET /api/jobs/{id}/artifacts/{kind}
app.MapGet("/api/jobs/{id}/artifacts/{kind}", (string id, string kind, JobStore store) =>
{
    var job = store.Get(id);
    if (job == null) return Results.NotFound(new { error = "Job not found." });

    var dir = store.GetJobDirectory(id);
    var stem = Path.GetFileNameWithoutExtension(job.OriginalFileName);
    var outExt = job.Options.OutputFormat == "bc" ? ".bc" : ".ll";

    if (kind.Equals("logs", StringComparison.OrdinalIgnoreCase))
    {
        var logText = string.Join("\n", job.Logs);
        if (!string.IsNullOrWhiteSpace(job.CompilerDiagnostics))
        {
            logText += "\n\n--- Compiler Diagnostics ---\n" + job.CompilerDiagnostics;
        }
        return Results.File(Encoding.UTF8.GetBytes(logText), "text/plain; charset=utf-8", $"{stem}_logs.txt");
    }

    var (path, downloadName) = kind.ToLowerInvariant() switch
    {
        "input" => (Path.Combine(dir, "in", job.InputKind == "source" ? $"source{job.InputExtension}" : $"input{job.InputExtension}"), job.OriginalFileName),
        "generated-ir" => (Path.Combine(dir, "in", "generated.ll"), $"{stem}_generated.ll"),
        "output" => (Path.Combine(dir, "out", $"output{outExt}"), job.OutputFileName),
        "report" => (Path.Combine(dir, "out", "report.txt"), $"{stem}_report.txt"),
        "metrics" => (Path.Combine(dir, "out", "metrics.json"), $"{stem}_metrics.json"),
        _ => ("", "")
    };

    if (string.IsNullOrEmpty(path) || !File.Exists(path))
        return Results.NotFound(new { error = "Artifact not found." });

    return Results.File(path, "application/octet-stream", Path.GetFileName(downloadName));
}).WithTags("Artifacts");

// POST /api/jobs/{id}/cancel
app.MapPost("/api/jobs/{id}/cancel", (string id, JobStore store) =>
{
    var job = store.Get(id);
    if (job == null) return Results.NotFound(new { error = "Job not found." });
    return Results.Ok(new { jobId = id, cancelled = store.Cancel(id) });
}).RequireRateLimiting("api-write").WithTags("Jobs");

// DELETE /api/jobs/{id}
app.MapDelete("/api/jobs/{id}", (string id, JobStore store) =>
{
    if (!store.Delete(id)) return Results.NotFound(new { error = "Job not found." });
    return Results.Ok(new { deleted = true, jobId = id });
}).RequireRateLimiting("api-write").WithTags("Jobs");

// ============================================================
// Noon Chai UPI Supporters (manual verification required)
// ============================================================
static IResult? CheckAdminKey(HttpRequest request, IConfiguration config)
{
    var expected = Environment.GetEnvironmentVariable("SUPPORTERS_ADMIN_KEY")
        ?? config["Supporters:AdminKey"];
    if (string.IsNullOrWhiteSpace(expected))
    {
        return Results.Json(
            new { error = "Admin verification is disabled. Set SUPPORTERS_ADMIN_KEY on the server." },
            statusCode: StatusCodes.Status503ServiceUnavailable);
    }

    var provided = request.Headers["X-Admin-Key"].FirstOrDefault() ?? "";
    var expectedBytes = Encoding.UTF8.GetBytes(expected);
    var providedBytes = Encoding.UTF8.GetBytes(provided);
    if (providedBytes.Length != expectedBytes.Length ||
        !CryptographicOperations.FixedTimeEquals(providedBytes, expectedBytes))
    {
        return Results.Unauthorized();
    }

    return null;
}

// GET /api/supporters (public — verified supporters only, no UTR exposed)
app.MapGet("/api/supporters", (SupporterStore supporters) =>
{
    return Results.Ok(supporters.GetVerifiedPublic());
}).WithTags("Supporters");

// POST /api/supporters (public — always saved as "pending")
app.MapPost("/api/supporters", (CreateSupporterRequest req, SupporterStore supporters) =>
{
    var name = req.Name?.Trim() ?? "";
    if (name.Length == 0 || name.Length > 80)
        return Results.BadRequest(new { error = "Please enter a name (1–80 characters)." });

    if (req.Amount < 1 || req.Amount > 100000)
        return Results.BadRequest(new { error = "Amount must be between ₹1 and ₹1,00,000." });

    var utr = req.Utr?.Trim();
    if (!string.IsNullOrEmpty(utr) && utr.Length > 64)
        return Results.BadRequest(new { error = "UPI reference/UTR must be 64 characters or fewer." });

    var note = req.Note?.Trim();
    if (!string.IsNullOrEmpty(note) && note.Length > 200)
        return Results.BadRequest(new { error = "Note must be 200 characters or fewer." });

    var created = supporters.AddPending(name, Math.Round(req.Amount, 2), utr, note);
    return Results.Created($"/api/supporters/{created.Id}", new
    {
        id = created.Id,
        name = created.Name,
        amount = created.Amount,
        status = created.Status,
        createdAt = created.CreatedAt,
        message = "Submission saved as pending. It will appear publicly after manual UPI verification."
    });
}).RequireRateLimiting("api-write").WithTags("Supporters");

// GET /api/admin/supporters (admin — includes pending, rejected, and UTR)
app.MapGet("/api/admin/supporters", (HttpRequest request, IConfiguration config, SupporterStore supporters) =>
{
    var authErr = CheckAdminKey(request, config);
    if (authErr != null) return authErr;
    return Results.Ok(supporters.GetAllAdmin());
}).WithTags("Supporters Admin");

// POST /api/admin/supporters/{id}/verify
app.MapPost("/api/admin/supporters/{id}/verify", (string id, HttpRequest request, IConfiguration config, SupporterStore supporters) =>
{
    var authErr = CheckAdminKey(request, config);
    if (authErr != null) return authErr;
    var updated = supporters.SetStatus(id, "verified");
    return updated == null ? Results.NotFound(new { error = "Supporter submission not found." }) : Results.Ok(updated);
}).WithTags("Supporters Admin");

// POST /api/admin/supporters/{id}/reject
app.MapPost("/api/admin/supporters/{id}/reject", (string id, HttpRequest request, IConfiguration config, SupporterStore supporters) =>
{
    var authErr = CheckAdminKey(request, config);
    if (authErr != null) return authErr;
    var updated = supporters.SetStatus(id, "rejected");
    return updated == null ? Results.NotFound(new { error = "Supporter submission not found." }) : Results.Ok(updated);
}).WithTags("Supporters Admin");

// DELETE /api/admin/supporters/{id}
app.MapDelete("/api/admin/supporters/{id}", (string id, HttpRequest request, IConfiguration config, SupporterStore supporters) =>
{
    var authErr = CheckAdminKey(request, config);
    if (authErr != null) return authErr;
    return supporters.Delete(id) ? Results.Ok(new { deleted = true, id }) : Results.NotFound(new { error = "Supporter submission not found." });
}).WithTags("Supporters Admin");

app.Run();
