import type { UnlistenFn } from "@tauri-apps/api/event";
import type { VideoInfo, VideoSettings } from "./video";
import type { ExportSettings } from "./exportSettings";

export type Engine = string;
export interface TargetFormat {
  format: string;
  label: string;
  extensions: string[];
  extension: string;
  category: string;
  categoryId: string;
  detail: string;
  rank: number;
  engine: Engine;
  engineLabel: string;
  engineAvailable: boolean;
  availability: "available" | "unavailable" | "hidden";
}

export interface FileDescription {
  path: string;
  name: string;
  baseName: string;
  extension: string;
  category: string;
  categoryId: string;
  sourceFormat: string | null;
  directory: string;
  size: number;
  modifiedAt: string;
  warnings: FileWarning[];
  targets: TargetFormat[];
  losslessMediaTargets?: string[];
  videoInfo?: VideoInfo;
  importOrigin?: ImportOriginV1 | null;
}

export interface ImportBatchResult {
  files: FileDescription[];
  rejected: { path: string; message: string }[];
  truncated: boolean;
  unsupportedCount: number;
}

export interface ImportOriginV1 {
  kind: "file" | "folder";
  rootId: string;
  rootName: string;
  relativePath: string;
}

export interface FileWarning {
  code: "largeFile" | "memoryIntensive" | "partialFolderImport";
  severity: "warning";
  limitBytes?: number | null;
}

export interface ClipboardFileInput {
  name: string;
  mimeType: string;
  bytes: number[];
}

export type IcoSettings = {sizes: number[]; bitDepth: 8 | 32};

export interface ConversionJob {
  id: string;
  inputPath: string;
  targetFormat: string;
  outputDir: string;
  batchConcurrency?: number;
  qualityProfile?: QualityProfile;
  mediaMode?: MediaMode;
  operation?: ConversionOperation;
  icoSettings?: IcoSettings;
  videoSettings?: VideoSettings;
  exportSettings?: ExportSettings;
}

export type QualityProfile = "compact" | "balanced" | "high" | "lossless";
export type MediaMode = "convert" | "copy";
export type ConversionOperation = "convert" | "compress";

export interface SizeRequest {
  id: string;
  inputPath: string;
  targetFormat: string;
  qualityProfile: QualityProfile;
  mediaMode: MediaMode;
  operation?: ConversionOperation;
  icoSettings?: IcoSettings;
  videoSettings?: VideoSettings;
  exportSettings?: ExportSettings;
  validateOnly?: boolean;
}
export interface SizeEstimate {
  inputBytes: number;
  outputBytes: number;
  estimated: boolean;
}
export interface ImagePreview {
  image: string;
  width: number;
  height: number;
}

export interface ConversionResult {
  outputPath: string;
  engine?: string;
  warnings?: { code: string; message: string; pageNumber?: number | null }[];
  inputBytes?: number;
  outputBytes?: number;
  durationMs?: number;
  qualityProfile?: QualityProfile;
  mediaMode?: MediaMode;
}

export interface ProgressPayload {
  jobId: string;
  progress: number;
  phase: string;
}

export interface ExportResult {
  destinationDir: string;
  files: string[];
  destinationCreated: boolean;
}

export interface BatchReportRow {
  sourceName: string;
  targetFormat: string;
  status: "done" | "error" | "canceled" | "notRun";
  engine: string | null;
  qualityProfile: QualityProfile | null;
  mediaMode: MediaMode | null;
  inputBytes: number;
  durationMs: number | null;
  warningCodes: string[];
  outputPath: string | null;
}

export interface RecoveryPlan {
  schemaVersion: 1;
  qualityProfile: QualityProfile;
  files: {
    path: string;
    targetFormat: string;
    qualityProfile?: QualityProfile;
    mediaMode: MediaMode;
    operation?: ConversionOperation;
    icoSettings?: IcoSettings;
    videoSettings?: VideoSettings;
    exportSettings?: ExportSettings;
    importOrigin: ImportOriginV1 | null;
  }[];
}

export interface RecoveryState {
  enabled: boolean;
  plan: RecoveryPlan | null;
  skippedFiles: number;
}

export interface ExportEntryV1 {
  outputPath: string;
  relativePath: string;
  rootId?: string | null;
}

export interface DependencyBootstrap {
  damagedResources?: string[];
  repairedResources?: string[];
  downloadedBytes?: number;
  selectiveRepair?: boolean;
  needsVisualCpp?: boolean;
  envDir: string;
  ok: boolean;
  mode: string;
  internetAvailable: boolean;
  checks: DependencyCheck[];
}

export interface DependencyCheck {
  id: string;
  label: string;
  role: string;
  description: string;
  mode: "base" | "advanced";
  requiredVersion: string;
  detectedVersion?: string | null;
  path?: string | null;
  status: string;
  detail: string;
  engineKind: string;
  managed: boolean;
  available: boolean;
  versionStatus: string;
  estimatedSize: string;
  installedSizeBytes: number;
  estimatedInstalledSizeBytes: number;
  downloadSizeBytes: number;
  updateAvailable: boolean;
  commands: string[];
  categories: string[];
  conversions: string[];
  dependencies: string[];
  capabilities: string[];
  blockedReason?: string | null;
  actionLabel: string;
}

