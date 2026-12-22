#include "ObfuscationPass.h"
#include "llvm/IR/Verifier.h"
#include "llvm/IR/CFG.h"
#include "llvm/ADT/STLExtras.h"
#include "llvm/IR/Operator.h"
#include "llvm/Support/Format.h"
#include "llvm/Support/FormatVariadic.h"
#include "llvm/Support/JSON.h"
#include "llvm/Support/MathExtras.h"
#include "llvm/Transforms/Utils/Local.h"
#include "llvm/Transforms/Utils/ModuleUtils.h"
#include "llvm/Support/FileSystem.h"
#include "llvm/Support/raw_ostream.h"
#include <algorithm>
#include <chrono>
#include <ctime>
#include <iomanip>
#include <limits>
#include <sstream>

using namespace llvm;

char ObfuscationPass::ID = 0;

namespace {

// Version-independent helper (avoids LLVM 18->19 iterator/pointer changes).
Instruction *findFirstInsertPoint(BasicBlock &BB) {
    for (Instruction &I : BB) {
        if (!isa<PHINode>(I) && !isa<AllocaInst>(I) && !isa<LandingPadInst>(I)) {
            return &I;
        }
    }
    return BB.getTerminator();
}

bool isGeneratedHelperName(const std::string &name) {
    return name.find("__vm_execute") != std::string::npos ||
           name.rfind("__obf_", 0) == 0 ||
           name.rfind("__bogus_", 0) == 0 ||
           name.rfind("__flatten_", 0) == 0 ||
           name.rfind("__mba_", 0) == 0 ||
           name == "__check_debugger" ||
           name == "__check_analysis" ||
           name == "__dynamic_transform";
}

} // namespace

ModuleMetrics ObfuscationPass::collectModuleMetrics(const Module &M) const {
    ModuleMetrics mm;
    mm.totalGlobals = static_cast<int>(M.global_size());

    for (const GlobalVariable &GV : M.globals()) {
        if (GV.hasInitializer()) {
            if (const auto *CDS = dyn_cast<ConstantDataSequential>(GV.getInitializer())) {
                if (CDS->isString()) {
                    mm.totalStringGlobals++;
                }
            }
        }
    }

    for (const Function &F : M) {
        if (F.isDeclaration()) continue;
        mm.totalFunctions++;

        int fnNodes = 0;
        int fnEdges = 0;
        for (const BasicBlock &BB : F) {
            mm.totalBasicBlocks++;
            fnNodes++;
            if (const Instruction *T = BB.getTerminator()) {
                int succCount = static_cast<int>(T->getNumSuccessors());
                mm.totalEdges += succCount;
                fnEdges += succCount;
            }
            for (const Instruction &I : BB) {
                mm.totalInstructions++;
                mm.opcodeCounts[I.getOpcodeName()]++;
            }
        }
        // McCabe cyclomatic complexity per single-component function: E - N + 2
        int fnCC = std::max(1, fnEdges - fnNodes + 2);
        mm.cyclomaticComplexity += fnCC;
    }

    return mm;
}

AllocaInst *ObfuscationPass::getOrCreateEntryAlloca(Function &F, Type *Ty, const std::string &name) {
    BasicBlock &Entry = F.getEntryBlock();
    for (Instruction &I : Entry) {
        if (auto *AI = dyn_cast<AllocaInst>(&I)) {
            if (AI->getName() == name && AI->getAllocatedType() == Ty) {
                return AI;
            }
        }
    }
    IRBuilder<> EntryBuilder(&Entry, Entry.begin());
    AllocaInst *AI = EntryBuilder.CreateAlloca(Ty, nullptr, name);
    if (Ty->isIntegerTy()) {
        Instruction *AfterAlloca = findFirstInsertPoint(Entry);
        if (AfterAlloca) {
            IRBuilder<> InitBuilder(AfterAlloca);
            InitBuilder.CreateStore(ConstantInt::get(Ty, 0), AI, /*isVolatile=*/true);
        }
    }
    return AI;
}

Value *ObfuscationPass::findOpaqueSeedValue(Function &F, IRBuilder<> &Builder) {
    Type *I32Ty = Type::getInt32Ty(F.getContext());
    for (Argument &Arg : F.args()) {
        if (Arg.getType()->isIntegerTy() && Arg.getType()->getIntegerBitWidth() >= 8) {
            if (Arg.getType() == I32Ty) return &Arg;
            return Builder.CreateZExtOrTrunc(&Arg, I32Ty);
        }
    }
    // Fallback to a volatile entry-block slot initialized with a non-trivial seed
    // so simple constant folding cannot trivially collapse the predicate.
    AllocaInst *Slot = getOrCreateEntryAlloca(F, I32Ty, "__obf_seed_slot");
    return Builder.CreateLoad(I32Ty, Slot, /*isVolatile=*/true);
}

void ObfuscationPass::addWarning(const std::string &msg) {
    warnings.push_back(msg);
    errs() << "[WARN] " << msg << "\n";
}

void ObfuscationPass::recordSkippedPass(const std::string &passName, const std::string &reason) {
    std::string entry = passName + ": " + reason;
    skippedPasses.push_back(entry);
    outs() << "[SKIP] " << entry << "\n";
}

bool ObfuscationPass::hasUnsupportedCFControlFlow(const Function &F) const {
    for (const BasicBlock &BB : F) {
        for (const Instruction &I : BB) {
            if (isa<InvokeInst>(I) || isa<LandingPadInst>(I) ||
                isa<CatchPadInst>(I) || isa<CleanupPadInst>(I) ||
                isa<IndirectBrInst>(I) || isa<SwitchInst>(I)) {
                return true;
            }
        }
    }
    return false;
}

bool ObfuscationPass::shouldTargetFunction(const Function &F) const {
    std::string name = F.getName().str();
    if (F.isDeclaration() || isGeneratedHelperName(name)) return false;
    if (originalFunctionNames.count(name) == 0) return false;
    if (!targetFunctionSet.empty() && targetFunctionSet.count(name) == 0) return false;
    return true;
}

