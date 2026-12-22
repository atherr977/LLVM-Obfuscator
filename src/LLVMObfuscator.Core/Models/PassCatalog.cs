namespace LLVMObfuscator.Core.Models;

public enum PassCategory
{
    ControlFlow,
    Data,
    Instruction,
    Protection,
    Experimental
}

public enum PassStatus
{
    Verified,
    PlatformSpecific,
    Quarantined
}

public sealed record PassDescriptor(
    string Id,
    string Name,
    string ShortFlag,
    PassCategory Category,
    PassStatus Status,
    string Description,
    string ProtectionImpact,
    string PerformanceOverhead,
    bool DefaultEnabled,
    string? Warning = null
);

public static class PassCatalog
{
    public static IReadOnlyList<PassDescriptor> All { get; } = new List<PassDescriptor>
    {
        new("cf", "Control Flow Obfuscation", "--cf", PassCategory.ControlFlow, PassStatus.Verified,
            "Injects non-constant algebraic opaque predicates ((n*(n+1))&1==0) into conditional branches.",
            "Medium", "Low", true),
        new("str", "String Encryption", "--str", PassCategory.Data, PassStatus.Verified,
            "Encrypts constant string globals using per-string random XOR keys with exact-length preservation and a loop-based startup decryptor.",
            "High (vs. strings)", "Low", true),
        new("bogus", "Bogus Code Insertion", "--bogus", PassCategory.Instruction, PassStatus.Verified,
            "Inserts initialized volatile dummy arithmetic using entry-block allocas to add noise without undefined behavior.",
            "Low–Medium", "Low", true),
        new("loops", "Fake Loop Insertion", "--loops", PassCategory.ControlFlow, PassStatus.Verified,
            "Injects unreachable PHI-safe false-condition loops across distinct shuffled basic blocks.",
            "Low–Medium", "Low", true),
        new("subs", "Instruction Substitution", "--subs", PassCategory.Instruction, PassStatus.Verified,
            "Expands add, sub, xor, and, and or instructions into equivalent arithmetic/boolean identities using a seeded RNG.",
            "Medium", "Low–Medium", true),
        new("flatten", "Control Flow Flattening", "--flatten", PassCategory.ControlFlow, PassStatus.Verified,
            "Demotes PHIs and cross-block values to stack slots and restructures basic blocks under a randomized switch dispatcher.",
            "High", "High", false),
        new("mba", "Mixed Boolean Arithmetic", "--mba", PassCategory.Instruction, PassStatus.Verified,
            "Rewrites integer add and sub instructions with layered linear Mixed Boolean-Arithmetic expressions.",
            "Medium–High", "Medium", false),
        new("indirect", "Indirect Function Calls", "--indirect", PassCategory.ControlFlow, PassStatus.Verified,
            "Routes internal direct function calls through a module-local function pointer table.",
            "Medium", "Low", false),
        new("const-obf", "Constant Obfuscation", "--const-obf", PassCategory.Data, PassStatus.Verified,
            "XOR-masks integer constants in safe whitelisted operand positions (binary ops, icmp, store values).",
            "Medium", "Low–Medium", false),
        new("anti-debug", "Anti-Debugging (Windows)", "--anti-debug", PassCategory.Protection, PassStatus.PlatformSpecific,
            "Inserts an IsDebuggerPresent check in main() on Windows targets. No-op stub on Linux.",
            "Medium (Windows)", "Negligible", false, "Windows-only; stub on Linux containers."),
        new("anti-tamper", "Anti-Tampering", "--anti-tamper", PassCategory.Experimental, PassStatus.Quarantined,
            "Quarantined in Stage 1: legacy implementation emitted invalid IR and compared a static checksum.",
            "N/A", "N/A", false, "Disabled until runtime section hashing is implemented."),
        new("virtualize", "Code Virtualization", "--virtualize", PassCategory.Experimental, PassStatus.Quarantined,
            "Quarantined in Stage 1: legacy prototype destroyed function semantics and emitted invalid IR.",
            "N/A", "N/A", false, "Disabled pending a full ISA/VM lowering design."),
        new("polymorphic", "Polymorphic Code", "--polymorphic", PassCategory.Experimental, PassStatus.Quarantined,
            "Quarantined in Stage 1: generated dead, unreferenced function clones.",
            "N/A", "N/A", false, "Disabled until call-site dispatch is implemented."),
        new("anti-analysis", "Anti-Analysis", "--anti-analysis", PassCategory.Experimental, PassStatus.Quarantined,
            "Quarantined in Stage 1: GetModuleHandleA does not detect external debuggers/decompilers.",
            "N/A", "N/A", false, "Disabled pending proper OS process/timing checks."),
        new("metamorphic", "Metamorphic Transforms", "--metamorphic", PassCategory.Experimental, PassStatus.Quarantined,
            "Quarantined in Stage 1: previously shuffled a local vector without modifying the CFG.",
            "N/A", "N/A", false, "Disabled pending real basic-block reordering."),
        new("dynamic", "Dynamic Obfuscation", "--dynamic", PassCategory.Experimental, PassStatus.Quarantined,
            "Quarantined in Stage 1: previous stub was a no-op that clobbered llvm.global_ctors.",
            "N/A", "N/A", false, "Disabled.")
    };

    public static PassDescriptor? Find(string id)
        => All.FirstOrDefault(p => string.Equals(p.Id, id, StringComparison.OrdinalIgnoreCase));
}
