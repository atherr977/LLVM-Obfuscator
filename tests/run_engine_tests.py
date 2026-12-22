#!/usr/bin/env python3
"""
Stage 1 Regression & Verification Suite for llvm-obfuscator.

Checks:
1. CLI compiles valid C programs -> LLVM IR -> obfuscated IR -> native binary.
2. Output IR passes LLVM verification (exit code != 2).
3. JSON metrics schema v1.0 is emitted, valid JSON, and reports real Before/After counts.
4. Deterministic seeding (--seed=12345) produces identical IR across two runs.
5. Runtime stdout/exit-code of obfuscated binary matches the unobfuscated baseline.
6. Bitcode (.bc) round-trip writes real bitcode magic bytes (not text IR).
7. Quarantined stub passes are safely skipped without corrupting IR.
"""

import argparse
import json
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

SAMPLE_C = r"""
#include <stdio.h>

int compute_crc32_like(int x) {
    int acc = 17;
    for (int i = 0; i < 6; i++) {
        if ((i & 1) == 0) {
            acc = (acc + x * 3) ^ (i + 5);
        } else {
            acc = (acc - x) + (i << 2);
        }
    }
    return acc;
}

int main(void) {
    const char *msg = "STAGE1_TEST_OK";
    int r1 = compute_crc32_like(42);
    int r2 = compute_crc32_like(-7);
    printf("%s:%d:%d\n", msg, r1, r2);
    return 0;
}
"""

PASS_CONFIGS = [
    ("string_enc", ["--cf=false", "--bogus=false", "--loops=false", "--str=true"]),
    ("inst_sub", ["--cf=false", "--bogus=false", "--loops=false", "--str=false", "--subs"]),
    ("mba", ["--cf=false", "--bogus=false", "--loops=false", "--str=false", "--mba", "--mba-level=2"]),
    ("const_obf", ["--cf=false", "--bogus=false", "--loops=false", "--str=false", "--const-obf"]),
    ("bogus_loops_cf", ["--cf=true", "--bogus=true", "--loops=true", "--str=false", "--bogus-percent=25", "--fake-loops=2"]),
    ("cff", ["--cf=false", "--bogus=false", "--loops=false", "--str=false", "--flatten"]),
    ("indirect_calls", ["--cf=false", "--bogus=false", "--loops=false", "--str=false", "--indirect"]),
    ("combined", ["--cf=true", "--str=true", "--bogus=true", "--loops=true", "--subs", "--mba", "--const-obf", "--flatten", "--indirect"]),
    ("quarantined_stubs", ["--cf=false", "--str=false", "--bogus=false", "--loops=false", "--virtualize", "--anti-tamper", "--polymorphic", "--metamorphic", "--dynamic"]),
]


def run(cmd):
    return subprocess.run(cmd, capture_output=True, text=True, check=False)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--obfuscator", required=True, help="Path to llvm-obfuscator executable")
    parser.add_argument("--clang", default=shutil.which("clang") or "clang", help="Path to clang")
    args = parser.parse_args()

    obf = str(Path(args.obfuscator).resolve())
    if not Path(obf).exists():
        print(f"ERROR: obfuscator not found at {obf}", file=sys.stderr)
        return 1

    with tempfile.TemporaryDirectory() as tmp:
        td = Path(tmp)
        src = td / "sample.c"
        src.write_text(SAMPLE_C, encoding="utf-8")

        base_ll = td / "sample.ll"
        base_exe = td / ("sample.exe" if sys.platform == "win32" else "sample")

        # Compile baseline IR and binary
        assert run([args.clang, "-S", "-emit-llvm", str(src), "-o", str(base_ll)]).returncode == 0
        assert run([args.clang, str(base_ll), "-o", str(base_exe)]).returncode == 0
        expected = run([str(base_exe)])
        assert expected.returncode == 0, f"Baseline failed: {expected.stderr}"
        expected_out = expected.stdout.strip()
        print(f"[BASELINE] stdout={expected_out!r}")

        for name, flags in PASS_CONFIGS:
            out_ll = td / f"{name}.ll"
            rpt = td / f"{name}.txt"
            jsn = td / f"{name}.json"
            exe = td / (f"{name}.exe" if sys.platform == "win32" else name)

            cmd = [obf, str(base_ll), "-o", str(out_ll), f"--report={rpt}", f"--metrics-json={jsn}", "--seed=12345", "--cycles=1"] + flags
            res = run(cmd)
            if res.returncode != 0:
                print(f"[FAIL] {name}: exit={res.returncode}\n{res.stderr}\n{res.stdout}", file=sys.stderr)
                return 1

            data = json.loads(jsn.read_text(encoding="utf-8"))
            assert data["schemaVersion"] == "1.0", f"{name}: bad schema"
            assert data["verificationPassed"] is True, f"{name}: verify failed"
            assert data["seed"] == 12345, f"{name}: wrong seed"
            assert data["before"]["instructions"] > 0

            comp = run([args.clang, str(out_ll), "-o", str(exe)])
            if comp.returncode != 0:
                print(f"[FAIL] {name}: clang failed:\n{comp.stderr}", file=sys.stderr)
                return 1

            actual = run([str(exe)])
            if actual.returncode != 0 or actual.stdout.strip() != expected_out:
                print(f"[FAIL] {name}: semantic mismatch got={actual.stdout.strip()!r} expected={expected_out!r}", file=sys.stderr)
                return 1

            print(f"[PASS] {name}: instr {data['before']['instructions']}->{data['after']['instructions']}, "
                  f"CC {data['before']['cyclomaticComplexity']}->{data['after']['cyclomaticComplexity']}")

        # Determinism check (--seed=12345 twice)
        det1, det2 = td / "det1.ll", td / "det2.ll"
        flags = ["--cf=true", "--str=true", "--bogus=true", "--loops=true", "--subs", "--seed=12345", "--cycles=1"]
        assert run([obf, str(base_ll), "-o", str(det1)] + flags).returncode == 0
        assert run([obf, str(base_ll), "-o", str(det2)] + flags).returncode == 0
        assert det1.read_bytes() == det2.read_bytes(), "Determinism failed for identical seed!"
        print("[PASS] determinism (--seed=12345)")

        # Bitcode output check (must not be plain text IR)
        out_bc = td / "out.bc"
        assert run([obf, str(base_ll), "-o", str(out_bc), "--cf=true", "--str=true", "--seed=7"]).returncode == 0
        magic = out_bc.read_bytes()[:4]
        assert magic[:2] == b"BC" or magic == b"\xde\xc0\x17\x0b", f"Unexpected bitcode magic: {magic!r}"
        print("[PASS] bitcode output (.bc)")

    print("\nAll Stage 1 engine regression tests passed.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
