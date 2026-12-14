# Multi-Converter

Guidance for AI agents working on the standalone Multi-Converter repository.

## Project Context

Multi-Converter contains a local-first Tauri desktop app and its static Next.js marketing site in `site/`. The current public desktop release is V1.0.6 for Windows x64, one universal macOS build for Apple Silicon and Intel Macs, and one Linux x64 AppImage. V1.0.7 is in development focused on conversion and local `PP-OCRv6_medium` OCR for PDF-to-text conversion and copying text from images. Real conversions, file-system access, bundled sidecars, OCR inference and updater behavior must be tested through the Tauri app or Rust tests, not only through the Vite preview.

## Rule Hierarchy

- This file and `.agents/rules/` govern this independent repository.
- Development rules, stack decisions and design references are owned locally.
  Historical integration records do not override the current repository rules.

## Rules

Read the relevant focused rule before acting:

- **Development** - [.agents/rules/development.md](.agents/rules/development.md) - Repository boundaries, stack, design, Git, quality and documentation.
- **Product constraints** - [.agents/rules/product-constraints.md](.agents/rules/product-constraints.md) - Local privacy, conversion and OCR invariants.
- **Testing** - [.agents/rules/testing.md](.agents/rules/testing.md) - Real-runtime evidence and platform-specific validation.
- **Release engineering** - [.agents/rules/release-engineering.md](.agents/rules/release-engineering.md) - Publication, signing, assets and release-note safeguards.

## Universal Project Rules

- Never use `rm -rf`; use `trash` for recoverable deletions. Preserve user files,
  dirty historical worktrees and local build artifacts during maintenance.
- Treat `docs/V1_0_7_PLAN.md` as the source of truth for V1.0.7 scope, `docs/V1_0_7_VALIDATION.md` as the combined release ledger and `docs/V1_0_7_OCR.md` as the OCR contract.
- The Rust audit may ignore only `RUSTSEC-2026-0194` and `RUSTSEC-2026-0195`, and only while the affected `quick-xml` version is reachable exclusively through the build-time `wayland-scanner` proc-macro. Remove the exceptions when that dependency supports `quick-xml >=0.41.0`; never extend them to a runtime XML parser.

## Public Repository And Local-Only Files

Every branch of this repository, including `codex/test`, is public. Keep
private material on the maintainer's computer only. Do not create a private
repository, push it to any remote or include it in PRs, CI artifacts, release
bundles, logs or the published site. Prefer a local folder outside the checkout.
Use the ignored `/.local-only/` directory when work needs to stay alongside the code.

**Classify every new file before creating it. If there is any doubt about
public inclusion, always ask the maintainer first.** Give the proposed path,
purpose and reason for uncertainty without disclosing sensitive content. Ask
whether to keep it local or include it in the public repository. Wait for an
explicit answer before creating it in a public location or staging it.
Continue unrelated work. A general request to commit or push does not resolve
that doubt. Apply the same rule to copied, generated and renamed files and
to internal information added to existing public files.

### Keep local

- Brand originals and working files in `branding-kit/`, identity guides,
  design catalogues, templates, mockups and unreleased creative assets.
- Marketing plans, SEO research, audience data, internal roadmaps and product
- Machine-specific setup, backups, personal agent instructions, internal
  `docs/SESSION_HANDOFF_*`, `docs/RELEASE_HANDOFF_*` and `docs/RELEASE_NOTES_*_DRAFT.md`.
- Raw audits, local paths, private build receipts, unreviewed screenshots,
  real user documents, unpublished security findings and internal test recordings.
- Video production projects, scripts, prompts, raw footage, music, working
  exports and other source assets for HyperFrames or OpenMontage.
- Never commit credentials, private signing keys, tokens or their backups.
  Store these in a secure local credential store, outside the checkout.

### Keep the public project usable

- Keep source, tests, synthetic fixtures, reproducible build and repair
  inputs, dependency locks, licenses, provenance, contribution instructions,
  public documentation and sanitized validation evidence available publicly.
  Publish only the approved assets needed by the app or site.
- Separate private notes from public decisions and technical evidence.
  Review `docs/audits/` file by file. Preserve public reproduction scripts,
  test projects, license inventories and checksums.
