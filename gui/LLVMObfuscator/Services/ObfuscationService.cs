using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using FluentValidation;

namespace LLVMObfuscatorAvalonia.Services
{
    public class ObfuscationService : IDisposable
    {
        private static readonly Regex SafeTargetTripleRegex = new(@"^[A-Za-z0-9._-]+$", RegexOptions.Compiled);

        private readonly string _obfuscatorPath;
        private readonly IValidator<ObfuscationOptions>? _validator;
        private readonly TimeSpan _timeout;
        private Process? _currentProcess;
        private bool _isRunning;
        private int _currentProgress;
        private bool _disposed;

        public event EventHandler<(int progress, string text, string details)>? ProgressUpdated;
        public event EventHandler<bool>? ObfuscationCompleted;
        public event EventHandler<string>? ErrorOccurred;

        public string ObfuscatorExecutablePath => _obfuscatorPath;

        public ObfuscationService()
            : this(null, TimeSpan.FromMinutes(5))
        {
        }

        public ObfuscationService(IValidator<ObfuscationOptions>? validator, TimeSpan? timeout = null)
        {
            _validator = validator;
            _timeout = timeout ?? TimeSpan.FromMinutes(5);
            _obfuscatorPath = FindObfuscatorExecutable();
        }

        private static string GetExecutableName()
            => RuntimeInformation.IsOSPlatform(OSPlatform.Windows) ? "llvm-obfuscator.exe" : "llvm-obfuscator";

        private static string FindObfuscatorExecutable()
        {
            var exeName = GetExecutableName();
            var baseDir = AppDomain.CurrentDomain.BaseDirectory;
            var cwd = Directory.GetCurrentDirectory();

            var possiblePaths = new[]
            {
                Path.Combine(baseDir, exeName),
                Path.Combine(baseDir, "tools", exeName),
                Path.Combine(cwd, exeName),
                Path.Combine(cwd, "tools", exeName),
                Path.Combine(cwd, "output", exeName),
                Path.Combine(cwd, "..", "..", "output", exeName),
                Path.Combine(baseDir, "..", "..", "output", exeName),
                Path.Combine(cwd, "..", "..", exeName),
                Path.Combine(baseDir, "..", "..", exeName),
                Path.Combine(baseDir, "..", "..", "..", "..", "output", exeName),
            };

            foreach (var path in possiblePaths)
            {
                var full = Path.GetFullPath(path);
                if (File.Exists(full))
                {
                    return full;
                }
            }

            // Fallback to PATH resolution
            return exeName;
        }

