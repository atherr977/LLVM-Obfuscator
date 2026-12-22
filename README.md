# LLVM Obfuscator Platform (Desktop, CLI & Multi-Language Web)

A modular, verifiable LLVM IR code obfuscation and static analysis platform featuring **two unified input workflows**—direct LLVM IR/Bitcode upload **and** automatic multi-language source-to-LLVM compilation—powered by a shared `.NET 8` core library, an `ASP.NET Core` backend, a `Next.js` web workspace, an `Avalonia UI 11` desktop app, and a `C++17 / LLVM 21` obfuscation engine.

---

## Architecture

```text
Option A: Direct LLVM IR Upload (.ll / .bc)
  └─► IR Validation ──────────────────────────┐
                                               ▼
Option B: Source Code Upload                  Shared LLVM Obfuscator Engine
  └─► Language Detection ─► Compiler Adapter ─► (llvm-obfuscator + LLVM 21)
        ├─ C / Obj-C   → Clang                    │
        ├─ C++ / ObjC++→ Clang++                  ▼
        ├─ Python      → Static AST (py_to_ll.py) Post-Obfuscation IR Verification
        ├─ Rust        → rustc --emit=llvm-ir     │
        ├─ CUDA        → Clang CUDA (exp.)        ▼
        └─ Fortran     → Flang (exp.)          Metrics JSON, IR Diff, CFG & Downloads
```

Both workflows share the exact same:
- **`src/LLVMObfuscator.Core/`** — Language registry, pass catalog, FluentValidation rules, DTOs, static LLVM IR analyzer, and CFG graph extractor.
- **`src/LLVMObfuscator.Api/`** — Async REST + SSE API, pluggable `CompilerAdapterService`, UUID-isolated job storage, TTL cleanup, and Docker/local engine execution.
- **`include/` + `src/ObfuscationPass.cpp` + `tools/llvm-obfuscator.cpp`** — C++17 LLVM 21 transformation engine with `--metrics-json`, `--seed`, `--functions`, `.bc` bitcode output (`WriteBitcodeToFile`), and `llvm::verifyModule`.

---

## Supported Input Languages

| Language | Extensions | Compiler Adapter | Support Level | Notes |
|---|---|---|---|---|
| **LLVM IR / Bitcode** | `.ll`, `.bc` | Direct Upload | **Full** | Validates `.bc` magic bytes (`BC\xC0\xDE`) & IR text. |
| **C** | `.c` | `Clang` | **Full** | `clang -S -emit-llvm -O0 -Xclang -disable-O0-optnone` |
| **C++** | `.cpp`, `.cc`, `.cxx` | `Clang++` | **Full** | `clang++ -S -emit-llvm -O0 -std=c++17` |
| **Python** | `.py` | `tools/py_to_ll.py` | **Subset (Safe Static)** | Pure stdlib `ast.parse` → LLVM IR (**zero code execution / no imports**). Supports `int`, `bool`, `float`, arithmetic, bitwise, `if/elif/else`, `while`, `for i in range(...)`, and local function calls. |
| **Rust** | `.rs` | `rustc` | **Toolchain Required** | `rustc --emit=llvm-ir --crate-type=lib` when installed. |
| **Objective-C** | `.m` | `Clang (ObjC)` | **Toolchain Required** | Requires ObjC runtime headers. |
| **Objective-C++** | `.mm` | `Clang++ (ObjC++)` | **Toolchain Required** | Requires ObjC runtime headers. |
| **CUDA C/C++** | `.cu` | `Clang CUDA` | **Experimental** | Device-only IR emission; requires CUDA Toolkit. |
| **Fortran** | `.f`, `.f90`, `.f95` | `Flang` | **Experimental** | Requires `flang` / `flang-new`. |

---

## Obfuscation Passes

| Pass | Flag | Status |
|---|---|---|
| Control Flow Obfuscation (Opaque Predicates) | `--cf` | Verified (Stage 1) |
| String Encryption (per-string random XOR + loop ctor) | `--str` | Verified (Stage 1) |
| Bogus Code Insertion (initialized volatile entry allocas) | `--bogus` | Verified (Stage 1) |
| Fake Loop Insertion (PHI-safe) | `--loops` | Verified (Stage 1) |
| Instruction Substitution (`add`/`sub`/`xor`/`and`/`or`) | `--subs` | Verified (Stage 1) |
| Control Flow Flattening (`reg2mem` + randomized switch) | `--flatten` | Verified (Stage 1) |
| Mixed Boolean Arithmetic (MBA) | `--mba` | Verified (Stage 1) |
| Indirect Function Calls | `--indirect` | Verified (Stage 1) |
| Safe Constant Obfuscation | `--const-obf` | Verified (Stage 1) |
| Anti-Debugging (`IsDebuggerPresent`) | `--anti-debug` | Windows-only (stub on Linux) |
| Anti-Tamper, Virtualization, Polymorphic, Anti-Analysis, Metamorphic, Dynamic | Various | **Quarantined** (disabled in Stage 1 to guarantee valid IR) |