- Ignore rules only protect untracked files. Keep runtime assets in
  `src/styles/theme/`. Keep private originals outside version control.
  Never merge an older checkout that still tracks local-only files.
- Before committing, inspect `git status --short`, stage explicit paths and
  review `git diff --cached --name-status` and `git diff --cached`. Never use
  blanket staging or force-add local-only content. Check generated archives
  and upload paths separately, since they can include ignored files.

## GitHub Actions And Test Branches

- Publish normal, stable GitHub Actions workflows for the public project in the main repository: `Amix29/Multi-Converter`.
- GitHub Actions build and release checkouts must use `lfs: false`. Restore or stage verified platform sidecars and advanced engines through the project preparation workflows instead of depending on Git LFS downloads.
- Development-version validation, experimental workflows, risky CI experiments, temporary release tests and unreleased platform tests should run in the main repository on the single persistent test branch `codex/test`, not in a separate private test repository.
- Do not create a new test branch for each validation round. Reuse `codex/test` for test runs, reset or update it intentionally when needed, and keep `main` out of in-progress experiments.
- Do not use `main` as the playground for tests of an in-progress version. Merge back only the stable, reviewed workflow or test changes that are ready for the public repository.
- Public release gates, final release validation and normal GitHub Actions that protect the main project still belong in `Amix29/Multi-Converter`.

## Build And Signing

- Local unsigned builds are allowed when `TAURI_SIGNING_PRIVATE_KEY` is unavailable.
- CI/release builds should provide `TAURI_SIGNING_PRIVATE_KEY` so Tauri can generate signed updater artifacts.
- Tauri updater signing is not the same as Apple code signing. Do not describe a macOS app as Apple-signed or notarized just because updater artifacts have `.sig` files.
- If the release version changes, keep these files in sync:
  - `package.json`
  - `package-lock.json`
  - `src-tauri/Cargo.toml`
  - `src-tauri/Cargo.lock`
  - `src-tauri/tauri.conf.json`

## macOS Development

- Build and package macOS releases on macOS. Do not claim macOS release readiness from Windows-only builds, Vite preview, or source inspection alone.
- Real macOS host validation must run on macOS. `npm run test:macos-packaging` is only a static contract test; `npm run test:macos:host` must run on a real Mac or GitHub Actions `macos-latest` and intentionally fails on Windows/Linux.
- From V1.0.7, macOS supports Apple Silicon only, by maintainer decision on 2026-10-30. Windows x64 and Linux x64 remain supported. Published V1.0.6 universal artifacts are historical and must not be rewritten.
- Ship one Apple Silicon `.dmg` targeting `aarch64-apple-darwin`. Do not build, stage, advertise or publish an Intel macOS package or OCR runtime for new releases.
- The app, sidecars and bundled engines must contain native arm64 executables with executable permissions preserved. Stage `*-aarch64-apple-darwin` Tauri sidecars directly; no universal sidecar synthesis or Intel input is required.
- Prefer a normal Tauri macOS bundle/DMG workflow. Do not hand-edit files inside the generated `.app` after packaging. If the app bundle, `Info.plist`, sidecars, resources or icons need changes, update source/config and rebuild.
- Use Tauri ad-hoc signing for unsigned macOS builds when no Apple Developer ID certificate is available. Ad-hoc signing is free and can reduce technical launch problems, especially on Apple Silicon, but it does not make the app Apple-signed or notarized.
- Unless Apple signing credentials are explicitly added, macOS release builds are not Apple-signed and not notarized. Treat this as an intentional distribution limitation, not as a build failure.
- Do not ask users to disable Gatekeeper globally. Avoid `sudo spctl --master-disable` in public instructions.
- Do not present `xattr -dr com.apple.quarantine` as the normal install path. Reserve quarantine-removal commands for advanced troubleshooting only.
- The normal user-facing opening instructions for an unsigned/not-notarized macOS build are: open the app once, go to `System Settings > Privacy & Security`, choose `Open Anyway`, then confirm `Open`. Mention that this approval is normally needed only on first launch for that downloaded app copy or after installing a new version.
- If Apple Developer ID signing and notarization are not available, treat the Gatekeeper first-launch warning as an expected distribution limitation, not as a broken DMG. Do not claim the warning can be removed for public users without Apple Developer ID signing and notarization.
- For a free/open-source macOS distribution path without Apple notarization, consider adding a Homebrew Cask later to simplify installation. Do not present Homebrew Cask as equivalent to Apple notarization; it may reduce install friction, but the app can still require the normal `System Settings > Privacy & Security > Open Anyway` approval when unsigned/not-notarized.
- Test the final downloaded DMG on a clean macOS environment before release. At minimum verify: mount DMG, drag the app to Applications, first launch warning/approval path, second launch behavior, file selection, one base media conversion, one document/PDF path if those engines are included, and updater metadata behavior if macOS updates are enabled.
- For unsigned/not-notarized macOS builds, the clean-Mac smoke test must explicitly confirm that the first launch is blocked by Gatekeeper, `Open Anyway` appears in `System Settings > Privacy & Security`, confirming `Open` launches Multi-Converter, and the second launch opens normally without repeating the same approval flow for that downloaded app copy.

