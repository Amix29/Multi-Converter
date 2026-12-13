import type { OcrProgressV1 } from "../lib/api";
import type { TranslationKey } from "../i18n";

export function processingStage(phase?: OcrProgressV1["phase"]) {
  if (phase === "completed" || phase === "normalizing") return 2;
  if (phase === "recognizing" || phase === "native-text") return 1;
  return 0;
}

export function processingPhase(phase?: OcrProgressV1["phase"]): TranslationKey {
  if (phase === "extracting-runtime") return "ocr.phase.extracting";
  if (phase === "verifying-runtime" || phase === "verifying-models")
    return "ocr.phase.verifying";
  if (phase === "recognizing") return "ocr.phase.recognizing";
  if (phase === "native-text") return "ocr.wait.nativeText";
  if (phase === "normalizing" || phase === "completed") return "ocr.wait.finalizing";
  if (phase === "preparing-image" || phase === "inspecting") return "ocr.wait.reading";
  return "ocr.wait.preparing";
}

// Native progress is per file. Only a returned result completes that file;
// neither a timer nor a worker's early 100% can complete the whole batch.
export function batchPercentage(total: number, settled: number, progress?: number) {
  if (total <= 0) return 0;
  const fraction = Number.isFinite(progress) ? Math.min(99, Math.max(0, progress!)) : 0;
  return Math.min(99, Math.max(0, Math.floor((settled * 100 + fraction) / total)));
}
