import { describe, expect, it } from "vitest";
import {
  commonQualityProfiles,
  compatibleQuality,
  qualityProfilesFor,
} from "../../src/app/screens/qualitySupport";

describe("available quality choices", () => {
  it("provides real image compression profiles independently of conversion menus", () => {
    for (const format of ["png", "webp", "tiff"]) {
      expect(qualityProfilesFor(format, format, "compress")).toEqual([
        "compact",
        "balanced",
        "high",
        "lossless",
      ]);
      expect(compatibleQuality("lossless", format, format, "compress")).toBe(
        "lossless",
      );
      expect(qualityProfilesFor(format, format, "convert")).toEqual([]);
    }
    for (const format of ["flac", "alac"]) {
      expect(qualityProfilesFor(format, format, "compress")).toEqual([
        "compact",
        "balanced",
        "high",
      ]);
    }
    expect(
      commonQualityProfiles([
        { selectedFormat: "png", sourceFormat: "png", operation: "compress" },
        { selectedFormat: "webp", sourceFormat: "webp", operation: "compress" },
      ]),
    ).toContain("lossless");
  });
  it("offers lossless only alongside the existing presets and a compatible target", () => {
    for (const format of ["m4a", "ogg", "mp4", "mkv", "mov", "avi", "webm"])
      expect(qualityProfilesFor(format, "wav")).toEqual([
        "compact",
        "balanced",
        "high",
        "lossless",
      ]);
    for (const format of [
      "jpg",
      "mp3",
      "wma",
      "opus",
      "ac3",
      "aac",
      "mp2",
      "wmv",
      "mpeg2",
      "ogv",
    ])
      expect(qualityProfilesFor(format, "png")).not.toContain("lossless");
    for (const format of ["png", "webp", "tiff", "flac", "wav", "alac", "bmp"])
      expect(qualityProfilesFor(format, "png")).toEqual([]);
    expect(qualityProfilesFor("png", "pdf")).toEqual([
      "compact",
      "balanced",
      "high",
    ]);
    expect(qualityProfilesFor("mp4", "gif")).not.toContain("lossless");
    expect(qualityProfilesFor("mts", "mp4")).not.toContain("lossless");
    expect(qualityProfilesFor("mts", "mts")).toContain("lossless");
  });
  it("drops an incompatible lossless choice on a format change", () => {
    expect(compatibleQuality("lossless", "jpg", "png")).toBe("high");
    expect(compatibleQuality("lossless", "mkv", "mp4")).toBe("lossless");
    expect(compatibleQuality("compact", "png", "png")).toBe("compact");
  });
  it("uses the common choices of a heterogeneous batch, without a singleton menu", () => {
    expect(
      commonQualityProfiles([{ selectedFormat: "png", sourceFormat: "png" }]),
    ).toEqual([]);
    expect(
      commonQualityProfiles([
        { selectedFormat: "mkv", sourceFormat: "mp4" },
        { selectedFormat: "mp3", sourceFormat: "wav" },
      ]),
    ).not.toContain("lossless");
    expect(
      commonQualityProfiles([
        { selectedFormat: "mkv", sourceFormat: "mp4" },
        { selectedFormat: "m4a", sourceFormat: "wav" },
      ]),
    ).toContain("lossless");
  });
});
