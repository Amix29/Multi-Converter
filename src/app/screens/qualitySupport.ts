import type {
  QualityProfile,
  ConversionOperation,
} from "../../lib/api/contracts";

const compressionImages = new Set(["png", "webp", "tiff"]);
export const isLosslessAudio = (format: string | null) =>
  ["flac", "alac"].includes(format ?? "");

export const standardQualityProfiles: QualityProfile[] = [
  "compact",
  "balanced",
  "high",
];
const losslessTargets = new Set([
  "m4a",
  "ogg",
  "mp4",
  "mkv",
  "mov",
  "avi",
  "webm",
  "mts",
]);

export function supportsQualityProfile(
  format: string | null,
  source: string | null,
  operation: ConversionOperation = "convert",
) {
  if (
    operation === "compress" &&
    (compressionImages.has(format ?? "") || isLosslessAudio(format))
  )
    return true;
  if (source === "pdf" && (format === "png" || format === "jpg")) return true;
  return [
    "jpg",
    "mp3",
    "m4a",
    "ogg",
    "wma",
    "opus",
    "ac3",
    "aac",
    "mp2",
    "mp4",
    "mkv",
    "webm",
    "mov",
    "avi",
    "wmv",
    "mts",
    "mpeg2",
    "ogv",
    "flv",
  ].includes(format ?? "");
}

export function qualityProfilesFor(
  format: string | null,
  source: string | null,
  operation: ConversionOperation = "convert",
): QualityProfile[] {
  if (!supportsQualityProfile(format, source, operation)) return [];
  return ((operation === "compress" && compressionImages.has(format ?? "")) ||
    losslessTargets.has(format ?? "")) &&
    source !== "gif" &&
    (format !== "mts" || source === "mts")
    ? [...standardQualityProfiles, "lossless"]
    : [...standardQualityProfiles];
}

export function compatibleQuality(
  quality: QualityProfile,
  format: string | null,
  source: string | null,
  operation: ConversionOperation = "convert",
): QualityProfile {
  return quality === "lossless" &&
    !qualityProfilesFor(format, source, operation).includes(quality)
    ? "high"
    : quality;
}

export function commonQualityProfiles(
  files: {
    selectedFormat: string | null;
    sourceFormat: string | null;
    operation?: ConversionOperation;
  }[],
): QualityProfile[] {
  const choices = files
    .map((file) =>
      qualityProfilesFor(
        file.selectedFormat,
        file.sourceFormat,
        file.operation,
      ),
    )
    .filter((profiles) => profiles.length);
  return choices.length
    ? choices[0].filter((profile) =>
        choices.every((profiles) => profiles.includes(profile)),
      )
    : [];
}