bool ObfuscationPass::runOnModule(Module &M) {
    auto startTime = std::chrono::steady_clock::now();
    bool modified = false;

    // Seed deterministic RNG (record actual seed for reproducible reports)
    if (config.seed != 0) {
        usedSeed = config.seed;
    } else {
        std::random_device rd;
        usedSeed = rd();
    }
    rng.seed(usedSeed);

    // Build target function filter
    targetFunctionSet.clear();
    for (const auto &fn : config.targetFunctions) {
        if (!fn.empty()) targetFunctionSet.insert(fn);
    }

    // Snapshot original functions
    if (originalFunctionNames.empty()) {
        for (Function &F : M) {
            if (!F.isDeclaration()) {
                originalFunctionNames.insert(F.getName().str());
            }
        }
    }

    // Measure module BEFORE obfuscation
    metricsBefore = collectModuleMetrics(M);

    // Normalize cycles
    int cycles = std::clamp(config.obfuscationCycles, 1, 10);

    outs() << "Starting obfuscation process...\n";
    outs() << "Seed: " << usedSeed << "\n";
    outs() << "Cycles: " << cycles << "\n";
    outs() << "Experimental passes allowed: " << (config.allowExperimentalPasses ? "Yes" : "No") << "\n";

    // Run module-level string encryption once (before control flow passes)
    if (config.enableStringEncryption) {
        modified |= obfuscateStrings(M);
    }

    // Run obfuscation cycles
    for (int cycle = 0; cycle < cycles; cycle++) {
        outs() << "\n=== Obfuscation Cycle " << (cycle + 1) << " / " << cycles << " ===\n";
        totalObfuscationCycles++;

        for (Function &F : M) {
            if (!shouldTargetFunction(F)) continue;

            outs() << "Processing function: " << F.getName() << "\n";

            if (config.enableInstructionSubstitution) {
                modified |= substituteInstructions(F);
            }

            if (config.enableMBA) {
                modified |= applyMBA(F);
            }

            if (config.enableConstantObfuscation) {
                modified |= obfuscateConstants(F);
            }

            if (config.enableBogusCode) {
                modified |= insertBogusCode(F);
            }

            if (config.enableFakeLoops) {
                modified |= insertFakeLoops(F);
            }

            if (config.enableControlFlowObfuscation) {
                modified |= obfuscateControlFlow(F);
            }

            // Structural flattening runs once (last cycle) so earlier passes work on natural CFG
            if (config.enableControlFlowFlattening && cycle == cycles - 1) {
                modified |= flattenControlFlow(F);
            }

            if (config.enableMetamorphic && cycle == cycles - 1) {
                modified |= applyMetamorphicTransform(F);
            }

            if (config.enablePolymorphic && cycle == cycles - 1) {
                modified |= generatePolymorphicCode(F);
            }

            if (config.enableVirtualization && cycle == cycles - 1) {
                modified |= virtualizeFunction(F);
            }
        }

        if (config.enableIndirectCalls && !indirectCallsApplied && cycle == cycles - 1) {
            modified |= obfuscateCalls(M);
            indirectCallsApplied = true;
        }

        if (config.enableAntiDebug && cycle == 0) {
            modified |= insertAntiDebug(M);
        }

        if (config.enableAntiAnalysis && cycle == 0) {
            modified |= insertAntiAnalysis(M);
        }

        if (config.enableAntiTamper && cycle == cycles - 1) {
            modified |= insertAntiTamper(M);
        }

        if (config.enableDynamicObf && !dynamicObfApplied && cycle == cycles - 1) {
            modified |= insertDynamicObfuscation(M);
            dynamicObfApplied = true;
        }
    }

    // Add runtime string decryption global constructor if enabled
    if (config.enableStringEncryption && config.decryptStringsAtStartup && !encryptedStringGlobals.empty()) {
        addDecryptionGlobalCtor(M);
        modified = true;
    }

    // Verify IR integrity before reporting/writing
    if (config.verifyIR) {
        std::string errBuf;
        raw_string_ostream errStream(errBuf);
        if (verifyModule(M, &errStream)) {
            verificationPassed = false;
            verificationError = errStream.str();
            errs() << "[ERROR] LLVM IR verification FAILED:\n" << verificationError << "\n";
        } else {
            verificationPassed = true;
            verificationError.clear();
            outs() << "[OK] LLVM IR verification passed.\n";
        }
    }

    // Measure module AFTER obfuscation
    metricsAfter = collectModuleMetrics(M);

    auto endTime = std::chrono::steady_clock::now();
    elapsedMs = std::chrono::duration<double, std::milli>(endTime - startTime).count();

    // Generate reports
    generateReport(M);
    if (!config.jsonMetricsPath.empty()) {
        writeJsonMetrics(config.jsonMetricsPath, M);
    }

    outs() << "\nObfuscation finished in " << format("%.2f", elapsedMs)
           << " ms (modified=" << (modified ? "Yes" : "No")
           << ", verified=" << (verificationPassed ? "Pass" : "Fail") << ")\n";

    return modified;
}

bool ObfuscationPass::obfuscateControlFlow(Function &F) {
    bool modified = false;
    int added = 0;

    std::vector<BranchInst*> condBranches;
    for (BasicBlock &BB : F) {
        if (auto *BI = dyn_cast_or_null<BranchInst>(BB.getTerminator())) {
            if (BI->isConditional()) {
                condBranches.push_back(BI);
            }
        }
    }

    for (BranchInst *BI : condBranches) {
        IRBuilder<> Builder(BI);
        Value *opaquePred = createOpaquePredicate(Builder, F);
        Value *originalCond = BI->getCondition();
        Value *newCond = Builder.CreateAnd(originalCond, opaquePred, "obf_cond");
        BI->setCondition(newCond);
        added++;
        modified = true;
    }

    totalControlFlowObfuscations += added;
    if (added > 0) logMetrics("control_flow_obfuscations", added);
    return modified;
}

bool ObfuscationPass::obfuscateStrings(Module &M) {
    bool modified = false;
    int count = 0;

    std::vector<GlobalVariable*> stringsToEncrypt;
    for (GlobalVariable &GV : M.globals()) {
        if (alreadyEncryptedGlobals.count(&GV)) continue;
        if (!GV.isConstant() || !GV.hasInitializer()) continue;
        if (GV.isThreadLocal() || GV.hasSection() || GV.isExternallyInitialized()) continue;
        if (GV.getLinkage() == GlobalValue::ExternalLinkage) continue;

        if (auto *CDS = dyn_cast<ConstantDataSequential>(GV.getInitializer())) {
            if (CDS->isString() && CDS->getRawDataValues().size() > 1) {
                stringsToEncrypt.push_back(&GV);
            }
        }
    }

    for (GlobalVariable *GV : stringsToEncrypt) {
        if (encryptString(GV)) {
            count++;
            modified = true;
        }
    }

    totalStringEncryptions += count;
    if (count > 0) logMetrics("string_encryptions", count);
    return modified;
}

