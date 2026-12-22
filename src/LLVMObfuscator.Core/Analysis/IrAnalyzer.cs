using System.Text;
using System.Text.RegularExpressions;
using LLVMObfuscator.Core.Models;

namespace LLVMObfuscator.Core.Analysis;

/// <summary>
/// Lightweight, safe static analyzer for LLVM IR (.ll) and bitcode (.bc) files.
/// Validates uploads, computes structural metrics (including McCabe cyclomatic complexity),
/// extracts function lists &amp; string literals, and builds per-function CFG graphs.
/// </summary>
public static partial class IrAnalyzer
{
    private static readonly byte[] BcWrapperMagic = { 0xDE, 0xC0, 0x17, 0x0B };

    [GeneratedRegex(@"^define\b.*@(?<name>""[^""]+""|[A-Za-z0-9_.$]+)\s*\(")]
    private static partial Regex FunctionDefineRegex();

    [GeneratedRegex(@"^(?<label>[A-Za-z0-9_.$""]+):(?:\s*;.*)?$")]
    private static partial Regex LabelRegex();

    [GeneratedRegex(@"^@(?<name>""[^""]+""|[A-Za-z0-9_.$]+)\s*=.*constant\s+\[\d+\s+x\s+i8\]\s+c""(?<str>[^""]*)""")]
    private static partial Regex StringGlobalRegex();

    [GeneratedRegex(@"^\s*(?:%[\w.$""]+\s*=\s*)?(?<op>[a-z][a-z0-9_]*)\b")]
    private static partial Regex OpcodeRegex();

    [GeneratedRegex(@"label\s+%(?<target>[A-Za-z0-9_.$""]+)")]
    private static partial Regex LabelRefRegex();

    public static bool IsBitcodeMagic(ReadOnlySpan<byte> bytes)
    {
        if (bytes.Length < 4) return false;
        if (bytes[0] == (byte)'B' && bytes[1] == (byte)'C' && bytes[2] == 0xC0 && bytes[3] == 0xDE)
            return true;
        return bytes[..4].SequenceEqual(BcWrapperMagic);
    }

    public static IrPreflightSummary AnalyzeBytes(byte[] bytes, string fileName)
    {
        var ext = Path.GetExtension(fileName).ToLowerInvariant();
        if (ext == ".bc" || IsBitcodeMagic(bytes))
        {
            if (!IsBitcodeMagic(bytes))
            {
                return new IrPreflightSummary
                {
                    IsValid = false,
                    FileType = "llvm-bitcode",
                    SizeBytes = bytes.Length,
                    ErrorMessage = "File has .bc extension but lacks valid LLVM bitcode magic bytes (BC\\xC0\\xDE or wrapper header)."
                };
            }

            return new IrPreflightSummary
            {
                IsValid = true,
                FileType = "llvm-bitcode",
                ModuleId = Path.GetFileName(fileName),
                SizeBytes = bytes.Length,
                Warnings = { "Binary LLVM bitcode (.bc) validated via magic bytes. Full function/CFG preflight requires llvm-dis or the native engine." }
            };
        }

        if (ext != ".ll")
        {
            return new IrPreflightSummary
            {
                IsValid = false,
                FileType = "unknown",
                SizeBytes = bytes.Length,
                ErrorMessage = $"Unsupported file extension '{ext}'. Only .ll and .bc files are accepted."
            };
        }

        // Reject NUL bytes in text IR uploads
        if (bytes.AsSpan().IndexOf((byte)0) >= 0)
        {
            return new IrPreflightSummary
            {
                IsValid = false,
                FileType = "llvm-ir",
                SizeBytes = bytes.Length,
                ErrorMessage = "Text .ll file contains binary NUL bytes."
            };
        }

        var text = Encoding.UTF8.GetString(bytes);
        return AnalyzeText(text, fileName, bytes.Length);
    }

