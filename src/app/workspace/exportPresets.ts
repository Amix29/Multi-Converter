import type { ExportSettings } from "../../lib/api/exportSettings";
import type { LanguageCode, TranslationKey } from "../../i18n";
import { t } from "../../i18n";
import { availableTargetsForFile } from "../conversion/model";
import type { FileItem } from "../types";
import type { Objective } from "./objectives";

type SettingsKind = ExportSettings["kind"];
export interface ExportPreset { name: string; target: string; settings: ExportSettings }

const storage = "multi-converter-export-presets-v1";
const audioTargets = ["wav", "flac", "m4a", "mp3"];
const imageTargets = ["jpg", "webp", "png", "tiff"];
export const MAX_PRESETS = 24;

export function presetTargets(file: FileItem, goal: Objective, kind: SettingsKind) {
  if (goal === "ocr") return [];
  if (kind === "pdf") {
    return file.sourceFormat === "pdf" && goal === "convert"
      ? availableTargetsForFile({ ...file, exportSettings: { kind: "pdf", searchable: true } })
          .filter((target) => target.format === "pdf")
      : [];
  }
  if (kind === "image" ? file.categoryId !== "images" : !["audio", "video"].includes(file.categoryId)) return [];
  return availableTargetsForFile({ ...file, exportSettings: defaultExport(kind, file.sourceFormat ?? "") }).filter((target) =>
    (kind === "audio" ? audioTargets : imageTargets).includes(target.format)
    && (goal !== "compress" || target.format === file.sourceFormat));
}

export function defaultExport(kind: SettingsKind, target: string): ExportSettings {
  if (kind === "pdf") return { kind, searchable: true };
  if (kind === "audio") {
    const pcm = target === "wav" || target === "flac";
    return { kind, sampleRate: 0, bits: pcm ? 24 : 0, channels: 0,
      bitrate: pcm ? 0 : 192, loudness: null, metadata: true };
  }
  return { kind, maxWidth: 0, maxHeight: 0, depth: target === "jpg" || target === "webp" ? 8 : 0,
    quality: target === "webp" ? 82 : 88, color: "preserve", keepExif: false };
}

export const builtInPresets: { key: TranslationKey; target: string; settings: ExportSettings }[] = [
  { key: "preset.editAudio", target: "wav", settings: { ...defaultExport("audio", "wav"), sampleRate: 48000 } as ExportSettings },
  { key: "preset.archiveAudio", target: "flac", settings: defaultExport("audio", "flac") },
  { key: "preset.voice", target: "mp3", settings: { ...defaultExport("audio", "mp3"), sampleRate: 48000, channels: 1, bitrate: 128 } as ExportSettings },
  { key: "preset.broadcast", target: "wav", settings: { ...defaultExport("audio", "wav"), sampleRate: 48000, loudness: -23 } as ExportSettings },
  { key: "preset.webImage", target: "webp", settings: { ...defaultExport("image", "webp"), maxWidth: 1920, maxHeight: 1920, color: "srgb" } as ExportSettings },
  { key: "preset.webJpeg", target: "jpg", settings: { ...defaultExport("image", "jpg"), maxWidth: 1920, maxHeight: 1920, color: "srgb" } as ExportSettings },
  { key: "preset.transparent", target: "png", settings: defaultExport("image", "png") },
  { key: "preset.retouch", target: "tiff", settings: defaultExport("image", "tiff") },
  { key: "preset.searchable", target: "pdf", settings: defaultExport("pdf", "pdf") },
];

export function exportSummary(settings: ExportSettings, target: string, language: LanguageCode) {
  if (settings.kind === "pdf") return [t(language, "preset.searchable"), settings.minConfidence
    ? `${settings.minConfidence} %` : null].filter(Boolean).join(" · ");
  if (settings.kind === "audio") {
    return [target.toUpperCase(), settings.sampleRate ? `${settings.sampleRate / 1000} kHz` : null,
      settings.bits === 32 ? t(language, "preset.float32") : settings.bits
        ? t(language, "preset.bits", { value: settings.bits }) : `${settings.bitrate} ${t(language, "video.kbps")}`,
      settings.channels === 1 ? t(language, "preset.mono") : settings.channels === 2 ? t(language, "preset.stereo") : null,
      settings.loudness === null ? null : `${settings.loudness} LUFS`].filter(Boolean).join(" · ");
  }
  return [target.toUpperCase(), settings.maxWidth || settings.maxHeight ? `${settings.maxWidth || "—"} × ${settings.maxHeight || "—"} px` : null,
    settings.depth ? t(language, "preset.bits", { value: settings.depth }) : null,
    settings.color === "srgb" ? "sRGB" : null].filter(Boolean).join(" · ");
}

function isPreset(raw: unknown): raw is ExportPreset {
  if (!raw || typeof raw !== "object") return false;
  const { name, target, settings } = raw as Partial<ExportPreset>;
  if (typeof name !== "string" || !name.trim() || name.length > 60 || typeof target !== "string" || !settings) return false;
  if (settings.kind === "pdf") return target === "pdf" && settings.searchable === true
    && (settings.minConfidence === undefined || Number.isInteger(settings.minConfidence));
  if (settings.kind === "audio") return audioTargets.includes(target)
    && [settings.bits, settings.sampleRate, settings.channels, settings.bitrate].every(Number.isInteger)
    && (settings.loudness === null || Number.isInteger(settings.loudness)) && typeof settings.metadata === "boolean";
  return settings.kind === "image" && imageTargets.includes(target)
    && [settings.maxWidth, settings.maxHeight, settings.depth, settings.quality].every(Number.isInteger)
    && ["preserve", "srgb"].includes(settings.color) && typeof settings.keepExif === "boolean";
}

export function loadExportPresets(): ExportPreset[] {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(storage) ?? "[]");
    const seen = new Set<string>();
    return Array.isArray(data) ? data.filter(isPreset).filter((preset) => {
      const key = `${preset.settings.kind}:${preset.name}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }).slice(0, MAX_PRESETS) : [];
  } catch { return []; }
}

export function writeExportPresets(presets: ExportPreset[]) {
  localStorage.setItem(storage, JSON.stringify(presets));
}
