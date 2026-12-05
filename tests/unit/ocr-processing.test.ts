import { describe, expect, it } from "vitest";
import { batchPercentage, processingPhase, processingStage } from "../../src/ocr/processing";

describe("OCR progress presentation", () => {
  it("combines settled files and native progress without announcing completion early", () => {
    expect(batchPercentage(2, 0, 80)).toBe(40);
    expect(batchPercentage(2, 1, 0)).toBe(50);
    expect(batchPercentage(2, 1, 100)).toBe(99);
    expect(batchPercentage(1, 0, 100)).toBe(99);
    expect(batchPercentage(2, 0, Number.NaN)).toBe(0);
    expect(batchPercentage(0, 0, 30)).toBe(0);
    expect(batchPercentage(2, 0, -10)).toBe(0);
  });
  it("keeps page preparation distinct from recognition and finalization", () => {
    for (const phase of ["starting", "preparing", "preparing-image", "extracting-runtime", "verifying-runtime", "verifying-models", "inspecting"] as const) {
      expect(processingStage(phase)).toBe(0);
    }
    expect(processingStage("native-text")).toBe(1);
    expect(processingStage("recognizing")).toBe(1);
    expect(processingStage("normalizing")).toBe(2);
    expect(processingPhase("native-text")).toBe("ocr.wait.nativeText");
    expect(processingPhase("completed")).toBe("ocr.wait.finalizing");
  });
});
