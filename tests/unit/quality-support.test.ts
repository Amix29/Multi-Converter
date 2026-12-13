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
      expect(qualityProfilesFor(format, "mkv", "convert", [format])).toEqual([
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
    expect(qualityProfilesFor("mts", "mts", "compress", ["mts"])).toContain("lossless");
  });
  it("uses the detected tracks even for two files with the same extension", () => {
    expect(qualityProfilesFor("webm", "mp4", "convert", ["mkv"])).toEqual([
      "compact", "balanced", "high",
    ]);
    expect(qualityProfilesFor("webm", "mp4", "convert", ["mkv", "webm"])).toContain("lossless");
    expect(commonQualityProfiles([
      { selectedFormat: "webm", sourceFormat: "mp4", losslessMediaTargets: ["webm"] },
      { selectedFormat: "webm", sourceFormat: "mp4", losslessMediaTargets: ["mkv"] },
    ])).not.toContain("lossless");
  });
  it("drops an incompatible lossless choice on a format change", () => {
    expect(compatibleQuality("lossless", "jpg", "png")).toBe("high");
    expect(compatibleQuality("lossless", "mkv", "mp4", "convert", ["mkv"])).toBe("lossless");
    expect(compatibleQuality("lossless", "webm", "mp4")).toBe("high");
    expect(compatibleQuality("compact", "png", "png")).toBe("compact");
  });
  it("uses the common choices of a heterogeneous batch, without a singleton menu", () => {
    expect(
      commonQualityProfiles([{ selectedFormat: "png", sourceFormat: "png" }]),
    ).toEqual([]);
    expect(
      commonQualityProfiles([
        { selectedFormat: "mkv", sourceFormat: "mp4", losslessMediaTargets: ["mkv"] },
        { selectedFormat: "mp3", sourceFormat: "wav" },
      ]),
    ).not.toContain("lossless");
    expect(
      commonQualityProfiles([
        { selectedFormat: "mkv", sourceFormat: "mp4", losslessMediaTargets: ["mkv"] },
        { selectedFormat: "m4a", sourceFormat: "wav", losslessMediaTargets: ["m4a"] },
      ]),
    ).toContain("lossless");
  });
});
