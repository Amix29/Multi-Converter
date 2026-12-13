import type { VideoSettings } from "../../lib/api/video";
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

// Mirror the native two-pass budget in media/advanced/encoding.rs.
// Size mode re-encodes copied audio. Count only the selected audio streams.
export function minimumVideoMB(file: Pick<FileItem, "videoInfo" | "videoSettings" | "selectedFormat">, settings = file.videoSettings): number {
  const info = file.videoInfo;
  const seconds = info?.durationSeconds;
  if (!info || !seconds || seconds <= 0 || !Number.isFinite(seconds)) return 1;
  const plan = settings ?? defaultVideo(file.selectedFormat ?? "mp4");
  const count = plan.audio === "none" ? 0 : info.tracks.filter((track) =>
    track.kind === "audio" && (plan.tracks
      ? plan.tracks.includes(track.index)
      : !plan.language || track.language.toLowerCase() === plan.language.toLowerCase())).length;
  return Math.max(1, Math.ceil(seconds * (100 + count * plan.audioKbps) / 7360));
}

export function videoRateRange(files: FileItem[], settings: VideoSettings): [number, number, number] {
  const range = rateRange(settings.codec, settings.rate);
  if (settings.rate === "size") {
    range[0] = files.reduce((min, file) => Math.max(min, minimumVideoMB(file, settings)), range[0]);
  }
  return range;
}

export function updateVideoSizeLimit(file: FileItem, size: number | null): FileItem {
  const { selectedFormat: target, videoSettings: settings } = file;
  if (!target || !canSetVideoSizeLimit(file)) return file;

  const current = currentVideoSizeLimit(file);
  if (current === size) return file;
  const base = settings ?? defaultVideo(target);
  const [, max] = rateRange(base.codec, "size");
  const min = minimumVideoMB(file, base);
  if (size !== null && (!Number.isInteger(size) || size < min || size > max)) return file;

  const next = size === null ? withVideoRate(base, "quality") : withVideoRate(base, "size", size);
  const canUseSimple = size === null && (file.operation === "compress" || target !== file.sourceFormat)
    && Object.entries(defaultVideo(target)).every(([key, value]) => next[key as keyof typeof next] === value);
  // A new ceiling invalidates even a completed output with the same quality profile.
  const ready = updateQuality({ ...file, qualityProfile: undefined }, file.qualityProfile ?? "balanced", false);
  return { ...ready, qualityProfile: file.qualityProfile, videoSettings: canUseSimple ? undefined : next };
}
