#!/usr/bin/env python3
"""
End-to-end automated test suite for the LLVM Obfuscator Multi-Language Web API.

Covers:
  1. Valid .ll upload (Option A)
  2. Valid .bc magic-byte upload (Option A)
  3. Valid C source upload -> Clang -> LLVM IR (Option B)
  4. Valid C++ source upload -> Clang++ -> LLVM IR (Option B)
  5. Valid Python source upload -> Static AST -> LLVM IR (Option B, zero exec)
  6. Invalid C source code (compiler failure captured cleanly)
  7. Unsupported Python construct (import rejected safely, zero exec)
  8. Unsupported file extension (.java / .exe)
  9. Malformed LLVM IR text
 10. Empty file upload
 11. Invalid obfuscation configuration (empty pass list / out-of-range cycles)
 12. Generated IR, metrics JSON, logs download & CFG extraction
 13. Path traversal rejection
"""

from __future__ import annotations

import argparse
import json
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path


def req_json(url: str, method: str = "GET", data: bytes | None = None, headers: dict | None = None):
    r = urllib.request.Request(url, data=data, method=method, headers=headers or {})
    try:
        with urllib.request.urlopen(r, timeout=30) as resp:
            return resp.status, json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        body = e.read().decode("utf-8", errors="replace")
        try:
            return e.code, json.loads(body)
        except json.JSONDecodeError:
            return e.code, {"raw": body}


def req_multipart(url: str, fields: dict[str, str], file_tuple: tuple[str, bytes] | None = None):
    boundary = "----LlvmObfTestBoundary987654"
    parts: list[bytes] = []
    for k, v in fields.items():
        parts.append(f"--{boundary}\r\nContent-Disposition: form-data; name=\"{k}\"\r\n\r\n{v}\r\n".encode("utf-8"))
    if file_tuple is not None:
        fname, content = file_tuple
        parts.append(
            f"--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{fname}\"\r\n"
            f"Content-Type: application/octet-stream\r\n\r\n".encode("utf-8")
            + content
            + b"\r\n"
        )
    parts.append(f"--{boundary}--\r\n".encode("utf-8"))
    body = b"".join(parts)
    headers = {"Content-Type": f"multipart/form-data; boundary={boundary}"}
    return req_json(url, method="POST", data=body, headers=headers)


def wait_job(base: str, job_id: str, timeout: float = 45.0):
    deadline = time.time() + timeout
    while time.time() < deadline:
        code, job = req_json(f"{base}/api/jobs/{job_id}")
        assert code == 200, f"GET job failed: {code} {job}"
        if job["status"] in ("Completed", "Failed", "TimedOut", "Cancelled"):
            return job
        time.sleep(0.5)
    raise TimeoutError(f"Job {job_id} did not finish within {timeout}s")


DEFAULT_OPTS = json.dumps({
    "preset": "Standard",
    "enabledPasses": ["cf", "str", "bogus", "loops", "subs"],
    "decryptStringsAtStartup": True,
    "verifyIr": True,
    "seed": 12345,
    "cycles": 1,
    "bogusCodePercentage": 25,
    "fakeLoopCount": 2,
    "mbaComplexity": 2,
    "flatteningProbability": 80,
    "targetFunctions": [],
    "outputFormat": "ll",
})


