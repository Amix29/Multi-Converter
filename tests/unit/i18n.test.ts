import { readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  dictionaries, isLanguage, languageDirection, languageLabel,
  languageOptions, t, translateBackendMessage,
} from "../../src/i18n";
import { exportSummary } from "../../src/app/workspace/exportPresets";

describe("desktop dictionaries", () => {
  it("offers a language for every shipped dictionary and no other languages", () => {
    const available = readdirSync("src/i18n").filter(name => name.endsWith(".json")).map(name => name.slice(0, -5));
    expect([...languageOptions].sort()).toEqual(available.sort());
    expect(languageOptions).toEqual(["fr", "en", "es", "de", "pt", "it", "ar", "ru", "zh-CN", "ja"]);
    for (const language of languageOptions) {
      expect(isLanguage(language)).toBe(true);
      expect(languageDirection(language)).toBe(language === "ar" ? "rtl" : "ltr");
      for (const option of languageOptions) {
        expect(languageLabel(language, option)).toBe(dictionaries[language][`language.${option}`]);
      }
    }
    for (const value of ["zh", "ar-SA", "constructor", "__proto__", null, 0]) {
      expect(isLanguage(value)).toBe(false);
    }
  });

  it("uses localized units and identifies backend messages in their original language", () => {
    for (const [language, bits] of [
      ["ar", "16 بت"], ["ru", "16 бит"], ["zh-CN", "16 位"], ["ja", "16 ビット"],
    ] as const) {
      const settings = { kind: "audio", sampleRate: 0, bits: 16, channels: 0, bitrate: 0, loudness: null, metadata: false } as const;
      expect(exportSummary(settings, "wav", language)).toBe("WAV · " + bits);
      expect(translateBackendMessage(language, "Format .xyz non reconnu."))
        .toBe(t(language, "error.unrecognizedExtension", { format: "xyz" }));
      expect(t(language, "goal.title")).not.toBe(t("fr", "goal.title"));
    }
  });
});
