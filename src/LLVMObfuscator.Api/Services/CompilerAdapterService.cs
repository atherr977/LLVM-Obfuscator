using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using LLVMObfuscator.Core.Models;
using Microsoft.Extensions.Options;

namespace LLVMObfuscator.Api.Services;

public sealed record LanguageStatusDto(
    string Id,
    string Name,
    string[] Extensions,
    string CompilerName,
    string SupportLevel,
    bool AvailableOnHost,
    string CompilerPath,
    string Description,
    string? Notes
);

public sealed record CompilationResult(
    bool Success,
    string CompilerUsed,
    string OutputIrPath,
    string Diagnostics,
    double ElapsedMs,
    string? ErrorMessage = null
);

public sealed class CompilerAdapterService
{
    private readonly EngineSettings _settings;
    private readonly IWebHostEnvironment _env;

    public CompilerAdapterService(IOptions<EngineSettings> settings, IWebHostEnvironment env)
    {
        _settings = settings.Value;
        _env = env;
    }

    public IReadOnlyList<LanguageStatusDto> ProbeLanguages()
    {
        var list = new List<LanguageStatusDto>();
        foreach (var lang in LanguageRegistry.All)
        {
            var resolved = ResolveCompilerFor(lang.Id);
            var available = lang.Id == "llvm-ir" || resolved != null;
            list.Add(new LanguageStatusDto(
                lang.Id,
                lang.Name,
                lang.Extensions,
                lang.CompilerName,
                lang.SupportLevel.ToString(),
                available,
                lang.Id == "llvm-ir" ? "Built-in" : (resolved ?? "Not installed on host"),
                lang.Description,
                lang.Notes
            ));
        }
        return list;
    }

    public async Task<CompilationResult> CompileToLlvmIrAsync(
        string languageId,
        string sourceFilePath,
        string outputIrPath,
        CancellationToken ct)
    {
        var sw = Stopwatch.StartNew();
        var lang = LanguageRegistry.FindById(languageId);
        if (lang == null)
        {
            return new CompilationResult(false, "none", outputIrPath, "", 0, $"Unsupported language id: {languageId}");
        }

        var compiler = ResolveCompilerFor(languageId);
        if (compiler == null)
        {
            return new CompilationResult(
                false,
                lang.CompilerName,
                outputIrPath,
                "",
                0,
                $"Compiler '{lang.CompilerName}' for {lang.Name} is not installed on this server. " +
                (lang.Notes ?? "Install the required toolchain or upload pre-compiled LLVM IR (.ll/.bc) instead."));
        }

        var psi = new ProcessStartInfo
        {
            FileName = compiler,
            UseShellExecute = false,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            CreateNoWindow = true,
            WorkingDirectory = Path.GetDirectoryName(outputIrPath) ?? Path.GetTempPath()
        };

        // Strict argument separation — NO shell invocation, NO user-supplied compiler flags
        switch (languageId)
        {
            case "c":
                AddArgs(psi, "-S", "-emit-llvm", "-O0", "-Xclang", "-disable-O0-optnone",
                    "-fno-crash-diagnostics", "-w", sourceFilePath, "-o", outputIrPath);
                break;

            case "cpp":
                AddArgs(psi, "-S", "-emit-llvm", "-O0", "-Xclang", "-disable-O0-optnone",
                    "-std=c++17", "-fno-crash-diagnostics", "-w", sourceFilePath, "-o", outputIrPath);
                break;

            case "objc":
                AddArgs(psi, "-x", "objective-c", "-S", "-emit-llvm", "-O0",
                    "-fno-crash-diagnostics", sourceFilePath, "-o", outputIrPath);
                break;

            case "objcpp":
                AddArgs(psi, "-x", "objective-c++", "-S", "-emit-llvm", "-O0",
                    "-std=c++17", "-fno-crash-diagnostics", sourceFilePath, "-o", outputIrPath);
                break;

            case "cuda":
                AddArgs(psi, "-x", "cuda", "--cuda-device-only", "-S", "-emit-llvm",
                    "-fno-crash-diagnostics", sourceFilePath, "-o", outputIrPath);
                break;

            case "fortran":
                AddArgs(psi, "-S", "-emit-llvm", "-O0", sourceFilePath, "-o", outputIrPath);
                break;

            case "rust":
                AddArgs(psi, "--emit=llvm-ir", "--crate-type=lib", "--edition=2021",
                    "-C", "opt-level=0", "-o", outputIrPath, sourceFilePath);
                break;

            case "python":
                var pyScript = ResolvePyToLlScript();
                if (pyScript == null)
                {
                    return new CompilationResult(false, "py_to_ll.py", outputIrPath, "", 0,
                        "Static Python-to-LLVM compiler script (tools/py_to_ll.py) was not found on host.");
                }
                AddArgs(psi, pyScript, sourceFilePath, "-o", outputIrPath);
                break;

            default:
                return new CompilationResult(false, lang.CompilerName, outputIrPath, "", 0,
                    $"No compiler adapter registered for language '{languageId}'.");
        }

        var stdout = new StringBuilder();
        var stderr = new StringBuilder();

        using var proc = new Process { StartInfo = psi };
        proc.OutputDataReceived += (_, e) => { if (e.Data != null && stdout.Length < 64_000) stdout.AppendLine(e.Data); };
        proc.ErrorDataReceived += (_, e) => { if (e.Data != null && stderr.Length < 64_000) stderr.AppendLine(e.Data); };

        try
        {
            proc.Start();
            proc.BeginOutputReadLine();
            proc.BeginErrorReadLine();

            var timeoutSec = Math.Clamp(_settings.CompilerTimeoutSeconds, 5, 60);
            using var timeoutCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
            timeoutCts.CancelAfter(TimeSpan.FromSeconds(timeoutSec));

            try
            {
                await proc.WaitForExitAsync(timeoutCts.Token);
            }
            catch (OperationCanceledException)
            {
                try { proc.Kill(entireProcessTree: true); } catch { }
                sw.Stop();
                if (ct.IsCancellationRequested) throw;
                return new CompilationResult(false, Path.GetFileName(compiler), outputIrPath,
                    stderr.ToString().Trim(), sw.Elapsed.TotalMilliseconds,
                    $"Compilation timed out after {timeoutSec}s.");
            }
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            sw.Stop();
            return new CompilationResult(false, lang.CompilerName, outputIrPath, "", sw.Elapsed.TotalMilliseconds,
                $"Failed to launch compiler '{lang.CompilerName}': {ex.Message}");
        }

        sw.Stop();
        var diag = string.Join("\n", new[] { stdout.ToString().Trim(), stderr.ToString().Trim() }.Where(s => s.Length > 0));

        if (proc.ExitCode != 0 || !File.Exists(outputIrPath))
        {
            return new CompilationResult(
                false,
                Path.GetFileName(compiler),
                outputIrPath,
                diag,
                sw.Elapsed.TotalMilliseconds,
                $"Compilation failed (exit code {proc.ExitCode}). {(string.IsNullOrWhiteSpace(diag) ? "No diagnostics emitted." : diag)}");
        }

        return new CompilationResult(true, Path.GetFileName(compiler), outputIrPath, diag, sw.Elapsed.TotalMilliseconds);
    }

