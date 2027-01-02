import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createReleaseAssetTestTools } from "./lib/release-asset-test-tools.mjs";

const root = process.cwd();
const version = "1.0.7";
const tag = `v${version}`;
const versionedInstaller = `Multi-Converter_${version}_x64-setup.exe`;
const stableInstaller = "Multi-Converter_x64-setup.exe";
const macosDmg = `Multi-Converter_${version}_aarch64.dmg`;
const stableMacosDmg = "Multi-Converter_aarch64.dmg";
const macosUpdaterArchive = `Multi-Converter_${version}_aarch64.app.tar.gz`;
const macosUpdaterSignature = `${macosUpdaterArchive}.sig`;
const linuxAppImage = `Multi-Converter_${version}_x86_64.AppImage`;
const stableLinuxAppImage = "Multi-Converter_x86_64.AppImage";
const linuxAppImageSignature = `${linuxAppImage}.sig`;
const agentsGuidePath = path.join(root, "AGENTS.md");
const agentsGuide = fs.existsSync(agentsGuidePath) ? fs.readFileSync(agentsGuidePath, "utf8") : "";
const signing = { updaterPublicKeyPath: "", updaterSignatureVerifierPath: "" };
const windowsNotes = [
  `# Multi-Converter v${version}`,
  "",
  `Multi-Converter v${version} is a focused validation release for installer asset tests.`,
  "",
  "## Highlights",
  "",
  "- Validates the Windows release asset contract for automated checks.",
  "",
  "## Download And Installation",
  "",
  `- Windows uses ${stableInstaller}.`,
  "",
  "## Validation",
  "",
  "- Release asset validation, updater metadata validation and naming checks passed in this test fixture.",
].join("\n");
const notes = [
  `# Multi-Converter v${version}`,
  "",
  `Multi-Converter v${version} is a focused validation release for installer asset tests.`,
  "",
  "## Highlights",
  "",
  "- Validates the release asset contract for automated checks.",
  "",
  "## Download And Installation",
  "",
  `- Windows uses ${stableInstaller}.`,
  `- macOS uses ${stableMacosDmg}. This macOS build is not Apple-signed and not notarized. After the first launch warning, open System Settings > Privacy & Security, choose Open Anyway, then confirm Open. macOS automatic updates are enabled.`,
  "",
  "## Validation",
  "",
  "- Release asset validation, updater metadata validation, naming checks and macOS DMG verification passed on Apple Silicon in this test fixture.",
].join("\n");
const linuxNotes = [
  `# Multi-Converter v${version}`,
  "",
  `Multi-Converter v${version} is a focused validation release for Linux installer asset tests.`,
  "",
  "## Highlights",
  "",
  "- Validates the Linux x64 AppImage release asset contract for automated checks.",
  "",
  "## Download And Installation",
  "",
  `- Linux x64 uses ${stableLinuxAppImage}. Linux automatic updates are enabled.`,
  "",
  "## Validation",
  "",
  "- Release asset validation, updater metadata validation, naming checks and Linux AppImage verification passed on Linux in this test fixture.",
].join("\n");
const windowsLinuxNotes = linuxNotes.replace("- Linux x64 uses", `- Windows uses ${stableInstaller}.\n- Linux x64 uses`);
const desktopNotes = [
  `# Multi-Converter v${version}`,
  "",
  `Multi-Converter v${version} is a focused validation release for desktop installer asset tests.`,
  "",
  "## Highlights",
  "",
  "- Validates the Windows, macOS and Linux release asset contract for automated checks.",
  "",
  "## Download And Installation",
  "",
  `- Windows uses ${stableInstaller}.`,
  `- macOS uses ${stableMacosDmg}. This macOS build is not Apple-signed and not notarized. After the first launch warning, open System Settings > Privacy & Security, choose Open Anyway, then confirm Open. macOS automatic updates are enabled.`,
  `- Linux x64 uses ${stableLinuxAppImage}. Linux automatic updates are enabled.`,
  "",
  "## Validation",
  "",
  "- Release asset validation, updater metadata validation, naming checks, macOS DMG verification passed on Apple Silicon, and Linux AppImage verification passed on Linux in this test fixture.",
].join("\n");
const notesWithoutMacosWarning = notes.replace(/^- macOS uses .*$/m, `- macOS uses ${stableMacosDmg}.`);
const notesWithoutSystemSettings = notes.replace(
  "After the first launch warning, open System Settings > Privacy & Security, choose Open Anyway, then confirm Open.",
  "After the first launch warning, open Privacy & Security, choose Open Anyway.",
);
const notesWithFailedMacosDmgVerification = notes.replace(
  "macOS DMG verification passed",
  "macOS DMG verification failed",
);
const notesWithPendingMacosDmgVerification = notes.replace(
  "macOS DMG verification passed",
  "macOS DMG verification pending",
);
const notesWithoutMacosDmgArchitectures = notes.replace(" on Apple Silicon", "");
const notesWithUnsupportedMacosConversionClaim = notes.replace(
  "- Validates the release asset contract for automated checks.",
  "- All macOS conversions pass.",
);
const notesWithUnsupportedMacosConversionArchitectureClaim = notesWithUnsupportedMacosConversionClaim.replace(
  "- Release asset validation, updater metadata validation, naming checks and macOS DMG verification passed on Apple Silicon in this test fixture.",
  "- Release asset validation, updater metadata validation, naming checks, macOS Conversion Matrix and macOS DMG verification passed in this test fixture.",
);
const notesWithUnsupportedLinuxConversionClaim = linuxNotes.replace(
  "- Validates the Linux x64 AppImage release asset contract for automated checks.",
  "- All Linux conversions pass.",
);
const notesWithFailedLinuxAppImageVerification = linuxNotes.replace(
  "Linux AppImage verification passed",
  "Linux AppImage verification failed",
);
const notesWithPendingLinuxAppImageVerification = linuxNotes.replace(
  "Linux AppImage verification passed",
  "Linux AppImage verification pending",
);
const notesWithDraftWarning = `${linuxNotes}\n\nDraft only. Do not publish.`;
const notesWithMarkerBypassText = [
  "<!-- mc-release-notes:en -->",
  notes,
  "<!-- /mc-release-notes -->",
  "",
  "## Installation en francais",
  "",
  "- sudo spctl --master-disable",
].join("\n");