## Linux Development

- Build and package Linux releases on Linux x64. Do not claim Linux release readiness from Windows/macOS builds, Vite preview or source inspection alone.
- The public Linux installer is one x64 AppImage: `Multi-Converter_X.Y.Z_linux-x64.AppImage`, plus the stable latest alias `Multi-Converter_linux-x64.AppImage`.
- Linux automatic updates use the Tauri updater platform key `linux-x86_64`, pointing to the versioned AppImage and using the exact content of `Multi-Converter_X.Y.Z_linux-x64.AppImage.sig`.
- `npm run test:linux:environment` is the Linux toolchain preflight. It checks Linux Node/npm/Rust tooling, Rust format/lint components, required `pkg-config` modules and the Linux Tauri CLI native binding before slower Linux checks.
- In WSL, Linux validation must use Linux-installed Node/npm/Rust tooling. `npm run test:linux:environment` rejects Windows-mounted tools from `/mnt/c` to avoid hybrid builds.
- `npm run test:linux:ci` is a compile/unit/contract gate and uses compile-only sidecar placeholders. It includes Linux packaging contracts and staged Linux engine release asset tests, but do not present it as proof of real Linux conversions.
- Use `npm run prepare:linux-sidecars -- --asset-dir "<folder>"` to stage downloaded real Linux FFmpeg/ffprobe sidecars with matching `.sha256` files. This verifies checksums, rejects placeholders, rejects non-ELF or non-x86_64 sidecars and smoke-tests the sidecars on Linux x64.
- Use `npm run prepare:linux-sidecar-release-assets` or the manual `Linux Sidecar Staging` workflow to normalize maintainer-approved Linux FFmpeg/ffprobe binaries into the four release assets expected by `Linux AppImage Build`: `ffmpeg-x86_64-unknown-linux-gnu`, `ffprobe-x86_64-unknown-linux-gnu` and their `.sha256` files.
- `npm run test:linux:host` must run on Linux x64 with real `ffmpeg-x86_64-unknown-linux-gnu` and `ffprobe-x86_64-unknown-linux-gnu` sidecars. It rejects CI placeholder sidecars, rejects non-ELF or non-x86_64 sidecars and validates bundled engines with `MULTI_CONVERTER_REQUIRE_ADVANCED_ENGINES=1`.
- `npm run test:linux:conversions` is the full Linux conversion gate. It must run on Linux x64 with real Linux sidecars, Linux `pdfium`, `libreoffice`, `pandoc` and `libvips` advanced engine entries, and then run the complete conversion matrix.
- `npm run verify:linux-appimage` must verify the exact release-named AppImage on Linux before upload or publication. It extracts the AppImage, checks AppDir structure, verifies FFmpeg/ffprobe sidecars as x86_64 ELF executables, rejects Windows-only/macOS-only files and cryptographically checks the updater signature file.
- Use `npm run tauri:build:linux` only on Linux with real Linux sidecars staged. Do not publish an AppImage that was not built and verified on Linux.
- Use `npm run prepare:linux-engine-sources` only with maintainer-approved Linux x64 source-tree archives and SHA-256 values for PDFium, LibreOffice, Pandoc and libvips, then `npm run package:linux-engines` to produce the Linux engine ZIPs and manifest.
- Prefer the manual GitHub Actions `Linux AppImage Build` workflow for release handoff. It accepts either a staged `sidecar_release_tag` or a successful `sidecar_staging_run_id` with real Linux FFmpeg/ffprobe sidecars plus `.sha256` files, and either an `engine_release_tag` or a successful `engine_staging_run_id` with `engines-manifest.json` plus verified Linux advanced engine ZIPs. Do not provide both source types for the same asset class. It uploads the `linux-release-artifacts` artifact.