bool ObfuscationPass::insertBogusCode(Function &F) {
    bool modified = false;
    int added = 0;
    Type *I32Ty = Type::getInt32Ty(F.getContext());

    // Allocate initialized dummy slots once in the entry block (no UB / no stack growth in loops)
    AllocaInst *dummy1 = getOrCreateEntryAlloca(F, I32Ty, "__obf_bogus_1");
    AllocaInst *dummy2 = getOrCreateEntryAlloca(F, I32Ty, "__obf_bogus_2");

    std::uniform_int_distribution<uint32_t> valDist(1, 0xFFFF);

    for (BasicBlock &BB : F) {
        if (BB.size() < 2) continue;
        Instruction *InsertPt = findFirstInsertPoint(BB);
        if (!InsertPt) continue;

        int bogusCount = (static_cast<int>(BB.size()) * std::clamp(config.bogusCodePercentage, 0, 100)) / 100;
        if (bogusCount <= 0) continue;
        bogusCount = std::min(bogusCount, 10); // Prevent runaway bloat per block

        IRBuilder<> Builder(InsertPt);
        for (int i = 0; i < bogusCount; i++) {
            Value *v1 = Builder.CreateLoad(I32Ty, dummy1, /*isVolatile=*/true);
            Value *v2 = Builder.CreateLoad(I32Ty, dummy2, /*isVolatile=*/true);
            Value *k = ConstantInt::get(I32Ty, valDist(rng));
            Value *sum = Builder.CreateAdd(v1, v2);
            Value *mixed = Builder.CreateXor(sum, k);
            Builder.CreateStore(mixed, dummy1, /*isVolatile=*/true);
            added++;
            modified = true;
        }
    }

    totalBogusInstructions += added;
    if (added > 0) logMetrics("bogus_instructions", added);
    return modified;
}

bool ObfuscationPass::insertFakeLoops(Function &F) {
    if (config.fakeLoopCount <= 0) return false;

    bool modified = false;
    int added = 0;
    Type *I32Ty = Type::getInt32Ty(F.getContext());

    // Collect distinct candidate blocks before mutating the CFG
    std::vector<BasicBlock*> candidates;
    for (BasicBlock &BB : F) {
        Instruction *Term = BB.getTerminator();
        if (!Term || !isa<BranchInst>(Term)) continue;
        if (BB.size() < 3) continue;
        candidates.push_back(&BB);
    }

    if (candidates.empty()) return false;
    std::shuffle(candidates.begin(), candidates.end(), rng);

    int toInsert = std::min(config.fakeLoopCount, static_cast<int>(candidates.size()));
    AllocaInst *counter = getOrCreateEntryAlloca(F, I32Ty, "__obf_loop_ctr");

    for (int i = 0; i < toInsert; i++) {
        BasicBlock *insertPoint = candidates[i];
        auto *BI = dyn_cast<BranchInst>(insertPoint->getTerminator());
        if (!BI || BI->getNumSuccessors() == 0) continue;

        BasicBlock *originalNext = BI->getSuccessor(0);
        // If insertPoint is also a predecessor on another edge of the same block, skip safely
        unsigned edgeCount = 0;
        for (unsigned s = 0; s < BI->getNumSuccessors(); s++) {
            if (BI->getSuccessor(s) == originalNext) edgeCount++;
        }
        if (edgeCount > 1) continue;

        BasicBlock *loopBB = BasicBlock::Create(F.getContext(), "fake_loop", &F, originalNext);
        BasicBlock *exitBB = BasicBlock::Create(F.getContext(), "fake_exit", &F, originalNext);

        IRBuilder<> LoopBuilder(loopBB);
        LoopBuilder.CreateStore(ConstantInt::get(I32Ty, 0), counter, /*isVolatile=*/true);
        Value *count = LoopBuilder.CreateLoad(I32Ty, counter, /*isVolatile=*/true);
        Value *limit = ConstantInt::get(I32Ty, 0);
        Value *cond = LoopBuilder.CreateICmpSLT(count, limit);
        LoopBuilder.CreateCondBr(cond, loopBB, exitBB);

        IRBuilder<> ExitBuilder(exitBB);
        ExitBuilder.CreateBr(originalNext);

        // Redirect successor and preserve SSA/PHINode integrity in originalNext
        BI->setSuccessor(0, loopBB);
        originalNext->replacePhiUsesWith(insertPoint, exitBB);

        added++;
        modified = true;
    }

    totalFakeLoops += added;
    if (added > 0) logMetrics("fake_loops", added);
    return modified;
}

Value *ObfuscationPass::createOpaquePredicate(IRBuilder<> &Builder, Function &F) {
    // Algebraic invariant: (n * (n + 1)) is always even for all integers n.
    // Using a live argument or volatile slot prevents trivial constant folding.
    Type *I32Ty = Type::getInt32Ty(F.getContext());
    Value *n = findOpaqueSeedValue(F, Builder);
    Value *nPlus1 = Builder.CreateAdd(n, ConstantInt::get(I32Ty, 1), "obf_n1");
    Value *prod = Builder.CreateMul(n, nPlus1, "obf_prod");
    Value *lsb = Builder.CreateAnd(prod, ConstantInt::get(I32Ty, 1), "obf_lsb");
    return Builder.CreateICmpEQ(lsb, ConstantInt::get(I32Ty, 0), "obf_opaque");
}

bool ObfuscationPass::encryptString(GlobalVariable *GV) {
    if (!GV || !GV->hasInitializer()) return false;
    if (alreadyEncryptedGlobals.count(GV)) return false;

    auto *CDS = dyn_cast<ConstantDataSequential>(GV->getInitializer());
    if (!CDS || !CDS->isString()) return false;

    StringRef raw = CDS->getRawDataValues();
    if (raw.empty()) return false;

    // Generate per-string non-zero XOR key
    std::uniform_int_distribution<unsigned> keyDist(1, 255);
    uint8_t key = static_cast<uint8_t>(keyDist(rng));

    std::vector<uint8_t> encryptedBytes(raw.size());
    for (size_t i = 0; i < raw.size(); i++) {
        encryptedBytes[i] = static_cast<uint8_t>(raw[i]) ^ key;
    }

    // Preserve exact array length (no extra null terminator!)
    Constant *encryptedConstant = ConstantDataArray::get(GV->getContext(), ArrayRef<uint8_t>(encryptedBytes));
    if (encryptedConstant->getType() != GV->getValueType()) {
        addWarning("Skipped string global with mismatched type: " + GV->getName().str());
        return false;
    }

    GV->setInitializer(encryptedConstant);
    GV->setConstant(false);
    if (GV->hasComdat()) {
        GV->setComdat(nullptr);
    }
    GV->setLinkage(GlobalValue::PrivateLinkage);

    alreadyEncryptedGlobals.insert(GV);
    encryptedStringGlobals.push_back({GV, static_cast<unsigned>(encryptedBytes.size()), key});
    return true;
}

void ObfuscationPass::logMetrics(const std::string &key, int value) {
    obfuscationMetrics[key] += value;
}