        public async Task<ObfuscationResult> RunObfuscationAsync(ObfuscationOptions options)
        {
            if (_isRunning)
            {
                throw new InvalidOperationException("Obfuscation is already running");
            }

            _isRunning = true;
            _currentProgress = 0;

            var result = new ObfuscationResult();
            var outputBuilder = new StringBuilder();
            var errorBuilder = new StringBuilder();

            try
            {
                // Resolve paths relative to input directory when only a filename is provided
                options.InputFile = Path.GetFullPath(options.InputFile);
                var inputDir = Path.GetDirectoryName(options.InputFile) ?? Directory.GetCurrentDirectory();

                if (string.IsNullOrWhiteSpace(options.OutputFile))
                {
                    var stem = Path.GetFileNameWithoutExtension(options.InputFile);
                    var ext = Path.GetExtension(options.InputFile);
                    options.OutputFile = Path.Combine(inputDir, $"{stem}_obfuscated{ext}");
                }
                else if (!Path.IsPathRooted(options.OutputFile))
                {
                    options.OutputFile = Path.Combine(inputDir, options.OutputFile);
                }

                if (string.IsNullOrWhiteSpace(options.ReportFile))
                {
                    var stem = Path.GetFileNameWithoutExtension(options.InputFile);
                    options.ReportFile = Path.Combine(inputDir, $"{stem}_report.txt");
                }
                else if (!Path.IsPathRooted(options.ReportFile))
                {
                    options.ReportFile = Path.Combine(inputDir, options.ReportFile);
                }

                if (string.IsNullOrWhiteSpace(options.JsonMetricsFile))
                {
                    options.JsonMetricsFile = Path.ChangeExtension(options.ReportFile, ".metrics.json");
                }
                else if (!Path.IsPathRooted(options.JsonMetricsFile))
                {
                    options.JsonMetricsFile = Path.Combine(inputDir, options.JsonMetricsFile);
                }

                // Validate options before spawning native process
                if (_validator != null)
                {
                    var validation = await _validator.ValidateAsync(options);
                    if (!validation.IsValid)
                    {
                        var errors = string.Join("; ", validation.Errors.ConvertAll(e => e.ErrorMessage));
                        result.Success = false;
                        result.ErrorMessage = $"Validation failed: {errors}";
                        OnErrorOccurred(result.ErrorMessage);
                        return result;
                    }
                }

                if (!File.Exists(options.InputFile))
                {
                    throw new FileNotFoundException($"Input file not found: {options.InputFile}");
                }

                var extension = Path.GetExtension(options.InputFile).ToLowerInvariant();
                if (extension != ".ll" && extension != ".bc")
                {
                    throw new ArgumentException($"Unsupported file type: {extension}. Only .ll and .bc files are supported.");
                }

                if (!Path.IsPathRooted(_obfuscatorPath) && !ExecutableExistsInPath(_obfuscatorPath))
                {
                    throw new FileNotFoundException(
                        $"Obfuscator executable '{_obfuscatorPath}' not found. Build the C++ engine first (see CMakeLists.txt / build.bat).");
                }
                if (Path.IsPathRooted(_obfuscatorPath) && !File.Exists(_obfuscatorPath))
                {
                    throw new FileNotFoundException($"Obfuscator executable not found: {_obfuscatorPath}");
                }

                if (!string.IsNullOrWhiteSpace(options.TargetTriple) && !SafeTargetTripleRegex.IsMatch(options.TargetTriple))
                {
                    throw new ArgumentException($"Invalid target triple format: {options.TargetTriple}");
                }

                // Build ProcessStartInfo using ArgumentList (prevents shell/argument injection)
                var startInfo = new ProcessStartInfo
                {
                    FileName = _obfuscatorPath,
                    UseShellExecute = false,
                    RedirectStandardOutput = true,
                    RedirectStandardError = true,
                    CreateNoWindow = true,
                    WorkingDirectory = inputDir
                };

                var argList = BuildCommandLineArgumentsList(options);
                foreach (var arg in argList)
                {
                    startInfo.ArgumentList.Add(arg);
                }

                ConfigureProcessEnvironment(startInfo, options);

                OnProgressUpdated(5, "Preparing obfuscation...", $"Executable: {Path.GetFileName(_obfuscatorPath)}");

                _currentProcess = new Process { StartInfo = startInfo };

                _currentProcess.OutputDataReceived += (_, e) =>
                {
                    if (!string.IsNullOrEmpty(e.Data))
                    {
                        outputBuilder.AppendLine(e.Data);
                        ParseProgressFromOutput(e.Data);
                    }
                };

                _currentProcess.ErrorDataReceived += (_, e) =>
                {
                    if (!string.IsNullOrEmpty(e.Data))
                    {
                        errorBuilder.AppendLine(e.Data);
                    }
                };

                OnProgressUpdated(10, "Starting obfuscation...", "Launching obfuscator engine");
                _currentProcess.Start();
                _currentProcess.BeginOutputReadLine();
                _currentProcess.BeginErrorReadLine();

                try
                {
                    _currentProcess.PriorityClass = ProcessPriorityClass.BelowNormal;
                }
                catch
                {
                    // Non-fatal on restricted environments
                }

                var memoryMonitorTask = MonitorProcessMemory(_currentProcess);
                var timeoutTask = Task.Delay(_timeout);
                var processTask = _currentProcess.WaitForExitAsync();

                var completedTask = await Task.WhenAny(processTask, timeoutTask);

                if (completedTask == timeoutTask)
                {
                    TryKillProcess(_currentProcess);
                    result.Success = false;
                    result.ErrorMessage = $"Obfuscation timed out after {_timeout.TotalSeconds:0}s.";
                    OnErrorOccurred(result.ErrorMessage);
                    return result;
                }

                var memoryExceeded = await memoryMonitorTask;
                if (memoryExceeded)
                {
                    TryKillProcess(_currentProcess);
                    result.Success = false;
                    result.ErrorMessage = "Process terminated due to excessive memory usage (>4 GB).";
                    OnErrorOccurred(result.ErrorMessage);
                    return result;
                }

                result.ExitCode = _currentProcess.ExitCode;
                result.Success = _currentProcess.ExitCode == 0;
                result.OutputFile = options.OutputFile;
                result.ReportFile = options.ReportFile;
                result.JsonMetricsFile = options.JsonMetricsFile;

                // Prefer structured JSON metrics emitted by engine v1.1+
                result.MetricsReport = await ParseJsonMetricsFile(options.JsonMetricsFile);
                result.Statistics = await ParseReportFile(options.ReportFile);

                if (result.Success)
                {
                    OnProgressUpdated(100, "Obfuscation completed!", "Metrics loaded from engine report");
                }
                else
                {
                    var errOut = errorBuilder.ToString().Trim();
                    var stdOut = outputBuilder.ToString().Trim();
                    result.ErrorMessage = result.ExitCode == 2
                        ? $"LLVM IR verification failed (exit code 2).\n{errOut}"
                        : $"Obfuscation failed with exit code {result.ExitCode}.\n{errOut}\n{stdOut}".Trim();
                    OnErrorOccurred(result.ErrorMessage);
                }
            }
            catch (Exception ex)
            {
                result.Success = false;
                result.ErrorMessage = ex.Message;
                OnErrorOccurred($"Error during obfuscation: {ex.Message}");
            }
            finally
            {
                if (_currentProcess != null)
                {
                    try { _currentProcess.Dispose(); } catch { }
                    _currentProcess = null;
                }
                _isRunning = false;
                OnObfuscationCompleted(result.Success);
            }

            return result;
        }

