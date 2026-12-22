# LLVM Obfuscator Desktop GUI

The desktop GUI is located in [`LLVMObfuscator/`](LLVMObfuscator/) and targets **.NET 8.0 + Avalonia UI 11**.

> Note: This file previously documented a legacy v3.x WinForms / .NET 9.0 prototype that has been removed from this repository.

## Build & Run

```powershell
cd LLVMObfuscator
dotnet restore
dotnet build -c Release
dotnet run
```

See the root [`README.md`](../README.md) and [`LLVMObfuscator/README.md`](LLVMObfuscator/README.md) for details.
