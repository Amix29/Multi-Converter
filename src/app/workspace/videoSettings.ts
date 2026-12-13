
import type { VideoCodec, VideoRate, VideoSettings } from "../../lib/api/video";

type Option = [value: string, label: string];

const codecs: Record<string, VideoCodec[]> = {
  mp4: ["h264", "hevc", "av1"],
  mov: ["h264", "hevc", "prores", "dnxhr"],
  mkv: ["h264", "hevc", "vp9", "av1", "ffv1"],
  webm: ["vp9", "av1"],
};

export const codecLabels: Record<VideoCodec, string> = {
  h264: "H.264 / AVC", hevc: "H.265 / HEVC", vp9: "VP9", av1: "AV1",
  prores: "Apple ProRes", dnxhr: "DNxHR", ffv1: "FFV1",
};

export const profiles: Record<VideoCodec, Option[]> = {
  h264: [["baseline", "Baseline · 8-bit 4:2:0"], ["main", "Main · 8-bit 4:2:0"], ["high", "High · 8-bit 4:2:0"], ["high10", "High 10 · 10-bit 4:2:0"]],
  hevc: [["main", "Main · 8-bit 4:2:0"], ["main10", "Main 10 · 10-bit 4:2:0"]],
  vp9: [["0", "Profile 0 · 8-bit 4:2:0"], ["2", "Profile 2 · 10-bit 4:2:0"]],
  av1: [["main", "Main · 8-bit 4:2:0"], ["main10", "Main · 10-bit 4:2:0"]],
  prores: [["proxy", "422 Proxy"], ["lt", "422 LT"], ["standard", "422"], ["hq", "422 HQ"], ["4444", "4444"]],
  dnxhr: [["dnxhr_lb", "LB · 8-bit 4:2:2"], ["dnxhr_sq", "SQ · 8-bit 4:2:2"], ["dnxhr_hq", "HQ · 8-bit 4:2:2"], ["dnxhr_hqx", "HQX · 10-bit 4:2:2"]],
  ffv1: [["source", "FFV1"]],
};

export function videoCodecs(target: string | null): VideoCodec[] {
  return target && Object.hasOwn(codecs, target) ? codecs[target] : [];
}

export function videoRates(codec: VideoCodec): VideoRate[] {
  if (["prores", "dnxhr", "ffv1"].includes(codec)) return ["intrinsic"];
  return codec === "h264" || codec === "vp9" ? ["quality", "bitrate", "size"] : ["quality", "bitrate"];
}

export function rateRange(codec: VideoCodec, rate: VideoRate): [number, number, number] {
  switch (rate) {
    case "size": return [1, 100000, 25];
    case "bitrate": return [100, 200000, 4000];
    case "quality": return codec === "h264" || codec === "hevc" ? [1, 51, 23] : [1, 63, 32];
    default: return [0, 0, 0];
  }
}

export function withVideoRate(settings: VideoSettings, rate: VideoRate, value = rateRange(settings.codec, rate)[2]): VideoSettings {
  return {
    ...settings, rate, value,
    ...(rate === "size" ? { level: "", audio: settings.audio === "copy" ? "encode" : settings.audio } : {}),
  };
}

export function supportsVideoSize(target: string | null, settings?: VideoSettings): boolean {
  if (!target) return false;
  const codecs = videoCodecs(target);
  const codec = settings?.codec ?? codecs[0];
  return Boolean(codec && codecs.includes(codec) && videoRates(codec).includes("size"));
}

export function retargetVideo(settings: VideoSettings, target: string): VideoSettings | undefined {
  const codecs = videoCodecs(target);
  if (!codecs.length) return undefined;
  const next = codecs.includes(settings.codec) ? settings : withCodec(settings, codecs[0]);
  return { ...next, timecode: next.timecode && (target === "mp4" || target === "mov") };
}

export function retargetVideoSize(settings: VideoSettings | undefined, target: string): VideoSettings | undefined {
  if (settings?.rate !== "size") return undefined;
  const next = retargetVideo(settings, target);
  return next && supportsVideoSize(target, next) ? withVideoRate(next, "size", settings.value) : undefined;
}

export function withCodec(settings: VideoSettings, codec: VideoCodec): VideoSettings {
  const rate = videoRates(codec)[0];
  return {
    ...settings,
    codec,
    profile: codec === "h264" ? "high" : profiles[codec][0][0],
    level: "",
    rate,
    value: rateRange(codec, rate)[2],
    ...(codec === "ffv1" ? { color: "source", height: 0, frameRate: "", audio: "copy" } : {}),
  };
}

export function defaultVideo(target: string): VideoSettings {
  const codec = videoCodecs(target)[0];
  return withCodec({
    codec, profile: "", level: "", speed: "balanced", rate: "quality", value: 23, height: 0, frameRate: "",
    color: "source", audio: "encode", audioKbps: 160, language: "", tracks: null,
    subtitles: true, metadata: true, chapters: true, timecode: false,
  }, codec);
}

export const standardPresets = [
  { id: "share", target: "mp4", codec: "h264", profile: "high", height: 1080, value: 23 },
  { id: "web", target: "webm", codec: "vp9", profile: "0", height: 1080, value: 32 },
  { id: "edit", target: "mov", codec: "prores", profile: "hq", height: 0, value: 0 },
  { id: "archive", target: "mkv", codec: "ffv1", profile: "source", height: 0, value: 0 },
  { id: "proxy", target: "mov", codec: "prores", profile: "proxy", height: 720, value: 0,
    audio: "copy", timecode: true },
  { id: "publish", target: "mp4", codec: "h264", profile: "high", height: 0, value: 19 },
  { id: "composite", target: "mov", codec: "prores", profile: "4444", height: 0, value: 0 },
] as const;

export interface SavedVideoPreset { name: string; target: string; settings: VideoSettings }
const storageKey = "multi-converter-video-presets-v1";
export const MAX_VIDEO_PRESETS = 24;

function isSavedPreset(item: unknown): item is SavedVideoPreset {
  if (typeof item !== "object" || item === null) return false;
  const { name, target, settings } = item as Partial<SavedVideoPreset>;
  return typeof name === "string" && name.trim().length > 0 && name.length <= 60 &&
    typeof target === "string" && !!settings && videoCodecs(target).includes(settings.codec) &&
    profiles[settings.codec].some(([profile]) => profile === settings.profile) &&
    settings.tracks === null && videoRates(settings.codec).includes(settings.rate) &&
    Number.isInteger(settings.value) && typeof settings.language === "string";
}

export function loadVideoPresets(): SavedVideoPreset[] {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(storageKey) ?? "[]");
    return Array.isArray(data) ? data.filter(isSavedPreset).slice(0, MAX_VIDEO_PRESETS) : [];
  } catch {
    return [];
  }
}

export function updateVideoPresets(presets: SavedVideoPreset[]): void {
  localStorage.setItem(storageKey, JSON.stringify(presets));
}

export function portableVideo(settings: VideoSettings): VideoSettings {
  return { ...settings, tracks: null };
}