        public static List<string> BuildCommandLineArgumentsList(ObfuscationOptions options)
        {
            var args = new List<string>
            {
                options.InputFile
            };

            if (!string.IsNullOrWhiteSpace(options.OutputFile))
            {
                args.Add("-o");
                args.Add(options.OutputFile);
            }

            if (!string.IsNullOrWhiteSpace(options.ReportFile))
            {
                args.Add($"--report={options.ReportFile}");
            }

            if (!string.IsNullOrWhiteSpace(options.JsonMetricsFile))
            {
                args.Add($"--metrics-json={options.JsonMetricsFile}");
            }

            // Explicit boolean flags so engine defaults never silently stay enabled
            args.Add(options.ControlFlow ? "--cf=true" : "--cf=false");
            args.Add(options.StringEncryption ? "--str=true" : "--str=false");
            args.Add(options.BogusCode ? "--bogus=true" : "--bogus=false");
            args.Add(options.FakeLoops ? "--loops=true" : "--loops=false");

            if (options.InstructionSubstitution) args.Add("--subs");
            if (options.ControlFlowFlattening) args.Add("--flatten");
            if (options.MixedBooleanArithmetic) args.Add("--mba");
            if (options.AntiDebug) args.Add("--anti-debug");
            if (options.IndirectCalls) args.Add("--indirect");
            if (options.ConstantObfuscation) args.Add("--const-obf");
            if (options.AntiTamper) args.Add("--anti-tamper");
            if (options.Virtualization) args.Add("--virtualize");
            if (options.Polymorphic) args.Add("--polymorphic");
            if (options.AntiAnalysis) args.Add("--anti-analysis");
            if (options.Metamorphic) args.Add("--metamorphic");
            if (options.DynamicObfuscation) args.Add("--dynamic");

            args.Add(options.DecryptAtStartup ? "--decrypt-startup=true" : "--decrypt-startup=false");
            if (!options.VerifyIR) args.Add("--no-verify");
            if (options.Seed > 0) args.Add($"--seed={options.Seed}");
            if (options.ObfuscationCycles > 0) args.Add($"--cycles={options.ObfuscationCycles}");
            if (options.MBAComplexity > 0) args.Add($"--mba-level={options.MBAComplexity}");
            if (options.FlattenProbability > 0) args.Add($"--flatten-prob={options.FlattenProbability}");
            if (options.VirtualizationLevel > 0) args.Add($"--vm-level={options.VirtualizationLevel}");
            if (options.PolymorphicVariants > 0) args.Add($"--poly-variants={options.PolymorphicVariants}");
            if (options.BogusCodePercentage >= 0) args.Add($"--bogus-percent={options.BogusCodePercentage}");
            if (options.FakeLoopCount >= 0) args.Add($"--fake-loops={options.FakeLoopCount}");

            if (!string.IsNullOrWhiteSpace(options.TargetFunctionsCsv))
            {
                args.Add($"--functions={options.TargetFunctionsCsv}");
            }

            if (!string.IsNullOrWhiteSpace(options.TargetTriple))
            {
                args.Add($"--triple={options.TargetTriple}");
            }
            if (options.GenerateWindowsBinary) args.Add("--win");
            if (options.GenerateLinuxBinary) args.Add("--linux");
            if (options.Verbose) args.Add("-v");

            return args;
        }

