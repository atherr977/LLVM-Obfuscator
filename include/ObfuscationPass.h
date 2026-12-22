#ifndef OBFUSCATION_PASS_H
#define OBFUSCATION_PASS_H

#include "llvm/Pass.h"
#include "llvm/IR/Function.h"
#include "llvm/IR/Module.h"
#include "llvm/IR/Instructions.h"
#include "llvm/IR/Constants.h"
#include "llvm/Support/raw_ostream.h"
#include "llvm/Transforms/Utils/BasicBlockUtils.h"
#include "llvm/IR/LegacyPassManager.h"
#include "llvm/IR/IRBuilder.h"
#include "llvm/Support/RandomNumberGenerator.h"
#include "llvm/Passes/PassBuilder.h"
#include "llvm/Passes/PassPlugin.h"
#include "llvm/IR/PassManager.h"
#include <map>
#include <vector>
#include <string>
#include <set>
#include <random>
#include <cstdint>

namespace llvm {

struct ModuleMetrics {
    int totalFunctions = 0;
    int totalBasicBlocks = 0;
    int totalEdges = 0;
    int totalInstructions = 0;
    int totalGlobals = 0;
    int totalStringGlobals = 0;
    int cyclomaticComplexity = 0;
    std::map<std::string, int> opcodeCounts;
};

struct ObfuscationConfig {
    bool enableControlFlowObfuscation = true;
    bool enableStringEncryption = true;
    bool enableBogusCode = true;
    bool enableFakeLoops = true;
    bool enableInstructionSubstitution = false;
    bool enableControlFlowFlattening = false;
    bool enableMBA = false;
    bool enableAntiDebug = false;
    bool enableIndirectCalls = false;
    bool enableConstantObfuscation = false;
    bool enableAntiTamper = false;
    bool enableVirtualization = false;
    bool enablePolymorphic = false;
    bool enableAntiAnalysis = false;
    bool enableMetamorphic = false;
    bool enableDynamicObf = false;
    bool decryptStringsAtStartup = true;
    bool verifyIR = true;
    bool allowExperimentalPasses = false;
    uint32_t seed = 0; // 0 = auto-generate and record usedSeed
    int obfuscationCycles = 1;
    int bogusCodePercentage = 30;
    int fakeLoopCount = 3;
    int stringEncryptionCount = 0;
    int mbaComplexity = 2;
    int flatteningProbability = 80;
    int virtualizationLevel = 2;
    int polymorphicVariants = 3;
    std::vector<std::string> targetFunctions; // Empty = all original functions
    std::string outputReportPath = "obfuscation_report.txt";
    std::string jsonMetricsPath = "";
};

struct EncryptedStringInfo {
    GlobalVariable *GV = nullptr;
    unsigned length = 0;
    uint8_t key = 0;
};

class ObfuscationPass : public ModulePass {
private:
    ObfuscationConfig config;
    std::mt19937 rng;
    uint32_t usedSeed = 0;
    std::map<std::string, int> obfuscationMetrics;
    std::vector<EncryptedStringInfo> encryptedStringGlobals;
    std::set<GlobalVariable*> alreadyEncryptedGlobals;
    std::set<std::string> originalFunctionNames;
    std::set<std::string> targetFunctionSet;
    std::vector<std::string> warnings;
    std::vector<std::string> skippedPasses;

    ModuleMetrics metricsBefore;
    ModuleMetrics metricsAfter;
    bool verificationPassed = true;
    std::string verificationError;
    double elapsedMs = 0.0;
    bool indirectCallsApplied = false;
    bool dynamicObfApplied = false;

    // Metrics tracking
    int totalControlFlowObfuscations = 0;
    int totalBogusInstructions = 0;
    int totalFakeLoops = 0;
    int totalStringEncryptions = 0;
    int totalObfuscationCycles = 0;
    int totalInstructionSubstitutions = 0;
    int totalFlattenedFunctions = 0;
    int totalMBATransformations = 0;
    int totalAntiDebugChecks = 0;
    int totalIndirectCalls = 0;
    int totalObfuscatedConstants = 0;
    int totalVirtualizedFunctions = 0;
    int totalPolymorphicVariants = 0;
    int totalAntiAnalysisChecks = 0;
    int totalMetamorphicTransformations = 0;
    int totalDynamicObfuscations = 0;

