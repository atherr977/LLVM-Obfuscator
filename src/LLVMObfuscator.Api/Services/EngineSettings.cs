namespace LLVMObfuscator.Api.Services;

public sealed class EngineSettings
{
    public const string SectionName = "Engine";

    /// <summary>Auto | Docker | Local | AnalyzerOnly</summary>
    public string Mode { get; set; } = "Auto";
    public string LocalBinaryPath { get; set; } = "";
    public string DockerImage { get; set; } = "llvm-obfuscator-engine:latest";
    public int TimeoutSeconds { get; set; } = 90;
    public int CompilerTimeoutSeconds { get; set; } = 30;
    public long MaxFileSizeBytes { get; set; } = 10 * 1024 * 1024;
    public int MaxConcurrentJobs { get; set; } = 2;
    public int ArtifactTtlMinutes { get; set; } = 120;
    public bool AllowAnalyzerOnlyFallback { get; set; } = true;
}

public static class SampleLibrary
{
    public sealed record SampleInfo(
        string Id,
        string Name,
        string Kind, // "llvm-ir" | "source"
        string LanguageId,
        string Description,
        string FileName,
        string Content);

    private const string LicenseSampleLl = """
        ; ModuleID = 'license_check.c'
        source_filename = "license_check.c"
        target datalayout = "e-m:e-p270:32:32-p271:32:32-p272:64:64-i64:64-f80:128-n8:16:32:64-S128"
        target triple = "x86_64-unknown-linux-gnu"

        @.str.ok = private unnamed_addr constant [25 x i8] c"License key verified OK\0A\00", align 1
        @.str.bad = private unnamed_addr constant [21 x i8] c"Invalid license key\0A\00", align 1
        @.str.secret = private unnamed_addr constant [15 x i8] c"SECRET-KEY-123\00", align 1

        define dso_local i32 @secret_hash(i32 noundef %x) {
        entry:
          %sum = alloca i32, align 4
          %i = alloca i32, align 4
          store i32 4919, ptr %sum, align 4
          store i32 0, ptr %i, align 4
          br label %loop.cond

        loop.cond:
          %idx = load i32, ptr %i, align 4
          %cmp = icmp slt i32 %idx, 5
          br i1 %cmp, label %loop.body, label %loop.end

        loop.body:
          %cur = load i32, ptr %sum, align 4
          %mul = mul nsw i32 %x, 3
          %add = add nsw i32 %cur, %mul
          %even_chk = and i32 %idx, 1
          %is_even = icmp eq i32 %even_chk, 0
          br i1 %is_even, label %then, label %else

        then:
          %tval = xor i32 %add, 1337
          store i32 %tval, ptr %sum, align 4
          br label %latch

        else:
          %eval = sub nsw i32 %add, %idx
          store i32 %eval, ptr %sum, align 4
          br label %latch

        latch:
          %next = add nsw i32 %idx, 1
          store i32 %next, ptr %i, align 4
          br label %loop.cond

        loop.end:
          %res = load i32, ptr %sum, align 4
          ret i32 %res
        }

        define dso_local i32 @validate_crc32(i32 noundef %seed) {
        entry:
          %h = call i32 @secret_hash(i32 noundef %seed)
          %mod = srem i32 %h, 1337
          %ok = icmp eq i32 %mod, 42
          br i1 %ok, label %valid, label %invalid

        valid:
          %p1 = call i32 @puts(ptr noundef @.str.ok)
          ret i32 1

        invalid:
          %p2 = call i32 @puts(ptr noundef @.str.bad)
          ret i32 0
        }

        define dso_local i32 @main(i32 noundef %argc, ptr noundef %argv) {
        entry:
          %key = getelementptr inbounds [15 x i8], ptr @.str.secret, i64 0, i64 0
          %check = call i32 @validate_crc32(i32 noundef %argc)
          %cond = icmp ne i32 %check, 0
          br i1 %cond, label %pass, label %fail

        pass:
          ret i32 0

        fail:
          ret i32 1
        }

        declare i32 @puts(ptr noundef)
        """;

    private const string SampleC = """
        int mix_key(int x, int y) {
            int acc = 4919;
            for (int i = 0; i < 6; i++) {
                if ((i & 1) == 0) {
                    acc = (acc + x * 3) ^ (y + i);
                } else {
                    acc = (acc - y) + (x << 1);
                }
            }
            return acc;
        }

        int check_license(int code) {
            int h = mix_key(code, 42);
            return (h % 1337) == 7 ? 1 : 0;
        }

        int main(void) {
            return check_license(99);
        }
        """;

    private const string SampleCpp = """
        struct Cipher {
            int seed;
            int step(int v) const {
                int r = v ^ seed;
                for (int i = 0; i < 4; ++i) {
                    r = (r * 5 + 17) ^ (r >> 1);
                }
                return r;
            }
        };

        int transform(int x) {
            Cipher c{0x1337};
            return x > 0 ? c.step(x) : -c.step(-x);
        }
        """;

    private const string SamplePython = """
        def secret_mix(x: int, y: int) -> int:
            acc: int = 4919
            for i in range(6):
                if (i & 1) == 0:
                    acc = (acc + x * 3) ^ (y + i)
                else:
                    acc = (acc - y) + (x << 1)
            return acc

        def verify_token(token: int) -> bool:
            h: int = secret_mix(token, 42)
            return (h % 1337) == 7
        """;

    public static IReadOnlyList<SampleInfo> GetSamples(string contentRoot)
    {
        var list = new List<SampleInfo>
        {
            new("license-check", "License Validator (IR)", "llvm-ir", "llvm-ir",
                "Multi-function LLVM IR with loops, branches, arithmetic, and string globals.",
                "license_check.ll", LicenseSampleLl),
            new("sample-c", "Key Mixer (C Source)", "source", "c",
                "Pure C source automatically compiled via Clang into LLVM IR (no headers needed).",
                "key_mixer.c", SampleC),
            new("sample-cpp", "Cipher Struct (C++ Source)", "source", "cpp",
                "C++17 struct & loop compiled via Clang++ into LLVM IR.",
                "cipher.cpp", SampleCpp),
            new("sample-py", "Token Verifier (Python Subset)", "source", "python",
                "Typed Python compiled statically via AST → LLVM IR with zero code execution.",
                "token_verifier.py", SamplePython)
        };

        var repoTestLl = Path.GetFullPath(Path.Combine(contentRoot, "..", "..", "test_program.ll"));
        if (File.Exists(repoTestLl))
        {
            list.Add(new("hello-world", "Repository test_program.ll", "llvm-ir", "llvm-ir",
                "Real clang 21.1.2 opaque-pointer LLVM IR from the repository root.",
                "test_program.ll", File.ReadAllText(repoTestLl)));
        }

        return list;
    }

    public static SampleInfo? Find(string id, string contentRoot)
        => GetSamples(contentRoot).FirstOrDefault(s => string.Equals(s.Id, id, StringComparison.OrdinalIgnoreCase));
}