        public static async Task<ObfuscationMetricsReport?> ParseJsonMetricsFile(string? jsonPath)
        {
            if (string.IsNullOrWhiteSpace(jsonPath) || !File.Exists(jsonPath))
                return null;

            try
            {
                var content = await File.ReadAllTextAsync(jsonPath);
                return JsonSerializer.Deserialize<ObfuscationMetricsReport>(content, new JsonSerializerOptions
                {
                    PropertyNameCaseInsensitive = true
                });
            }
            catch
            {
                return null;
            }
        }

        public static async Task<Dictionary<string, string>> ParseReportFile(string reportFile)
        {
            var statistics = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            if (string.IsNullOrWhiteSpace(reportFile) || !File.Exists(reportFile))
                return statistics;

            try
            {
                var content = await File.ReadAllTextAsync(reportFile);
                var patterns = new Dictionary<string, string>
                {
                    { "Seed Used", @"Seed Used:\s*(\d+)" },
                    { "Obfuscation Time (ms)", @"Obfuscation time:\s*([\d.]+)\s*ms" },
                    { "IR Verification", @"IR Verification:\s*(\w+)" },
                    { "Strings Encrypted", @"Strings encrypted:\s*(\d+)" },
                    { "Control Flow Obfuscated", @"Control flow obfuscated:\s*(\d+)" },
                    { "Bogus Instructions", @"Bogus instructions:\s*(\d+)" },
                    { "Fake Loops Inserted", @"Fake loops inserted:\s*(\d+)" },
                    { "Instructions Substituted", @"Instructions substituted:\s*(\d+)" },
                    { "Functions Flattened", @"Functions flattened:\s*(\d+)" },
                    { "MBA Transformations", @"MBA transformations:\s*(\d+)" },
                    { "Indirect Calls Created", @"Indirect calls created:\s*(\d+)" },
                    { "Constants Obfuscated", @"Constants obfuscated:\s*(\d+)" },
                    { "Instructions Added", @"Instructions added:\s*(-?\d+)" }
                };

                foreach (var pattern in patterns)
                {
                    var match = Regex.Match(content, pattern.Value, RegexOptions.IgnoreCase);
                    if (match.Success)
                    {
                        statistics[pattern.Key] = match.Groups[1].Value;
                    }
                }
            }
            catch
            {
                // Ignore text-report parsing errors when JSON is primary
            }

            return statistics;
        }

        public void CancelObfuscation()
        {
            if (_currentProcess != null && !_currentProcess.HasExited)
            {
                TryKillProcess(_currentProcess);
                OnProgressUpdated(_currentProgress, "Obfuscation cancelled by user", "Process terminated");
            }
        }

        public bool IsRunning => _isRunning;

        private static void TryKillProcess(Process proc)
        {
            try
            {
                if (!proc.HasExited)
                {
                    proc.Kill(entireProcessTree: true);
                }
            }
            catch
            {
                // Best effort cleanup
            }
        }

        private static bool ExecutableExistsInPath(string exeName)
        {
            var pathVar = Environment.GetEnvironmentVariable("PATH");
            if (string.IsNullOrEmpty(pathVar)) return false;

            foreach (var dir in pathVar.Split(Path.PathSeparator))
            {
                if (string.IsNullOrWhiteSpace(dir)) continue;
                var candidate = Path.Combine(dir.Trim(), exeName);
                if (File.Exists(candidate)) return true;
            }
            return false;
        }

        private void OnProgressUpdated(int progress, string text, string details = "")
        {
            _currentProgress = Math.Max(_currentProgress, Math.Clamp(progress, 0, 100));
            ProgressUpdated?.Invoke(this, (_currentProgress, text, details));
        }

