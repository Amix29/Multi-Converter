import { describe, expect, it } from "vitest";
import { t } from "../../src/i18n";
import {
  matchesPendingVersion,
  updateCheckErrorMessage,
} from "../../src/lib/updateService";

describe("installed update state", () => {
  it("only resumes the exact previously accepted version", () => {
    expect(matchesPendingVersion(" v1.0.7 ", "1.0.7")).toBe(true);
    expect(matchesPendingVersion("1.0.7", "1.0.8")).toBe(false);
    expect(matchesPendingVersion("1.0.7-rc.1", "1.0.7")).toBe(false);
    expect(matchesPendingVersion("", "")).toBe(false);
  });

  it("never reports success for either browser or native timeouts", () => {
    for (const language of ["fr", "en", "es", "de", "it", "pt"] as const) {
      for (const error of [
        new Error("update-check-timeout"),
        "operation timed out",
        "request timeout",
      ]) {
        expect(updateCheckErrorMessage(language, error)).toBe(
          t(language, "update.checkTimedOut"),
        );
        expect(updateCheckErrorMessage(language, error)).not.toBe(
          t(language, "update.none"),
        );
      }
    }
  });
});