bool ObfuscationPass::substituteInstructions(Function &F) {
    // Genuine obfuscating instruction substitution (NOT strength reduction!).
    // Collect candidates first so newly created instructions aren't re-processed in the same cycle.
    std::vector<BinaryOperator*> candidates;
    for (BasicBlock &BB : F) {
        for (Instruction &I : BB) {
            if (auto *Bin = dyn_cast<BinaryOperator>(&I)) {
                Type *Ty = Bin->getType();
                if (!Ty->isIntegerTy() || Ty->getIntegerBitWidth() < 8) continue;
                auto Op = Bin->getOpcode();
                if (Op == Instruction::Add || Op == Instruction::Sub ||
                    Op == Instruction::Xor || Op == Instruction::And ||
                    Op == Instruction::Or) {
                    candidates.push_back(Bin);
                }
            }
        }
    }

    bool modified = false;
    int added = 0;
    std::uniform_int_distribution<int> coin(0, 1);

    for (BinaryOperator *Bin : candidates) {
        IRBuilder<> B(Bin);
        Value *A = Bin->getOperand(0);
        Value *Bv = Bin->getOperand(1);
        Value *Rep = nullptr;

        switch (Bin->getOpcode()) {
            case Instruction::Add:
                if (coin(rng) == 0) {
                    // a + b = a - (-b)
                    Rep = B.CreateSub(A, B.CreateNeg(Bv));
                } else {
                    // a + b = (a ^ b) + 2*(a & b)
                    Value *Xor = B.CreateXor(A, Bv);
                    Value *And = B.CreateAnd(A, Bv);
                    Rep = B.CreateAdd(Xor, B.CreateShl(And, ConstantInt::get(A->getType(), 1)));
                }
                break;
            case Instruction::Sub:
                if (coin(rng) == 0) {
                    // a - b = a + (-b)
                    Rep = B.CreateAdd(A, B.CreateNeg(Bv));
                } else {
                    // a - b = (a ^ b) - 2*(~a & b)
                    Value *Xor = B.CreateXor(A, Bv);
                    Value *NotA = B.CreateNot(A);
                    Value *And = B.CreateAnd(NotA, Bv);
                    Rep = B.CreateSub(Xor, B.CreateShl(And, ConstantInt::get(A->getType(), 1)));
                }
                break;
            case Instruction::Xor:
                // a ^ b = (~a & b) | (a & ~b)
                Rep = B.CreateOr(B.CreateAnd(B.CreateNot(A), Bv),
                                 B.CreateAnd(A, B.CreateNot(Bv)));
                break;
            case Instruction::And:
                // a & b = (a ^ ~b) & a  ->  ~(~a | ~b) (De Morgan)
                Rep = B.CreateNot(B.CreateOr(B.CreateNot(A), B.CreateNot(Bv)));
                break;
            case Instruction::Or:
                // a | b = ~(~a & ~b) (De Morgan)
                Rep = B.CreateNot(B.CreateAnd(B.CreateNot(A), B.CreateNot(Bv)));
                break;
            default:
                break;
        }

        if (Rep) {
            Bin->replaceAllUsesWith(Rep);
            Bin->eraseFromParent();
            added++;
            modified = true;
        }
    }

    totalInstructionSubstitutions += added;
    if (added > 0) logMetrics("instruction_substitutions", added);
    return modified;
}

void ObfuscationPass::addDecryptionGlobalCtor(Module &M) {
    LLVMContext &Ctx = M.getContext();
    Type *VoidTy = Type::getVoidTy(Ctx);
    Type *I8Ty = Type::getInt8Ty(Ctx);
    Type *I64Ty = Type::getInt64Ty(Ctx);
    FunctionType *FnTy = FunctionType::get(VoidTy, false);
    Function *Ctor = Function::Create(FnTy, GlobalValue::InternalLinkage, "__obf_decrypt_ctor", &M);
    BasicBlock *BB = BasicBlock::Create(Ctx, "entry", Ctor);
    IRBuilder<> B(BB);

    for (const auto &Info : encryptedStringGlobals) {
        if (!Info.GV || Info.length == 0) continue;

        // Loop-based decryption per string keeps IR compact and avoids huge unrolled ctors
        BasicBlock *LoopBB = BasicBlock::Create(Ctx, "dec_loop", Ctor);
        BasicBlock *ExitBB = BasicBlock::Create(Ctx, "dec_exit", Ctor);

        AllocaInst *IdxAlloca = B.CreateAlloca(I64Ty, nullptr, "dec_idx");
        B.CreateStore(ConstantInt::get(I64Ty, 0), IdxAlloca);
        B.CreateBr(LoopBB);

        IRBuilder<> LB(LoopBB);
        Value *Idx = LB.CreateLoad(I64Ty, IdxAlloca);
        Value *ElemPtr = LB.CreateInBoundsGEP(I8Ty, Info.GV, Idx);
        Value *Val = LB.CreateLoad(I8Ty, ElemPtr, /*isVolatile=*/true);
        Value *Dec = LB.CreateXor(Val, ConstantInt::get(I8Ty, Info.key));
        LB.CreateStore(Dec, ElemPtr, /*isVolatile=*/true);

        Value *NextIdx = LB.CreateAdd(Idx, ConstantInt::get(I64Ty, 1));
        LB.CreateStore(NextIdx, IdxAlloca);
        Value *Done = LB.CreateICmpUGE(NextIdx, ConstantInt::get(I64Ty, Info.length));
        LB.CreateCondBr(Done, ExitBB, LoopBB);

        B.SetInsertPoint(ExitBB);
    }

    B.CreateRetVoid();
    appendToGlobalCtors(M, Ctor, /*Priority=*/65535);
}

