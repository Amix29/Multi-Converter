# Windows x64 Release Checklist

For macOS packaging, use `docs/RELEASE_CHECKLIST_MACOS.md` instead of this Windows-only checklist.

## Required Checks

```powershell
npm ci
npm run typecheck
npm run validate:i18n
npm run test:ui:preview
npm run validate:bundled-engines
npm run validate:embedded-manifest
npm run validate:engines
npm run fmt:rust:check
npm run clippy:rust
npm run test:rust
npm run test:pdfium-wrapper
npm run clippy:pdfium-wrapper
npm run test:conversions
npm run build
npm run tauri:build
npm run verify:windows-engine-package -- --installer "<exact-built-setup.exe>" --report "<payload-receipt.json>"
npm run test:windows:native
npm run validate:release-assets -- --version X.Y.Z --dir "$env:LOCALAPPDATA\Temp\mc-release-assets\vX.Y.Z"
```

## V1.0.7 Feature Gate

For the slim OCR/Office v3 package, test both a fresh install and a same-version
repair/updater installation over the previous full OCR distribution. Confirm
OCR starts in each case, all five modules remain offline, and existing user data
is preserved. The native hardlink-overlay integrity test proves hash compatibility
with known leftover files; it does not prove the real NSIS GUI/updater flow.

Follow the [installed maintenance checks](TESTING.md#installed-windows-maintenance)
for 1.0.6 upgrades, selective repair and uninstallation. Require approval for
redistribution and verify all assets in the compiled repair index, including
the Windows supplement, over HTTPS without the test mirror or a local source.
Record transferred bytes, verify model and engine hashes and confirm
`mc-recovery.bin` is absent after both fresh setup and upgrade. Check the
ICO samples at both color depths. The Windows build uses Python 3.11+ to read the pinned full
Office archive and prepare the retirement list. No Python installation is
required on the destination machine.

Before a V1.0.7 Windows release:

- `docs/V1_0_7_VALIDATION.md` must mark the combined Windows feature and release gates passed;
- the converter/OCR native acceptance matrix must pass for the final Svelte candidate; document/PDF editors are cancelled;
- real OCR ensemble inference must pass the fixtures in `docs/V1_0_7_OCR.md`;
- scanned PDF to TXT/Markdown/HTML and copy-text-from-image must work offline in the packaged application;
- OCR progress, cancellation, limits, cleanup and original-file integrity must pass;
- `npm run test:windows:native` must validate the exact installed candidate from a dedicated clean Windows x64 profile;
- `NOTICE` and `docs/THIRD_PARTY_ENGINES.md` must name the exact packaged OCR runtime/model and notices;
- synchronized development metadata `1.0.7` does not establish release readiness.

For a Windows-only release workflow run, do not enable the `include_macos` manual input and do not mention a macOS DMG in the GitHub release notes.

## Engine Compliance

- Confirm `ffmpeg -version` and `ffprobe -version` show `8.1.1-essentials_build-www.gyan.dev`.
- Confirm their configuration includes `--enable-gpl`.
- Keep FFmpeg/ffprobe license and source/build links in release notes.
- Confirm advanced engine ZIP URLs in `src-tauri/engines-manifest.json` return HTTP 200.
- Confirm each manifest SHA-256 matches the uploaded ZIP.
- Confirm each engine ZIP contains `engine.json`, licenses, notices, and declared binaries.

## Repository Hygiene

- Ensure ignored local outputs are not staged: `dist/`, `dist-engines*/`, `engine-sources/`, `tmp/`, `test-results/`, logs, and Playwright artifacts.
- Publish assets from a clean release asset folder, not directly from a Tauri bundle directory that may still contain older versions.
- Confirm the clean release asset folder contains exactly `latest.json`, `Multi-Converter_windows-x64_setup.exe`, `Multi-Converter_X.Y.Z_x64-setup.exe.sig` and `Multi-Converter_X.Y.Z_x64-setup.exe.sha256`.
- Keep the versioned NSIS build as a private input only. Check both Windows updater URLs under `/releases/download/vX.Y.Z/` and the filename inside the checksum against `Multi-Converter_windows-x64_setup.exe`.
- Confirm `README.md`, `NOTICE`, `SECURITY.md`, and `CONTRIBUTING.md` are present.
- Tag only after the NSIS installer has been smoke-tested on a clean Windows user profile.