---

## Security Model

- **Zero execution of uploaded code:** C, C++, Rust, and Python uploads are only *compiled statically* to LLVM IR—never executed.
- **No shell interpolation:** All compiler and engine invocations use `ProcessStartInfo.ArgumentList` / `llvm::sys::ExecuteAndWait`.
- **UUID-isolated storage:** User filenames never touch the filesystem; downloads return `application/octet-stream` with `X-Content-Type-Options: nosniff`.
- **Hard limits & cleanup:** File-size limits, compiler/engine timeouts, rate limiting, and scheduled TTL purging.
- **Docker sandbox (`docker/Dockerfile.engine`):** Non-root user, `--network=none`, `--read-only`, `--cap-drop=ALL`, `--cpus=1`, `--memory=1g`, `--pids-limit=64`.

---

## Local Development

### 1. Start the Backend API (`.NET 8` / rolls forward on `.NET 10`)
```bash
dotnet run --project src/LLVMObfuscator.Api/LLVMObfuscator.Api.csproj -c Release --urls http://localhost:5080
```
Swagger UI: `http://localhost:5080/swagger`

### 2. Start the Next.js Web Frontend
```bash
cd web
npm install
npm run dev
```
Web UI: `http://localhost:3000`

### 3. Build the C++ Native Engine (Requires LLVM 21 Dev SDK)
```bash
cmake -S . -B build -G Ninja -DCMAKE_BUILD_TYPE=Release
cmake --build build
ctest --test-dir build --output-on-failure
```

### 4. Avalonia Desktop GUI
```bash
cd gui/LLVMObfuscator
dotnet build -c Release
dotnet run
```

---

## Automated Tests

```bash
# Web API + multi-language compiler adapter integration tests (13 test cases)
python tests/test_web_platform.py --base-url http://localhost:5080

# Native C++ engine regression tests (requires compiled llvm-obfuscator binary)
python tests/run_engine_tests.py --obfuscator build/bin/llvm-obfuscator
```

---

## Docker & Free Cloud Deployment

### Local Full Stack
```bash
docker compose up --build
```

### Free Public Deployment (Vercel + Render Blueprint)
1. **Push this repository to GitHub** (`https://github.com/atherr977/LLVM-Obfuscator`).
2. **Backend (Render Free Docker Web Service):**
   - Go to Render → **New → Blueprint** and select the repo (`render.yaml` is already configured).
   - It builds `docker/Dockerfile.backend-allinone` containing the real **C++17 LLVM 21 `llvm-obfuscator` binary**, `clang-21`, `clang++-21`, `python3` + `tools/py_to_ll.py`, and the `ASP.NET Core 8` API running as non-root on port `10000` (configured for Render's 512 MB RAM free tier with `MaxConcurrentJobs=1`).
   - Set `Cors__AllowedOrigins__0` to your Vercel HTTPS URL after Step 3.
3. **Frontend (Vercel Hobby Free Tier):**
   - Import the repo in Vercel with **Root Directory:** `web` (`web/vercel.json` is preconfigured).
   - Set environment variable `NEXT_PUBLIC_API_URL` to your Render HTTPS URL (e.g., `https://llvm-obfuscator-api.onrender.com`).
   - Deploy.

### Known Free-Tier & Host Limitations
- **Render Free Tier:** 512 MB RAM, sleeps after 15 minutes of inactivity (~1 minute cold start), ephemeral filesystem, and no Docker-in-Docker. Because of that, the cloud image runs the non-root native binary inside the single Render container rather than spawning nested containers.
- **This Local Windows Host:** `C:\Program Files\LLVM` provides Clang/Clang++ 21.1.0 runtime binaries without C++ LLVM dev headers (`LLVMConfig.cmake`), so the local API currently runs in **honest `analyzer-only` mode** for obfuscation passes while **fully compiling C, C++, and Python to real LLVM IR**. Building `docker/Dockerfile.backend-allinone` (or installing `llvm-21-dev` on Linux/WSL) activates live C++ obfuscation passes.
- **GitHub / Cloud Auth:** This workspace snapshot has no `.git` metadata and no authenticated `gh` / `vercel` / `render` CLI tokens, so pushing and cloud authorization must be performed with your own accounts.

## License

MIT — see [LICENSE](LICENSE).