## Release Assets

Release asset lists are strict. The application release must contain exactly the files required for the selected release mode, no more and no less. GitHub's automatic "Source code (zip)" and "Source code (tar.gz)" links are generated by GitHub and do not count as uploaded application assets.

### Windows-Only Release Assets

Each public Windows-only application release must upload exactly these five application assets:

1. `latest.json`
2. `Multi-Converter_X.Y.Z_x64-setup.exe`
3. `Multi-Converter_X.Y.Z_x64-setup.exe.sig`
4. `Multi-Converter_X.Y.Z_x64-setup.exe.sha256`
5. `Multi-Converter_windows-x64_setup.exe`

Use the exact release version without the leading `v` in versioned asset names. For example, release `v1.0.1` uses `Multi-Converter_1.0.1_x64-setup.exe`, `Multi-Converter_1.0.1_x64-setup.exe.sig` and `Multi-Converter_1.0.1_x64-setup.exe.sha256`.

Validate the final clean folder with:

```powershell
npm run validate:release-assets -- --version X.Y.Z --dir "<folder>" --platform windows
```

### Windows And macOS Release Assets

When a public release includes macOS support, it must upload exactly these nine application assets:

1. `latest.json`
2. `Multi-Converter_X.Y.Z_x64-setup.exe`
3. `Multi-Converter_X.Y.Z_x64-setup.exe.sig`
4. `Multi-Converter_X.Y.Z_x64-setup.exe.sha256`
5. `Multi-Converter_windows-x64_setup.exe`
6. `Multi-Converter_X.Y.Z_macos-aarch64.dmg`
7. `Multi-Converter_macos-aarch64.dmg`
8. `Multi-Converter_X.Y.Z_macos-aarch64.app.tar.gz`
9. `Multi-Converter_X.Y.Z_macos-aarch64.app.tar.gz.sig`

Keep the Windows assets unless the release is intentionally macOS-only and this section is intentionally updated first. `--platform all` is the historical Windows + macOS asset set. Use `--platform desktop` instead when the same release also includes Linux.

Validate the final clean folder with the SHA-256 produced by the verified macOS DMG job:

```powershell
npm run validate:release-assets -- --version X.Y.Z --dir "<folder>" --platform all --macos-dmg-sha256 "<verified-dmg-sha256>"
```

Current macOS updater status:

- macOS automatic updates are enabled when a release includes macOS.
- `latest.json` must contain exactly the Windows updater platforms plus `darwin-aarch64` when macOS is included. Reject any `darwin-x86_64` entry.
- The Darwin entry must point to the verified Apple Silicon updater archive: `Multi-Converter_X.Y.Z_macos-aarch64.app.tar.gz`.
- The Darwin entry must use the exact signature content from `Multi-Converter_X.Y.Z_macos-aarch64.app.tar.gz.sig`.
- Do not upload `.dmg.sig`, `.app.tar.gz.sha256`, invented Darwin updater aliases or separate architecture-specific macOS updater archives unless this section and `scripts/validate-release-assets.mjs` are intentionally updated together.

Asset rules:

- `latest.json` is required by the automatic updater and must describe the exact version being published.
- `Multi-Converter_X.Y.Z_x64-setup.exe` is the versioned Windows x64 NSIS installer generated by Tauri.
- `Multi-Converter_X.Y.Z_x64-setup.exe.sig` is the updater signature for the versioned installer.
- `Multi-Converter_X.Y.Z_x64-setup.exe.sha256` is the manual integrity check for the versioned installer. It must contain the SHA-256 hash computed from `Multi-Converter_X.Y.Z_x64-setup.exe`, preferably in the format `<SHA256>  Multi-Converter_X.Y.Z_x64-setup.exe`.
- `Multi-Converter_windows-x64_setup.exe` is the stable download alias used by README download links and must be copied from the exact same versioned installer.
- `Multi-Converter_X.Y.Z_macos-aarch64.dmg` is the only user-facing macOS installer when macOS support is included. It must be generated from a clean macOS build and verified on macOS before publication.
- `Multi-Converter_macos-aarch64.dmg` is the stable macOS download alias used by README download links and must be copied from the exact same verified versioned DMG.
- `Multi-Converter_X.Y.Z_macos-aarch64.app.tar.gz` is the Tauri macOS updater archive generated from the Apple Silicon `.app` bundle.
- `Multi-Converter_X.Y.Z_macos-aarch64.app.tar.gz.sig` is the Tauri updater signature for the macOS updater archive.
- Do not upload MSI files, ZIP archives, logs, extra checksum files, engine archives, source archives, portable folders, direct `.exe` app binaries or extra installer aliases as application release assets unless this section is intentionally updated first.
- Do not create a separate SHA-256 asset for `Multi-Converter_windows-x64_setup.exe`; it is an alias of the versioned installer and must have the same hash.
- Do not create a separate SHA-256 asset for `Multi-Converter_macos-aarch64.dmg`; it is an alias of the versioned DMG and must have the same hash.
- Do not upload a separate `.sha256` file for the macOS DMG unless `scripts/validate-release-assets.mjs`, the release workflow and this section are intentionally updated to require it.
- Do not upload source code archives manually; instead make sure the tag points to the exact commit being released.
- Before publication, copy or generate the final required release assets into a clean folder such as `%LOCALAPPDATA%\Temp\mc-release-assets\vX.Y.Z` and run the matching `npm run validate:release-assets` command above.
- Do not publish directly from a dirty Tauri bundle directory if it still contains old-version installers or signatures.

When a public release includes macOS support:

- Do not upload an Intel or universal macOS installer for V1.0.7 or later.
- Do not upload a macOS DMG unless it was generated from a clean macOS build and verified on macOS.
- Include only the exact macOS updater artifacts generated by Tauri and make sure `latest.json` contains the matching macOS updater metadata. Do not invent updater signatures or platform entries by hand.
- The release body, `latest.json` notes when relevant, README download instructions and any visible installation notes must always say whether the macOS build is Apple-signed and whether it is notarized.
- If the macOS DMG is not Apple-signed or not notarized, the release body, `latest.json` notes when relevant, README download instructions and any visible installation notes must say so plainly and include the normal `System Settings > Privacy & Security > Open Anyway` opening path.
- The GitHub `Release` workflow includes macOS assets only when run manually with `include_macos=true` after the verified DMG, updater archive and updater signature have already been uploaded to the GitHub release. Windows-only release runs must not mention or preserve macOS assets.

### Linux Release Assets

When a public release includes Linux support, it must add exactly these Linux application assets to the selected Windows/macOS release mode:

1. `Multi-Converter_X.Y.Z_linux-x64.AppImage`
2. `Multi-Converter_linux-x64.AppImage`
3. `Multi-Converter_X.Y.Z_linux-x64.AppImage.sig`
4. `Multi-Converter_X.Y.Z_linux-x64.AppImage.sha256`

Linux automatic updates are enabled when a release includes Linux. `latest.json` must contain `linux-x86_64`, point to `Multi-Converter_X.Y.Z_linux-x64.AppImage` and use the exact signature content from `Multi-Converter_X.Y.Z_linux-x64.AppImage.sig`.

For a Linux-only public application release, upload exactly these five application assets:

1. `latest.json`
2. `Multi-Converter_X.Y.Z_linux-x64.AppImage`
3. `Multi-Converter_linux-x64.AppImage`
4. `Multi-Converter_X.Y.Z_linux-x64.AppImage.sig`
5. `Multi-Converter_X.Y.Z_linux-x64.AppImage.sha256`

Linux asset rules:

- `Multi-Converter_X.Y.Z_linux-x64.AppImage` is the versioned Linux x64 AppImage generated by the verified Linux release build.
- `Multi-Converter_linux-x64.AppImage` is the stable Linux download alias used by README download links and must be copied from the exact same verified versioned AppImage.
- `Multi-Converter_X.Y.Z_linux-x64.AppImage.sig` is the Tauri updater signature for the versioned AppImage.
- `Multi-Converter_X.Y.Z_linux-x64.AppImage.sha256` is the manual integrity check for the versioned AppImage. It must contain the SHA-256 hash computed from `Multi-Converter_X.Y.Z_linux-x64.AppImage`, preferably in the format `<SHA256>  Multi-Converter_X.Y.Z_linux-x64.AppImage`.
- Do not create a separate SHA-256 asset for `Multi-Converter_linux-x64.AppImage`; it is an alias of the versioned AppImage and must have the same hash.
- Do not upload Linux release assets unless the exact release-named AppImage has passed `npm run verify:linux-appimage` on Linux x64.
- Do not upload Linux updater aliases, invented signatures, `.deb`, `.rpm`, tarballs, portable folders or extra Linux aliases unless this section and `scripts/validate-release-assets.mjs` are intentionally updated together.

Validate Linux-only assets, including their Linux-only `latest.json`, with:

```bash
npm run validate:release-assets -- --version X.Y.Z --dir "<folder>" --platform linux --linux-appimage-sha256 "<verified-appimage-sha256>"
```

Validate Windows + Linux assets with:

```bash
npm run validate:release-assets -- --version X.Y.Z --dir "<folder>" --platform windows-linux --linux-appimage-sha256 "<verified-appimage-sha256>"
```

When a public release includes Windows, macOS and Linux together, it must upload exactly these thirteen application assets:

1. `latest.json`
2. `Multi-Converter_X.Y.Z_x64-setup.exe`
3. `Multi-Converter_X.Y.Z_x64-setup.exe.sig`
4. `Multi-Converter_X.Y.Z_x64-setup.exe.sha256`
5. `Multi-Converter_windows-x64_setup.exe`
6. `Multi-Converter_X.Y.Z_macos-aarch64.dmg`
7. `Multi-Converter_macos-aarch64.dmg`
8. `Multi-Converter_X.Y.Z_macos-aarch64.app.tar.gz`
9. `Multi-Converter_X.Y.Z_macos-aarch64.app.tar.gz.sig`
10. `Multi-Converter_X.Y.Z_linux-x64.AppImage`
11. `Multi-Converter_linux-x64.AppImage`
12. `Multi-Converter_X.Y.Z_linux-x64.AppImage.sig`
13. `Multi-Converter_X.Y.Z_linux-x64.AppImage.sha256`

Validate Windows + macOS + Linux assets with:

```bash
npm run validate:release-assets -- --version X.Y.Z --dir "<folder>" --platform desktop --macos-dmg-sha256 "<verified-dmg-sha256>" --macos-updater-sha256 "<verified-updater-sha256>" --linux-appimage-sha256 "<verified-appimage-sha256>"
```

Do not upload `.deb`, `.rpm`, tarballs, portable folders or extra Linux aliases unless this section and `scripts/validate-release-assets.mjs` are intentionally updated together.

## Conversion Quality

- GIF handling must distinguish static GIFs from animated GIFs: static GIFs use image targets, animated GIFs use video targets.
- Integrated image conversions must decode and validate output files, including ICO compatibility.
- PDF text conversions must preserve readable text and accented characters.
- PDF-to-Markdown conversion is text-first. Preserve extractable text and reconstruct repeated table-like rows when possible, but do not claim that Markdown reproduces image pixels, visual layout, cryptographic signatures or text from scanned-only pages without OCR.
- Clipboard imports are implicit and local: accept paste events only during the Files and Formats steps, prefer native file paths when available, and persist memory-backed text/image/audio/video data to a temporary local file before analysis. Do not add a dedicated paste button unless the maintainer explicitly changes this product constraint.
- Base media conversions rely on bundled `ffmpeg` and `ffprobe`; advanced document/PDF/image conversions rely on bundled PDFium, LibreOffice, Pandoc and libvips resources. Use `npm run prepare:bundled-engines` and `npm run validate:bundled-engines` when restoring or validating bundled engines manually.

## Frontend QA

For converter/OCR UI changes, verify file import, format selection, cancellation/retry, export and the OCR dialog, including keyboard focus and responsive layouts. There is no editor workspace.

Use `npm run dev -- --host 127.0.0.1` for UI preview. Use `npm start` or `npm run tauri:dev` when testing real conversions, sidecars, updater runtime or file-system behavior.