const windowsDir = fs.mkdtempSync(path.join(os.tmpdir(), "mc-assets-windows-"));
const allDir = fs.mkdtempSync(path.join(os.tmpdir(), "mc-assets-all-"));
const desktopDir = fs.mkdtempSync(path.join(os.tmpdir(), "mc-assets-desktop-"));
const windowsLinuxDir = fs.mkdtempSync(path.join(os.tmpdir(), "mc-assets-windows-linux-"));
const macosOnlyDir = fs.mkdtempSync(path.join(os.tmpdir(), "mc-assets-macos-"));
const linuxOnlyDir = fs.mkdtempSync(path.join(os.tmpdir(), "mc-assets-linux-"));
const windowsWithDmgDir = fs.mkdtempSync(path.join(os.tmpdir(), "mc-assets-windows-extra-dmg-"));
const windowsWithMacosNotesDir = fs.mkdtempSync(path.join(os.tmpdir(), "mc-assets-windows-macos-notes-"));
const allBadNotesDir = fs.mkdtempSync(path.join(os.tmpdir(), "mc-assets-all-bad-notes-"));
const allDarwinUpdaterDir = fs.mkdtempSync(path.join(os.tmpdir(), "mc-assets-all-darwin-updater-"));
const allMissingDmgDir = fs.mkdtempSync(path.join(os.tmpdir(), "mc-assets-all-missing-dmg-"));
const allMissingMacosValidationDir = fs.mkdtempSync(path.join(os.tmpdir(), "mc-assets-all-missing-macos-validation-"));
const allUnsupportedMacosConversionClaimDir = fs.mkdtempSync(path.join(os.tmpdir(), "mc-assets-all-unsupported-macos-conversion-claim-"));
const allUnsupportedMacosConversionArchitectureClaimDir = fs.mkdtempSync(path.join(os.tmpdir(), "mc-assets-all-unsupported-macos-conversion-architecture-claim-"));
const linuxBadNotesDir = fs.mkdtempSync(path.join(os.tmpdir(), "mc-assets-linux-bad-notes-"));
const linuxUnsupportedConversionClaimDir = fs.mkdtempSync(path.join(os.tmpdir(), "mc-assets-linux-unsupported-conversion-claim-"));
const linuxPendingAppImageVerificationDir = fs.mkdtempSync(path.join(os.tmpdir(), "mc-assets-linux-pending-appimage-verification-"));
const linuxDraftWarningDir = fs.mkdtempSync(path.join(os.tmpdir(), "mc-assets-linux-draft-warning-"));
const linuxNonElfDir = fs.mkdtempSync(path.join(os.tmpdir(), "mc-assets-linux-non-elf-"));
const linuxDuplicateDir = fs.mkdtempSync(path.join(os.tmpdir(), "mc-assets-linux-duplicate-"));
const linuxChecksumMismatchDir = fs.mkdtempSync(path.join(os.tmpdir(), "mc-assets-linux-checksum-mismatch-"));
const linuxLatestSignatureMismatchDir = fs.mkdtempSync(path.join(os.tmpdir(), "mc-assets-linux-signature-mismatch-"));
const preparedBundleDir = fs.mkdtempSync(path.join(os.tmpdir(), "mc-assets-prepare-bundle-"));
const preparedOutputDir = fs.mkdtempSync(path.join(os.tmpdir(), "mc-assets-prepare-output-"));
const preparedDmgDir = fs.mkdtempSync(path.join(os.tmpdir(), "mc-assets-prepare-dmg-"));
const preparedBadNotesDir = fs.mkdtempSync(path.join(os.tmpdir(), "mc-assets-prepare-bad-notes-"));
const preparedStaleLinuxDir = fs.mkdtempSync(path.join(os.tmpdir(), "mc-assets-prepare-stale-linux-"));
const preparedUnversionedLinuxDir = fs.mkdtempSync(path.join(os.tmpdir(), "mc-assets-prepare-unversioned-linux-"));
const preparedNonElfLinuxDir = fs.mkdtempSync(path.join(os.tmpdir(), "mc-assets-prepare-non-elf-linux-"));
const signingDir = fs.mkdtempSync(path.join(os.tmpdir(), "mc-assets-signing-"));

