import type {
  FileDescription,
  QualityProfile,
  RecoveryPlan,
} from "../../lib/api";
import type { FileItem } from "../types";
import { supportsStreamCopy } from "./mediaOptions";
import { availableTargetsForFile } from "./model";
import { compatibleQuality } from "../screens/qualitySupport";

export function recoveryPlan(
  files: FileItem[],
  qualityProfile: QualityProfile,
): RecoveryPlan {
  return {
    schemaVersion: 1,
    qualityProfile,
    files: files
      .filter((file) => file.selectedFormat)
      .map((file) => ({
        qualityProfile: file.qualityProfile ?? qualityProfile,
        path: file.path,
        targetFormat: file.selectedFormat as string,
        mediaMode: file.mediaMode ?? "convert",
        importOrigin: file.importOrigin ?? null,
        operation: file.operation ?? "convert",
        icoSettings: file.selectedFormat === "ico" ? file.icoSettings : undefined,
        videoSettings: file.videoSettings,
        exportSettings: file.exportSettings,
      })),
  };
}

export function restoredFiles(
  descriptions: FileDescription[],
  plan: RecoveryPlan,
): FileItem[] {
  const selections = new Map(plan.files.map((file) => [file.path, file]));
  return descriptions.map((description) => {
    const saved = selections.get(description.path);
    const selectedFormat =
      availableTargetsForFile({ ...description, exportSettings: saved?.exportSettings }).find(
        (target) =>
          target.format === saved?.targetFormat &&
          target.engineAvailable &&
          target.availability === "available",
      )?.format ?? null;
    const hasAvailableTargets = description.targets.some(
      (target) => target.engineAvailable && target.availability === "available",
    );
    const file: FileItem = {
      ...description,
      importOrigin: saved?.importOrigin ?? description.importOrigin,
      operation: saved?.operation ?? "convert",
      icoSettings: selectedFormat === "ico" ? saved?.icoSettings : undefined,
      videoSettings: selectedFormat && description.videoInfo ? saved?.videoSettings ?? undefined : undefined,
      exportSettings: selectedFormat ? saved?.exportSettings : undefined,
      qualityProfile: compatibleQuality(
        saved?.qualityProfile ?? plan.qualityProfile,
        selectedFormat,
        description.sourceFormat,
        saved?.operation,
        description.losslessMediaTargets,
      ),
      id: crypto.randomUUID(),
      jobId: "",
      selectedFormat,
      mediaMode: "convert",
      progress: 0,
      phase: "phase.waiting",
      status: selectedFormat
        ? "ready"
        : hasAvailableTargets
          ? "pending"
          : "unsupported",
      result: null,
      convertedFormat: null,
      error: null,
    };
    if (saved?.mediaMode === "copy" && supportsStreamCopy(file))
      file.mediaMode = "copy";
    return file;
  });
}
