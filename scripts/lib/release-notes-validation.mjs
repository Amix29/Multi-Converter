import { releaseNames } from "./release-names.mjs";

export const disallowedReleaseNoteLanguages = Object.freeze(["fr", "es", "de", "pt", "it", "ar", "ru", "zh", "ja"]);
export const requiredReleaseNoteSections = Object.freeze(["Highlights", "Download And Installation", "Validation"]);

export function expectedMacosDmgName(version) {
  return releaseNames(version).macos;
}

export function expectedLinuxAppImageName(version) {
  return releaseNames(version).linux;
}

export function releaseNotesBlock(body, language) {
  const pattern = new RegExp(`<!--\\s*mc-release-notes:${language}\\s*-->([\\s\\S]*?)<!--\\s*/mc-release-notes\\s*-->`, "i");
  return String(body ?? "").match(pattern)?.[1]?.trim() ?? null;
}

export function visibleTextOutsideEnglishMarker(body) {
  const rawBody = String(body ?? "");
  const markerPattern = /<!--\s*mc-release-notes:en\s*-->[\s\S]*?<!--\s*\/mc-release-notes\s*-->/i;
  const outside = rawBody
    .replace(markerPattern, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .trim();
  return outside;
}

/** The first paragraph under the title must be one sentence such as "Multi-Converter v1.0.7 adds…". */
export function hasOpeningSummary(body, version) {
  const [title, summary = ""] = String(body ?? "").trim().split(/\r?\n\s*\r?\n/);
  const prefix = `Multi-Converter v${version} `;
  if (title.includes("\n") || summary.includes("\n") || !summary.startsWith(prefix)) return false;
  const sentence = summary.slice(prefix.length);
  return /^[^\s].{15,}[.!](?:\s*\p{Extended_Pictographic}\uFE0F?)*$/u.test(sentence)
    && !/[.!?]\s+\p{Lu}/u.test(sentence);
}

export function effectiveReleaseNotesBody(body) {
  const rawBody = String(body ?? "").trim();
  return releaseNotesBlock(rawBody, "en") ?? rawBody;
}

export function claimsFullMacosConversionCoverage(body) {
  const normalized = String(body ?? "").replace(/\s+/g, " ");
  return [
    /all\s+macOS\s+conversions\s+(?:pass|passed|work|were\s+tested)/i,
    /all\s+conversions\s+(?:pass|passed|work|were\s+tested)\s+on\s+macOS/i,
    /every\s+macOS\s+conversion\s+(?:pass|passed|works|was\s+tested)/i,
  ].some((pattern) => pattern.test(normalized));
}

export function claimsFullLinuxConversionCoverage(body) {
  const normalized = String(body ?? "").replace(/\s+/g, " ");
  return [
    /all\s+Linux\s+conversions\s+(?:pass|passed|work|were\s+tested)/i,
    /all\s+conversions\s+(?:pass|passed|work|were\s+tested)\s+on\s+Linux/i,
    /every\s+Linux\s+conversion\s+(?:pass|passed|works|was\s+tested)/i,
  ].some((pattern) => pattern.test(normalized));
}

export function containsDraftOrBlockedReleaseNoteWarning(body) {
  const normalized = String(body ?? "").replace(/\s+/g, " ");
  return [
    /\bdraft\s+only\b/i,
    /\bdo\s+not\s+publish\b/i,
    /\bmust\s+not\s+be\s+published\b/i,
    /\bnot\s+ready\s+to\s+publish\b/i,
  ].some((pattern) => pattern.test(normalized));
}

export function validateReleaseNotes({ body, version, includeMacos = false, includeLinux = false, minLength = 1 } = {}) {
  const errors = [];
  const rawBody = String(body ?? "");
  const trimmedBody = rawBody.trim();
  const notesBody = effectiveReleaseNotesBody(trimmedBody);
  const title = `# Multi-Converter v${version}`;
  if (!/^\d+\.\d+\.\d+$/.test(String(version ?? ""))) {
    errors.push(`Invalid version "${version}". Expected X.Y.Z.`);
    return { ok: false, errors, notesBody };
  }
  const { legacy, macos: macosDmgName, linux: linuxAppImageName } = releaseNames(version);
  if (!legacy && /Multi-Converter_\d+\.\d+\.\d+_(?:x64-setup\.exe|(?:macos-)?(?:universal|aarch64)\.dmg|(?:linux-x64|x86_64)\.AppImage)\b(?!\.(?:sig|sha256)\b)/i.test(notesBody)) {
    errors.push("Name only the unversioned public installers in release notes.");
  }
  if (!trimmedBody) {
    errors.push("Missing GitHub release notes. Create or edit the release notes directly on GitHub in English, then rerun this workflow.");
    return { ok: false, errors, notesBody: "" };
  }
  if (Number.isNaN(Number(minLength)) || Number(minLength) < 1) {
    errors.push(`Invalid release notes minimum length "${minLength}".`);
  } else if (notesBody.length < Number(minLength)) {
    errors.push("Release notes are missing or unexpectedly short.");
  }

  const englishMarkerCount = [...trimmedBody.matchAll(/<!--\s*mc-release-notes:en\s*-->/gi)].length;
  if (englishMarkerCount > 1) {
    errors.push("Release notes must contain at most one English marker block.");
  } else if (englishMarkerCount === 1 && !releaseNotesBlock(trimmedBody, "en")) {
    errors.push("English release notes marker block is not closed correctly.");
  } else if (englishMarkerCount === 1 && visibleTextOutsideEnglishMarker(trimmedBody)) {
    errors.push("Release notes with an English marker block must not contain visible text outside that block.");
  }

  for (const language of disallowedReleaseNoteLanguages) {
    const languageMarker = new RegExp(`mc-release-notes:${language}\\b`, "i");
    if (languageMarker.test(trimmedBody)) {
      errors.push(`Release notes must be published in English only; found disallowed ${language} block.`);
    }
  }

  if (!notesBody.startsWith(title)) {
    errors.push(`GitHub release notes must start with '${title}'.`);
  }
  if (!legacy && !hasOpeningSummary(notesBody, version)) {
    errors.push(`GitHub release notes must open with a one-sentence summary that starts with 'Multi-Converter v${version}'.`);
  }
  for (const section of requiredReleaseNoteSections) {
    if (!notesBody.includes(`## ${section}`)) {
      errors.push(`GitHub release notes are missing required section '## ${section}'.`);
    }
  }
  if (containsDraftOrBlockedReleaseNoteWarning(notesBody)) {
    errors.push("Release notes still contain draft-only or do-not-publish wording.");
  }

  if (!includeMacos && (notesBody.includes(macosDmgName) || /_(?:macos-)?(?:universal|aarch64)\.dmg/i.test(notesBody))) {
    errors.push("Release notes mention a macOS DMG, but this workflow run was not started with include_macos=true.");
  }

  if (!includeLinux && (notesBody.includes(linuxAppImageName) || /_(?:linux-x64|x86_64)\.AppImage/i.test(notesBody))) {
    errors.push("Release notes mention a Linux AppImage, but this workflow run was not started with include_linux=true.");
  }

  if (includeMacos && !notesBody.includes(macosDmgName)) {
    errors.push(`macOS release notes must name ${macosDmgName}.`);
  }
  const saysNotAppleSigned = /not\s+Apple-signed/i.test(notesBody);
  const saysNotNotarized = /not\s+notarized/i.test(notesBody);
  if (includeMacos && (!/Apple-signed/i.test(notesBody) || !/notarized/i.test(notesBody))) {
    errors.push("Release notes must state whether the macOS build is Apple-signed and whether it is notarized.");
  }
  if (includeMacos && (saysNotAppleSigned || saysNotNotarized) && (
    !notesBody.includes("System Settings") ||
    !notesBody.includes("Open Anyway") ||
    !notesBody.includes("Privacy & Security") ||
    !/confirm\s+`?Open`?/i.test(notesBody)
  )) {
    errors.push("Release notes must include the macOS System Settings > Privacy & Security > Open Anyway path and confirm Open instruction.");
  }
  if (includeMacos && !/macOS\s+automatic\s+updates\s+are\s+enabled/i.test(notesBody)) {
    errors.push("Release notes must state that macOS automatic updates are enabled.");
  }
  const macosDmgVerificationPassed =
    /macOS\s+DMG\s+verification\s+(?:passed|succeeded|completed)/i.test(notesBody) ||
    /verified\s+on\s+macOS/i.test(notesBody);
  const macosDmgVerificationFailed =
    /(?:not|never)\s+verified\s+on\s+macOS/i.test(notesBody) ||
    /macOS\s+DMG\s+verification\s+(?:failed|did\s+not\s+pass|not\s+completed|pending|still\s+pending|not\s+yet\s+verified)/i.test(notesBody);
  if (includeMacos && (!macosDmgVerificationPassed || macosDmgVerificationFailed)) {
    errors.push("Release notes must mention that the macOS DMG was verified on macOS.");
  }
  // Historical published-release notes stay valid; new releases are Apple Silicon only.
  const requiresIntel = legacy;
  const namesRequiredArchitectures = /Apple\s+Silicon/i.test(notesBody)
    && (!requiresIntel || /Intel/i.test(notesBody));
  if (includeMacos && !namesRequiredArchitectures) {
    errors.push(`Release notes must mention that the macOS DMG was verified for Apple Silicon${requiresIntel ? " and Intel" : ""}.`);
  }
  if (includeMacos && claimsFullMacosConversionCoverage(notesBody) && !/macOS\s+Conversion\s+Matrix/i.test(notesBody)) {
    errors.push("Release notes must mention the macOS Conversion Matrix before claiming full macOS conversion coverage.");
  }
  if (includeMacos && claimsFullMacosConversionCoverage(notesBody) && !namesRequiredArchitectures) {
    errors.push("Release notes must name the supported Mac architectures before claiming full macOS conversion coverage.");
  }

  if (includeLinux && !notesBody.includes(linuxAppImageName)) {
    errors.push(`Linux release notes must name ${linuxAppImageName}.`);
  }
  if (includeLinux && !/Linux\s+x64/i.test(notesBody)) {
    errors.push("Release notes must state that the Linux build is Linux x64.");
  }
  if (includeLinux && !/Linux\s+automatic\s+updates\s+are\s+enabled/i.test(notesBody)) {
    errors.push("Release notes must state that Linux automatic updates are enabled.");
  }
  const linuxAppImageVerificationPassed =
    /Linux\s+AppImage\s+verification\s+(?:passed|succeeded|completed)/i.test(notesBody) ||
    /verified\s+on\s+Linux/i.test(notesBody);
  const linuxAppImageVerificationFailed =
    /(?:not|never)\s+verified\s+on\s+Linux/i.test(notesBody) ||
    /Linux\s+AppImage\s+verification\s+(?:failed|did\s+not\s+pass|not\s+completed|pending|still\s+pending|not\s+yet\s+verified)/i.test(notesBody);
  if (includeLinux && (!linuxAppImageVerificationPassed || linuxAppImageVerificationFailed)) {
    errors.push("Release notes must mention that the Linux AppImage was verified on Linux.");
  }
  if (includeLinux && claimsFullLinuxConversionCoverage(notesBody) && !/Linux\s+Conversion\s+Matrix/i.test(notesBody)) {
    errors.push("Release notes must mention the Linux Conversion Matrix before claiming full Linux conversion coverage.");
  }

  return { ok: errors.length === 0, errors, notesBody };
}