        private void ParseProgressFromOutput(string output)
        {
            if (output.Contains("Starting obfuscation process"))
            {
                OnProgressUpdated(15, "Initializing obfuscation engine...", output);
            }
            else if (output.Contains("=== Obfuscation Cycle"))
            {
                OnProgressUpdated(40, "Running obfuscation cycle...", output);
            }
            else if (output.Contains("Processing function:"))
            {
                OnProgressUpdated(60, "Transforming functions...", output);
            }
            else if (output.Contains("LLVM IR verification passed"))
            {
                OnProgressUpdated(85, "IR verification passed", output);
            }
            else if (output.Contains("LLVM IR verification FAILED"))
            {
                OnProgressUpdated(85, "IR verification failed!", output);
            }
            else if (output.Contains("Obfuscation finished"))
            {
                OnProgressUpdated(95, "Writing outputs & metrics...", output);
            }
        }

        private void OnObfuscationCompleted(bool success) => ObfuscationCompleted?.Invoke(this, success);
        private void OnErrorOccurred(string error) => ErrorOccurred?.Invoke(this, error);

        private static void ConfigureProcessEnvironment(ProcessStartInfo startInfo, ObfuscationOptions options)
        {
            if (options.PresetMode == "Aggressive")
            {
                startInfo.Environment["LLVM_OBFUSCATOR_AGGRESSIVE_MODE"] = "1";
                startInfo.Environment["LLVM_OBFUSCATOR_MEMORY_MONITOR"] = "1";
            }
        }

        private async Task<bool> MonitorProcessMemory(Process process)
        {
            const long maxMemoryBytes = 4L * 1024 * 1024 * 1024; // 4 GB safety cap

            while (!process.HasExited)
            {
                try
                {
                    process.Refresh();
                    if (process.PrivateMemorySize64 > maxMemoryBytes)
                    {
                        return true;
                    }
                }
                catch
                {
                    break;
                }
                await Task.Delay(TimeSpan.FromSeconds(5));
            }
            return false;
        }

        public void Dispose()
        {
            if (_disposed) return;
            _disposed = true;
            if (_currentProcess != null)
            {
                TryKillProcess(_currentProcess);
                _currentProcess.Dispose();
                _currentProcess = null;
            }
            GC.SuppressFinalize(this);
        }
    }

    public class ObfuscationOptions
    {
        public string InputFile { get; set; } = "";
        public string OutputFile { get; set; } = "";
        public string ReportFile { get; set; } = "obfuscation_report.txt";
        public string JsonMetricsFile { get; set; } = "";

        // Core obfuscation techniques
        public bool ControlFlow { get; set; } = true;
        public bool StringEncryption { get; set; } = true;
        public bool BogusCode { get; set; } = false;
        public bool FakeLoops { get; set; } = false;
        public bool InstructionSubstitution { get; set; } = false;
        public bool ControlFlowFlattening { get; set; } = false;
        public bool MixedBooleanArithmetic { get; set; } = false;
        public bool AntiDebug { get; set; } = false;
        public bool IndirectCalls { get; set; } = false;
        public bool ConstantObfuscation { get; set; } = false;

        // Quarantined / experimental techniques (off by default)
        public bool AntiTamper { get; set; } = false;
        public bool Virtualization { get; set; } = false;
        public bool Polymorphic { get; set; } = false;
        public bool AntiAnalysis { get; set; } = false;
        public bool Metamorphic { get; set; } = false;
        public bool DynamicObfuscation { get; set; } = false;

        // Advanced options
        public bool DecryptAtStartup { get; set; } = true;
        public bool VerifyIR { get; set; } = true;
        public uint Seed { get; set; } = 0;
        public int ObfuscationCycles { get; set; } = 1;
        public int MBAComplexity { get; set; } = 2;
        public int FlattenProbability { get; set; } = 80;
        public int VirtualizationLevel { get; set; } = 2;
        public int PolymorphicVariants { get; set; } = 3;
        public int BogusCodePercentage { get; set; } = 30;
        public int FakeLoopCount { get; set; } = 3;
        public string TargetFunctionsCsv { get; set; } = "";

        // Platform options
        public string TargetTriple { get; set; } = "";
        public bool GenerateWindowsBinary { get; set; } = false;
        public bool GenerateLinuxBinary { get; set; } = false;

