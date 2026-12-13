
export type VideoCodec = "h264" | "hevc" | "vp9" | "av1" | "prores" | "dnxhr" | "ffv1";
export type VideoRate = "quality" | "bitrate" | "size" | "intrinsic";

export interface VideoSettings {
  codec: VideoCodec;
  profile: string;
  level: string;
  speed: "fast" | "balanced" | "slow";
  rate: VideoRate;
  value: number;
  height: number;
  frameRate: string;
  color: "source" | "toneMap";
  audio: "encode" | "copy" | "none";
  audioKbps: number;
  language: string;
  tracks: number[] | null;
  subtitles: boolean;
  metadata: boolean;
  chapters: boolean;
  timecode: boolean;
}

export interface VideoTrack {
  index: number;
  kind: string;
  codec: string;
  language: string;
  title: string;
  channels: number | null;
  cover: boolean;
}

export interface VideoInfo {
  width: number;
  height: number;
  hdr: boolean;
  vp9HighDepth?: boolean;
  durationSeconds?: number | null;
  pixelFormat: string;
  tracks: VideoTrack[];
}
