import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { makePreviewFile } from "../../src/lib/api/previewFixtures";
import type { FileItem } from "../../src/app/types";
let model: typeof import("../../src/app/workspace/objectives");
let recovery: typeof import("../../src/app/conversion/recoveryModel");
let sizeLimit: typeof import("../../src/app/conversion/videoSizeLimit");
beforeAll(async () => {
  vi.stubGlobal("window", {});
  model = await import("../../src/app/workspace/objectives");
  recovery = await import("../../src/app/conversion/recoveryModel");
  sizeLimit = await import("../../src/app/conversion/videoSizeLimit");
});
afterAll(() => vi.unstubAllGlobals());
function file(extension = ".png"): FileItem {
  return {
    ...makePreviewFile("sample" + extension, extension, 100),
    id: "1",
    jobId: "",
    selectedFormat: "jpg",
    progress: 100,
    phase: "phase.done",
    status: "done",
    result: { outputPath: "output.jpg" },
    convertedFormat: "jpg",
    error: null,
    qualityProfile: "balanced",
  };
}
describe("production objective routing", () => {
  it("keeps the approved objective order", () =>
    expect(model.objectives).toEqual(["convert", "compress", "ocr"]));
  it("restricts OCR to the native supported image formats and PDFs", () => {
    for (const ext of [".PDF", ".png", ".jpeg", ".tiff", ".webp", ".bmp"])
      expect(model.canReadText({ sourceFormat: null, extension: ext })).toBe(
        true,
      );
    for (const ext of [".svg", ".gif", ".mp4", ".docx"])
      expect(model.canReadText({ sourceFormat: null, extension: ext })).toBe(
        false,
      );
  });
  it("compresses only the original format, including lossless image optimization", () => {
    expect(model.objectiveTargets(file(".md"), "compress")).toEqual([]);
    const targets = model.objectiveTargets(file(), "compress");
    expect(targets.map((t) => t.format)).toEqual(["png"]);
    expect(model.objectiveTargets(file(".bmp"), "compress")).toEqual([]);
    expect(
      model.objectiveTargets(file(), "convert").some((t) => t.format === "png"),
    ).toBe(false);
  });
  it("never offers an unavailable engine as a format", () => {
    const source = file();
    source.targets = source.targets.map((t) => ({
      ...t,
      engineAvailable: false,
    }));
    expect(model.objectiveTargets(source, "convert")).toEqual([]);
  });
  it("switches operations without reusing an output from conversion", () => {
    const source = file();
    const compressed = model.prepareForObjective(source, "compress");
    expect(compressed).toMatchObject({
      operation: "compress",
      selectedFormat: "png",
      result: null,
      qualityProfile: "compact",
    });
    const converted = model.prepareForObjective(compressed, "convert");
    expect(converted.operation).toBe("convert");
    expect(converted.selectedFormat).not.toBe("png");
    expect(converted.path).toBe(source.path);
    expect(source.result?.outputPath).toBe("output.jpg");
  });
  it("invalidates cached output when quality changes without touching the source", () => {
    const original = file(),
      changed = model.updateQuality(original, "high");
    expect(changed).toMatchObject({
      qualityProfile: "high",
      status: "ready",
      result: null,
      convertedFormat: null,
      progress: 0,
    });
    expect(changed.path).toBe(original.path);
    expect(original.result?.outputPath).toBe("output.jpg");
    expect(model.updateQuality(changed, "high")).toBe(changed);
  });
  it("computes a whole-MB floor for the selected streams and the most demanding batch member", () => {
    const short = { ...file(".mp4"), selectedFormat: "webm" };
    const info = short.videoInfo!;
    const extra = { ...info.tracks[0], index: 2, language: "eng" };
    const long = { ...short, videoInfo: { ...info, durationSeconds: 120, tracks: [...info.tracks, extra] } };
    const settings = sizeLimit.updateVideoSizeLimit(short, 10).videoSettings!;
    expect(sizeLimit.minimumVideoMB(short)).toBe(1);
    expect(sizeLimit.minimumVideoMB(long)).toBe(7);
    expect(sizeLimit.minimumVideoMB(long, { ...settings, language: "FRA" })).toBe(5);
    expect(sizeLimit.minimumVideoMB(long, { ...settings, tracks: [2] })).toBe(5);
    expect(sizeLimit.minimumVideoMB(long, { ...settings, audio: "none" })).toBe(2);
    expect(sizeLimit.minimumVideoMB(long, { ...settings, audioKbps: 96 })).toBe(5);
    expect(sizeLimit.videoRateRange([long, short], settings)[0]).toBe(7);
    expect(sizeLimit.updateVideoSizeLimit(long, 6)).toBe(long);
    expect(sizeLimit.updateVideoSizeLimit(long, 7).videoSettings?.value).toBe(7);
    const silent = { ...info, tracks: [], durationSeconds: 73.6 };
    expect(sizeLimit.minimumVideoMB({ ...short, videoInfo: silent })).toBe(1);
    expect(sizeLimit.minimumVideoMB({ ...short, videoInfo: { ...silent, durationSeconds: 73.61 } })).toBe(2);
  });
  it("invalidates a completed video when its ceiling changes and restores its quality when cleared", () => {
    const source: FileItem = { ...file(".mp4"), selectedFormat: "webm", convertedFormat: "webm", qualityProfile: "high" };
    const capped = sizeLimit.updateVideoSizeLimit(source, 8);
    expect(capped).toMatchObject({ status: "ready", result: null, convertedFormat: null, qualityProfile: "high",
      videoSettings: { codec: "vp9", rate: "size", value: 8 } });
    expect(sizeLimit.updateVideoSizeLimit(capped, 0)).toBe(capped);
    expect(sizeLimit.updateVideoSizeLimit(capped, null)).toMatchObject({ qualityProfile: "high", videoSettings: undefined });
    const restored = recovery.restoredFiles([source], recovery.recoveryPlan([capped], "balanced"))[0];
    expect(restored).toMatchObject({ qualityProfile: "high", videoSettings: { codec: "vp9", rate: "size", value: 8 } });
    expect(model.updateQuality({ ...capped, selectedFormat: "mkv" }, "lossless").videoSettings).toBeUndefined();
    expect(sizeLimit.updateVideoSizeLimit({ ...source, mediaMode: "copy" }, 8).videoSettings).toBeUndefined();
  });
  it("updates compatible batch items without rewriting unrelated presets or copied streams", () => {
    const regular = { ...file(), operation: "convert" as const };
    const copy = { ...file(".mp4"), selectedFormat: "mov", mediaMode: "copy" as const };
    const searchable = { ...file(".pdf"), selectedFormat: "pdf",
      exportSettings: { kind: "pdf" as const, searchable: true as const } };
    const [image, video, pdf] = model.applyBatchSettings([regular, copy, searchable], "convert", "", "high");
    expect(image).toMatchObject({ qualityProfile: "high", result: null });
    expect(video).toBe(copy);
    expect(pdf).toBe(searchable);
    expect(model.applyBatchSettings([regular], "convert", "webm", "high")[0]).toBe(regular);
  });
  it("applies a large format change once per file with stable identities", () => {
    const list = Array.from({ length: 2000 }, (_, id) => ({ ...file(), id: String(id) }));
    const applied = model.applyBatchSettings(list, "convert", "webp", "high");
    expect(applied).toHaveLength(list.length);
    expect(applied.every((item, index) => item.id === list[index].id && item.selectedFormat === "webp"
      && item.result === null && list[index].selectedFormat === "jpg")).toBe(true);
  });
  it("invalidates the previous output even for a preset with the same format and quality", () => {
    const source = file();
    const settings = { kind: "image" as const, color: "preserve" as const, maxWidth: 1024,
      maxHeight: 0, depth: 8, quality: 90, keepExif: false };
    const next = model.applyExportPreset(source, "jpg", settings);
    expect(next).toMatchObject({ selectedFormat: "jpg", exportSettings: settings, result: null,
      convertedFormat: null, status: "ready", jobId: "" });
    const png = model.applyExportPreset(source, "png", settings);
    expect(png.selectedFormat).toBe("png");
    const reset = model.applyExportPreset(png, "png");
    expect(reset.selectedFormat).not.toBe("png");
    expect(reset.exportSettings).toBeUndefined();
    expect(model.applyExportPreset(source, "webm", settings)).toBe(source);
  });
  it("round-trips distinct qualities per file across recovery", () => {
    const first = file(),
      second = {
        ...file(),
        id: "2",
        path: "other.png",
        qualityProfile: "compact" as const,
      };
    const plan = recovery.recoveryPlan([first, second], "high");
    const restored = recovery.restoredFiles([first, second], plan);
    expect(restored.map((f) => f.qualityProfile)).toEqual([
      "balanced",
      "compact",
    ]);
    expect(restored.every((f) => f.result === null)).toBe(true);
  });
  it("keeps a selected compression profile through home navigation and recovery", () => {
    const selected = model.updateQuality(
      model.prepareForObjective(file(), "compress"),
      "lossless",
    );
    const revisited = model.prepareForObjective(selected, "compress");
    expect(revisited.qualityProfile).toBe("lossless");
    const plan = recovery.recoveryPlan([revisited], "balanced");
    expect(recovery.restoredFiles([file()], plan)[0]).toMatchObject({
      operation: "compress",
      selectedFormat: "png",
      qualityProfile: "lossless",
    });
  });
  it("restores legacy batch quality when no per-file quality was saved", () => {
    const first = file(),
      plan = recovery.recoveryPlan([first], "high");
    delete plan.files[0].qualityProfile;
    expect(recovery.restoredFiles([first], plan)[0].qualityProfile).toBe(
      "high",
    );
  });
});