    private string? ResolveCompilerFor(string languageId) => languageId switch
    {
        "c" or "objc" => FindBinary("clang", "clang-21", "clang-18", "clang.exe"),
        "cpp" or "objcpp" or "cuda" => FindBinary("clang++", "clang++-21", "clang++-18", "clang++.exe"),
        "rust" => FindBinary("rustc", "rustc.exe"),
        "fortran" => FindBinary("flang-new", "flang", "flang-new.exe"),
        "python" => ResolvePyToLlScript() != null ? FindBinary("python3", "python", "python.exe") : null,
        _ => null
    };

    private string? ResolvePyToLlScript()
    {
        var candidates = new[]
        {
            Path.Combine(_env.ContentRootPath, "tools", "py_to_ll.py"),
            Path.Combine(_env.ContentRootPath, "..", "..", "tools", "py_to_ll.py"),
            "/app/tools/py_to_ll.py"
        };
        foreach (var c in candidates)
        {
            var full = Path.GetFullPath(c);
            if (File.Exists(full)) return full;
        }
        return null;
    }

    private static string? FindBinary(params string[] names)
    {
        var extraDirs = new List<string>();
        if (RuntimeInformation.IsOSPlatform(OSPlatform.Windows))
        {
            extraDirs.Add(@"C:\Program Files\LLVM\bin");
            extraDirs.Add(@"C:\Python314");
            extraDirs.Add(@"C:\Python313");
            extraDirs.Add(@"C:\Python312");
            var cargoBin = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".cargo", "bin");
            extraDirs.Add(cargoBin);
        }
        else
        {
            extraDirs.Add("/usr/lib/llvm-21/bin");
            extraDirs.Add("/usr/local/bin");
            extraDirs.Add("/usr/bin");
        }

        var pathVar = Environment.GetEnvironmentVariable("PATH") ?? "";
        var allDirs = pathVar.Split(Path.PathSeparator, StringSplitOptions.RemoveEmptyEntries)
            .Concat(extraDirs)
            .Distinct(StringComparer.OrdinalIgnoreCase);

        foreach (var name in names)
        {
            foreach (var dir in allDirs)
            {
                try
                {
                    var candidate = Path.Combine(dir.Trim(), name);
                    if (File.Exists(candidate)) return candidate;
                }
                catch { }
            }
        }
        return null;
    }

    private static void AddArgs(ProcessStartInfo psi, params string[] args)
    {
        foreach (var a in args) psi.ArgumentList.Add(a);
    }
}
