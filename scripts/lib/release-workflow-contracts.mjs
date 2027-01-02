import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { reviewedRustAction } from "./workflow-action-pins.mjs";
import { workflowJob } from "./workflow-source.mjs";
import { publicationFiles, releaseNames } from "./release-names.mjs";
import { expectedMacosDmgName, expectedLinuxAppImageName, validateReleaseNotes } from "./release-notes-validation.mjs";

export function assertReleaseWorkflow(releaseWorkflow) {
  const root = process.cwd();
  const releaseNotesValidatorScript = fs.readFileSync(path.join(root, "scripts", "validate-release-notes.mjs"), "utf8");
  const releaseNotesValidationLibrary = fs.readFileSync(path.join(root, "scripts", "lib", "release-notes-validation.mjs"), "utf8");
  const releasePreflightJob = workflowJob(releaseWorkflow, "release-preflight");
  const releaseWindowsJob = workflowJob(releaseWorkflow, "windows");

  assert.match(releaseWorkflow, /include_macos:/, "release workflow must expose the manual include_macos switch");
  assert.match(releaseWorkflow, /include_linux:/, "release workflow must expose the manual include_linux switch");
  assert.match(releaseWorkflow, /release-preflight:/, "release workflow must run a cheap preflight before release publication");
  assert.match(releasePreflightJob, /runs-on:\s+ubuntu-latest/, "release preflight must avoid macOS runners");
  assert.match(releasePreflightJob, /GH_TOKEN:\s+\$\{\{\s*secrets\.GITHUB_TOKEN\s*\}\}/, "release preflight must be able to read GitHub release notes");
  assert.match(releasePreflightJob, /echo "include_macos=true" >> "\$GITHUB_OUTPUT"/, "release preflight must expose whether macOS publication was requested");
  assert.match(releasePreflightJob, /Validate release notes before release runners/, "release preflight must validate release notes before any release runner allocation");
  assert.match(releasePreflightJob, /gh release view "\$tag" --repo "\$GITHUB_REPOSITORY" --json body --jq "\.body" > "\$notes_file"/, "release preflight must read the GitHub release body into a notes file");
  assert.match(releasePreflightJob, /node scripts\/validate-release-notes\.mjs --version "\$version" --notes-file "\$notes_file" --include-macos "\$include_macos" --include-linux "\$include_linux" --min-length 200/, "release preflight must use the shared release-note validator before allocating release runners");
  assert.match(releaseNotesValidatorScript, /validateReleaseNotes/, "release-note validator CLI must call the shared validation library");
  assert.match(releaseNotesValidatorScript, /--include-linux/, "release-note validator CLI must expose the Linux release switch");
  assert.match(releaseNotesValidationLibrary, /GitHub release notes must start with '\$\(title\)'|GitHub release notes must start with '\$\{title\}'/, "shared release-note validation must validate the release note title");
  assert.match(releaseNotesValidationLibrary, /requiredReleaseNoteSections/, "shared release-note validation must validate required sections");
  assert.match(releaseNotesValidationLibrary, /Release notes must be published in English only/, "shared release-note validation must reject localized release-note blocks");
  assert.match(releaseNotesValidationLibrary, /Release notes mention a macOS DMG, but this workflow run was not started with include_macos=true\./, "shared release-note validation must reject accidental macOS notes in Windows-only runs");
  assert.match(releaseNotesValidationLibrary, /Release notes mention a Linux AppImage, but this workflow run was not started with include_linux=true\./, "shared release-note validation must reject accidental Linux notes in Windows-only runs");
  assert.equal(expectedMacosDmgName("1.0.6"), "Multi-Converter_1.0.6_macos-universal.dmg");
  assert.equal(expectedMacosDmgName("1.0.7"), "Multi-Converter_aarch64.dmg");
  assert.equal(expectedLinuxAppImageName("1.0.7"), "Multi-Converter_x86_64.AppImage");
  assert.match(releaseNotesValidationLibrary, /not\\s\+Apple-signed/, "shared release-note validation must validate unsigned macOS wording before DMG verification");
  assert.match(releaseNotesValidationLibrary, /System Settings/, "shared release-note validation must validate the full System Settings path before DMG verification");
  assert.match(releaseNotesValidationLibrary, /Open Anyway/, "shared release-note validation must validate Open Anyway guidance before DMG verification");
  assert.match(releaseNotesValidationLibrary, /confirm\\s\+\`\?Open/, "shared release-note validation must validate the confirm Open instruction before DMG verification");
  assert.match(releaseNotesValidationLibrary, /macOS\\s\+automatic\\s\+updates\\s\+are\\s\+enabled/, "shared release-note validation must validate enabled macOS updater wording before DMG verification");
  assert.match(releaseNotesValidationLibrary, /macOS\\s\+DMG\\s\+verification\\s\+\(\?:passed\|succeeded\|completed\)/, "shared release-note validation must require positive macOS DMG verification wording before DMG verification");
  assert.match(releaseNotesValidationLibrary, /macOS\\s\+DMG\\s\+verification\\s\+\(\?:failed\|did\\s\+not\\s\+pass\|not\\s\+completed\|pending/, "shared release-note validation must reject failed or pending macOS DMG verification wording");
  assert.doesNotMatch(releaseNotesValidationLibrary, /macOS DMG was verified for Apple Silicon and Intel/, "Mac workflows must exclude Intel inputs and jobs");
  assert.match(releaseNotesValidationLibrary, /Linux\\s\+automatic\\s\+updates\\s\+are\\s\+enabled/, "shared release-note validation must validate enabled Linux updater wording");
  assert.match(releaseNotesValidationLibrary, /Linux\\s\+AppImage\\s\+verification\\s\+\(\?:passed\|succeeded\|completed\)/, "shared release-note validation must require positive Linux AppImage verification wording");
  assert.match(releaseNotesValidationLibrary, /Linux\\s\+AppImage\\s\+verification\\s\+\(\?:failed\|did\\s\+not\\s\+pass\|not\\s\+completed\|pending/, "shared release-note validation must reject failed or pending Linux AppImage verification wording");
  assert.match(releaseNotesValidationLibrary, /draft-only or do-not-publish wording/, "shared release-note validation must reject draft-only publication warnings");
  assert.match(releaseNotesValidationLibrary, /Linux\\s\+Conversion\\s\+Matrix/, "shared release-note validation must protect full Linux conversion coverage claims");
  assert.match(releasePreflightJob, /- name: Require V1\.0\.7 release readiness\n\s+run: npm run status:v1\.0\.7 -- --require-ready/, "every release run must require complete V1.0.7 evidence before using platform runners");
  assert.doesNotMatch(releaseWorkflow, /^ {2}push:|--latest|--draft=false|gh release create/m, "release workflow must never publish: the maintainer publishes the verified draft");
  assert.match(releasePreflightJob, /--json isDraft --jq \.isDraft\)" != "true"/, "release preflight must refuse a published release");
  const windowsOrder = ["npx playwright install chromium", "npm run check", "npm run tauri:build", "npm run verify:windows-engine-package", "- name: Prepare and validate clean release assets"].map(text => releaseWindowsJob.indexOf(text));
  assert.ok(windowsOrder.every((position, index) => position > (windowsOrder[index - 1] ?? 0)), "the release must check, build and verify the Windows installer before preparing assets");
  const uploadStep = releaseWindowsJob.split("- name: Fill the draft release with exact assets")[1];
  assert.ok(uploadStep.indexOf('$isDraft -ne "true"') > 0 && uploadStep.indexOf('$isDraft -ne "true"') < uploadStep.indexOf("gh release delete-asset"), "assets may only change on a draft release");
  for (const job of ["release-preflight", "macos-dmg-verify", "linux-appimage-verify", "windows"]) {
    assert.match(workflowJob(releaseWorkflow, job), /permissions:\s+contents: write/, job + " cannot see a draft release without write access");
  }
  assert.match(releaseWorkflow, /macos-dmg-verify:/, "release workflow must include a macOS DMG verification job");
  assert.match(releaseWorkflow, /macos-dmg-verify:[\s\S]*?needs:\s+release-preflight/, "macOS DMG verification must wait for the cheap preflight");
  assert.match(releaseWorkflow, /needs\.release-preflight\.outputs\.include_macos == 'true'/, "macOS DMG verification must only run when preflight confirms macOS publication");
  assert.match(releaseWorkflow, /name:\s+macOS DMG verification \(\$\{\{\s*matrix\.arch_label\s*\}\}\)/, "release macOS DMG verification must identify the tested architecture");
  assert.match(releaseWorkflow, /arch_label:\s+Apple Silicon[\s\S]*?runner:\s+macos-15/, "release macOS DMG verification must run on Apple Silicon");
  assert.doesNotMatch(releaseWorkflow, /arch_label:\s+Intel[\s\S]*?runner:\s+macos-15-intel/, "Mac workflows must exclude Intel inputs and jobs");
  assert.match(releaseWorkflow, /runs-on:\s+\$\{\{\s*matrix\.runner\s*\}\}/, "release macOS DMG verification must use the matrix runner");
  assert.match(releaseWorkflow, /npm run verify:macos-dmg -- --version "\$\{\{ steps\.version\.outputs\.version \}\}" --dmg "\$MACOS_DMG_PATH"/, "release workflow must verify the downloaded DMG on macOS");
  assert.match(releaseWorkflow, /linux-appimage-verify:/, "release workflow must include a Linux AppImage verification job");
  assert.match(releaseWorkflow, /needs\.release-preflight\.outputs\.include_linux == 'true'/, "Linux AppImage verification must only run when preflight confirms Linux publication");
  assert.match(releaseWorkflow, /runs-on:\s+ubuntu-22\.04/, "Linux AppImage verification must run on the supported Linux baseline");
  assert.match(releaseWorkflow, /linux-appimage-verify:[\s\S]*?timeout-minutes:\s+30/, "Linux AppImage verification must allow time for AppImage extraction and updater signature verification");
  assert.ok(releaseWorkflow.slice(releaseWorkflow.indexOf("linux-appimage-verify:")).includes(reviewedRustAction), "Linux AppImage verification must install the reviewed Rust action for updater signature verification");
  assert.match(releaseWorkflow, /linux_appimage_name="Multi-Converter_x86_64\.AppImage"/);
  assert.match(releaseWorkflow, /linux_appimage_sig_name="Multi-Converter_\$\{version\}_x86_64\.AppImage\.sig"/);
  assert.match(releaseWorkflow, /macos_dmg_name="Multi-Converter_aarch64\.dmg"/);
  assert.match(releaseWorkflow, /\$macosDmgName = "Multi-Converter_aarch64\.dmg"/);
  assert.match(releaseWorkflow, /\$linuxAppImageName = "Multi-Converter_x86_64\.AppImage"/);
  assert.match(releaseWorkflow, /\$linuxAppImageSigName = "Multi-Converter_\$\{version\}_x86_64\.AppImage\.sig"/);
  assert.match(releaseWorkflow, /npm run verify:linux-appimage -- --version "\$\{\{ steps\.version\.outputs\.version \}\}" --appimage "\$LINUX_APPIMAGE_PATH" --signature "\$LINUX_APPIMAGE_SIGNATURE_PATH"/, "release workflow must verify the downloaded Linux AppImage on Linux");
  assert.match(releaseWorkflow, /"--linux-appimage", \$linuxAppImagePath/, "release workflow must prepare clean assets from the downloaded Linux AppImage");
  assert.match(releaseWorkflow, /--linux-appimage-sha256/, "release workflow must bind publication to the verified Linux AppImage hash");
  assert.match(releaseWindowsJob, /needs:\s*\n\s+- release-preflight\s*\n\s+- macos-dmg-verify/, "Windows release publication must wait for preflight and macOS DMG verification");
  assert.match(releaseWindowsJob, /-\s+linux-appimage-verify/, "Windows release publication must wait for Linux AppImage verification");
  assert.match(releaseWindowsJob, /needs\.release-preflight\.result == 'success'/, "Windows release job must not run after failed preflight");
  assert.match(releaseWindowsJob, /needs\.macos-dmg-verify\.result == 'success' \|\| needs\.macos-dmg-verify\.result == 'skipped'/, "Windows release job must not run after a failed macOS DMG verification");
  assert.match(releaseWindowsJob, /needs\.linux-appimage-verify\.result == 'success' \|\| needs\.linux-appimage-verify\.result == 'skipped'/, "Windows release job must not run after a failed Linux AppImage verification");
  assert.match(releaseWorkflow, /id:\s+cargo-audit-cache/, "release workflow must cache the cargo-audit binary");
  assert.match(releaseWorkflow, /cargo install cargo-audit --locked\s*\n\s+if:\s+steps\.cargo-audit-cache\.outputs\.cache-hit != 'true'/, "release workflow must skip cargo-audit installation on cache hits");
  assert.match(releaseWorkflow, /INCLUDE_MACOS:/, "release workflow must pass the include_macos switch to release steps");
  assert.match(releaseWorkflow, /INCLUDE_LINUX:/, "release workflow must pass the include_linux switch to release steps");
  assert.match(releaseWorkflow, /node scripts\/validate-release-notes\.mjs --version \$version --notes-file \$notesFile --include-macos \$includeMacosArg --include-linux \$includeLinuxArg --min-length 200/, "Windows release job must reuse the shared release-note validator before preparing assets");
  assert.match(releaseWorkflow, /gh release download \$tag --repo \$env:GITHUB_REPOSITORY --pattern \$macosDmgName --dir \$macosDmgDir/, "release workflow must download the pre-uploaded macOS DMG for validation");
  assert.match(releaseWorkflow, /"--macos-dmg", \$macosDmgPath, "--macos-updater-archive", \$macosUpdaterPath, "--macos-updater-signature", \$macosUpdaterSigPath/, "release workflow must prepare clean assets from the downloaded macOS DMG and updater archive");
  assert.doesNotMatch(releaseWorkflow, /npm run prepare:release-assets -- --version \$version --dir \$assetDir --notes-env RELEASE_NOTES_BODY --macos-dmg/, "release workflow must not prepare macOS assets twice before the shared platform preparation step");
  assert.match(releaseWorkflow, /"--platform", \$platform/, "release workflow must validate the selected release platform set");
  assert.match(releaseWorkflow, /\$platform = if \(\$includeMacos\) \{ "desktop" \} else \{ "windows-linux" \}/, "release workflow must switch to desktop assets when macOS and Linux are both enabled");
  assert.match(releaseWorkflow, /\$platform = "all"[\s\S]*?\$platform = if \(\$includeMacos\) \{ "desktop" \} else \{ "windows-linux" \}/, "release workflow must keep all for Windows + macOS and use windows-linux only for Windows + Linux");
  assert.match(releaseWorkflow, /--macos-dmg-sha256/, "release workflow must bind Windows packaging to the verified macOS DMG hash");
  assert.match(releaseWorkflow, /--macos-updater-sha256/, "release workflow must bind Windows packaging to the verified macOS updater archive hash");
  assert.equal(releaseWorkflow.split("node scripts/lib/release-names.mjs $version $platform").length - 1, 2,
    "upload and verification must use the same release manifest");
  assert.match(releaseWorkflow, /Compare-Object -CaseSensitive -ReferenceObject \$expectedAssets -DifferenceObject \$staged/);
  assert.match(releaseWorkflow, /Compare-Object -CaseSensitive -ReferenceObject \$expectedAssets -DifferenceObject \$actualAssets/);
  assert.throws(() => publicationFiles("1.0.6", "desktop"), /Historical/);
  assert.throws(() => publicationFiles("1.0.7", "unrecognised"), /Unsupported/);
  for (const v of ["1.0.7", "1.0.10", "2.0.0"]) {
    const { windows, macos, linux } = releaseNames(v);
    assert.deepEqual([windows, macos, linux], ["Multi-Converter_x64-setup.exe", "Multi-Converter_aarch64.dmg", "Multi-Converter_x86_64.AppImage"]);
    const prefix = "Multi-Converter_" + v + "_";
    for (const [platform, mac, lin] of [["windows", false, false], ["all", true, false], ["windows-linux", false, true], ["desktop", true, true]]) {
      const files = publicationFiles(v, platform);
      assert.deepEqual(files, [
        windows, prefix + "x64-setup.exe.sig", prefix + "x64-setup.exe.sha256",
        ...(mac ? [macos, prefix + "aarch64.app.tar.gz", prefix + "aarch64.app.tar.gz.sig"] : []),
        ...(lin ? [linux, prefix + "x86_64.AppImage.sig", prefix + "x86_64.AppImage.sha256"] : []),
        "latest.json",
      ]);
    }
    const title = "# Multi-Converter v" + v + "\n\n";
    const summary = "Multi-Converter v" + v + " makes file conversion easier on every platform. ✨";
    for (const ext of ["x64-setup.exe", "aarch64.dmg", "x86_64.AppImage"]) {
      const body = title + summary + "\n\n## Highlights\n## Download And Installation\n" + windows + "\n## Validation\n" + prefix + ext;
      assert.equal(validateReleaseNotes({ version: v, body }).ok, false);
    }
    const body = title + summary + "\n\n## Highlights\n## Download And Installation\n" + windows + "\n## Validation\n" + prefix + "x64-setup.exe.sha256";
    assert.equal(validateReleaseNotes({ version: v, body }).ok, true);
    for (const invalid of ["", "This update makes file conversion easier.", "> Warning first.", summary.replace(" ✨", " It adds more."), summary.replace(v, "9.9.9")]) {
      assert.equal(validateReleaseNotes({ version: v, body: body.replace(summary, invalid) }).ok, false, "release notes need the one-sentence summary: " + invalid);
    }
  }
  assert.match(releaseNotesValidationLibrary, /this workflow run was not started with include_macos=true/, "release workflow validator must reject accidental macOS notes in Windows-only runs");
}