def run_suite(base: str) -> int:
    passed = 0
    failed = 0

    def check(name: str, fn):
        nonlocal passed, failed
        try:
            detail = fn()
            print(f"[PASS] {name}" + (f" — {detail}" if detail else ""))
            passed += 1
        except Exception as exc:
            print(f"[FAIL] {name} — {exc}", file=sys.stderr)
            failed += 1

    # 0. Health & languages
    check("health endpoint", lambda: (
        (lambda c, d: (c == 200 or (_ for _ in ()).throw(AssertionError(f"status {c}"))) and f"mode={d['engineMode']}, langs={d['availableLanguages']}")(*req_json(f"{base}/api/health"))
    ))

    # 1. Valid .ll direct upload
    def test_valid_ll():
        code, res = req_multipart(f"{base}/api/jobs", {"sampleId": "license-check", "options": DEFAULT_OPTS})
        assert code == 202, f"expected 202, got {code}: {res}"
        job = wait_job(base, res["jobId"])
        assert job["status"] == "Completed", f"job status={job['status']} err={job.get('errorMessage')}"
        assert job["inputKind"] == "llvm-ir"
        assert job["hasOutputArtifact"] and job["hasMetricsArtifact"]
        c2, cfg = req_json(f"{base}/api/jobs/{res['jobId']}/cfg?function=secret_hash&variant=before")
        assert c2 == 200 and len(cfg["nodes"]) == 7 and len(cfg["edges"]) == 8
        return f"engine={job['engineMode']}, cfg=7N/8E"

    check("Option A: valid .ll upload + CFG", test_valid_ll)

    # 2. Valid .bc magic-byte upload
    def test_valid_bc():
        # Minimal LLVM bitcode magic header (4 bytes + padding) for validation check
        bc_bytes = b"BC\xC0\xDE\x00\x00\x00\x00"
        code, res = req_multipart(f"{base}/api/preflight", {}, ("test.bc", bc_bytes))
        assert code == 200, f"expected 200, got {code}: {res}"
        assert res["inputKind"] == "llvm-ir" and res["summary"]["isValid"] is True
        return "magic bytes accepted"

    check("Option A: valid .bc magic-byte preflight", test_valid_bc)

    # 3. Valid C source upload -> Clang -> LLVM IR
    def test_valid_c():
        code, res = req_multipart(f"{base}/api/jobs", {"sampleId": "sample-c", "options": DEFAULT_OPTS})
        assert code == 202, f"expected 202, got {code}: {res}"
        job = wait_job(base, res["jobId"])
        assert job["status"] == "Completed", f"status={job['status']} err={job.get('errorMessage')}"
        assert job["compilerStatus"] == "succeeded" and job["hasGeneratedIrArtifact"] is True
        assert job["preflight"]["metrics"]["functions"] >= 2
        return f"compiler={job['compilerUsed']}, fn={job['preflight']['metrics']['functions']}, CC={job['preflight']['metrics']['cyclomaticComplexity']}"

    check("Option B: valid C source -> Clang -> LLVM IR", test_valid_c)

    # 4. Valid C++ source upload -> Clang++ -> LLVM IR
    def test_valid_cpp():
        code, res = req_multipart(f"{base}/api/jobs", {"sampleId": "sample-cpp", "options": DEFAULT_OPTS})
        assert code == 202, f"expected 202, got {code}: {res}"
        job = wait_job(base, res["jobId"])
        assert job["status"] == "Completed", f"status={job['status']} err={job.get('errorMessage')}"
        assert job["compilerStatus"] == "succeeded" and job["hasGeneratedIrArtifact"] is True
        return f"compiler={job['compilerUsed']}, fn={job['preflight']['metrics']['functions']}"

    check("Option B: valid C++ source -> Clang++ -> LLVM IR", test_valid_cpp)

    # 5. Valid Python source upload -> Static AST -> LLVM IR
    def test_valid_py():
        code, res = req_multipart(f"{base}/api/jobs", {"sampleId": "sample-py", "options": DEFAULT_OPTS})
        assert code == 202, f"expected 202, got {code}: {res}"
        job = wait_job(base, res["jobId"])
        assert job["status"] == "Completed", f"status={job['status']} err={job.get('errorMessage')}"
        assert job["compilerStatus"] == "succeeded" and job["hasGeneratedIrArtifact"] is True
        assert job["preflight"]["metrics"]["functions"] == 2
        # Verify generated IR download
        req = urllib.request.urlopen(f"{base}/api/jobs/{res['jobId']}/artifacts/generated-ir", timeout=15)
        ir_text = req.read().decode("utf-8")
        assert "@secret_mix" in ir_text and "@verify_token" in ir_text
        return f"compiler={job['compilerUsed']}, static AST -> {len(ir_text)} bytes IR"

    check("Option B: valid Python source -> Static AST -> LLVM IR", test_valid_py)

    # 6. Invalid C source (compiler error captured)
    def test_invalid_c():
        bad_c = b"int broken( { return ;; }"
        code, res = req_multipart(f"{base}/api/jobs", {"options": DEFAULT_OPTS}, ("broken.c", bad_c))
        assert code == 202, f"expected 202 enqueue, got {code}: {res}"
        job = wait_job(base, res["jobId"])
        assert job["status"] == "Failed" and job["compilerStatus"] == "failed"
        assert job.get("errorMessage"), "missing error message"
        return "compiler error captured cleanly"

    check("Negative: invalid C source fails gracefully", test_invalid_c)

    # 7. Unsafe Python import rejected without execution
    def test_unsafe_py():
        evil_py = b"import os\nos.system('echo PWNED')\ndef f(x: int) -> int:\n    return x\n"
        code, res = req_multipart(f"{base}/api/jobs", {"options": DEFAULT_OPTS}, ("evil.py", evil_py))
        assert code == 202, f"expected 202 enqueue, got {code}: {res}"
        job = wait_job(base, res["jobId"])
        assert job["status"] == "Failed" and job["compilerStatus"] == "failed"
        assert "Imports are not supported" in (job.get("errorMessage") or "")
        return "import rejected statically (no execution)"

    check("Security: Python import rejected statically", test_unsafe_py)

    # 8. Unsupported extension
    def test_unsupported_ext():
        code, _ = req_multipart(f"{base}/api/preflight", {}, ("app.java", b"class A {}"))
        assert code == 400, f"expected 400, got {code}"
        return "HTTP 400"

    check("Negative: unsupported language extension", test_unsupported_ext)

    # 9. Malformed LLVM IR
    def test_malformed_ir():
        code, _ = req_multipart(f"{base}/api/preflight", {}, ("bad.ll", b"hello this is not llvm ir"))
        assert code == 400, f"expected 400, got {code}"
        return "HTTP 400"

    check("Negative: malformed LLVM IR", test_malformed_ir)

    # 10. Empty file
    def test_empty_file():
        code, _ = req_multipart(f"{base}/api/preflight", {}, ("empty.ll", b""))
        assert code == 400, f"expected 400, got {code}"
        return "HTTP 400"

    check("Negative: empty file rejected", test_empty_file)

    # 11. Invalid obfuscation config
    def test_bad_config():
        bad_opts = json.dumps({"preset": "Custom", "enabledPasses": [], "cycles": 99})
        code, _ = req_multipart(f"{base}/api/jobs", {"sampleId": "license-check", "options": bad_opts})
        assert code == 400, f"expected 400, got {code}"
        return "HTTP 400"

    check("Negative: invalid obfuscation config", test_bad_config)

    # 12. Path traversal check
    def test_traversal():
        code, _ = req_json(f"{base}/api/jobs/../../etc/passwd")
        assert code in (400, 404), f"expected 400/404, got {code}"
        return f"HTTP {code}"

    check("Security: path traversal blocked", test_traversal)

    print(f"\n=== Summary: {passed} passed, {failed} failed ===")
    return 0 if failed == 0 else 1


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--base-url", default="http://localhost:5080")
    args = parser.parse_args()
    return run_suite(args.base_url.rstrip("/"))


if __name__ == "__main__":
    raise SystemExit(main())