bool ObfuscationPass::flattenControlFlow(Function &F) {
    if (F.size() < 3) return false;
    if (hasUnsupportedCFControlFlow(F)) {
        recordSkippedPass("ControlFlowFlattening(" + F.getName().str() + ")",
                          "Contains switch/indirectbr/exception-handling instructions");
        return false;
    }

    LLVMContext &Ctx = F.getContext();
    Type *I32Ty = Type::getInt32Ty(Ctx);
    BasicBlock *OrigEntry = &F.getEntryBlock();

    // Collect non-entry basic blocks to flatten
    std::vector<BasicBlock*> origBlocks;
    for (BasicBlock &BB : F) {
        if (&BB != OrigEntry) {
            origBlocks.push_back(&BB);
        }
    }
    if (origBlocks.size() < 2) return false;

    // Demote PHI nodes and cross-block values to stack slots so blocks can jump through dispatcher safely
    std::vector<PHINode*> phis;
    for (BasicBlock &BB : F) {
        for (Instruction &I : BB) {
            if (auto *PN = dyn_cast<PHINode>(&I)) phis.push_back(PN);
        }
    }
    for (PHINode *PN : phis) {
        DemotePHIToStack(PN);
    }

    std::vector<Instruction*> toDemote;
    for (BasicBlock &BB : F) {
        for (Instruction &I : BB) {
            if (isa<AllocaInst>(I)) continue;
            bool usedOutside = false;
            for (const User *U : I.users()) {
                if (const auto *UI = dyn_cast<Instruction>(U)) {
                    if (UI->getParent() != &BB) {
                        usedOutside = true;
                        break;
                    }
                }
            }
            if (usedOutside) toDemote.push_back(&I);
        }
    }
    for (Instruction *I : toDemote) {
        DemoteRegToStack(*I);
    }

    // If OrigEntry ends in a conditional branch, split its terminator into a flattened block
    if (auto *EntryBI = dyn_cast<BranchInst>(OrigEntry->getTerminator())) {
        if (EntryBI->isConditional()) {
            BasicBlock *EntryBody = OrigEntry->splitBasicBlock(EntryBI, "entry_body");
            origBlocks.insert(origBlocks.begin(), EntryBody);
        }
    }

    // Assign randomized state IDs
    std::map<BasicBlock*, uint32_t> stateMap;
    std::uniform_int_distribution<uint32_t> idDist(1, 0x7FFFFFFF);
    std::set<uint32_t> usedIds;
    for (BasicBlock *BB : origBlocks) {
        uint32_t id = idDist(rng);
        while (usedIds.count(id)) id = idDist(rng);
        usedIds.insert(id);
        stateMap[BB] = id;
    }

    // Allocate switchVar in original entry block (remains function entry!)
    IRBuilder<> EntryInit(&*OrigEntry->begin());
    AllocaInst *SwitchVar = EntryInit.CreateAlloca(I32Ty, nullptr, "cff_state");

    // Redirect OrigEntry unconditional branch to dispatch loop
    BasicBlock *DispatchBB = BasicBlock::Create(Ctx, "cff_dispatch", &F, origBlocks[0]);
    BasicBlock *LoopEndBB = BasicBlock::Create(Ctx, "cff_loop_end", &F);
    BasicBlock *DefaultBB = BasicBlock::Create(Ctx, "cff_default", &F, LoopEndBB);

    IRBuilder<> DefaultB(DefaultBB);
    DefaultB.CreateBr(LoopEndBB);

    IRBuilder<> LoopEndB(LoopEndBB);
    LoopEndB.CreateBr(DispatchBB);

    IRBuilder<> DispatchB(DispatchBB);
    Value *LoadState = DispatchB.CreateLoad(I32Ty, SwitchVar);
    SwitchInst *SW = DispatchB.CreateSwitch(LoadState, DefaultBB, static_cast<unsigned>(origBlocks.size()));
    for (BasicBlock *BB : origBlocks) {
        SW->addCase(ConstantInt::get(IntegerType::getInt32Ty(Ctx), stateMap[BB]), BB);
    }

    // Update OrigEntry terminator
    Instruction *OrigTerm = OrigEntry->getTerminator();
    if (auto *BI = dyn_cast<BranchInst>(OrigTerm)) {
        if (BI->isUnconditional()) {
            BasicBlock *FirstTarget = BI->getSuccessor(0);
            if (stateMap.count(FirstTarget)) {
                IRBuilder<> EB(BI);
                EB.CreateStore(ConstantInt::get(I32Ty, stateMap[FirstTarget]), SwitchVar);
                EB.CreateBr(DispatchBB);
                BI->eraseFromParent();
            }
        }
    }

    // Rewrite terminators of all flattened blocks to update stateVar & branch to LoopEndBB
    for (BasicBlock *BB : origBlocks) {
        Instruction *Term = BB->getTerminator();
        auto *BI = dyn_cast_or_null<BranchInst>(Term);
        if (!BI) continue; // Keep ReturnInst / UnreachableInst untouched

        IRBuilder<> TB(BI);
        if (BI->isUnconditional()) {
            BasicBlock *Target = BI->getSuccessor(0);
            if (stateMap.count(Target)) {
                TB.CreateStore(ConstantInt::get(I32Ty, stateMap[Target]), SwitchVar);
                TB.CreateBr(LoopEndBB);
                BI->eraseFromParent();
            }
        } else {
            BasicBlock *T = BI->getSuccessor(0);
            BasicBlock *Fa = BI->getSuccessor(1);
            if (stateMap.count(T) && stateMap.count(Fa)) {
                Value *NextState = TB.CreateSelect(
                    BI->getCondition(),
                    ConstantInt::get(I32Ty, stateMap[T]),
                    ConstantInt::get(I32Ty, stateMap[Fa]));
                TB.CreateStore(NextState, SwitchVar);
                TB.CreateBr(LoopEndBB);
                BI->eraseFromParent();
            }
        }
    }

    totalFlattenedFunctions++;
    logMetrics("flattened_functions", 1);
    return true;
}

BasicBlock *ObfuscationPass::createDispatchBlock(Function &F, std::vector<BasicBlock*> &Blocks) {
    // Retained for header compatibility; actual flattening is handled in flattenControlFlow().
    (void)F;
    (void)Blocks;
    return nullptr;
}

bool ObfuscationPass::applyMBA(Function &F) {
    bool modified = false;
    int added = 0;

    // Collect candidates first so newly expanded ops aren't looped within the same cycle
    std::vector<BinaryOperator*> candidates;
    for (BasicBlock &BB : F) {
        for (Instruction &I : BB) {
            if (auto *Bin = dyn_cast<BinaryOperator>(&I)) {
                Type *Ty = Bin->getType();
                if (!Ty->isIntegerTy() || Ty->getIntegerBitWidth() < 8) continue;
                auto Op = Bin->getOpcode();
                if (Op == Instruction::Add || Op == Instruction::Sub) {
                    candidates.push_back(Bin);
                }
            }
        }
    }

    int layers = std::clamp(config.mbaComplexity, 1, 3);
    for (BinaryOperator *Bin : candidates) {
        IRBuilder<> Builder(Bin);
        Value *A = Bin->getOperand(0);
        Value *B = Bin->getOperand(1);
        int op = (Bin->getOpcode() == Instruction::Add) ? 0 : 1;

        Value *MBA = createMBAExpression(Builder, A, B, op);
        // Optional extra linear MBA rewrite for higher complexity levels
        if (MBA && layers >= 2) {
            if (auto *Inner = dyn_cast<BinaryOperator>(MBA)) {
                if (Inner->getOpcode() == Instruction::Add || Inner->getOpcode() == Instruction::Sub) {
                    IRBuilder<> InnerB(Inner);
                    int innerOp = (Inner->getOpcode() == Instruction::Add) ? 0 : 1;
                    if (Value *MBA2 = createMBAExpression(InnerB, Inner->getOperand(0), Inner->getOperand(1), innerOp)) {
                        Inner->replaceAllUsesWith(MBA2);
                        Inner->eraseFromParent();
                        MBA = MBA2;
                    }
                }
            }
        }

        if (MBA) {
            Bin->replaceAllUsesWith(MBA);
            Bin->eraseFromParent();
            added++;
            modified = true;
        }
    }

    totalMBATransformations += added;
    if (added > 0) logMetrics("mba_transformations", added);
    return modified;
}

Value *ObfuscationPass::createMBAExpression(IRBuilder<> &Builder, Value *A, Value *B, int op) {
    // MBA: a + b = (a ^ b) + 2 * (a & b)
    if (op == 0) {
        Value *Xor = Builder.CreateXor(A, B);
        Value *And = Builder.CreateAnd(A, B);
        Value *Shl = Builder.CreateShl(And, ConstantInt::get(A->getType(), 1));
        return Builder.CreateAdd(Xor, Shl);
    }
    // MBA: a - b = (a ^ b) - 2 * (~a & b)
    if (op == 1) {
        Value *Xor = Builder.CreateXor(A, B);
        Value *NotA = Builder.CreateNot(A);
        Value *And = Builder.CreateAnd(NotA, B);
        Value *Shl = Builder.CreateShl(And, ConstantInt::get(A->getType(), 1));
        return Builder.CreateSub(Xor, Shl);
    }
    return nullptr;
}

