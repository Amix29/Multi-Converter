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
  ConversionJob,
  ConversionResult,
  RecoveryState,
  SizeEstimate,
  ImagePreview,
} from "./contracts";

export function createTauriApi(): MultiConverterApi {
  type Report = Pick<DependencyBootstrap, "damagedResources" | "repairedResources" | "downloadedBytes" | "selectiveRepair" | "needsVisualCpp">;
  let checking: Promise<Report> | undefined;
  let reader: Promise<Report> | undefined;
  let media: Promise<Report> | undefined;
  const waiting = new Map<string, () => void>();
  async function afterCheck<T>(id: string, barrier: Promise<Report> | undefined, run: () => Promise<T>) {
    if (barrier) {
      if (waiting.has(id)) throw new Error("Duplicate job");
      const canceled = new Promise<never>((_, reject) => {
        waiting.set(id, () => reject(new Error("Canceled")));
      });
      try {
        await Promise.race([barrier, canceled]);
      } finally {
        waiting.delete(id);
      }
    }
    return run();
  }
  async function cancel(id: string, command: string) {
    const stop = waiting.get(id);
    if (!stop) return invoke<boolean>(command, { jobId: id });
    stop();
    return true;
  }
  const readerPath = (path: string) => /\.(?:png|jpe?g|webp|bmp|tiff?|pdf)$/i.test(path);
  // These output formats cannot invoke Office or Pandoc from media inputs.
  function conversionBarrier(job: Pick<ConversionJob, "inputPath" | "targetFormat">) {
    const supported = /^(?:png|jpe?g|webp|bmp|tiff?|gif|ico|mp4|mov|mkv|webm|avi|mp3|wav|flac|ogg|m4a|aac|opus)$/i;
    const extension = /\.([a-z0-9]+)$/i.exec(job.inputPath)?.[1];
    return extension && supported.test(extension) && supported.test(job.targetFormat) ? media : checking;
  }
  async function startCheck(installVisualCpp: boolean): Promise<Report> {
    reader = invoke<Report>("repair_resources", { installVisualCpp, scope: "reader" });
    // Set both barriers synchronously. A drop can arrive before the first IPC returns.
    media = invoke<Report>("repair_resources", { scope: "media" });
    const documents = invoke<Report>("repair_resources", { scope: "documents" });
    // Network recovery of OCR must not hold an independent media import.
    // Wait for every repair to settle before clearing the shared barriers.
    const settled = await Promise.allSettled([reader, media, documents]);
    const reports = settled.map(result => {
      if (result.status === "rejected") throw result.reason;
      return result.value;
    });
    const first = reports[0];
    if (!first.selectiveRepair) return first;
    return {
      ...first,
      damagedResources: reports.flatMap(report => report.damagedResources ?? []).sort(),
      repairedResources: reports.flatMap(report => report.repairedResources ?? []).sort(),
      downloadedBytes: reports.reduce((sum, report) => sum + (report.downloadedBytes ?? 0), 0),
    };
  }
  async function checkEngines(installVisualCpp = false) {
    checking ??= startCheck(installVisualCpp).finally(() => {
      checking = undefined;
      reader = undefined;
      media = undefined;
    });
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
      // Image and PDF metadata do not require external media probes.
      if (checking && paths.every(readerPath)) {
        try {
          return await invoke<ImportBatchResult>("describe_paths", { paths, readerOnly: true });
        } catch (error) {
          if (error !== "IMPORT_REQUIRES_ENGINES") throw error;
        }
      }
      await media;
      return invoke<ImportBatchResult>("describe_paths", { paths });
    },
    saveClipboardFiles: (files) =>
      invoke<string[]>("save_clipboard_files", { files }),
    convert: (job) => afterCheck(job.id, conversionBarrier(job),
      () => invoke<ConversionResult>("start_conversion", { job })),
    cancelConversion: (jobId) =>
      cancel(jobId, "cancel_conversion"),
    estimateOutputSize: (request) => afterCheck(request.id, conversionBarrier(request),
      () => invoke<SizeEstimate>("estimate_output_size", { request })),
    async previewSourceImage(path) {
      await reader;
      return invoke<ImagePreview>("preview_source_image", { path });
    },
    getOcrRuntimeInfo: () => invoke<OcrRuntimeInfoV1>("get_ocr_runtime_info"),
    exportOcrText: (text, destinationDir) =>
      invoke<ExportResult>("export_ocr_text", { text, destinationDir }),
    async previewOcrPage(path, page, thumbnail = false, selection) {
      await reader;
      return invoke<{ image: string; width: number; height: number }>(
        "preview_ocr_page",
        { path, page, thumbnail, selection: selection ?? null },
      );
    },
    recognizeImage: (path, jobId) => afterCheck(jobId, reader,
      () => invoke<OcrDocumentResultV1>("recognize_image", { path, jobId })),
    cancelOcr: (jobId) => cancel(jobId, "cancel_ocr"),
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
