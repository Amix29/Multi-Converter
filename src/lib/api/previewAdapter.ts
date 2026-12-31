import type {
  ExportEntryV1,
  MultiConverterApi,
  OcrProgressV1,
  ProgressPayload,
} from "./contracts";
import { previewRecovery } from "./previewRecovery";
import {
  makePreviewFile,
  PREVIEW_ROOT,
  PREVIEW_TEMP,
  previewExtension,
} from "./previewFixtures";

export function createPreviewApi(): MultiConverterApi {
  const previewParams = new URLSearchParams(window.location.search);
  let needsVisualCpp = previewParams.has("mockMissingVisualCpp");
  const listeners = new Set<(payload: ProgressPayload) => void>();
  const ocrListeners = new Set<(payload: OcrProgressV1) => void>();
  const canceledJobs = new Set<string>();
  let shouldFailNextConversion =
    previewParams.get("mockConversionFailure") === "once";
  let shouldFailNextOcr = !!previewParams.get("mockOcrFailure");

  return {
    loadBatchRecovery: previewRecovery.load,
    setBatchRecoveryEnabled: previewRecovery.setEnabled,
    saveBatchRecovery: previewRecovery.save,
    clearBatchRecovery: previewRecovery.clear,
    async bootstrapDependencies() {
      await new Promise((resolve) => window.setTimeout(resolve, 900));
      return {
        envDir: `${PREVIEW_ROOT}\\AppData\\Local\\Multi-Converter\\tool-env`,
        ok: true,
        mode: "Complet",
        internetAvailable: navigator.onLine,
        checks: [],
        needsVisualCpp,
      };
    },
    async refreshEngineDiagnostics(installVisualCpp) {
      if (installVisualCpp) needsVisualCpp = false;
      return this.bootstrapDependencies();
    },
    async pickFilePaths() {
      const largeBatchSize = Math.min(
        2_000,
        Math.max(
          0,
          Math.floor(Number(previewParams.get("mockLargeBatch")) || 0),
        ),
      );
      if (largeBatchSize > 0) {
        const extension = previewParams.has("mockLargeVideoBatch") ? "mp4" : "png";
        return Array.from(
          { length: largeBatchSize },
          (_, index) =>
            `${PREVIEW_ROOT}\\Pictures\\conversion-${String(index + 1).padStart(4, "0")}.${extension}`,
        );
      }
      if (previewParams.get("mockOcrPdf") === "1")
        return [
          `${PREVIEW_ROOT}\\Documents\\Carnet-des-serres.pdf`,
          `${PREVIEW_ROOT}\\Pictures\\Notes.png`,
        ];
      const paths = [
        `${PREVIEW_ROOT}\\Documents\\test.md`,
        `${PREVIEW_ROOT}\\Pictures\\Grand Theft Auto V Screenshot 2026.01.05 - 18.43.12.84.png`,
        `${PREVIEW_ROOT}\\Pictures\\Red Dead Redemption 2 Screenshot 2026.01.07 - 21.18.44.02.png`,
        `${PREVIEW_ROOT}\\Videos\\Enregistrement de l'écran 2025-10-13 184512.mp4`,
        `${PREVIEW_ROOT}\\Videos\\Enregistrement de l'écran 2025-11-19 190508.mov`,
        `${PREVIEW_ROOT}\\Videos\\Enregistrement de l'écran 2025-11-19 190508 version très longue pour vérifier le découpage.mp4`,
        `${PREVIEW_ROOT}\\Audio\\Capture audio réunion client avec un nom beaucoup trop long.wav`,
      ];
      if (previewParams.get("mockMediaFiles") === "1") return paths.slice(3, 5);
      if (previewParams.has("mockPresetAudio")) return [paths[6], `${PREVIEW_ROOT}\\Audio\\Voix.mp3`];
      const compressionFormats = (previewParams.get("mockCompressionFormats") ?? "").split(",")
        .filter(format => ["png", "webp", "tiff", "flac"].includes(format));
      if (compressionFormats.length) return compressionFormats.map(format => `${PREVIEW_ROOT}\\Pictures\\Photo.${format}`);
      if (previewParams.get("mockOcrImage") === "1") return paths.slice(1, 2);
      const unsupported = previewParams.get("mockUnsupportedFiles");
      if (unsupported === "1" || unsupported === "2") {
        return [
          ...paths.slice(0, 2),
          ...Array.from(
            { length: Number(unsupported) },
            (_, i) => `${PREVIEW_ROOT}\\Documents\\archive-${i}.non-supported`,
          ),
        ];
      }
      return previewParams.get("mockSingleFile") === "1"
        ? paths.slice(0, 1)
        : paths;
    },
    async pickOutputFolder() {
      return `${PREVIEW_ROOT}\\Documents\\Conversions`;
    },
    async createTempOutputFolder() {
      return PREVIEW_TEMP;
    },
    async cleanupTempOutputFolder() {
      return true;
    },
    async exportBatchReport(_outputDir, destinationDir) {
      return {
        destinationDir,
        files: [`${destinationDir}/conversion-report.json`],
        destinationCreated: false,
      };
    },
    async exportToDownloads(filePaths, _outputDir, entries) {
      const destinationDir = `${PREVIEW_ROOT}\\Downloads\\Conversion`;
      return {
        destinationDir,
        files: previewExportPaths(filePaths, destinationDir, entries),
        destinationCreated: false,
      };
    },
    async exportToFolder(filePaths, destinationDir, _outputDir, entries) {
      return {
        destinationDir,
        files: previewExportPaths(filePaths, destinationDir, entries),
        destinationCreated: false,
      };
    },
    async describePaths(paths) {
      const files = paths.map((filePath) => {
        const name = filePath.split(/[\\/]/).pop() || "fichier.mp4";
        const extension = previewExtension(name);
        const size = [".mp4", ".mov", ".mkv"].includes(extension)
          ? 42_865_012
          : [".png", ".jpg", ".webp", ".tiff"].includes(extension)
            ? 1_536_000
            : [".wav", ".mp3", ".flac"].includes(extension)
              ? 8_192_000
              : 2_048;
        const description = makePreviewFile(name, extension, size);
        return name.endsWith(".non-supported")
          ? {
              ...description,
              category: "Inconnu",
              categoryId: "unknown",
              targets: [],
            }
          : description;
      });
      const supported = files.filter((file) =>
        file.targets.some(
          (target) =>
            target.engineAvailable && target.availability === "available",
        ),
      );
      return {
        files: supported,
        unsupportedCount: files.length - supported.length,
        rejected: [],
        truncated: false,
      };
    },
    async saveClipboardFiles(files) {
      return files.map(
        (file, index) =>
          `${PREVIEW_ROOT}\\Desktop\\clipboard-${index + 1}-${file.name || "file.txt"}`,
      );
    },
    async convert(job) {
      const steps: Array<[number, string]> = [
        [8, "Analyse"],
        [28, "Préparation"],
        [54, "Conversion"],
        [82, "Finalisation"],
        [100, "Terminé"],
      ];
      for (const [progress, phase] of steps) {
        await new Promise((resolve) =>
          window.setTimeout(
            resolve,
            previewParams.get("mockSlowConversion") === "1" ? 300 : 80,
          ),
        );
        if (canceledJobs.delete(job.id)) throw new Error("Conversion annulée");
        listeners.forEach((listener) =>
          listener({ jobId: job.id, progress, phase }),
        );
      }
      if (shouldFailNextConversion) {
        shouldFailNextConversion = false;
        throw new Error("Échec de conversion simulé");
      }
      return {
        outputPath: `${job.outputDir}\\${job.id}\\resultat.${job.targetFormat}`,
        mediaMode: job.mediaMode ?? "convert",
        engine: job.mediaMode === "copy" ? "ffmpeg-copy" : "preview",
        qualityProfile: job.qualityProfile,
      };
    },
    async cancelConversion(jobId) {
      canceledJobs.add(jobId);
      return true;
    },
    async estimateOutputSize(request) {
      await new Promise(resolve => setTimeout(resolve, previewParams.has("mockSlowSize") ? 800 : 100));
      if (previewParams.has("mockSizeFailure")) throw new Error("Preview sizing failure");
      if (request.validateOnly && request.exportSettings && previewParams.has("mockPresetRejection")
        && request.inputPath.endsWith("Voix.mp3")) throw new Error("Fréquence incompatible");
      const file = (await this.describePaths([request.inputPath])).files[0];
      if (!file) throw new Error("Unsupported preview source");
      const inputBytes = file.size;
      if (request.videoSettings?.rate === "size") {
        const cap = request.videoSettings.value * 950_000;
        return { inputBytes, outputBytes: request.operation === "compress" ? Math.min(inputBytes, cap) : cap, estimated: true };
      }
      const ratio = { compact: 0.28, balanced: 0.52, high: 0.84, lossless: 1.4 }[request.qualityProfile];
      return { inputBytes, outputBytes: Math.round(inputBytes * (request.operation === "compress" ? Math.min(1, ratio) : ratio)), estimated: ["audio", "video"].includes(file.categoryId) };
    },
    async previewSourceImage(path) {
      if (previewParams.has("mockPreviewFailure")) throw new Error("Preview unavailable");
      return this.previewOcrPage(path, 1);
    },
    async getOcrRuntimeInfo() {
      return {
        schemaVersion: 1,
        available: true,
        model: "Multi-Converter OCR",
        runtime: "official",
        runtimeVersion: "preview-fixture",
        provider: "cpu",
        providerFallbackReason: null,
        languages: ["fr", "en", "es", "de", "it", "pt", "ja"],
      };
    },
    async exportOcrText(_text, destinationDir) {
      return {
        destinationDir,
        files: [destinationDir + "/Texte-extrait.txt"],
        destinationCreated: false,
      };
    },
    async previewOcrPage(path, page) {
      if (previewParams.get("mockPreviewFailure") === "1") throw new Error("Preview unavailable");
      if (/\.pdf$/i.test(path))
        return {
          width: 540,
          height: 960,
          image:
            "data:image/svg+xml;charset=utf-8," +
            encodeURIComponent(
              `<svg xmlns="http://www.w3.org/2000/svg" width="540" height="960"><rect width="540" height="960" fill="#f5f0de"/><path d="M40 60H500" stroke="#54735d"/><text x="40" y="120" font-size="28" fill="#244b3e">Carnet des serres</text><text x="40" y="180" font-size="18" fill="#244b3e">Page ${page} — Une promenade botanique.</text></svg>`,
            ),
        };
      return {
        width: 1600,
        height: 900,
        image:
          "data:image/svg+xml;charset=utf-8," +
          encodeURIComponent(
            '<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900"><rect width="1600" height="900" fill="#fffdf7"/><text x="120" y="245" font-size="38" fill="#1d241f">Texte reconnu localement dans l’image de démonstration.</text></svg>',
          ),
      };
    },
    async recognizeImage(_path, jobId) {
      const phases: OcrProgressV1["phase"][] = [
        "starting",
        "preparing",
        "recognizing",
        "normalizing",
        "completed",
      ];
      for (const [index, phase] of phases.entries()) {
        await new Promise((resolve) =>
          window.setTimeout(
            resolve,
            Math.min(5000, Math.max(0, Number(previewParams.get("mockOcrDelay")))) || (previewParams.get("mockSlowOcr") === "1" ? 300 : 80),
          ),
        );
        if (canceledJobs.delete(jobId)) throw new Error("OCR annulé");
        const failure = previewParams.get("mockOcrFailure");
        if (index === 2 && shouldFailNextOcr && (failure === "once" || _path.endsWith(failure!))) {
          shouldFailNextOcr = false;
          throw new Error("OCR_TEST: Impossible de lire ce fichier de test.");
        }
        const payload: OcrProgressV1 = {
          schemaVersion: 1,
          jobId,
          progress: Math.round((index / (phases.length - 1)) * 100),
          phase,
          pageNumber: /\.pdf$/i.test(_path) ? Math.min(3, index + 1) : 1,
          pageCount: /\.pdf$/i.test(_path) ? 3 : 1,
        };
        ocrListeners.forEach((listener) => listener(payload));
      }
      const text =
        previewParams.get("mockEmptyOcr") === "1"
          ? ""
          : "Texte reconnu localement dans l’image de démonstration.";
      if (/\.pdf$/i.test(_path)) {
        const pages = Array.from({ length: 3 }, (_, index) => ({
          pageNumber: index + 1,
          source: "native" as const,
          coordinateSpace: "source" as const,
          width: 540,
          height: 960,
          text: `Page ${index + 1} — Une promenade botanique.`,
          blocks: [
            {
              text: `Page ${index + 1} — Une promenade botanique.`,
              confidence: 1,
              boundingBox: { x: 40, y: 162, width: 400, height: 24 },
            },
          ],
          warnings: [],
        }));
        return {
          schemaVersion: 1,
          jobId,
          text: pages.map((p) => p.text).join("\f"),
          pages,
          warnings: [],
        };
      }
      return {
        schemaVersion: 1,
        jobId,
        text,
        pages: [
          {
            pageNumber: 1,
            coordinateSpace: "source",
            source: "ocr",
            width: 1600,
            height: 900,
            text,
            blocks: text
              ? [
                  {
                    text,
                    confidence: 0.98,
                    boundingBox: { x: 120, y: 180, width: 920, height: 72 },
                  },
                ]
              : [],
            warnings: [],
          },
        ],
        warnings: [],
      };
    },
    async cancelOcr(jobId) {
      canceledJobs.add(jobId);
      return true;
    },
    async onOcrProgress(callback) {
      ocrListeners.add(callback);
      return () => ocrListeners.delete(callback);
    },
    async revealFile() {
      return true;
    },
    async openExternalUrl(url) {
      window.open(url, "_blank", "noopener,noreferrer");
      return true;
    },
    async engineStatuses() {
      return [
        {
          id: "rust-text",
          label: "Moteur documents intégré",
          mode: "base",
          available: true,
          status: "ready",
        },
        {
          id: "rust-image",
          label: "Moteur images intégré",
          mode: "base",
          available: true,
          status: "ready",
        },
        {
          id: "ffmpeg",
          label: "FFmpeg",
          mode: "base",
          available: true,
          status: "ready",
        },
        {
          id: "ffprobe",
          label: "ffprobe",
          mode: "base",
          available: true,
          status: "ready",
        },
        {
          id: "pdfium",
          label: "PDFium",
          mode: "advanced",
          available: true,
          status: "ready",
        },
        {
          id: "libreoffice",
          label: "LibreOffice",
          mode: "advanced",
          available: true,
          status: "ready",
        },
        {
          id: "pandoc",
          label: "Pandoc",
          mode: "advanced",
          available: true,
          status: "ready",
        },
        {
          id: "libvips",
          label: "libvips",
          mode: "advanced",
          available: true,
          status: "ready",
        },
      ];
    },
    async onProgress(callback) {
      listeners.add(callback);
      return () => listeners.delete(callback);
    },
    async onFileDrop() {
      return () => undefined;
    },
  };
}

function previewExportPaths(
  filePaths: string[],
  destinationDir: string,
  entries?: ExportEntryV1[] | null,
) {
  if (entries?.length) {
    return entries.map(
      (entry) =>
        `${destinationDir}\\${entry.relativePath.replaceAll("/", "\\")}`,
    );
  }
  return filePaths.map((filePath) =>
    filePath.replace(PREVIEW_TEMP, destinationDir),
  );
}