bool ObfuscationPass::insertAntiDebug(Module &M) {
    LLVMContext &Ctx = M.getContext();
    Type *I32Ty = Type::getInt32Ty(Ctx);

    FunctionType *CheckType = FunctionType::get(I32Ty, false);
    Function *CheckFunc = Function::Create(CheckType, GlobalValue::InternalLinkage, "__check_debugger", &M);
    BasicBlock *BB = BasicBlock::Create(Ctx, "entry", CheckFunc);
    IRBuilder<> Builder(BB);

#ifdef _WIN32
    FunctionCallee IsDebuggerPresent = M.getOrInsertFunction("IsDebuggerPresent", CheckType);
    Value *Result = Builder.CreateCall(IsDebuggerPresent);
#else
    addWarning("Anti-debug on non-Windows targets is currently a no-op stub.");
    Value *Result = ConstantInt::get(I32Ty, 0);
#endif
    Builder.CreateRet(Result);

    int added = 0;
    for (Function &F : M) {
        if (F.isDeclaration() || &F == CheckFunc) continue;
        if (F.getName() != "main") continue;
        if (!F.getReturnType()->isIntegerTy(32) && !F.getReturnType()->isVoidTy()) {
            recordSkippedPass("AntiDebug(" + F.getName().str() + ")", "Unsupported return type");
            continue;
        }

        BasicBlock &Entry = F.getEntryBlock();
        Instruction *SplitPt = findFirstInsertPoint(Entry);
        if (!SplitPt) continue;

        BasicBlock *OrigCont = Entry.splitBasicBlock(SplitPt, "orig_entry.cont");
        Entry.getTerminator()->eraseFromParent();

        IRBuilder<> B(&Entry);
        Value *Check = B.CreateCall(CheckFunc);
        Value *Cond = B.CreateICmpNE(Check, ConstantInt::get(I32Ty, 0));

        BasicBlock *ExitBB = BasicBlock::Create(Ctx, "debugger_detected", &F);
        IRBuilder<> ExitBuilder(ExitBB);
        if (F.getReturnType()->isVoidTy()) {
            ExitBuilder.CreateRetVoid();
        } else {
            ExitBuilder.CreateRet(ConstantInt::get(I32Ty, -1));
        }

        B.CreateCondBr(Cond, ExitBB, OrigCont);
        added++;
    }

    totalAntiDebugChecks += added;
    if (added > 0) logMetrics("anti_debug_checks", added);
    return added > 0;
}

bool ObfuscationPass::obfuscateCalls(Module &M) {
    bool modified = false;
    std::vector<CallInst*> callsToObfuscate;

    for (Function &F : M) {
        if (F.isDeclaration() || isGeneratedHelperName(F.getName().str())) continue;
        for (BasicBlock &BB : F) {
            for (Instruction &I : BB) {
                if (auto *CI = dyn_cast<CallInst>(&I)) {
                    if (CI->isMustTailCall() || CI->isInlineAsm()) continue;
                    if (Function *Callee = CI->getCalledFunction()) {
                        if (!Callee->isDeclaration() && !Callee->isIntrinsic() &&
                            !Callee->isVarArg() && !isGeneratedHelperName(Callee->getName().str())) {
                            callsToObfuscate.push_back(CI);
                        }
                    }
                }
            }
        }
    }

    if (callsToObfuscate.empty()) return false;

    LLVMContext &Ctx = M.getContext();
    Type *I8PtrTy = PointerType::getUnqual(Type::getInt8Ty(Ctx));
    Type *I32Ty = Type::getInt32Ty(Ctx);

    std::vector<Function*> functions;
    std::map<Function*, unsigned> funcIndex;
    for (CallInst *CI : callsToObfuscate) {
        Function *Callee = CI->getCalledFunction();
        if (!funcIndex.count(Callee)) {
            funcIndex[Callee] = static_cast<unsigned>(functions.size());
            functions.push_back(Callee);
        }
    }

    ArrayType *ArrayTy = ArrayType::get(I8PtrTy, functions.size());
    std::vector<Constant*> funcPtrs;
    for (Function *Fn : functions) {
        Constant *Ptr = Fn;
        if (Ptr->getType() != I8PtrTy) {
            Ptr = ConstantExpr::getBitCast(Fn, I8PtrTy);
        }
        funcPtrs.push_back(Ptr);
    }

    Constant *FuncArray = ConstantArray::get(ArrayTy, funcPtrs);
    GlobalVariable *FuncTable = new GlobalVariable(
        M, ArrayTy, true, GlobalValue::InternalLinkage, FuncArray, "__obf_func_table");

    int added = 0;
    for (CallInst *CI : callsToObfuscate) {
        Function *Callee = CI->getCalledFunction();
        unsigned idx = funcIndex[Callee];

        IRBuilder<> Builder(CI);
        Value *IdxVal = ConstantInt::get(I32Ty, idx);
        Value *GEP = Builder.CreateInBoundsGEP(ArrayTy, FuncTable, {ConstantInt::get(I32Ty, 0), IdxVal});
        Value *FuncPtr = Builder.CreateLoad(I8PtrTy, GEP);
        if (FuncPtr->getType() != Callee->getType()) {
            FuncPtr = Builder.CreateBitCast(FuncPtr, Callee->getType());
        }

        std::vector<Value*> Args;
        Args.reserve(CI->arg_size());
        for (unsigned i = 0; i < CI->arg_size(); ++i) {
            Args.push_back(CI->getArgOperand(i));
        }

        CallInst *NewCall = Builder.CreateCall(Callee->getFunctionType(), FuncPtr, Args);
        NewCall->setCallingConv(CI->getCallingConv());
        CI->replaceAllUsesWith(NewCall);
        CI->eraseFromParent();

        added++;
        modified = true;
    }

    totalIndirectCalls += added;
    if (added > 0) logMetrics("indirect_calls", added);
    return modified;
}

