# Multi-Converter V1.0.7 Development Plan

## 2026-12-12 — Windows system prerequisite

Use the Microsoft Visual C++ x64 system runtime for Windows OCR. A missing
prerequisite offers an explicit installation action in Settings. Fetch setup
directly from Microsoft and let its interactive installer handle consent.
Keep the five FP32 models and ONNX Runtime local. Never mirror the Microsoft
setup or CRT DLLs as engine assets. Retain the current engine release URL
paths for installed clients and builds pinned to earlier manifests.

## 2026-12-12 — Windows selective repair and ICO exports

Windows checks bundled conversion engines, OCR runtime and original FP32
models at startup and on request in Settings. It restores only missing or
damaged files. An upgrade retires the prior local recovery archive. The
[Windows supplement](THIRD_PARTY_ENGINES.md#windows-repair-distribution) and
the shared macOS and Linux FP32 archive are published separately from the app. See [the OCR contract](V1_0_7_OCR.md) and
[installed maintenance tests](TESTING.md#installed-windows-maintenance).

Selecting ICO exposes per-file sizes and color depth directly in the conversion
workspace. One file contains the selected subset of 16, 32, 48, 64, 128 and
256 px square frames. The default stays 256 px with 32-bit alpha. The 8-bit
palette uses a binary mask and allows up to 128 px. Switching to 8 bits keeps
all compatible sizes, or falls back to 128 px when only 256 px was selected.
Returning directly to 32 bits restores the previous size selection.
Images keep their aspect ratio with transparent margins. Estimates and
recovery plans use the same settings as the encoder.

## 2026-12-09 — Maximum video size in the workspace

Eligible H.264 and VP9 files expose the existing two-pass file size ceiling
directly above the quality controls in Convert and Compress. The field shares
its value with the advanced dialog. Batch quality changes and compatible
codec or format changes retain the ceiling. Invalid values block the batch
even when the affected row is off screen. See the [video settings guide](VIDEO_PROFILES.md#set-a-maximum-file-size)
and the [validation record](V1_0_7_VALIDATION.md#2026-12-09--maximum-video-size-in-the-workspace).

## 2026-12-06 — Professional export presets

The advanced workspace adds personal and batch presets for audio and images,
three additional video delivery presets and searchable PDF output with
configurable OCR confidence. See the [export contract](EXPORT_PRESETS.md).

## 2026-12-05 — Video profiles

The workspace provides advanced video settings per file or across compatible
files in a batch. It offers export presets and locally saved presets, codec and
profile selection, quality and average bitrate, strict two-pass size targets for
H.264 and VP9, frame size and cadence, HDR-to-SDR, audio and subtitle selection,
and controls for chapters, timecode and metadata. See
[native validation and compatibility](VIDEO_PROFILES.md).

## 2026-11-12 — Compression and lossless profiles

The dedicated Compress operation keeps the source format and enforces a native
no-growth output rule. Compatible existing quality menus gain a verified
Lossless preset. Results moves report export to a secondary menu.
Every compression input has individual/batch profiles; PNG, WebP and TIFF now
include three quality levels plus Lossless, and FLAC/ALAC expose three effort
levels. Sizes recalculate with each selection and Home preserves the profile.
See [the contract, Windows evidence and remaining platform gates](LOSSLESS_COMPRESSION.md).

## 2026-11-11 — Goal-based redesign integrated locally

The approved flow is integrated into the production Svelte/Tauri application:
adaptive single/batch settings and the full-window PDF/image OCR reader.
See [the implementation and acceptance ledger](REDESIGN_INTEGRATION_2026_11_11.md).
This is unreleased work, not new installer or cross-platform acceptance.

## Status

- Development version: **V1.0.7**; published baseline: **V1.0.6**.
- Last documentation review: **2026-11-12**.
- Release status: **not ready**.
- The Windows installed-footprint work targets **750 MB** after installation
  and first use. The selected private **341.64 MB** NSIS installs **628.80 MB**
  on the tested NTFS volume. First-use data brings the measured total to
  **640.39 MB**. All five full-precision OCR modules match their official hashes.
  The maintainer preferred this profile after reviewing the measured timings. See the
  [installed-footprint validation](V1_0_7_VALIDATION.md).
- Session handoff: [2026-11-08 closeout and restart notes](SESSION_HANDOFF_2026_11_08.md),
  including installer/decompressed/installed-size distinctions and remaining gates.
- Windows weight-reduction lot 4 integrates a Rust/ONNX CPU worker while keeping
  all five medium modules, full precision, the original dictionary and offline
  processing. The autonomous worker and reversible model-storage variant pass
  the 40-case corpus at 100%. Runtime preparation is about 25 MB instead of
  612 MB, excluding models. Integrated gates pass and the exact NSIS is
  **341,519,995 bytes / 341.52 MB**, below the requested 350 MB ceiling.
  All payload files, the five restored models, CRC and updater signature verify.
  Installed-GUI acceptance remains pending. [Evidence and limits](ENGINE_REDUCTION_LOT4.md).
- Package-weight audit completed on 2026-11-07:
  [measurements and optimization proposals](ENGINE_SIZE_AUDIT_2026_11.md).
  The maintainer authorized execution afterwards. Lot 1 built a private setup
  of 845,749,678 bytes (15.4% smaller). The stronger Windows lot 2 stages raw
  Office/OCR resources for solid LZMA/128 MiB compression; its source, native
  Office parity and unchanged OCR integrity checks pass. Lot 2 produced a
  513,064,488-byte setup. Lot 3 now uses separately locked slim OCR/Office
  profiles, retaining all five models and all inference/conversion binaries.
  The 40 OCR texts match the original reference exactly; seven Office formats
  retain exact text/page/raster parity. Native upgrade-overlay integrity passes,
  including strict hashes for known leftover resources. See the
  [current artifact measurements and proof limits](ENGINE_REDUCTION_EXECUTION.md)
  and [lot 3 report](ENGINE_REDUCTION_LOT3.md).
  Lot 3 did not reach 300 MB; lot 4 now meets the renewed 350 MB ceiling while
  keeping full-precision models and formats. Installed-GUI acceptance remains pending. No
  user-cache cleanup or Linux/macOS preparation is included.
- Active migration architecture: desktop Svelte 5 + Tailwind 4 + shadcn-svelte,
  retaining Rust/Tauri/TypeScript/Vite. The maintainer approved it on 2026-11-01;
  [execution mandate and acceptance](MANDAT_MIGRATION_SVELTE.md). Source porting is complete on `codex/migrate-svelte`; see the
  [execution ledger](MIGRATION_SVELTE_EXECUTION.md). The site is outside this
  migration, and installed/final-source platform gates must be renewed.
- Current application-source checkpoint: `2e907a86` (native Windows FP32 OCR, complete local DLL closure and reversible model storage, retaining v3 Office and native title-bar themes), implementation branch
  `codex/migrate-svelte`; locally integrated on `codex/test`. Documentation-only
  commits may follow this functional checkpoint.
- Native title-bar appearance was verified in a Windows development window on
  2026-11-05; [proof](audits/2026-11-05/native-titlebar/validation.json). This
  targeted correction does not resume Linux/macOS staging or installed acceptance.
- Workspace: standalone `Développement/Multi-Converter`;
  [location, rules and worktree recovery](LOCAL_WORKSPACE.md).
- Historical NSIS/AppImage/DMG candidates at `8b510138` and the initial Svelte
  NSIS candidate at `adf7b8ce` remain preserved. The lot 4 Windows NSIS
  reference was built on 2026-11-08 from `2e907a86`: **341.52 MB**, with
  native offline OCR, the existing title-bar fix and Office v3 resources;
  [build/integrity receipt](audits/2026-11-08/engine-lot4/windows-candidate.json).
  The preceding 2026-11-06 and lot 3 candidates remain preserved by move.
  Installed acceptance and new migrated AppImage/DMG packages remain open.
  No candidate is published.
- macOS targets Apple Silicon on macOS 15 and later; Windows x64 and Linux x64 remain supported.
- Native follow-through was stopped at the maintainer's request on 2026-11-01
  to restore local disk space. New temporary copies are removed; no additional
  installed acceptance or migrated Mac/Linux package is claimed. See the
  [storage rollback receipt](audits/2026-11-01/svelte-migration/native-preparation-rollback.json).
- Conversion/OCR audit: `codex/audit-follow-through`, based on integrated `41459c23`;
  [current work and handoff](V1_0_7_AUDIT_FOLLOW_THROUGH.md).
- `codex/test` remains the persistent integration/CI validation branch; `main` is the public stable branch.

The maintainer cancelled document and PDF editing on 2026-10-29. Multi-Converter
is a file converter. The active V1.0.7 objective is local `PP-OCRv6_medium` OCR
for PDF-to-text conversion and copying text from images, alongside the existing
conversion workflows. There is no document creation, rich-text workspace,
PDF modification, draft management or editor-specific native command surface.

The repository metadata is synchronized to `1.0.7`. This version change is not a release-readiness claim.
Do not publish application release notes, updater metadata or release assets
until the remaining gates close.

## Retained Behavior

- Files → Formats → Conversion, with native picker/drop, implicit clipboard import,
  batch jobs, cancellation, retries, temporary outputs and destination export.
- Document, PDF, image, audio and video conversion through the existing Rust,
  FFmpeg/ffprobe, PDFium, LibreOffice, Pandoc and libvips paths.
- Image text extraction and explicit copy through the OCR dialog.
- PDF hybrid extraction: usable native text first; local OCR for scanned pages.
- Packaged local `PP-OCRv6_medium` resources, CPU selection, verification, progress,
  cancellation and cleanup, without fetching models during inference or using cloud OCR.
- Import only convertible files from individual selections and nested folders. Report unsupported files with a localized count.
- Start directly on file import, including on first launch. Keep the existing settings, feedback and update behavior.
- Approved light/dark brand system, local system/light/dark preference, custom
  quality/media selectors, short accessible motion and glass navigation. Colored
  primary actions use warm-white text and deeper action shades; the exact brand
  anchors are unchanged. See [UI implementation and checks](APP_DESIGN_SYSTEM_ADOPTION.md).

## Removal And Data Handling

Both editor frontends, their styles, adapters, schemas, native domains and IPC
commands are removed. Tiptap/ProseMirror, docx.js, DOMPurify and Lucide frontend
dependencies and notices are removed with the editor-only test suites and
translations. Windows DirectWrite and the Linux font-enumeration dependency are
removed from the application manifest.

The PDFium source wrapper no longer accepts structural inspection, patches,
editable copies or editor-page rendering; its conversion/OCR text inspection,
page count and image rendering remain. Its dependency manifest and Cargo lock
are retained because the existing engine preparation/provenance contracts pin
the exact wrapper graph. Removing those unused dependencies requires a new
reviewed engine build, fingerprints and notices, and is not silently folded into
this application cleanup. Existing staged engine binaries are unchanged.

Legacy `multi-converter-app-mode=editor` preferences no longer select a workspace.
Old local drafts, images and user source documents are not deleted or migrated.
Historical editor reports remain explicitly historical, accessible through Git
and the documentation index; they no longer define feature or release gates.

## Remaining Release Gates

1. Run the canonical Windows gate on the final integrated source and lockfiles.
2. Verify installed Windows conversion/OCR, native picker/drop, offline behavior,
   cancellation, cleanup, restart and source integrity using the current 66-scenario
   acceptance manifest. Old 101-scenario editor-inclusive receipts are historical.
3. Build and verify real macOS Apple Silicon and Linux x64 engine/runtime packages;
   complete native conversion/OCR and final downloaded-package acceptance.
4. Review final third-party licenses/NOTICE files and signed updater artifacts.
5. Validate exact application assets and release metadata before publication.

`docs/V1_0_7_VALIDATION.md` records current checks and proof limits.
`docs/V1_0_7_OCR.md` remains the OCR runtime and behavior contract.
Browser previews prove UI behavior only, not native conversions or inference.

## Approved Audit Implementation — 2026-10-30

The maintainer approved the comprehensive audit recommendations and retired Intel
macOS. Windows x64, Apple Silicon macOS and Linux x64 remain the supported targets.
The implementation and evidence ledger is [V1_0_7_APPROVED_IMPLEMENTATION.md](V1_0_7_APPROVED_IMPLEMENTATION.md).
It separates completed changes, local checks and outstanding native/release gates.
Historical V1.0.6 universal artifacts and their evidence remain unchanged.