## Release Notes

The automatic updater must display the real release notes for the exact published version. Do not add fake, test or placeholder update notes to production code. The release body, updater metadata and visible release notes should describe the same version and the same user-visible changes.

Public GitHub release bodies and updater `latest.json` notes must be published in English only. Do not publish localized release-note blocks such as `fr`, `es`, `de`, `pt` or `it` in GitHub release bodies or updater metadata.

The app may translate fetched English release notes at display time through its configured online translation endpoint. If translation is unavailable or the user is offline, show the original English notes rather than attempting an offline translation.

Use at most one optional English Markdown marker block:

```markdown
<!-- mc-release-notes:en -->
English release notes here.
<!-- /mc-release-notes -->
```

### Required Sections

Every release note must include these main sections, in this order. These required sections must always appear before conditional sections:

1. Title: `# Multi-Converter vX.Y.Z`, matching the exact version being published.
2. Opening sentence: one short, friendly sentence explaining the release in plain language.
3. `## Highlights`: the most important user-visible changes, sorted by impact, even if the release is mostly fixes.
4. `## Download And Installation`: supported platform, installer asset and any updater/signing note users must know.
5. `## Validation`: concise proof that the release was checked, including tests and build status.

For releases that include macOS, `## Download And Installation` must name the Apple Silicon DMG exactly and state whether the macOS build is Apple-signed/notarized. If it is not Apple-signed and not notarized, include short, user-facing instructions to open it through `System Settings > Privacy & Security > Open Anyway` after the first launch warning.

### Conditional Sections

Add these sections only when they are relevant. Omit empty sections. Conditional sections must come after the required sections, in the order below unless a small adjustment clearly improves readability.

1. `## What's New`: new features, new settings, new workflows or new visible capabilities.
2. `## Formats And Conversions`: added/removed formats, changed conversion behavior, engine changes, quality changes or compatibility changes for formats such as GIF, DOC, PDF, ICO, WebP, audio or video.
3. `## Interface And Usability`: UI changes, dialogs, onboarding, settings, notifications, accessibility, responsive layout or wording.
4. `## Performance And Reliability`: speed, memory use, cancellation, error handling, crash prevention, large-file behavior or stability improvements.
5. `## Fixes`: bugs, regressions, confusing behavior or broken workflows that were corrected.
6. `## Security And Privacy`: security fixes, privacy-relevant behavior, dependency risk notes or changes that affect local-only guarantees.
7. `## Compatibility`: OS support, architecture support, installer compatibility, updater compatibility or behavior that changes for existing users.
8. `## Known Limitations`: remaining limitations, unavailable platforms, disabled formats or follow-up work users should know.
9. `## Developer And Build Notes`: only for release-critical maintainer details such as signing requirements, CI changes, release asset naming or build workflow changes. This section should normally be near the end because it is technical.

### Style Rules

- Do not use a copy-paste release note template. Create the release notes from these instructions and the verified changes for the exact version being published.
- Keep section order stable: required sections first, then conditional sections in the order above, unless readability clearly benefits from a small adjustment.
- Describe changes compared only with the previous published version. If a feature was added and then a bug, wording issue or internal behavior in that same unreleased feature was fixed before publication, mention only the final feature users receive. Do not list fixes, improvements or regressions for work that users could never experience in a published version.
- Emojis or small visual markers are very encouraged and recommended when they improve readability, make changes easier to scan or help non-technical users understand the release faster. Use them intentionally as scan aids, especially in Highlights, Download And Installation, Validation and user-facing limitation notes.
- Be specific: name exact formats, platforms, installer assets, engines or workflows when they changed.
- Do not claim a conversion works unless tests or manual verification proved it.
- Do not invent features, supported formats, release assets, tests, signatures, updater artifacts or installer names. Verify them from the current files, command output or release workflow.
- In `## Validation`, mention categories of checks that passed, not full logs. Good examples are TypeScript/i18n checks, Rust tests, conversion matrix, PDFium wrapper tests, Clippy and the Windows x64 build.
- Do not overpromise quality. If a conversion is basic, fallback-based or text-only, say so clearly.
- Keep release notes accurate for the exact version being published; do not reuse notes from another version without checking every item.
