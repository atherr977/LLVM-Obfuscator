export type PassCategory = "ControlFlow" | "Data" | "Instruction" | "Protection" | "Experimental";
export type PassStatus = "Verified" | "PlatformSpecific" | "Quarantined";

export interface PassDescriptor {
  id: string;
  name: string;
  shortFlag: string;
  category: PassCategory;
  status: PassStatus;
  description: string;
  protectionImpact: string;
  performanceOverhead: string;
  defaultEnabled: boolean;
  warning?: string | null;
}

export interface LanguageStatusDto {
  id: string;
  name: string;
  extensions: string[];
  compilerName: string;
  supportLevel: "Full" | "Subset" | "ToolchainRequired" | "Experimental";
  availableOnHost: boolean;
  compilerPath: string;
  description: string;
  notes?: string | null;
}

export interface ModuleMetricsDto {
  functions: number;
  basicBlocks: number;
  edges: number;
  instructions: number;
  globals: number;
  stringGlobals: number;
  cyclomaticComplexity: number;
  opcodeCounts: Record<string, number>;
}

export interface FunctionSummary {
  name: string;
  returnType: string;
  basicBlocks: number;
  edges: number;
  instructions: number;
  cyclomaticComplexity: number;
}

export interface IrPreflightSummary {
  isValid: boolean;
  fileType: string;
  moduleId: string;
  targetTriple: string;
  dataLayout: string;
  sizeBytes: number;
  lineCount: number;
  metrics: ModuleMetricsDto;
  functions: FunctionSummary[];
  stringLiterals: string[];
  warnings: string[];
  errorMessage?: string | null;
}

export interface PreflightEnvelope {
  inputKind: "llvm-ir" | "source";
  language: string;
  languageName: string;
  compilerName: string;
  compilerAvailable: boolean;
  supportLevel: string;
  notes?: string | null;
  summary: IrPreflightSummary;
}

export interface TransformationCountsDto {
  cyclesCompleted: number;
  controlFlowObfuscations: number;
  stringEncryptions: number;
  bogusInstructions: number;
  fakeLoops: number;
  instructionSubstitutions: number;
  flattenedFunctions: number;
  mbaTransformations: number;
  indirectCalls: number;
  obfuscatedConstants: number;
  antiDebugChecks: number;
  antiAnalysisChecks: number;
  virtualizedFunctions: number;
  polymorphicVariants: number;
  metamorphicTransformations: number;
  dynamicObfuscations: number;
}

export interface ObfuscationMetricsReport {
  schemaVersion: string;
  moduleName: string;
  targetTriple: string;
  inputFile: string;
  outputFile: string;
  seed: number;
  elapsedMs: number;
  verificationPassed: boolean;
  verificationError: string;
  before: ModuleMetricsDto;
  after: ModuleMetricsDto;
  transformations: TransformationCountsDto;
  warnings: string[];
  skippedPasses: string[];
}

export interface ObfuscationRequestOptions {
  preset: string;
  enabledPasses: string[];
  decryptStringsAtStartup: boolean;
  verifyIr: boolean;
  seed: number;
  cycles: number;
  bogusCodePercentage: number;
  fakeLoopCount: number;
  mbaComplexity: number;
  flatteningProbability: number;
  targetFunctions: string[];
  outputFormat: "ll" | "bc";
}

export type JobStatus =
  | "Queued"
  | "Validating"
  | "Running"
  | "Verifying"
  | "Completed"
  | "Failed"
  | "TimedOut"
  | "Cancelled";

export interface ObfuscationJob {
  id: string;
  originalFileName: string;
  inputKind: "llvm-ir" | "source";
  detectedLanguage: string;
  compilerUsed: string;
  compilerStatus: string;
  compilerDiagnostics: string;
  compilationElapsedMs: number;
  inputExtension: string;
  inputSizeBytes: number;
  inputSha256: string;
  outputFileName: string;
  status: JobStatus;
  progress: number;
  stageMessage: string;
  engineMode: string;
  errorMessage?: string | null;
  createdAt: string;
  startedAt?: string | null;
  completedAt?: string | null;
  options: ObfuscationRequestOptions;
  preflight?: IrPreflightSummary | null;
  metrics?: ObfuscationMetricsReport | null;
  logs: string[];
  hasGeneratedIrArtifact: boolean;
  hasOutputArtifact: boolean;
  hasReportArtifact: boolean;
  hasMetricsArtifact: boolean;
}

export interface JobListItem {
  id: string;
  originalFileName: string;
  outputFileName: string;
  inputKind: "llvm-ir" | "source";
  detectedLanguage: string;
  compilerStatus: string;
  inputSizeBytes: number;
  status: JobStatus;
  progress: number;
  stageMessage: string;
  engineMode: string;
  createdAt: string;
  completedAt?: string | null;
  preset: string;
  seed: number;
  passCount: number;
  verificationPassed?: boolean | null;
}

export interface CfgNode {
  id: string;
  label: string;
  kind: "entry" | "body" | "branch" | "exit" | "dispatch" | "fake";
  instructionCount: number;
  previewLines: string[];
}

export interface CfgEdge {
  from: string;
  to: string;
  kind: "uncond" | "true" | "false" | "switch";
  label?: string | null;
}

export interface CfgGraph {
  functionName: string;
  nodes: CfgNode[];
  edges: CfgEdge[];
}

export interface HealthResponse {
  status: string;
  version: string;
  engineMode: string;
  nativeEngineAvailable: boolean;
  engineDescription: string;
  availableLanguages: string[];
  queueDepth: number;
  maxFileSizeBytes: number;
  timeoutSeconds: number;
  compilerTimeoutSeconds: number;
  maxConcurrentJobs: number;
  artifactTtlMinutes: number;
}

export interface SampleListItem {
  id: string;
  name: string;
  kind: "llvm-ir" | "source";
  languageId: string;
  description: string;
  fileName: string;
  sizeBytes: number;
}

export interface PublicSupporter {
  id: string;
  name: string;
  amount: number;
  note?: string | null;
  createdAt: string;
  verifiedAt?: string | null;
}

export interface AdminSupporter extends PublicSupporter {
  utr?: string | null;
  status: "pending" | "verified" | "rejected";
}

export interface CreateSupporterResponse {
  id: string;
  name: string;
  amount: number;
  status: string;
  createdAt: string;
  message: string;
}
