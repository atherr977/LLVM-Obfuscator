namespace LLVMObfuscator.Core.Models;

public enum LanguageSupportLevel
{
    Full,
    Subset,
    ToolchainRequired,
    Experimental
}

public sealed record LanguageDescriptor(
    string Id,
    string Name,
    string[] Extensions,
    string CompilerName,
    LanguageSupportLevel SupportLevel,
    string Description,
    string? Notes = null
);

public static class LanguageRegistry
{
    public static IReadOnlyList<LanguageDescriptor> All { get; } = new List<LanguageDescriptor>
    {
        new("llvm-ir", "LLVM IR / Bitcode", new[] { ".ll", ".bc" }, "Direct Upload",
            LanguageSupportLevel.Full,
            "Bypass frontend compilation and go straight to IR validation and obfuscation."),
        new("c", "C", new[] { ".c" }, "Clang",
            LanguageSupportLevel.Full,
            "Compiles C source directly to textual LLVM IR using clang -S -emit-llvm."),
        new("cpp", "C++", new[] { ".cpp", ".cc", ".cxx" }, "Clang++",
            LanguageSupportLevel.Full,
            "Compiles C++17 source directly to textual LLVM IR using clang++ -S -emit-llvm."),
        new("python", "Python (Typed Subset)", new[] { ".py" }, "Static AST → LLVM IR",
            LanguageSupportLevel.Subset,
            "Safely compiles typed numeric/boolean Python functions via static AST analysis (zero code execution).",
            "Supports int, bool, float, arithmetic, bitwise, if/else, while, for range(), and local function calls. Imports, classes, lists, and dynamic objects are rejected."),
        new("rust", "Rust", new[] { ".rs" }, "rustc",
            LanguageSupportLevel.ToolchainRequired,
            "Emits LLVM IR via rustc --emit=llvm-ir --crate-type=lib when rustc is installed."),
        new("objc", "Objective-C", new[] { ".m" }, "Clang (ObjC)",
            LanguageSupportLevel.ToolchainRequired,
            "Compiles Objective-C via clang -x objective-c -S -emit-llvm (requires ObjC headers/runtime)."),
        new("objcpp", "Objective-C++", new[] { ".mm" }, "Clang++ (ObjC++)",
            LanguageSupportLevel.ToolchainRequired,
            "Compiles Objective-C++ via clang++ -x objective-c++ -S -emit-llvm (requires ObjC headers/runtime)."),
        new("cuda", "CUDA C/C++", new[] { ".cu" }, "Clang CUDA",
            LanguageSupportLevel.Experimental,
            "Compiles CUDA device code to LLVM IR via clang++ --cuda-device-only (requires CUDA SDK)."),
        new("fortran", "Fortran", new[] { ".f", ".f90", ".f95" }, "Flang",
            LanguageSupportLevel.Experimental,
            "Compiles Fortran source to LLVM IR via flang / flang-new -S -emit-llvm (requires Flang).")
    };

    public static LanguageDescriptor? DetectByFileName(string fileName)
    {
        var ext = Path.GetExtension(fileName).ToLowerInvariant();
        if (string.IsNullOrEmpty(ext)) return null;
        return All.FirstOrDefault(l => l.Extensions.Contains(ext, StringComparer.OrdinalIgnoreCase));
    }

    public static LanguageDescriptor? FindById(string id)
        => All.FirstOrDefault(l => string.Equals(l.Id, id, StringComparison.OrdinalIgnoreCase));

    public static bool IsLlvmInput(string fileName)
    {
        var ext = Path.GetExtension(fileName).ToLowerInvariant();
        return ext is ".ll" or ".bc";
    }
}