const historicalDir = fs.mkdtempSync(path.join(os.tmpdir(), "mc-assets-historical-"));
const {
  buildUpdaterSignatureVerifier,
  fakeX86_64Elf,
  generateUpdaterSigningKey,
  runPrepare,
  runPrepareFails,
  runReleaseNotesValidator,
  runReleaseNotesValidatorFails,
  runValidator,
  runValidatorFails,
  sha256,
  signUpdaterFixture,
  writeBundleFixture,
  writeLinuxAssets,
  writeLinuxLatest,
  writeMacosAssets,
  writeWindowsAssets,
} = createReleaseAssetTestTools({
  linuxAppImage,
  linuxAppImageSignature,
  macosUpdaterArchive,
  macosUpdaterSignature,
  root,
  signing,
  signingDir,
  stableInstaller,
  stableLinuxAppImage,
  stableMacosDmg,
  tag,
  version,
  versionedInstaller,
  windowsNotes,
});

try {
  if (agentsGuide) {
    assert.match(agentsGuide, /--platform all[^\n]+Windows \+ macOS|Windows \+ macOS[^\n]+--platform all/s, "AGENTS.md must document the Windows + macOS release asset mode");
    assert.match(agentsGuide, /--platform windows-linux/, "AGENTS.md must document the Windows + Linux release asset mode");
    assert.match(agentsGuide, /--platform desktop/, "AGENTS.md must document the Windows + macOS + Linux release asset mode");
    assert.match(agentsGuide, /exactly these ten application assets/, "AGENTS.md must list the complete desktop release asset count");
  }

  signing.updaterSignatureVerifierPath = buildUpdaterSignatureVerifier(signingDir);
  signing.updaterPublicKeyPath = generateUpdaterSigningKey(signingDir);
  // A local historical rehearsal must still validate the previous dual-name contract.
  const prior = "1.0.6";
  const oldInstaller = `Multi-Converter_${prior}_x64-setup.exe`;
  const priorTools = createReleaseAssetTestTools({
    version: prior, versionedInstaller: oldInstaller, signing, signingDir, root,
    stableMacosDmg: "Multi-Converter_macos-universal.dmg", stableLinuxAppImage: "Multi-Converter_linux-x64.AppImage",
    macosUpdaterArchive: `Multi-Converter_${prior}_macos-universal.app.tar.gz`,
  });
  priorTools.writeBundleFixture(preparedBundleDir);
  priorTools.runPrepare(preparedBundleDir, historicalDir,
    windowsNotes.replace(tag, "v" + prior).replace(stableInstaller, oldInstaller));
  priorTools.runValidator(historicalDir, "windows");
  assert.equal(fs.readdirSync(historicalDir).length, 5);
  fs.writeFileSync(path.join(historicalDir, "Multi-Converter_windows-x64_setup.exe"), "corrupted legacy alias");
  priorTools.runValidatorFails(historicalDir, "windows", "Legacy alias");
  const oldDmg = `Multi-Converter_${prior}_macos-universal.dmg`;
  const oldLinux = `Multi-Converter_${prior}_linux-x64.AppImage`;
  const dmgPath = path.join(preparedDmgDir, oldDmg);
  const oldUpdaterPath = path.join(preparedDmgDir, `Multi-Converter_${prior}_macos-universal.app.tar.gz`);
  const oldLinuxPath = path.join(preparedDmgDir, oldLinux);
  fs.writeFileSync(dmgPath, "old macOS DMG fixture");
  fs.writeFileSync(oldUpdaterPath, "old universal updater fixture");
  fs.writeFileSync(oldLinuxPath, fakeX86_64Elf("old Linux fixture"));
  signUpdaterFixture(oldUpdaterPath, oldUpdaterPath + ".sig");
  signUpdaterFixture(oldLinuxPath, oldLinuxPath + ".sig");
  const priorNotes = desktopNotes.replace(tag, "v" + prior).replace(stableInstaller, oldInstaller)
    .replace(stableMacosDmg, oldDmg).replace(stableLinuxAppImage, oldLinux).replace("Apple Silicon", "Apple Silicon and Intel");
  priorTools.runPrepare(preparedBundleDir, historicalDir, priorNotes, dmgPath,
    oldUpdaterPath, oldUpdaterPath + ".sig", oldLinuxPath, oldLinuxPath + ".sig");
  priorTools.runValidator(historicalDir, "desktop");
  assert.equal(fs.readdirSync(historicalDir).length, 13);
  writeWindowsAssets(windowsDir);
  runValidator(windowsDir, "windows");

  const windowsNotesPath = path.join(preparedDmgDir, "windows-notes.md");
  fs.writeFileSync(windowsNotesPath, windowsNotes);
  runReleaseNotesValidator(windowsNotesPath, false, false);

  const macosNotesPath = path.join(preparedDmgDir, "macos-notes.md");
  fs.writeFileSync(macosNotesPath, notes);
  runReleaseNotesValidator(macosNotesPath, true, false);
  runReleaseNotesValidatorFails(macosNotesPath, false, false, "include_macos=true");

  const linuxNotesPath = path.join(preparedDmgDir, "linux-notes.md");
  fs.writeFileSync(linuxNotesPath, linuxNotes);
  runReleaseNotesValidator(linuxNotesPath, false, true);
  runReleaseNotesValidatorFails(linuxNotesPath, false, false, "include_linux=true");

  const macosNotesWithMarkerBypassTextPath = path.join(preparedDmgDir, "macos-notes-with-marker-bypass-text.md");
  fs.writeFileSync(macosNotesWithMarkerBypassTextPath, notesWithMarkerBypassText);
  runReleaseNotesValidatorFails(macosNotesWithMarkerBypassTextPath, true, false, "visible text outside");

  const macosNotesWithoutSystemSettingsPath = path.join(preparedDmgDir, "macos-notes-without-system-settings.md");
  fs.writeFileSync(macosNotesWithoutSystemSettingsPath, notesWithoutSystemSettings);
  runReleaseNotesValidatorFails(macosNotesWithoutSystemSettingsPath, true, false, "System Settings");

  const macosNotesWithFailedDmgVerificationPath = path.join(preparedDmgDir, "macos-notes-with-failed-dmg-verification.md");
  fs.writeFileSync(macosNotesWithFailedDmgVerificationPath, notesWithFailedMacosDmgVerification);
  runReleaseNotesValidatorFails(macosNotesWithFailedDmgVerificationPath, true, false, "verified on macOS");

  const macosNotesWithPendingDmgVerificationPath = path.join(preparedDmgDir, "macos-notes-with-pending-dmg-verification.md");
  fs.writeFileSync(macosNotesWithPendingDmgVerificationPath, notesWithPendingMacosDmgVerification);
  runReleaseNotesValidatorFails(macosNotesWithPendingDmgVerificationPath, true, false, "verified on macOS");

  const macosNotesWithoutDmgArchitecturesPath = path.join(preparedDmgDir, "macos-notes-without-dmg-architectures.md");
  fs.writeFileSync(macosNotesWithoutDmgArchitecturesPath, notesWithoutMacosDmgArchitectures);
  runReleaseNotesValidatorFails(macosNotesWithoutDmgArchitecturesPath, true, false, "Apple Silicon");

  const linuxNotesWithFailedAppImageVerificationPath = path.join(preparedDmgDir, "linux-notes-with-failed-appimage-verification.md");
  fs.writeFileSync(linuxNotesWithFailedAppImageVerificationPath, notesWithFailedLinuxAppImageVerification);
  runReleaseNotesValidatorFails(linuxNotesWithFailedAppImageVerificationPath, false, true, "verified on Linux");

  const linuxNotesWithPendingAppImageVerificationPath = path.join(preparedDmgDir, "linux-notes-with-pending-appimage-verification.md");
  fs.writeFileSync(linuxNotesWithPendingAppImageVerificationPath, notesWithPendingLinuxAppImageVerification);
  runReleaseNotesValidatorFails(linuxNotesWithPendingAppImageVerificationPath, false, true, "verified on Linux");

  const linuxNotesWithDraftWarningPath = path.join(preparedDmgDir, "linux-notes-with-draft-warning.md");
  fs.writeFileSync(linuxNotesWithDraftWarningPath, notesWithDraftWarning);
  runReleaseNotesValidatorFails(linuxNotesWithDraftWarningPath, false, true, "draft-only");

  writeMacosAssets(allDir);
  writeWindowsAssets(allDir, notes, { includeMacosUpdater: true });
  runValidator(allDir, "all");

  writeMacosAssets(desktopDir);
  writeLinuxAssets(desktopDir);
  writeWindowsAssets(desktopDir, desktopNotes, { includeMacosUpdater: true, includeLinuxUpdater: true });
  runValidator(desktopDir, "desktop");
  assert.deepEqual(fs.readdirSync(desktopDir).sort(), [
    stableInstaller, stableMacosDmg, stableLinuxAppImage, "latest.json",
    `${versionedInstaller}.sig`, `${versionedInstaller}.sha256`,
    macosUpdaterArchive, macosUpdaterSignature, linuxAppImageSignature, `${linuxAppImage}.sha256`,
  ].sort());

  writeLinuxAssets(windowsLinuxDir);
  writeWindowsAssets(windowsLinuxDir, windowsLinuxNotes, { includeLinuxUpdater: true });
  runValidator(windowsLinuxDir, "windows-linux");

  writeMacosAssets(macosOnlyDir);
  runValidator(macosOnlyDir, "macos");

  writeLinuxAssets(linuxOnlyDir);
  writeLinuxLatest(linuxOnlyDir, linuxNotes);
  runValidator(linuxOnlyDir, "linux");

  writeMacosAssets(windowsWithDmgDir);
  writeWindowsAssets(windowsWithDmgDir, windowsNotes, { includeMacosUpdater: true });
  runValidatorFails(windowsWithDmgDir, "windows", "Release asset set");

  writeWindowsAssets(windowsWithMacosNotesDir, notes);
  runValidatorFails(windowsWithMacosNotesDir, "windows", "include_macos=true");

  writeLinuxAssets(linuxBadNotesDir);
  writeLinuxLatest(linuxBadNotesDir, windowsNotes);
  runValidatorFails(linuxBadNotesDir, "linux", "Linux release notes must name");

  writeMacosAssets(allBadNotesDir);
  writeWindowsAssets(allBadNotesDir, notesWithoutMacosWarning, { includeMacosUpdater: true });
  runValidatorFails(allBadNotesDir, "all", "Apple-signed");

  writeWindowsAssets(allDarwinUpdaterDir, notes, { includeDarwinUpdater: true });
  writeMacosAssets(allDarwinUpdaterDir);
  runValidatorFails(allDarwinUpdaterDir, "all", "expected updater platforms");

  writeWindowsAssets(allDarwinUpdaterDir, notes, { includeMacosUpdater: true, includeIntelUpdater: true });
  runValidatorFails(allDarwinUpdaterDir, "all", "expected updater platforms");

  writeWindowsAssets(allMissingDmgDir);
  runValidatorFails(allMissingDmgDir, "all", "Release asset set");

  writeMacosAssets(allMissingMacosValidationDir);
  writeWindowsAssets(allMissingMacosValidationDir, notes.replace(" and macOS DMG verification", ""), { includeMacosUpdater: true });
  runValidatorFails(allMissingMacosValidationDir, "all", "verified on macOS");

  writeMacosAssets(allUnsupportedMacosConversionClaimDir);
  writeWindowsAssets(allUnsupportedMacosConversionClaimDir, notesWithUnsupportedMacosConversionClaim, { includeMacosUpdater: true });
  runValidatorFails(allUnsupportedMacosConversionClaimDir, "all", "macOS Conversion Matrix");

  writeMacosAssets(allUnsupportedMacosConversionArchitectureClaimDir);
  writeWindowsAssets(allUnsupportedMacosConversionArchitectureClaimDir, notesWithUnsupportedMacosConversionArchitectureClaim, { includeMacosUpdater: true });
  runValidatorFails(allUnsupportedMacosConversionArchitectureClaimDir, "all", "Apple Silicon");

  writeLinuxAssets(linuxUnsupportedConversionClaimDir);
  writeLinuxLatest(linuxUnsupportedConversionClaimDir, notesWithUnsupportedLinuxConversionClaim);
  runValidatorFails(linuxUnsupportedConversionClaimDir, "linux", "Linux Conversion Matrix");

  writeLinuxAssets(linuxPendingAppImageVerificationDir);
  writeLinuxLatest(linuxPendingAppImageVerificationDir, notesWithPendingLinuxAppImageVerification);
  runValidatorFails(linuxPendingAppImageVerificationDir, "linux", "verified on Linux");

  writeLinuxAssets(linuxDraftWarningDir);
  writeLinuxLatest(linuxDraftWarningDir, notesWithDraftWarning);
  runValidatorFails(linuxDraftWarningDir, "linux", "draft-only");

  writeLinuxAssets(linuxNonElfDir);
  writeLinuxLatest(linuxNonElfDir, linuxNotes);
  fs.writeFileSync(path.join(linuxNonElfDir, stableLinuxAppImage), "not an elf appimage\n");
  runValidatorFails(linuxNonElfDir, "linux", "not an x86_64 ELF executable");

  writeLinuxAssets(linuxDuplicateDir);
  writeLinuxLatest(linuxDuplicateDir, linuxNotes);
  fs.copyFileSync(path.join(linuxDuplicateDir, stableLinuxAppImage), path.join(linuxDuplicateDir, linuxAppImage));
  runValidatorFails(linuxDuplicateDir, "linux", "Release asset set");

  writeLinuxAssets(linuxChecksumMismatchDir);
  writeLinuxLatest(linuxChecksumMismatchDir, linuxNotes);
  fs.writeFileSync(path.join(linuxChecksumMismatchDir, `${linuxAppImage}.sha256`), `${"0".repeat(64)}  ${stableLinuxAppImage}`);
  runValidatorFails(linuxChecksumMismatchDir, "linux", "Linux checksum file must be");

  writeLinuxAssets(linuxLatestSignatureMismatchDir);
  writeLinuxLatest(linuxLatestSignatureMismatchDir, linuxNotes, { signature: "wrong-linux-updater-signature" });
  runValidatorFails(linuxLatestSignatureMismatchDir, "linux", `latest.json linux-x86_64 signature does not match ${linuxAppImageSignature}`);

  writeBundleFixture(preparedBundleDir);
  fs.writeFileSync(path.join(preparedDmgDir, "source.dmg"), "fake dmg\n");
  fs.writeFileSync(path.join(preparedDmgDir, "source.app.tar.gz"), "fake macos updater archive\n");
  signUpdaterFixture(path.join(preparedDmgDir, "source.app.tar.gz"), path.join(preparedDmgDir, "source.app.tar.gz.sig"));
  fs.writeFileSync(path.join(preparedOutputDir, "stale.log"), "stale output\n");
  runPrepare(
    preparedBundleDir,
    preparedOutputDir,
    notes,
    path.join(preparedDmgDir, "source.dmg"),
    path.join(preparedDmgDir, "source.app.tar.gz"),
    path.join(preparedDmgDir, "source.app.tar.gz.sig"),
  );
  assert.ok(!fs.existsSync(path.join(preparedOutputDir, "stale.log")), "prepare-release-assets must clean stale files from the output directory");
  runValidator(preparedOutputDir, "all");
  runPrepare(preparedBundleDir, preparedOutputDir, desktopNotes, path.join(desktopDir, stableMacosDmg),
    path.join(desktopDir, macosUpdaterArchive), path.join(desktopDir, macosUpdaterSignature),
    path.join(desktopDir, stableLinuxAppImage), path.join(desktopDir, linuxAppImageSignature));
  runValidator(preparedOutputDir, "desktop");
  for (const [source, target] of [[versionedInstaller, stableInstaller], [linuxAppImage, stableLinuxAppImage]]) {
    const checksum = fs.readFileSync(path.join(preparedOutputDir, source + ".sha256"), "utf8");
    assert.equal(checksum, sha256(fs.readFileSync(path.join(preparedOutputDir, target))) + "  " + target);
  }
  const metadataPath = path.join(preparedOutputDir, "latest.json");
  const metadata = JSON.parse(fs.readFileSync(metadataPath, "utf8"));
  for (const [platform, expected, rejected] of [
    ["windows-x86_64", stableInstaller, versionedInstaller],
    ["windows-x86_64-nsis", stableInstaller, versionedInstaller],
    ["linux-x86_64", stableLinuxAppImage, linuxAppImage],
  ]) {
    const changed = structuredClone(metadata);
    const entry = changed.platforms[platform];
    assert.equal(entry.url, `https://github.com/Amix29/Multi-Converter/releases/download/${tag}/${expected}`);
    entry.url = entry.url.replace(expected, rejected);
    fs.writeFileSync(metadataPath, JSON.stringify(changed));
    runValidatorFails(preparedOutputDir, "desktop", `${platform} URL`);
  }
  fs.writeFileSync(metadataPath, JSON.stringify(metadata));
  fs.copyFileSync(path.join(desktopDir, stableMacosDmg), path.join(desktopDir, macosDmg));
  runValidatorFails(desktopDir, "desktop", "Release asset set");
  fs.copyFileSync(path.join(windowsDir, stableInstaller), path.join(windowsDir, versionedInstaller));
  runValidatorFails(windowsDir, "windows", "Release asset set");

  runPrepareFails(
    preparedBundleDir,
    preparedBadNotesDir,
    notesWithoutMacosWarning,
    path.join(preparedDmgDir, "source.dmg"),
    path.join(preparedDmgDir, "source.app.tar.gz"),
    path.join(preparedDmgDir, "source.app.tar.gz.sig"),
    "Apple-signed",
  );

  const staleLinuxAppImagePath = path.join(preparedDmgDir, "Multi-Converter_1.0.4_linux-x64.AppImage");
  fs.writeFileSync(staleLinuxAppImagePath, "stale linux appimage\n");
  signUpdaterFixture(staleLinuxAppImagePath, `${staleLinuxAppImagePath}.sig`);
  runPrepareFails(
    preparedBundleDir,
    preparedStaleLinuxDir,
    windowsLinuxNotes,
    null,
    null,
    null,
    "appears to be version 1.0.4",
    staleLinuxAppImagePath,
    `${staleLinuxAppImagePath}.sig`,
  );

  const unversionedLinuxAppImagePath = path.join(preparedDmgDir, "Multi-Converter_x86_64.AppImage");
  fs.writeFileSync(unversionedLinuxAppImagePath, "unversioned linux appimage\n");
  signUpdaterFixture(unversionedLinuxAppImagePath, `${unversionedLinuxAppImagePath}.sig`);
  runPrepareFails(
    preparedBundleDir,
    preparedUnversionedLinuxDir,
    windowsLinuxNotes,
    null,
    null,
    null,
    `Linux AppImage updater signature filename must include version ${version}`,
    unversionedLinuxAppImagePath,
    `${unversionedLinuxAppImagePath}.sig`,
  );

  const nonElfLinuxAppImagePath = path.join(preparedDmgDir, `Multi-Converter_${version}_x86_64.AppImage`);
  fs.writeFileSync(nonElfLinuxAppImagePath, "versioned but not elf\n");
  signUpdaterFixture(nonElfLinuxAppImagePath, `${nonElfLinuxAppImagePath}.sig`);
  runPrepareFails(
    preparedBundleDir,
    preparedNonElfLinuxDir,
    windowsLinuxNotes,
    null,
    null,
    null,
    "not an x86_64 ELF executable",
    nonElfLinuxAppImagePath,
    `${nonElfLinuxAppImagePath}.sig`,
  );
} finally {
  for (const dir of [
    historicalDir,
    windowsDir,
    allDir,
    desktopDir,
    windowsLinuxDir,
    macosOnlyDir,
    linuxOnlyDir,
    windowsWithDmgDir,
    windowsWithMacosNotesDir,
    allBadNotesDir,
    allDarwinUpdaterDir,
    allMissingDmgDir,
    allMissingMacosValidationDir,
    allUnsupportedMacosConversionClaimDir,
    allUnsupportedMacosConversionArchitectureClaimDir,
    linuxBadNotesDir,
    linuxUnsupportedConversionClaimDir,
    linuxPendingAppImageVerificationDir,
    linuxDraftWarningDir,
    linuxNonElfDir,
    linuxDuplicateDir,
    linuxChecksumMismatchDir,
    linuxLatestSignatureMismatchDir,
    preparedBundleDir,
    preparedOutputDir,
    preparedDmgDir,
    preparedBadNotesDir,
    preparedStaleLinuxDir,
    preparedUnversionedLinuxDir,
    preparedNonElfLinuxDir,
    signingDir,
  ]) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

console.log("Release asset tests passed.");
