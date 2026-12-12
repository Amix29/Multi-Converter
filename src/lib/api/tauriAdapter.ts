import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type {
  DependencyBootstrap,
  EngineStatus,
  ExportResult,
  ImportBatchResult,
  MultiConverterApi,
  OcrDocumentResultV1,
  OcrProgressV1,
  OcrRuntimeInfoV1,
  ProgressPayload,
  ConversionResult,
  RecoveryState,
  SizeEstimate,
  ImagePreview,
} from "./contracts";

export function createTauriApi(): MultiConverterApi {
  type Report = Pick<DependencyBootstrap, "damagedResources" | "repairedResources" | "downloadedBytes" | "selectiveRepair" | "needsVisualCpp">;
  let checking: Promise<Report> | undefined;
  async function checkEngines(installVisualCpp = false) {
    checking ??= invoke<Report>("repair_resources", { installVisualCpp }).finally(() => { checking = undefined; });
    const report = await checking;
    const diagnostics = await invoke<DependencyBootstrap>("bootstrap_dependencies");
    const checks = diagnostics.checks.map((check) => report.damagedResources?.includes(check.id)
      ? { ...check, available: false, detectedVersion: null }
      : check);
    return { ...diagnostics, ...report, checks };
  }
  return {
    bootstrapDependencies: () => checkEngines(),
    refreshEngineDiagnostics: checkEngines,
    pickFilePaths: () => invoke<string[]>("pick_file_paths"),
    pickOutputFolder: () => invoke<string | null>("pick_output_folder"),
    createTempOutputFolder: () => invoke<string>("create_temp_output_folder"),
    cleanupTempOutputFolder: (folder) =>
      invoke<boolean>("cleanup_temp_output_folder", { folder }),
    exportToDownloads: (filePaths, outputDir, entries) =>
      invoke<ExportResult>("export_to_downloads", {
        filePaths,
        outputDir,
        entries: entries ?? null,
      }),
    exportToFolder: (filePaths, destinationDir, outputDir, entries) =>
      invoke<ExportResult>("export_to_folder", {
        filePaths,
        destinationDir,
        outputDir,
        entries: entries ?? null,
      }),
    exportBatchReport: (outputDir, destinationDir, rows) =>
      invoke<ExportResult>("export_batch_report", {
        outputDir,
        destinationDir,
        rows,
      }),
    loadBatchRecovery: () => invoke<RecoveryState>("load_batch_recovery"),
    setBatchRecoveryEnabled: (enabled) =>
      invoke<RecoveryState>("set_batch_recovery_enabled", { enabled }),
    saveBatchRecovery: (plan) =>
      invoke<number>("save_batch_recovery", { plan }),
    clearBatchRecovery: () => invoke<boolean>("clear_batch_recovery"),
    async describePaths(paths) {
      // File analysis may start ffprobe. Let any startup repair finish first.
      await checking;
      return invoke<ImportBatchResult>("describe_paths", { paths });
    },
    saveClipboardFiles: (files) =>
      invoke<string[]>("save_clipboard_files", { files }),
    convert: (job) => invoke<ConversionResult>("start_conversion", { job }),
    cancelConversion: (jobId) =>
      invoke<boolean>("cancel_conversion", { jobId }),
    estimateOutputSize: (request) => invoke<SizeEstimate>("estimate_output_size", { request }),
    previewSourceImage: (path) => invoke<ImagePreview>("preview_source_image", { path }),
    getOcrRuntimeInfo: () => invoke<OcrRuntimeInfoV1>("get_ocr_runtime_info"),
    exportOcrText: (text, destinationDir) =>
      invoke<ExportResult>("export_ocr_text", { text, destinationDir }),
    previewOcrPage: (path, page, thumbnail = false, selection) =>
      invoke<{ image: string; width: number; height: number }>(
        "preview_ocr_page",
        { path, page, thumbnail, selection: selection ?? null },
      ),
    recognizeImage: (path, jobId) =>
      invoke<OcrDocumentResultV1>("recognize_image", { path, jobId }),
    cancelOcr: (jobId) => invoke<boolean>("cancel_ocr", { jobId }),
    onOcrProgress: async (callback) =>
      listen<OcrProgressV1>("ocr-progress", (event) => callback(event.payload)),
    revealFile: (filePath) => invoke<boolean>("reveal_file", { filePath }),
    openExternalUrl: (url) => invoke<boolean>("open_external_url", { url }),
    engineStatuses: () => invoke<EngineStatus[]>("engine_statuses"),
    onProgress: async (callback) =>
      listen<ProgressPayload>("convert-progress", (event) =>
        callback(event.payload),
      ),
    onFileDrop: async (callback) =>
      listen<{ paths?: string[] }>("tauri://drag-drop", (event) => {
        const paths = event.payload?.paths ?? [];
        if (paths.length) callback(paths);
      }),
  };
}