    // Internal helpers
    ModuleMetrics collectModuleMetrics(const Module &M) const;
    AllocaInst* getOrCreateEntryAlloca(Function &F, Type *Ty, const std::string &name);
    Value* findOpaqueSeedValue(Function &F, IRBuilder<> &Builder);
    bool shouldTargetFunction(const Function &F) const;
    void addWarning(const std::string &msg);
    void recordSkippedPass(const std::string &passName, const std::string &reason);
    bool hasUnsupportedCFControlFlow(const Function &F) const;
    
public:
    static char ID;
    
    ObfuscationPass() : ModulePass(ID) {}
    ObfuscationPass(const ObfuscationConfig& cfg) : ModulePass(ID), config(cfg) {}
    
    bool runOnModule(Module &M) override;
    
    // Obfuscation techniques
    bool obfuscateControlFlow(Function &F);
    bool obfuscateStrings(Module &M);
    bool insertBogusCode(Function &F);
    bool insertFakeLoops(Function &F);
    bool substituteInstructions(Function &F);
    bool flattenControlFlow(Function &F);
    bool applyMBA(Function &F);
    bool insertAntiDebug(Module &M);
    bool obfuscateCalls(Module &M);
    bool obfuscateConstants(Function &F);
    bool insertAntiTamper(Module &M);
    bool virtualizeFunction(Function &F);
    bool generatePolymorphicCode(Function &F);
    bool insertAntiAnalysis(Module &M);
    bool applyMetamorphicTransform(Function &F);
    bool insertDynamicObfuscation(Module &M);
    
    // Utility functions
    void generateReport(const Module &M);
    bool writeJsonMetrics(const std::string &path, const Module &M,
                          const std::string &inputFile = "",
                          const std::string &outputFile = "") const;
    std::string buildMetricsJson(const Module &M,
                                 const std::string &inputFile = "",
                                 const std::string &outputFile = "") const;
    void logMetrics(const std::string& key, int value);
    Value* createOpaquePredicate(IRBuilder<> &Builder, Function &F);
    bool encryptString(GlobalVariable *GV);
    void addDecryptionGlobalCtor(Module &M);
    Value* createMBAExpression(IRBuilder<> &Builder, Value *A, Value *B, int op);
    BasicBlock* createDispatchBlock(Function &F, std::vector<BasicBlock*> &Blocks);
    void insertIntegrityCheck(Module &M, Function *F);
    Function* createVirtualMachine(Module &M);
    void generatePolymorphicVariant(Function &F, int variant);
    void insertAnalysisDetection(Module &M);
    void randomizeCodeStructure(Function &F);
    bool isOriginalFunction(Function &F);
    
    // Getters for metrics
    int getTotalControlFlowObfuscations() const { return totalControlFlowObfuscations; }
    int getTotalBogusInstructions() const { return totalBogusInstructions; }
    int getTotalFakeLoops() const { return totalFakeLoops; }
    int getTotalStringEncryptions() const { return totalStringEncryptions; }
    int getTotalObfuscationCycles() const { return totalObfuscationCycles; }
    int getTotalInstructionSubstitutions() const { return totalInstructionSubstitutions; }
    int getTotalFlattenedFunctions() const { return totalFlattenedFunctions; }
    int getTotalMBATransformations() const { return totalMBATransformations; }
    int getTotalAntiDebugChecks() const { return totalAntiDebugChecks; }
    int getTotalIndirectCalls() const { return totalIndirectCalls; }
    int getTotalObfuscatedConstants() const { return totalObfuscatedConstants; }
    int getTotalVirtualizedFunctions() const { return totalVirtualizedFunctions; }
    int getTotalPolymorphicVariants() const { return totalPolymorphicVariants; }
    int getTotalAntiAnalysisChecks() const { return totalAntiAnalysisChecks; }
    int getTotalMetamorphicTransformations() const { return totalMetamorphicTransformations; }
    int getTotalDynamicObfuscations() const { return totalDynamicObfuscations; }
    uint32_t getUsedSeed() const { return usedSeed; }
    bool isVerificationPassed() const { return verificationPassed; }
    const std::string& getVerificationError() const { return verificationError; }
    double getElapsedMs() const { return elapsedMs; }
    const ModuleMetrics& getMetricsBefore() const { return metricsBefore; }
    const ModuleMetrics& getMetricsAfter() const { return metricsAfter; }
    const std::vector<std::string>& getWarnings() const { return warnings; }
    const std::vector<std::string>& getSkippedPasses() const { return skippedPasses; }

    void getAnalysisUsage(AnalysisUsage &AU) const override {
        // Passes modify the CFG; do not claim CFG preservation.
        (void)AU;
    }
};

} // namespace llvm

#endif // OBFUSCATION_PASS_H