    public static IrPreflightSummary AnalyzeText(string text, string fileName = "module.ll", long? sizeBytes = null)
    {
        var lines = text.Replace("\r\n", "\n").Split('\n');
        var summary = new IrPreflightSummary
        {
            FileType = "llvm-ir",
            SizeBytes = sizeBytes ?? Encoding.UTF8.GetByteCount(text),
            LineCount = lines.Length,
            ModuleId = Path.GetFileName(fileName)
        };

        bool sawLlvmConstruct = false;
        var parsedFunctions = ParseFunctions(lines);

        foreach (var rawLine in lines)
        {
            var line = rawLine.Trim();
            if (line.Length == 0) continue;

            if (line.StartsWith("; ModuleID =", StringComparison.Ordinal))
            {
                summary.ModuleId = line[(line.IndexOf('=') + 1)..].Trim().Trim('\'', '"');
                sawLlvmConstruct = true;
            }
            else if (line.StartsWith("target triple =", StringComparison.Ordinal))
            {
                summary.TargetTriple = line[(line.IndexOf('=') + 1)..].Trim().Trim('"');
                sawLlvmConstruct = true;
            }
            else if (line.StartsWith("target datalayout =", StringComparison.Ordinal))
            {
                summary.DataLayout = line[(line.IndexOf('=') + 1)..].Trim().Trim('"');
                sawLlvmConstruct = true;
            }
            else if (line.StartsWith("declare ", StringComparison.Ordinal) || line.StartsWith("define ", StringComparison.Ordinal))
            {
                sawLlvmConstruct = true;
            }

            if (line.StartsWith('@'))
            {
                summary.Metrics.Globals++;
                var strMatch = StringGlobalRegex().Match(line);
                if (strMatch.Success)
                {
                    summary.Metrics.StringGlobals++;
                    if (summary.StringLiterals.Count < 40)
                    {
                        var val = strMatch.Groups["str"].Value
                            .Replace("\\0A", "\\n")
                            .Replace("\\00", "");
                        summary.StringLiterals.Add(val);
                    }
                }
            }
        }

        if (!sawLlvmConstruct && parsedFunctions.Count == 0)
        {
            summary.IsValid = false;
            summary.ErrorMessage = "Input does not appear to contain valid LLVM IR (missing target/define/declare constructs).";
            return summary;
        }

        summary.IsValid = true;
        summary.Metrics.Functions = parsedFunctions.Count;

        foreach (var fn in parsedFunctions)
        {
            int nodes = Math.Max(1, fn.Blocks.Count);
            int edges = 0;
            int instrCount = 0;

            foreach (var bb in fn.Blocks)
            {
                instrCount += bb.Instructions.Count;
                foreach (var instr in bb.Instructions)
                {
                    var m = OpcodeRegex().Match(instr);
                    if (m.Success)
                    {
                        var op = m.Groups["op"].Value;
                        summary.Metrics.OpcodeCounts[op] = summary.Metrics.OpcodeCounts.TryGetValue(op, out var c) ? c + 1 : 1;
                    }
                }

                edges += ExtractEdgesFromBlock(bb, fn.Blocks.Select(b => b.Id).ToHashSet()).Count;
            }

            int cc = Math.Max(1, edges - nodes + 2);
            summary.Metrics.BasicBlocks += nodes;
            summary.Metrics.Edges += edges;
            summary.Metrics.Instructions += instrCount;
            summary.Metrics.CyclomaticComplexity += cc;

            summary.Functions.Add(new FunctionSummary
            {
                Name = fn.Name,
                ReturnType = fn.ReturnType,
                BasicBlocks = nodes,
                Edges = edges,
                Instructions = instrCount,
                CyclomaticComplexity = cc
            });
        }

        if (summary.Functions.Count == 0)
        {
            summary.Warnings.Add("No defined function bodies found (declarations only).");
        }

        if (summary.Functions.Any(f => f.Name.Any(char.IsDigit)))
        {
            summary.Warnings.Add("Module contains functions with digits in their names — supported by Stage 1 engine.");
        }

        return summary;
    }

    public static CfgGraph ExtractCfg(string text, string? functionName = null)
    {
        var lines = text.Replace("\r\n", "\n").Split('\n');
        var functions = ParseFunctions(lines);
        if (functions.Count == 0)
        {
            return new CfgGraph { FunctionName = functionName ?? "(none)" };
        }

        var fn = !string.IsNullOrWhiteSpace(functionName)
            ? functions.FirstOrDefault(f => string.Equals(f.Name, functionName, StringComparison.Ordinal)) ?? functions[0]
            : functions.FirstOrDefault(f => f.Name == "main") ?? functions[0];

        var validIds = fn.Blocks.Select(b => b.Id).ToHashSet(StringComparer.Ordinal);
        var graph = new CfgGraph { FunctionName = fn.Name };

        for (int i = 0; i < fn.Blocks.Count; i++)
        {
            var bb = fn.Blocks[i];
            var edges = ExtractEdgesFromBlock(bb, validIds);
            var terminator = bb.Instructions.LastOrDefault() ?? "";
            string kind = i == 0
                ? "entry"
                : bb.Id.StartsWith("fake_", StringComparison.OrdinalIgnoreCase)
                    ? "fake"
                    : bb.Id.StartsWith("cff_", StringComparison.OrdinalIgnoreCase) || terminator.StartsWith("switch ", StringComparison.Ordinal)
                        ? "dispatch"
                        : terminator.StartsWith("ret ", StringComparison.Ordinal) || terminator == "unreachable"
                            ? "exit"
                            : edges.Count > 1
                                ? "branch"
                                : "body";

            graph.Nodes.Add(new CfgNode
            {
                Id = bb.Id,
                Label = bb.Id,
                Kind = kind,
                InstructionCount = bb.Instructions.Count,
                PreviewLines = bb.Instructions.Take(6).ToList()
            });

            graph.Edges.AddRange(edges);
        }

        return graph;
    }