        public bool Verbose { get; set; } = false;
        public string PresetMode { get; set; } = "Standard";

        public void ApplyPreset(string presetName)
        {
            PresetMode = presetName;
            switch (presetName)
            {
                case "Basic":
                    ControlFlow = true;
                    StringEncryption = true;
                    BogusCode = false;
                    FakeLoops = false;
                    InstructionSubstitution = false;
                    ControlFlowFlattening = false;
                    MixedBooleanArithmetic = false;
                    IndirectCalls = false;
                    ConstantObfuscation = false;
                    AntiDebug = false;
                    ObfuscationCycles = 1;
                    BogusCodePercentage = 15;
                    FakeLoopCount = 1;
                    MBAComplexity = 1;
                    break;

                case "Aggressive":
                    ControlFlow = true;
                    StringEncryption = true;
                    BogusCode = true;
                    FakeLoops = true;
                    InstructionSubstitution = true;
                    ControlFlowFlattening = true;
                    MixedBooleanArithmetic = true;
                    IndirectCalls = true;
                    ConstantObfuscation = true;
                    AntiDebug = false; // Windows-only, opt-in
                    ObfuscationCycles = 2;
                    BogusCodePercentage = 40;
                    FakeLoopCount = 4;
                    MBAComplexity = 3;
                    break;

                case "Standard":
                default:
                    ControlFlow = true;
                    StringEncryption = true;
                    BogusCode = true;
                    FakeLoops = true;
                    InstructionSubstitution = true;
                    ControlFlowFlattening = false;
                    MixedBooleanArithmetic = false;
                    IndirectCalls = false;
                    ConstantObfuscation = false;
                    AntiDebug = false;
                    ObfuscationCycles = 1;
                    BogusCodePercentage = 25;
                    FakeLoopCount = 2;
                    MBAComplexity = 2;
                    break;
            }
        }
    }

    public class ObfuscationResult
    {
        public bool Success { get; set; }
        public int ExitCode { get; set; }
        public string? ErrorMessage { get; set; }
        public string OutputFile { get; set; } = "";
        public string ReportFile { get; set; } = "";
        public string JsonMetricsFile { get; set; } = "";
        public ObfuscationMetricsReport? MetricsReport { get; set; }
        public Dictionary<string, string> Statistics { get; set; } = new();
    }

    public class ObfuscationMetricsReport
    {
        public string SchemaVersion { get; set; } = "1.0";
        public string ModuleName { get; set; } = "";
        public string TargetTriple { get; set; } = "";
        public string InputFile { get; set; } = "";
        public string OutputFile { get; set; } = "";
        public long Seed { get; set; }
        public double ElapsedMs { get; set; }
        public bool VerificationPassed { get; set; }
        public string VerificationError { get; set; } = "";
        public ModuleMetricsDto Before { get; set; } = new();
        public ModuleMetricsDto After { get; set; } = new();
        public TransformationCountsDto Transformations { get; set; } = new();
        public List<string> Warnings { get; set; } = new();
        public List<string> SkippedPasses { get; set; } = new();
    }

    public class ModuleMetricsDto
    {
        public int Functions { get; set; }
        public int BasicBlocks { get; set; }
        public int Edges { get; set; }
        public int Instructions { get; set; }
        public int Globals { get; set; }
        public int StringGlobals { get; set; }
        public int CyclomaticComplexity { get; set; }
        public Dictionary<string, int> OpcodeCounts { get; set; } = new();
    }

    public class TransformationCountsDto
    {
        public int CyclesCompleted { get; set; }
        public int ControlFlowObfuscations { get; set; }
        public int StringEncryptions { get; set; }
        public int BogusInstructions { get; set; }
        public int FakeLoops { get; set; }
        public int InstructionSubstitutions { get; set; }
        public int FlattenedFunctions { get; set; }
        public int MbaTransformations { get; set; }
        public int IndirectCalls { get; set; }
        public int ObfuscatedConstants { get; set; }
        public int AntiDebugChecks { get; set; }
        public int AntiAnalysisChecks { get; set; }
        public int VirtualizedFunctions { get; set; }
        public int PolymorphicVariants { get; set; }
        public int MetamorphicTransformations { get; set; }
        public int DynamicObfuscations { get; set; }
    }
}