export interface OcrRuntimeInfoV1 {
  schemaVersion: 1;
  available: boolean;
  model: "PP-OCRv6_medium" | "Multi-Converter OCR";
  runtime: "official" | "native";
  runtimeVersion: string;
  provider: "cpu" | "directml" | "coreml" | "openvino";
  providerFallbackReason?: string | null;
  languages: string[];
}

export interface OcrTextBlockV1 {
  text: string;
  confidence: number;
  boundingBox: { x: number; y: number; width: number; height: number };
}

export interface OcrWarningV1 {
  code: string;
  message: string;
  pageNumber?: number | null;
}

export interface OcrPageResultV1 {
  coordinateSpace?: "source" | "rectified";
  selectionPreview?: string;
  pageNumber: number;
  source: "native" | "ocr" | "native-fallback";
  width: number;
  height: number;
  text: string;
  blocks: OcrTextBlockV1[];
  warnings: OcrWarningV1[];
}

export interface OcrDocumentResultV1 {
  schemaVersion: 1;
  jobId: string;
  text: string;
  pages: OcrPageResultV1[];
  warnings: OcrWarningV1[];
}

export interface OcrProgressV1 {
  schemaVersion: 1;
  jobId: string;
  progress: number;
  phase:
    | "starting"
    | "preparing"
    | "preparing-image"
    | "extracting-runtime"
    | "verifying-runtime"
    | "verifying-models"
    | "inspecting"
    | "native-text"
    | "recognizing"
    | "normalizing"
    | "completed";
  pageNumber?: number | null;
  pageCount?: number | null;
}

export interface MultiConverterApi {
  bootstrapDependencies(): Promise<DependencyBootstrap>;
  refreshEngineDiagnostics(installVisualCpp?: boolean): Promise<DependencyBootstrap>;
  pickFilePaths(): Promise<string[]>;
  pickOutputFolder(): Promise<string | null>;
  createTempOutputFolder(): Promise<string>;
  cleanupTempOutputFolder(folder: string): Promise<boolean>;
  exportToDownloads(
    filePaths: string[],
    outputDir?: string | null,
    entries?: ExportEntryV1[] | null,
  ): Promise<ExportResult>;
  exportToFolder(
    filePaths: string[],
    destinationDir: string,
    outputDir?: string | null,
    entries?: ExportEntryV1[] | null,
  ): Promise<ExportResult>;
  exportBatchReport(
    outputDir: string,
    destinationDir: string,
    rows: BatchReportRow[],
  ): Promise<ExportResult>;
  loadBatchRecovery(): Promise<RecoveryState>;
  setBatchRecoveryEnabled(enabled: boolean): Promise<RecoveryState>;
  saveBatchRecovery(plan: RecoveryPlan): Promise<number>;
  clearBatchRecovery(): Promise<boolean>;
  describePaths(paths: string[]): Promise<ImportBatchResult>;
  saveClipboardFiles(files: ClipboardFileInput[]): Promise<string[]>;
  convert(job: ConversionJob): Promise<ConversionResult>;
  cancelConversion(jobId: string): Promise<boolean>;
  estimateOutputSize(request: SizeRequest): Promise<SizeEstimate>;
  previewSourceImage(path: string): Promise<ImagePreview>;
  getOcrRuntimeInfo(): Promise<OcrRuntimeInfoV1>;
  exportOcrText(text: string, destinationDir: string): Promise<ExportResult>;
  previewOcrPage(
    path: string,
    page: number,
    thumbnail?: boolean,
    selection?: string,
  ): Promise<{
    image: string;
    width: number;
    height: number;
    blocks?: OcrTextBlockV1[];
  }>;
  recognizeImage(path: string, jobId: string): Promise<OcrDocumentResultV1>;
  cancelOcr(jobId: string): Promise<boolean>;
  onOcrProgress(
    callback: (payload: OcrProgressV1) => void,
  ): Promise<UnlistenFn>;
  revealFile(filePath: string): Promise<boolean>;
  openExternalUrl(url: string): Promise<boolean>;
  engineStatuses(): Promise<EngineStatus[]>;
  onProgress(callback: (payload: ProgressPayload) => void): Promise<UnlistenFn>;
  onFileDrop(callback: (paths: string[]) => void): Promise<UnlistenFn>;
}

export interface EngineStatus {
  id: string;
  label: string;
  role?: string;
  description?: string;
  mode?: "base" | "advanced";
  available?: boolean;
  path?: string | null;
  engineKind?: string;
  managed?: boolean;
  version?: string | null;
  expectedVersion?: string;
  versionStatus?: string;
  status?:
    | "ready"
    | "missing"
    | "badVersion"
    | "testFailed"
    | "repairing"
    | "disabled";
  statusLabel?: string;
  estimatedSize?: string;
  installedSizeBytes?: number;
  estimatedInstalledSizeBytes?: number;
  downloadSizeBytes?: number;
  updateAvailable?: boolean;
  commands?: string[];
  categories?: string[];
  conversions?: string[];
  dependencies?: string[];
  capabilities?: string[];
  unavailableReason?: string | null;
  actionLabel?: string;
}