    private sealed class ParsedFunction
    {
        public string Name { get; set; } = "";
        public string ReturnType { get; set; } = "unknown";
        public List<ParsedBlock> Blocks { get; } = new();
    }

    private sealed class ParsedBlock
    {
        public string Id { get; set; } = "entry";
        public List<string> Instructions { get; } = new();
    }

    private static List<ParsedFunction> ParseFunctions(string[] lines)
    {
        var result = new List<ParsedFunction>();
        ParsedFunction? currentFn = null;
        ParsedBlock? currentBlock = null;

        foreach (var raw in lines)
        {
            var commentIdx = raw.IndexOf(';');
            var stripped = (commentIdx >= 0 ? raw[..commentIdx] : raw).Trim();
            if (stripped.Length == 0) continue;

            if (currentFn == null)
            {
                var defMatch = FunctionDefineRegex().Match(stripped);
                if (defMatch.Success)
                {
                    var name = defMatch.Groups["name"].Value.Trim('"');
                    var retStart = stripped.IndexOf('@');
                    var retType = retStart > 0 ? stripped[..retStart].Replace("define", "").Trim() : "unknown";
                    // Keep last token as simplified return type
                    var retParts = retType.Split(' ', StringSplitOptions.RemoveEmptyEntries);
                    var simpleRet = retParts.Length > 0 ? retParts[^1] : "unknown";

                    currentFn = new ParsedFunction { Name = name, ReturnType = simpleRet };
                    currentBlock = null;
                    if (stripped.EndsWith('}'))
                    {
                        result.Add(currentFn);
                        currentFn = null;
                    }
                }
                continue;
            }

            if (stripped == "}")
            {
                if (currentBlock != null)
                {
                    currentFn.Blocks.Add(currentBlock);
                    currentBlock = null;
                }
                result.Add(currentFn);
                currentFn = null;
                continue;
            }

            var labelMatch = LabelRegex().Match(stripped);
            if (labelMatch.Success)
            {
                if (currentBlock != null)
                {
                    currentFn.Blocks.Add(currentBlock);
                }
                currentBlock = new ParsedBlock { Id = labelMatch.Groups["label"].Value.Trim('"') };
                continue;
            }

            if (currentBlock == null)
            {
                currentBlock = new ParsedBlock { Id = "entry" };
            }
            currentBlock.Instructions.Add(stripped);
        }

        return result;
    }

    private static List<CfgEdge> ExtractEdgesFromBlock(ParsedBlock bb, HashSet<string> validBlockIds)
    {
        var edges = new List<CfgEdge>();
        var term = bb.Instructions.LastOrDefault();
        if (string.IsNullOrEmpty(term)) return edges;

        if (term.StartsWith("br ", StringComparison.Ordinal))
        {
            var refs = LabelRefRegex().Matches(term).Select(m => m.Groups["target"].Value.Trim('"')).ToList();
            if (refs.Count == 1 && validBlockIds.Contains(refs[0]))
            {
                edges.Add(new CfgEdge { From = bb.Id, To = refs[0], Kind = "uncond" });
            }
            else if (refs.Count >= 2)
            {
                if (validBlockIds.Contains(refs[0]))
                    edges.Add(new CfgEdge { From = bb.Id, To = refs[0], Kind = "true", Label = "T" });
                if (validBlockIds.Contains(refs[1]))
                    edges.Add(new CfgEdge { From = bb.Id, To = refs[1], Kind = "false", Label = "F" });
            }
        }
        else if (term.StartsWith("switch ", StringComparison.Ordinal))
        {
            var seen = new HashSet<string>(StringComparer.Ordinal);
            foreach (Match m in LabelRefRegex().Matches(term))
            {
                var target = m.Groups["target"].Value.Trim('"');
                if (validBlockIds.Contains(target) && seen.Add(target))
                {
                    edges.Add(new CfgEdge { From = bb.Id, To = target, Kind = "switch", Label = "case" });
                }
            }
        }
        else if (term.StartsWith("indirectbr ", StringComparison.Ordinal))
        {
            foreach (Match m in LabelRefRegex().Matches(term))
            {
                var target = m.Groups["target"].Value.Trim('"');
                if (validBlockIds.Contains(target))
                {
                    edges.Add(new CfgEdge { From = bb.Id, To = target, Kind = "switch", Label = "ind" });
                }
            }
        }

        return edges;
    }
}
