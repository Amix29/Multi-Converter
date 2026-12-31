# Third-party engine notices

This document is a maintainer release checklist for Multi-Converter V1. It is not legal advice. Community contributors are not expected to prepare engine releases, checksums, release notes, or redistribution packages. Verify the exact license files and notices for the specific binaries published in each release.

Multi-Converter itself is licensed under AGPL-3.0-or-later. Optional or bundled conversion engines remain separate third-party software. Their licenses are not replaced by the Multi-Converter license.

## Windows repair distribution

The [2026-12-12 review](audits/2026-12-12/windows-repair-redistribution.md)
covers the earlier 10,458-file inventory. The revised 10,453-file inventory
excludes the four Microsoft VC++ DLLs and their source-package metadata.
The user can obtain the runtime directly from Microsoft. The [736-entry supplement](https://github.com/Amix29/Multi-Converter/releases/tag/repair-windows-e39d82837da010a79ff4dc55)
is distributed with the matching source, build instructions and notices.
See [the inventory and source checklist](../tools/windows-footprint/REPAIR-NOTICES.md).
Keep the companion ZIP available for as long as these binaries are served.
Recheck every new build. This review covers the supplement only.

The OCR engine for each platform is published as a `repair-ocr-<SHA-256>` prerelease.
Its digest is pinned in `tools/ocr-runtime/native-ensemble/releases/`. Each archive
includes the worker, models, license texts, notices and corresponding sources.
Third-party native libraries come directly from their upstream publishers.

The GitHub release titles now identify [Windows x64 conversion engines](https://github.com/Amix29/Multi-Converter/releases/tag/engines-v0.1.0-alpha.0)
and [Windows x64 PDFium 149.0.7825.0](https://github.com/Amix29/Multi-Converter/releases/tag/engines-v0.1.1-alpha.0).
Keep both historical tag names in download paths. No separate qpdf or
Tesseract archive is used for repairs. Those archives were retired on
2026-12-12. Earlier Python runtime inventories below describe a different build.

## Required release rule

Every published engine archive must include:

- `engine.json`
- the binaries declared in `tools/engine-packages.config.json`
- `licenses/LICENSE.txt`
- `licenses/THIRD_PARTY_NOTICES.txt` when configured
- any additional license or notice files required by the specific engine build

Do not publish an archive if its license, notices, binary origin, redistribution terms, or checksum are not verified.

For bundled FFmpeg/ffprobe binaries, the same rule applies even though they are stored in `src-tauri/binaries` instead of a downloadable ZIP.

## Active V1.0.6 engine families

| Engine | Mode | License warning | Release requirement |
| --- | --- | --- | --- |
| FFmpeg | Base bundled | Windows x64 uses `8.1.1-essentials_build-www.gyan.dev`, configured with `--enable-gpl`. macOS and Linux use separately staged platform binaries. Treat each released executable according to its exact configuration and license bundle. | Document the exact platform build, preserve FFmpeg license/notices, and provide access to corresponding FFmpeg source/build information for the released binary. |
| ffprobe | Base bundled | Same Gyan `8.1.1` build family and GPL treatment as FFmpeg. | Keep notices aligned with the FFmpeg build it came from. |
| PDFium | Advanced bundled | BSD-3-Clause for PDFium builds, with Chromium/PDFium third-party notices. | Include PDFium license, Chromium/PDFium third-party notices, and wrapper notices. |
| LibreOffice | Advanced bundled | MPL-2.0/LGPL family with many bundled third-party components. | Include LibreOffice license files and third-party notices matching the packaged runtime. |
| Pandoc | Advanced bundled | GPL-2.0-or-later for Pandoc binaries. | Include copyright/license text and dependency notices. |
| libvips | Advanced bundled | LGPL-2.1-or-later, with many image codec dependencies that may carry separate terms. | Include libvips license and notices for all bundled DLLs/codecs. |
| 7-Zip | Future archive engine | LGPL with additional unRAR restriction if RAR support is included. | Document 7-Zip usage, link to source, and avoid implying RAR creation support unless explicitly verified. |

## V1.0.7 OCR engine

The desktop app ships the [native ensemble](../tools/ocr-runtime/native-ensemble/README.md):
the project worker, its models and their notices. ONNX Runtime and Tesseract
libraries are not redistributed. The app fetches the official wheel members
from PyPI and checks them before use. See [runtime files](OCR_ENSEMBLE_RUNTIME.md)
and [model origins](OCR_ENSEMBLE_WEIGHTS.md).

## Retired V1.0.7 OCR development engine

The Phase 3 worktree prepares `PP-OCRv6_medium` with PaddlePaddle 3.3.1,
PaddleOCR 3.7.0, PaddleX 3.7.0 and ONNX Runtime 1.26.0. Five official model
archives, their origins and SHA-256 values are locked in
`src-tauri/ocr-runtime-lock.json`. The Windows reference artifact is an
official CPU sidecar; DirectML, CoreML, OpenVINO and the native ONNX candidate
are not selected without parity evidence.

This engine remains an unreleased development resource and is not yet approved
for public redistribution. `src-tauri/ocr-runtime-licenses.json` inventories
71 logical Python distributions and 104 license files, including their hashes,
and ties them to the locked runtime aggregate. All 71 distributions now have
license coverage. `bce-python-sdk` 0.9.76 is covered by the canonical
Apache-2.0 text plus exact wheel/source hashes in
`tools/ocr-runtime/supplemental-licenses.json`, because neither upstream
artifact embeds a license file. The development notice is present in `NOTICE`.
Maintainer review of native-library notices and model redistribution terms is
still required before public packaging. The top-level Apache-2.0 licenses for
PaddleOCR, PaddleX and PaddlePaddle are necessary but not sufficient.

The model artifact is 185,082,003 installed bytes. The original Windows runtime
is 660,643,156 installed bytes and its verified source archive is 236,811,152
bytes. The November 7 Windows distribution profile retains 612,271,290 bytes
in 4,990 files: Paddle development headers, two static import libraries and the
OpenCV video-reader plugin are omitted. No inference/image-codec binary or model
is replaced; all original notices are retained. Source and distribution hashes
are recorded separately in the OCR contract and `windows-ocr-profile.json`.
Known original leftover files are accepted only at their pinned size/hash during
an upgrade; they are not included in the new package. Licensing obligations
remain unchanged. Linux and Apple Silicon official OCR artifacts have since been built
and packaged reproducibly. Their matching selection and license inventories are
recorded in `docs/audits/2026-10-30/`; Linux covers 71 distributions / 103 license
files and Apple Silicon 72 distributions / 104 license files. All distributions
have license coverage and neither inventory has unresolved metadata. These are
local engineering receipts, not public redistribution approval or installed
application acceptance. See `V1_0_7_AUDIT_FOLLOW_THROUGH.md` for current inference
and package evidence.

The Windows package derives a 328,694,744-byte headless distribution profile
from the verified 483,796,141-byte LibreOffice release archive. The original
download URL/hash remain in `engines-manifest.json`; the derived archive has
its own source/output hashes in `windows-libreoffice-profile.json`. It removes
internal UI extras, preserves conversion libraries/filters, dictionaries,
hyphenation, locales, fonts and notices, and is extracted locally when needed.
No new derived asset is claimed as published. LibreOffice and its license and
notice requirements remain part of the application. See
[`ENGINE_REDUCTION_EXECUTION.md`](ENGINE_REDUCTION_EXECUTION.md) for exact scope
and native parity evidence.

## macOS engine status

V1.0.6 is published as one universal DMG. Any V1.0.7 engine change, including OCR, must be rebuilt and revalidated for both Apple Silicon and Intel before a new universal DMG is published. Do not reuse Windows OCR binaries or claim macOS OCR from source inspection.

For the universal DMG, release sidecars should include the `*-universal-apple-darwin` files required by Tauri's `externalBin` handling. The Apple Silicon and Intel inputs used to create those universal files must have matching license and notice coverage.

The macOS packaging contract lives in `tools/engine-packages.macos.config.json`. It expects reviewed `macos-universal` sources under `engine-sources/macos-universal/`. PDFium, LibreOffice and Pandoc have upstream macOS archive candidates and can be staged on macOS with `npm run prepare:macos-upstream-engines`.

The original V1.0.5 `codex/test` automation staged the maintainer-provided FFmpeg/ffprobe inputs and Homebrew-derived portable libvips runtime archives later used by the desktop release work. This is historical provenance, not permission to reuse those steps unchanged for OCR. `npm run prepare:ffmpeg-engine:macos` accepts only explicit archives with SHA-256 checksums, either as one combined archive per architecture or as separate `ffmpeg` and `ffprobe` archives, then creates universal sidecars with `lipo`. `npm run prepare:libvips-engine:macos` accepts only two already-portable libvips runtime trees and rejects non-system absolute dynamic links such as Homebrew, MacPorts or Fink paths.

macOS upstream engine downloads must be pinned before staging. Set `PDFIUM_MACOS_UNIVERSAL_ARCHIVE_SHA256`, `LIBREOFFICE_MACOS_AARCH64_DMG_SHA256`, `LIBREOFFICE_MACOS_X86_64_DMG_SHA256`, `PANDOC_MACOS_AARCH64_ARCHIVE_SHA256` and `PANDOC_MACOS_X86_64_ARCHIVE_SHA256` when running the macOS upstream engine preparation workflow or scripts. Windows upstream preparation has the same rule for `PANDOC_WINDOWS_X64_ARCHIVE_SHA256`, `PDFIUM_WINDOWS_X64_ARCHIVE_SHA256`, `LIBREOFFICE_WINDOWS_X64_MSI_SHA256`, `LESSMSI_WINDOWS_X64_ARCHIVE_SHA256` and `LIBVIPS_WINDOWS_X64_ARCHIVE_SHA256`.

The normal committed embedded manifest remains conservative for public builds unless a release workflow stages the reviewed `macos-universal` entries. macOS release notes and user-facing docs must limit macOS conversion claims to the engines that are actually bundled and tested in the final DMG.

## Windows PDFium provenance

The Windows x64 PDFium package is built only from the locked official
`pdfium-win-x64.tgz` for PDFium `149.0.7825.0` (`chromium/7825`). The archive
and extracted `pdfium.dll` have separate SHA-256 checks. The post-audit
Multi-Converter wrapper is version `0.4.0`, is distributed under
`AGPL-3.0-or-later`, and uses the separately licensed Rust `pdfium-render`
crate at `0.9.1` (`MIT OR Apache-2.0`) plus `lopdf` `0.42.0` (`MIT`) for
bounded structural inspection and explicit unsigned-copy creation. Neither
crate executes active PDF content. PDFium retains its BSD-3-Clause license and the package embeds the
Chromium/PDFium third-party notices. Do not describe the wrapper as being
licensed by PDFium or the Rust crate license, and do not remove the upstream
notices when repackaging.

The following historical Windows candidate was unpublished. Its wrapper was
compiled from the Cargo lock at SHA-256
`6462b7bf8f748280d276316c2634f0faf8eb8ecd5c0d794ca0c445edc4decc7f`.
The historical 3,943,936-byte executable has SHA-256
`07b3e7e61483de6e7ceb1de3596d839fa0b421118c42605de8accf62835388ec`.
Two package runs produced the same 5,127,516-byte ZIP at SHA-256
`6627a3ca4ff30c302838b51c3830847419a30000fc155deea07b638edc8f02ea`;
the extracted engine tree measures 11,233,580 bytes.
The current repair wrapper is 969,216 bytes and is pinned by
`tools/pdfium-windows-x64.lock.json`. The committed application manifest identifies the historical
published 0.3.0 package until a reviewed 0.4.0 staging artifact has a real
public URL. The engine prerelease, when authorized, contains only the versioned
engine ZIP, its checksum and the one-entry engine manifest. The new 0.4.0
package remains a staging input. Current Windows repair ranges use the
published archive for 17 unchanged files and the unpublished supplement
for the five remaining files, including the 0.4.0 wrapper.

## User-facing warning

Recommended release wording:

> Multi-Converter bundles platform-specific third-party conversion engines for better format support. These engines are separate software packages with their own licenses and notices. The bundled engine set may add GPL, LGPL, MPL, BSD, Apache, or similarly licensed components depending on the selected platform and engines.

## Packaging checks

Before publishing V1 engine archives:

1. Run `npm run validate:engines`.
2. Run the relevant `prepare:*` and `package:*` scripts.
3. Inspect each generated ZIP and confirm license files are present.
4. Confirm `src-tauri/engines-manifest.json` uses release URLs, not local `file:///` URLs, for public builds.
5. Confirm each manifest checksum matches the final uploaded archive.
6. Keep release artifacts separate from the source repository.
7. Run `src-tauri/binaries/ffmpeg-x86_64-pc-windows-msvc.exe -version` and `src-tauri/binaries/ffprobe-x86_64-pc-windows-msvc.exe -version`, then keep the detected version/configuration in the release notes.
8. Attach or link the corresponding FFmpeg source/build information for the bundled Gyan GPL build.

## References

- FFmpeg legal notes: https://www.ffmpeg.org/legal.html
- LibreOffice licenses: https://www.libreoffice.org/licenses/
- Pandoc copyright/license: https://github.com/jgm/pandoc/blob/main/COPYRIGHT
- libvips license: https://www.libvips.org/
- PDFium project/license: https://github.com/PDFium/PDFium
- 7-Zip FAQ/license notice: https://www.7-zip.org/faq.html
- PaddleOCR repository/license: https://github.com/PaddlePaddle/PaddleOCR
- PP-OCRv6 documentation: https://github.com/PaddlePaddle/PaddleOCR/blob/main/docs/version3.x/algorithm/PP-OCRv6/PP-OCRv6.md

## Windows direct-resource profile (2026-11-07)

The unreleased v3 Windows direct-resource payload keeps conversion executables,
filters, fonts, locales, hyphenation data, licenses and notices. Its Office
spellchecking/thesaurus data and registrations are omitted because the desktop
has no editing workspace. Frozen source hashes and small XML overlays live in
`tools/engine-profiles/`; an independent XML audit checks preservation of all
other registry semantics. The v3 Office profile also omits 4,182 translated
`org.openoffice.Office.UI` components from 123 locale registry files, using
frozen byte ranges and source/output hashes. A separate semantic audit proves
all 3,198 non-UI components in these files remain identical. No conversion binary,
font, filter, document locale or hyphenation file is removed by this v3 step.
The OCR distribution uses its separately pinned profile above; all five models
retain their original lock. Notices and the additional OCR license folder remain bundled.
Solid LZMA changes transport compression only; the public engine origin manifest
and historical release archives remain unchanged. See the
[reduction ledger](ENGINE_REDUCTION_EXECUTION.md) for evidence and proof limits.
