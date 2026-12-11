import type { FileItem } from "../types";
import { updateQuality } from "../workspace/objectives";
import { defaultVideo, rateRange, supportsVideoSize, withVideoRate } from "../workspace/videoSettings";

export function canSetVideoSizeLimit(file: FileItem, quality = file.qualityProfile): boolean {
  return file.categoryId === "video" && file.videoInfo !== undefined && file.mediaMode !== "copy"
    && quality !== "lossless" && supportsVideoSize(file.selectedFormat, file.videoSettings);
}

export function currentVideoSizeLimit(file: FileItem): number | null {
  return file.videoSettings?.rate === "size" ? file.videoSettings.value : null;
}

export function updateVideoSizeLimit(file: FileItem, size: number | null): FileItem {
  const { selectedFormat: target, videoSettings: settings } = file;
  if (!target || !canSetVideoSizeLimit(file)) return file;

  const current = currentVideoSizeLimit(file);
  if (current === size) return file;
  const base = settings ?? defaultVideo(target);
  const [min, max] = rateRange(base.codec, "size");
  if (size !== null && (!Number.isInteger(size) || size < min || size > max)) return file;

  const next = size === null ? withVideoRate(base, "quality") : withVideoRate(base, "size", size);
  const canUseSimple = size === null && (file.operation === "compress" || target !== file.sourceFormat)
    && Object.entries(defaultVideo(target)).every(([key, value]) => next[key as keyof typeof next] === value);
  // A new ceiling invalidates even a completed output with the same quality profile.
  const ready = updateQuality({ ...file, qualityProfile: undefined }, file.qualityProfile ?? "balanced", false);
  return { ...ready, qualityProfile: file.qualityProfile, videoSettings: canUseSimple ? undefined : next };
}