bool ObfuscationPass::obfuscateConstants(Function &F) {
    // Strict whitelist: NEVER touch SwitchInst cases, GEP indices, Alloca sizes, PHINodes, or intrinsics!
    bool modified = false;
    int added = 0;
    std::uniform_int_distribution<uint32_t> maskDist(1, 0xFFFF);

    struct ReplTarget {
        Instruction *Inst;
        unsigned OpIdx;
        ConstantInt *ConstVal;
    };
    std::vector<ReplTarget> targets;

    for (BasicBlock &BB : F) {
        for (Instruction &I : BB) {
            if (isa<BinaryOperator>(I) || isa<ICmpInst>(I)) {
                for (unsigned i = 0; i < I.getNumOperands(); ++i) {
                    if (auto *C = dyn_cast<ConstantInt>(I.getOperand(i))) {
                        unsigned bw = C->getBitWidth();
                        if (bw < 8 || bw > 64) continue;
                        int64_t val = C->getSExtValue();
                        if (val != 0 && val != 1 && val != -1) {
                            targets.push_back({&I, i, C});
                        }
                    }
                }
            } else if (auto *SI = dyn_cast<StoreInst>(&I)) {
                if (auto *C = dyn_cast<ConstantInt>(SI->getValueOperand())) {
                    unsigned bw = C->getBitWidth();
                    if (bw >= 8 && bw <= 64) {
                        int64_t val = C->getSExtValue();
                        if (val != 0 && val != 1 && val != -1) {
                            targets.push_back({&I, 0, C});
                        }
                    }
                }
            }
        }
    }

    for (const auto &T : targets) {
        Type *Ty = T.ConstVal->getType();
        uint64_t rawVal = T.ConstVal->getZExtValue();
        uint64_t key = maskDist(rng);
        uint64_t enc = rawVal ^ key;

        AllocaInst *Slot = getOrCreateEntryAlloca(F, Ty, "__obf_const_" + std::to_string(Ty->getIntegerBitWidth()));
        IRBuilder<> Builder(T.Inst);
        Builder.CreateStore(ConstantInt::get(Ty, enc), Slot, /*isVolatile=*/true);
        Value *Loaded = Builder.CreateLoad(Ty, Slot, /*isVolatile=*/true);
        Value *Decoded = Builder.CreateXor(Loaded, ConstantInt::get(Ty, key), "obf_c");

        T.Inst->setOperand(T.OpIdx, Decoded);
        added++;
        modified = true;
    }

    totalObfuscatedConstants += added;
    if (added > 0) logMetrics("obfuscated_constants", added);
    return modified;
}

bool ObfuscationPass::insertAntiTamper(Module &M) {
    (void)M;
    recordSkippedPass("AntiTamper",
                      "Quarantined in Stage 1: existing implementation emits invalid IR and compares a static constant");
    return false;
}

void ObfuscationPass::insertIntegrityCheck(Module &M, Function *F) {
    (void)M;
    (void)F;
}

bool ObfuscationPass::virtualizeFunction(Function &F) {
    recordSkippedPass("Virtualization(" + F.getName().str() + ")",
                      "Quarantined in Stage 1: prototype destroys function semantics and emits invalid IR");
    return false;
}

Function *ObfuscationPass::createVirtualMachine(Module &M) {
    (void)M;
    return nullptr;
}

bool ObfuscationPass::isOriginalFunction(Function &F) {
    return shouldTargetFunction(F);
}

bool ObfuscationPass::generatePolymorphicCode(Function &F) {
    recordSkippedPass("Polymorphic(" + F.getName().str() + ")",
                      "Quarantined in Stage 1: clones were dead/unreferenced variants");
    return false;
}

void ObfuscationPass::generatePolymorphicVariant(Function &F, int variant) {
    (void)F;
    (void)variant;
}

bool ObfuscationPass::insertAntiAnalysis(Module &M) {
    (void)M;
    recordSkippedPass("AntiAnalysis",
                      "Quarantined in Stage 1: GetModuleHandleA does not detect external debuggers/decompilers");
    return false;
}

bool ObfuscationPass::applyMetamorphicTransform(Function &F) {
    recordSkippedPass("Metamorphic(" + F.getName().str() + ")",
                      "Quarantined in Stage 1: previous shuffle discarded a local vector without mutating CFG");
    return false;
}

void ObfuscationPass::randomizeCodeStructure(Function &F) {
    (void)F;
}

bool ObfuscationPass::insertDynamicObfuscation(Module &M) {
    (void)M;
    recordSkippedPass("DynamicObfuscation",
                      "Quarantined in Stage 1: previous implementation was a no-op that clobbered llvm.global_ctors");
    return false;
}

std::string ObfuscationPass::buildMetricsJson(const Module &M,
                                               const std::string &inputFile,
                                               const std::string &outputFile) const {
    auto makeModuleObj = [](const ModuleMetrics &mm) {
        json::Object obj;
        obj["functions"] = mm.totalFunctions;
        obj["basicBlocks"] = mm.totalBasicBlocks;
        obj["edges"] = mm.totalEdges;
        obj["instructions"] = mm.totalInstructions;
        obj["globals"] = mm.totalGlobals;
        obj["stringGlobals"] = mm.totalStringGlobals;
        obj["cyclomaticComplexity"] = mm.cyclomaticComplexity;

        json::Object opcodes;
        for (const auto &kv : mm.opcodeCounts) {
            opcodes[kv.first] = kv.second;
        }
        obj["opcodeCounts"] = std::move(opcodes);
        return obj;
    };

    json::Object transformations;
    transformations["cyclesCompleted"] = totalObfuscationCycles;
    transformations["controlFlowObfuscations"] = totalControlFlowObfuscations;
    transformations["stringEncryptions"] = totalStringEncryptions;
    transformations["bogusInstructions"] = totalBogusInstructions;
    transformations["fakeLoops"] = totalFakeLoops;
    transformations["instructionSubstitutions"] = totalInstructionSubstitutions;
    transformations["flattenedFunctions"] = totalFlattenedFunctions;
    transformations["mbaTransformations"] = totalMBATransformations;
    transformations["indirectCalls"] = totalIndirectCalls;
    transformations["obfuscatedConstants"] = totalObfuscatedConstants;
    transformations["antiDebugChecks"] = totalAntiDebugChecks;
    transformations["antiAnalysisChecks"] = totalAntiAnalysisChecks;
    transformations["virtualizedFunctions"] = totalVirtualizedFunctions;
    transformations["polymorphicVariants"] = totalPolymorphicVariants;
    transformations["metamorphicTransformations"] = totalMetamorphicTransformations;
    transformations["dynamicObfuscations"] = totalDynamicObfuscations;

    json::Array warnArr;
    for (const auto &w : warnings) warnArr.push_back(w);

    json::Array skipArr;
    for (const auto &s : skippedPasses) skipArr.push_back(s);

    json::Object root;
    root["schemaVersion"] = "1.0";
    root["moduleName"] = M.getName().str();
    root["targetTriple"] = M.getTargetTriple().str();
    root["inputFile"] = inputFile;
    root["outputFile"] = outputFile;
    root["seed"] = static_cast<int64_t>(usedSeed);
    root["elapsedMs"] = elapsedMs;
    root["verificationPassed"] = verificationPassed;
    root["verificationError"] = verificationError;
    root["before"] = makeModuleObj(metricsBefore);
    root["after"] = makeModuleObj(metricsAfter);
    root["transformations"] = std::move(transformations);
    root["warnings"] = std::move(warnArr);
    root["skippedPasses"] = std::move(skipArr);

    std::string out;
    raw_string_ostream os(out);
    os << formatv("{0:2}", json::Value(std::move(root)));
    return os.str();
}

