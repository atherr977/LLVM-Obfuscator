using System.Text.Json.Serialization;

namespace LLVMObfuscator.Core.Models;

public sealed class ObfuscationRequestOptions
{
    public string Preset { get; set; } = "Standard";
    public List<string> EnabledPasses { get; set; } = new() { "cf", "str", "bogus", "loops", "subs" };
    public bool DecryptStringsAtStartup { get; set; } = true;
    public bool VerifyIr { get; set; } = true;
    public uint Seed { get; set; } = 0;
    public int Cycles { get; set; } = 1;
    public int BogusCodePercentage { get; set; } = 25;
    public int FakeLoopCount { get; set; } = 2;
    public int MbaComplexity { get; set; } = 2;
    public int FlatteningProbability { get; set; } = 80;
    public List<string> TargetFunctions { get; set; } = new();
    public string OutputFormat { get; set; } = "ll"; // "ll" or "bc"
}

[JsonConverter(typeof(JsonStringEnumConverter))]
public enum JobStatus
{
    Queued,
    Validating,
    Running,
    Verifying,
    Completed,
    Failed,
    TimedOut,
    Cancelled
}

public sealed class ObfuscationJob
{
    public string Id { get; set; } = Guid.NewGuid().ToString("N");
    public string OriginalFileName { get; set; } = "";
    public string InputKind { get; set; } = "llvm-ir"; // "llvm-ir" | "source"
    public string DetectedLanguage { get; set; } = "llvm-ir";
    public string CompilerUsed { get; set; } = "";
    public string CompilerStatus { get; set; } = ""; // "not-needed" | "succeeded" | "failed"
    public string CompilerDiagnostics { get; set; } = "";
    public double CompilationElapsedMs { get; set; }
    public string InputExtension { get; set; } = ".ll";
    public long InputSizeBytes { get; set; }
    public string InputSha256 { get; set; } = "";
    public string OutputFileName { get; set; } = "";
    public JobStatus Status { get; set; } = JobStatus.Queued;
    public int Progress { get; set; }
    public string StageMessage { get; set; } = "Queued";
    public string EngineMode { get; set; } = "pending"; // "docker" | "local" | "analyzer-only"
    public string? ErrorMessage { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public DateTimeOffset? StartedAt { get; set; }
    public DateTimeOffset? CompletedAt { get; set; }
    public ObfuscationRequestOptions Options { get; set; } = new();
    public IrPreflightSummary? Preflight { get; set; }
    public ObfuscationMetricsReport? Metrics { get; set; }
    public List<string> Logs { get; set; } = new();
    public bool HasGeneratedIrArtifact { get; set; }
    public bool HasOutputArtifact { get; set; }
    public bool HasReportArtifact { get; set; }
    public bool HasMetricsArtifact { get; set; }
}

public sealed class ObfuscationMetricsReport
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

public sealed class ModuleMetricsDto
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

public sealed class TransformationCountsDto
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

public sealed class IrPreflightSummary
{
    public bool IsValid { get; set; }
    public string FileType { get; set; } = "unknown"; // "llvm-ir" | "llvm-bitcode"
    public string ModuleId { get; set; } = "";
    public string TargetTriple { get; set; } = "";
    public string DataLayout { get; set; } = "";
    public long SizeBytes { get; set; }
    public int LineCount { get; set; }
    public ModuleMetricsDto Metrics { get; set; } = new();
    public List<FunctionSummary> Functions { get; set; } = new();
    public List<string> StringLiterals { get; set; } = new();
    public List<string> Warnings { get; set; } = new();
    public string? ErrorMessage { get; set; }
}

public sealed class FunctionSummary
{
    public string Name { get; set; } = "";
    public string ReturnType { get; set; } = "";
    public int BasicBlocks { get; set; }
    public int Edges { get; set; }
    public int Instructions { get; set; }
    public int CyclomaticComplexity { get; set; }
}

public sealed class CfgGraph
{
    public string FunctionName { get; set; } = "";
    public List<CfgNode> Nodes { get; set; } = new();
    public List<CfgEdge> Edges { get; set; } = new();
}

public sealed class CfgNode
{
    public string Id { get; set; } = "";
    public string Label { get; set; } = "";
    public string Kind { get; set; } = "body"; // "entry" | "body" | "branch" | "exit" | "dispatch" | "fake"
    public int InstructionCount { get; set; }
    public List<string> PreviewLines { get; set; } = new();
}

public sealed class CfgEdge
{
    public string From { get; set; } = "";
    public string To { get; set; } = "";
    public string Kind { get; set; } = "uncond"; // "uncond" | "true" | "false" | "switch"
    public string? Label { get; set; }
}

public sealed record JobProgressEvent(
    string JobId,
    JobStatus Status,
    int Progress,
    string StageMessage,
    string? LogLine = null,
    DateTimeOffset? Timestamp = null
);
