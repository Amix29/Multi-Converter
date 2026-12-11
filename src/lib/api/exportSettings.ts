export type ExportSettings =
  | { kind: "audio"; sampleRate: number; bits: number; channels: number; bitrate: number; loudness: number | null; metadata: boolean }
  | { kind: "image"; maxWidth: number; maxHeight: number; depth: number; quality: number; color: "preserve" | "srgb"; keepExif: boolean; stripLocation?: boolean }
  | { kind: "pdf"; searchable: true; minConfidence?: number };
