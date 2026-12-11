import type { FileItem } from "../types";
import type { QualityProfile } from "../../lib/api";
import { availableTargetsForFile, updateFileSelection } from "../conversion/model";
import { compatibleQuality } from "../screens/qualitySupport";
export type Objective = "convert" | "compress" | "ocr";
export const objectives: Objective[] = ["convert", "compress", "ocr"];
export const compressionFormats = new Set([
  "jpg",
  "png",
  "webp",
  "tiff",
  "mp3",
  "m4a",
  "ogg",
  "wma",
  "opus",
  "ac3",
  "mp2",
  "flac",
  "alac",
  "mp4",
  "mkv",
  "webm",
  "mov",
  "avi",
  "wmv",
  "mts",
  "mpeg2",
  "ogv",
]);
export function canReadText(
  file: Pick<FileItem, "sourceFormat" | "extension">,
) {
  return ["pdf", "png", "jpg", "jpeg", "webp", "tif", "tiff", "bmp"].includes(
    (file.sourceFormat || file.extension).replace(/^\./, "").toLowerCase(),
  );
}
export function objectiveTargets(
  file: Pick<FileItem, "targets" | "categoryId" | "sourceFormat" | "exportSettings" | "videoSettings">,
  objective: Objective,
) {
  return availableTargetsForFile(file).filter(
    (target) =>
      (objective === "compress"
        ? compressionFormats.has(target.format) &&
          target.format === file.sourceFormat
        : target.format !== file.sourceFormat || file.exportSettings !== undefined || file.videoSettings !== undefined),
  );
}
export function updateQuality(
  file: FileItem,
  qualityProfile: QualityProfile,
  preserveVideoSize = true,
): FileItem {
  qualityProfile = compatibleQuality(
    qualityProfile,
    file.selectedFormat,
    file.sourceFormat,
    file.operation,
    file.losslessMediaTargets,
  );
  const videoSettings = preserveVideoSize && qualityProfile !== "lossless" && file.videoSettings?.rate === "size"
    ? file.videoSettings : undefined;
  if (file.qualityProfile === qualityProfile && file.videoSettings === videoSettings && !file.exportSettings) return file;
  return {
    ...file,
    qualityProfile,
    videoSettings,
    exportSettings: undefined,
    mediaMode: "convert",
    result: null,
    convertedFormat: null,
    status: file.selectedFormat ? "ready" : "pending",
    progress: 0,
    phase: "phase.waiting",
    jobId: "",
    error: null,
  };
}

export function prepareForObjective(
  file: FileItem,
  objective: Objective,
): FileItem {
  const operation = objective === "compress" ? "compress" : "convert";
  const changedOperation = file.operation !== operation;
  if (changedOperation) {
    file = {
      ...file,
      operation,
      exportSettings: objective === "compress" && file.exportSettings?.kind === "pdf" ? undefined : file.exportSettings,
      result: null,
      convertedFormat: null,
      progress: 0,
      status: file.selectedFormat ? "ready" : "pending",
      phase: "phase.waiting",
      jobId: "",
      error: null,
    };
  }
  if (objective === "ocr") return file;
  const targets = objectiveTargets(file, objective);
  const target =
    targets.find((target) => target.format === file.selectedFormat) ??
    targets[0];
  if (!target) return file;
  const selected = updateFileSelection(file, target.format);
  return objective === "compress" && changedOperation
    ? updateQuality(selected, "compact")
    : selected;
}