bool ObfuscationPass::writeJsonMetrics(const std::string &path, const Module &M,
                                        const std::string &inputFile,
                                        const std::string &outputFile) const {
    std::error_code EC;
    raw_fd_ostream outFile(path, EC);
    if (EC) {
        errs() << "Error opening JSON metrics file: " << EC.message() << "\n";
        return false;
    }
    outFile << buildMetricsJson(M, inputFile, outputFile) << "\n";
    outFile.close();
    return true;
}

void ObfuscationPass::generateReport(const Module &M) {
    std::error_code EC;
    raw_fd_ostream ReportFile(config.outputReportPath, EC);
    if (EC) {
        errs() << "Error opening report file: " << EC.message() << "\n";
        return;
    }

    auto pctDelta = [](int before, int after) -> double {
        if (before <= 0) return after > 0 ? 100.0 : 0.0;
        return (static_cast<double>(after - before) * 100.0) / static_cast<double>(before);
    };

    ReportFile << std::string(78, '=') << "\n";
    ReportFile << "                    LLVM CODE OBFUSCATION REPORT\n";
    ReportFile << std::string(78, '=') << "\n\n";

    time_t now = time(nullptr);
    ReportFile << "Report Generated:        " << ctime(&now);
    ReportFile << "Module Name:             " << M.getName().str() << "\n";
    ReportFile << "Target Triple:           " << M.getTargetTriple().str() << "\n";
    ReportFile << "Seed Used:               " << usedSeed << "\n";
    ReportFile << "Obfuscation time:        " << format("%.2f", elapsedMs) << " ms\n";
    ReportFile << "IR Verification:         " << (verificationPassed ? "PASSED" : "FAILED") << "\n";
    if (!verificationPassed && !verificationError.empty()) {
        ReportFile << "Verification Error:\n" << verificationError << "\n";
    }
    ReportFile << "\n";

    ReportFile << std::string(78, '-') << "\n";
    ReportFile << "BEFORE vs AFTER MODULE METRICS\n";
    ReportFile << std::string(78, '-') << "\n";
    ReportFile << "Functions:               " << metricsBefore.totalFunctions << " -> "
               << metricsAfter.totalFunctions << "\n";
    ReportFile << "Basic Blocks:            " << metricsBefore.totalBasicBlocks << " -> "
               << metricsAfter.totalBasicBlocks << " ("
               << format("%+.1f%%", pctDelta(metricsBefore.totalBasicBlocks, metricsAfter.totalBasicBlocks)) << ")\n";
    ReportFile << "CFG Edges:               " << metricsBefore.totalEdges << " -> "
               << metricsAfter.totalEdges << " ("
               << format("%+.1f%%", pctDelta(metricsBefore.totalEdges, metricsAfter.totalEdges)) << ")\n";
    ReportFile << "Instructions:            " << metricsBefore.totalInstructions << " -> "
               << metricsAfter.totalInstructions << " ("
               << format("%+.1f%%", pctDelta(metricsBefore.totalInstructions, metricsAfter.totalInstructions)) << ")\n";
    ReportFile << "Cyclomatic Complexity:   " << metricsBefore.cyclomaticComplexity << " -> "
               << metricsAfter.cyclomaticComplexity << " ("
               << format("%+.1f%%", pctDelta(metricsBefore.cyclomaticComplexity, metricsAfter.cyclomaticComplexity)) << ")\n";
    ReportFile << "Global Variables:        " << metricsBefore.totalGlobals << " -> "
               << metricsAfter.totalGlobals << "\n";
    ReportFile << "String Globals:          " << metricsBefore.totalStringGlobals << " -> "
               << metricsAfter.totalStringGlobals << "\n\n";

    ReportFile << std::string(78, '-') << "\n";
    ReportFile << "APPLIED TRANSFORMATIONS\n";
    ReportFile << std::string(78, '-') << "\n";
    ReportFile << "Obfuscation cycles:      " << totalObfuscationCycles << "\n";
    ReportFile << "Control flow obfuscated: " << totalControlFlowObfuscations << "\n";
    ReportFile << "Strings encrypted:       " << totalStringEncryptions << "\n";
    ReportFile << "Bogus instructions:      " << totalBogusInstructions << "\n";
    ReportFile << "Fake loops inserted:     " << totalFakeLoops << "\n";
    ReportFile << "Instructions substituted:" << totalInstructionSubstitutions << "\n";
    ReportFile << "Functions flattened:     " << totalFlattenedFunctions << "\n";
    ReportFile << "MBA transformations:     " << totalMBATransformations << "\n";
    ReportFile << "Indirect calls created:  " << totalIndirectCalls << "\n";
    ReportFile << "Constants obfuscated:    " << totalObfuscatedConstants << "\n";
    ReportFile << "Anti-debug checks:       " << totalAntiDebugChecks << "\n";
    ReportFile << "Instructions added:      "
               << (metricsAfter.totalInstructions - metricsBefore.totalInstructions) << "\n\n";

    if (!skippedPasses.empty()) {
        ReportFile << std::string(78, '-') << "\n";
        ReportFile << "SKIPPED / QUARANTINED PASSES\n";
        ReportFile << std::string(78, '-') << "\n";
        for (const auto &s : skippedPasses) {
            ReportFile << "  - " << s << "\n";
        }
        ReportFile << "\n";
    }

    if (!warnings.empty()) {
        ReportFile << std::string(78, '-') << "\n";
        ReportFile << "WARNINGS\n";
        ReportFile << std::string(78, '-') << "\n";
        for (const auto &w : warnings) {
            ReportFile << "  - " << w << "\n";
        }
        ReportFile << "\n";
    }

    ReportFile << std::string(78, '=') << "\n";
    ReportFile.close();
}

// Register legacy pass manager
static RegisterPass<ObfuscationPass> X("obfuscate", "LLVM Code Obfuscation Pass", false, false);

// New Pass Manager plugin wrapper
class ObfuscationPassWrapper : public PassInfoMixin<ObfuscationPassWrapper> {
public:
    PreservedAnalyses run(Module &M, ModuleAnalysisManager &AM) {
        (void)AM;
        ObfuscationPass OP;
        bool Changed = OP.runOnModule(M);
        return Changed ? PreservedAnalyses::none() : PreservedAnalyses::all();
    }
};

extern "C" ::llvm::PassPluginLibraryInfo LLVM_ATTRIBUTE_WEAK llvmGetPassPluginInfo() {
    return {
        LLVM_PLUGIN_API_VERSION, "ObfuscationPass", "v1.1",
        [](PassBuilder &PB) {
            PB.registerPipelineParsingCallback(
                [](StringRef Name, ModulePassManager &MPM, ArrayRef<PassBuilder::PipelineElement>) {
                    if (Name == "obfuscate") {
                        MPM.addPass(ObfuscationPassWrapper());
                        return true;
                    }
                    return false;
                });
        }
    };
}
