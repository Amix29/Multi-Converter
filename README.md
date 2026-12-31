# Multi-Converter

<p align="center">
  <img src="docs/readme-banner.svg" alt="Multi-Converter - Local, private and open source file conversion" width="100%">
</p>

<p align="center">
  <a href="https://github.com/Amix29/Multi-Converter/releases/latest">
    <img alt="Release" src="https://img.shields.io/github/v/release/Amix29/Multi-Converter?label=Release&color=2563eb">
  </a>
  <a href="https://github.com/Amix29/Multi-Converter/actions/workflows/build.yml">
    <img alt="Build status" src="https://img.shields.io/github/check-runs/Amix29/Multi-Converter/main?name=quality-gate&label=Build">
  </a>
  <a href="LICENSE">
    <img alt="License" src="https://img.shields.io/badge/License-AGPL--3.0--or--later-0f766e">
  </a>
</p>

<p align="center">
  <strong>Multi-Converter</strong> is a <strong>free</strong> and <strong>open source</strong> tool to convert your files directly on your computer.<br>
  Documents, images, audio and video — no account, no cloud, no file upload to any server.
</p>

<p align="center">
  <a href="https://github.com/Amix29/Multi-Converter/releases/latest/download/Multi-Converter_windows-x64_setup.exe">
    <img alt="Download for Windows" src="https://img.shields.io/badge/⬇️%20Download%20for%20Windows-.exe-2563eb?style=for-the-badge">
  </a>
  <a href="https://github.com/Amix29/Multi-Converter/releases/latest/download/Multi-Converter_macos-universal.dmg">
    <img alt="Download for macOS" src="https://img.shields.io/badge/⬇️%20Download%20for%20macOS-.dmg-111827?style=for-the-badge">
  </a>
  <a href="https://github.com/Amix29/Multi-Converter/releases/latest/download/Multi-Converter_linux-x64.AppImage">
    <img alt="Download for Linux" src="https://img.shields.io/badge/⬇️%20Download%20for%20Linux-.AppImage-16a34a?style=for-the-badge">
  </a>
</p>

---

## Table of Contents

- [Why use Multi-Converter?](#why-use-multi-converter)
- [Download](#download)
- [macOS Installation](#macos-installation)
- [Linux Installation](#linux-installation)
- [Overview](#overview)
- [V1.0.7 In Development](#v107-in-development)
- [Local OCR (V1.0.7 development)](#local-ocr-v107-development)
- [Supported Formats](#supported-formats)
- [Privacy](#privacy)
- [Bundled Conversion Engines](#bundled-conversion-engines)
- [Licenses](#licenses)
- [Legal Notice](#legal-notice)
- [Development](#development)
  - [Tech Stack](#tech-stack)
- [Contact](#contact)
- [Contributing](#contributing)
- [Code of Conduct](#code-of-conduct)
- [Security](#security)
- [Star History](#star-history)

---

## Why use Multi-Converter?

| Key point | What it means for you |
| --- | --- |
| 🆓 **Free and open source** | Use **Multi-Converter** freely and browse its source code. |
| 🔒 **Local and private** | Your files stay on your computer throughout the conversion. |
| 🔄 **Multi-format** | Documents, images, audio and video — all handled in a single app. |
| 🔎 **Local OCR** | V1.0.7 will extract text from PDFs and images with a local multilingual OCR engine. |
| ⚡ **Ready after install** | Conversions run locally with the engines bundled for each release platform. |

---

## Download

| System | Status | Download |
| --- | --- | --- |
| 🪟 Windows x64 | ✅ Available | [`.exe`](https://github.com/Amix29/Multi-Converter/releases/latest/download/Multi-Converter_windows-x64_setup.exe) |
| 🍎 macOS Apple Silicon + Intel | ✅ Available | [`.dmg`](https://github.com/Amix29/Multi-Converter/releases/latest/download/Multi-Converter_macos-universal.dmg) |
| 🐧 Linux x64 | ✅ Available | [`.AppImage`](https://github.com/Amix29/Multi-Converter/releases/latest/download/Multi-Converter_linux-x64.AppImage) |

The macOS direct download uses the stable latest asset `Multi-Converter_macos-universal.dmg`. Each release also keeps the versioned DMG asset `Multi-Converter_X.Y.Z_macos-universal.dmg` for traceability.

The Linux direct download uses the stable latest asset `Multi-Converter_linux-x64.AppImage`. Each release also keeps the versioned AppImage asset `Multi-Converter_X.Y.Z_linux-x64.AppImage` for traceability.

---

## macOS Installation

The macOS build is a universal DMG for both Apple Silicon and Intel Macs.

Download `Multi-Converter_macos-universal.dmg` for the latest macOS release. The same release also includes the versioned asset `Multi-Converter_X.Y.Z_macos-universal.dmg`.

This macOS build is not Apple-signed and not notarized. On first launch, macOS may block it. To open it safely:

1. Open `Multi-Converter.app` once from Applications.
2. Go to `System Settings > Privacy & Security`.
3. Choose `Open Anyway`, then confirm `Open`.

This approval is normally needed only on the first launch for that downloaded app copy, or after installing a new version. macOS automatic updates are enabled for builds that include the Tauri updater-signed artifacts.

---

## Linux Installation

Download `Multi-Converter_linux-x64.AppImage` for the latest Linux x64 release.

Most Linux desktops need the AppImage to be marked executable once:

```bash
chmod a+x Multi-Converter_linux-x64.AppImage
./Multi-Converter_linux-x64.AppImage
```

Linux automatic updates are enabled for builds that include the Tauri updater-signed AppImage artifact.

---

## Overview

<p align="center">
  <img src="docs/screenshots/01-files.png" alt="Adding files" width="32%">
  <img src="docs/screenshots/02-format.png" alt="Choosing a format" width="32%">
  <img src="docs/screenshots/03-output.png" alt="Conversion complete" width="32%">
</p>

The current public release is **V1.0.6** for Windows x64, universal macOS and Linux x64. **V1.0.7 is in development** and focuses on local multilingual OCR for conversion and image-text extraction.

---

## V1.0.7 In Development

V1.0.7 focuses on conversion and local OCR. Document and PDF editors were removed on 2026-10-29.

| Workstream | Goal | Current status |
| --- | --- | --- |
| 🔎 OCR | Convert scanned/image PDFs to text formats and copy text from images with the local multilingual engine | Implemented in development; packaged and multiplatform validation remains open |
| Interface | Consistent light/dark identity, accessible selectors and motion | Implemented locally; native visual and installed-package acceptance remains open |

Repository and application metadata target `1.0.7`; this is an unpublished development version.

The development interface now offers **Settings → Appearance → System / Light /
Dark**, custom quality/media selectors, short micro-interactions and a glass
navigation panel that appears after scrolling. Primary colored buttons use
warm-white labels. See the [theme CSS](src/styles/theme/tokens.css) and [UI checks](docs/TESTING.md).

The complete scope and release gates are defined in [`docs/V1_0_7_PLAN.md`](docs/V1_0_7_PLAN.md). The full documentation map is available in [`docs/README.md`](docs/README.md).

---

## Local OCR (V1.0.7 development)

The V1.0.7 development tree integrates a [local multilingual OCR engine](tools/ocr-runtime/native-ensemble/README.md) to:

- convert scanned or image-only PDFs to TXT, Markdown and HTML;
- extract text from PNG, JPEG, WebP, TIFF and BMP images;
- let the user copy recognized image text to the clipboard.

OCR processing must remain offline. Source images, PDF pages and recognized text must not be uploaded. The model and inference runtime will be pinned, checksum-verified and packaged locally.

This implemented development path does not close the native packaged-app and
cross-platform release gates. Existing PDF conversions with an extractable
text layer continue to use the local text path. The current local PDFium 0.4.0
candidate is a maintainer-only development exception, not published release
evidence.

See [`docs/V1_0_7_OCR.md`](docs/V1_0_7_OCR.md) for the product behavior, local architecture, security rules and validation matrix.

---

## Supported Formats

This table follows the application source in this checkout. For a published build, use the catalog at its release tag.

<!-- formats:start -->
**44 formats · 58 recognized extensions**

| Type | File extensions |
| --- | --- |
| Documents | `pdf` `docx` `doc` `txt` `log` `html` `htm` `csv` `json` `odt` `rtf` `md` `markdown` `epub` `xml` |
| Images | `png` `jpg` `jpeg` `gif` `svg` `webp` `tif` `tiff` `bmp` `ico` |
| Video | `mp4` `m4v` `mkv` `webm` `mov` `avi` `wmv` `3gp` `3g2` `mts` `m2ts` `mpg` `mpeg` `mpeg2` `ogv` |
| Audio | `mp3` `m4a` `aac` `flac` `wav` `ogg` `oga` `wma` `opus` `aiff` `aif` `alac` `ac3` `mp2` `amr` `au` `snd` `caf` |

**Conversion pairs** — Windows 589 · macOS 553 · Linux 589.
Counts exclude same-format compression. Some outputs depend on the input file and available engines.

[Format catalog](catalog/formats.json) · [How to read it](catalog/README.md)
<!-- formats:end -->

A still GIF offers image outputs. An animated GIF offers video outputs. PDF pages exported as PNG or JPEG arrive in a ZIP archive. The macOS build excludes AMR.

---

## Privacy

Conversions run on **your machine**. An internet connection may be required to download the app or install an update, but **Multi-Converter** never sends your files to the cloud. The planned V1.0.7 OCR follows the same rule: PDF pages, images and recognized text stay local.

---

## Bundled Conversion Engines

The Windows x64 installer and macOS universal DMG bundle third-party engines for **Office**, **PDF**, **Markdown/HTML/EPUB** and **advanced image** conversions, so users do not need a separate download after setup. Linux AppImage releases must pass the Linux engine checklist before claiming the same advanced document/PDF/image coverage.

*Full Windows x64 installation as declared in the manifest, sizes rounded. macOS bundle sizes may differ:*

| Engine | Mainly used for | Download | Once installed | License |
| --- | --- | ---: | ---: | --- |
| PDFium | PDF to image rendering | 5.6 MB | 13.1 MB | BSD-3-Clause |
| LibreOffice headless | Accurate Office and PDF conversions | 483.8 MB | 1.51 GB | MPL-2.0 |
| Pandoc | Markdown, HTML, EPUB, DOCX | 40.7 MB | 231.1 MB | GPL-2.0-or-later |
| libvips | Advanced images | 10.8 MB | 28.5 MB | LGPL-2.1-or-later |
| **Total** | Bundled advanced engines | **540.9 MB** | **1.79 GB** | Multiple licenses |

---

## Licenses

**Multi-Converter**'s code is licensed under the **GNU Affero General Public License v3.0 or later** (`AGPL-3.0-or-later`). See [LICENSE](LICENSE).

**Multi-Converter** uses third-party conversion engines that retain their own licenses, notices and redistribution conditions. They do not change license because you use them through **Multi-Converter**.

Key points:

- **Multi-Converter** itself is licensed under **AGPL-3.0-or-later**.
- The selected PaddleOCR project is licensed under **Apache-2.0**. Exact runtime, model and dependency notices will be added when the OCR engine is actually packaged.
- Third-party engines remain separate software with their own licenses.
- The **Windows x64 V1** release bundles **FFmpeg** and **ffprobe** `8.1.1-essentials_build-www.gyan.dev`, built with `--enable-gpl`: the bundled executables are treated as third-party software covered by the GPL in this distribution.
- The Windows x64 installer and macOS universal DMG bundle **PDFium**, **LibreOffice**, **Pandoc** and **libvips**, each under their own license. Linux advanced engine redistribution must be verified separately before public release notes claim full Linux document/PDF/image coverage.

See [NOTICE](NOTICE) and [docs/THIRD_PARTY_ENGINES.md](docs/THIRD_PARTY_ENGINES.md) for details.

---

## Legal Notice

*This documentation is not legal advice. Release maintainers must verify the exact obligations of the binaries and third-party engines they distribute.*

---

<h2 id="development" align="center">Development</h2>

This section is for anyone who wants to run the project locally, fix a bug, suggest an improvement, or explore the code. **Releases, installers, engine archives and release notes are prepared by the project maintainers.**

### Tech Stack

<!-- stack:start -->

#### Desktop and interface

| Category | Technology | Version |
| :--- | :--- | ---: |
| Desktop | Tauri | `2.12.5` |
| [Backend (CI)](.github/workflows/build.yml) | Rust | `1.96.0` |
| Frontend | Svelte | `5.57.3` |
| Language | TypeScript | `6.0.3` |
| Styling | Tailwind CSS | `4.3.3` |
| [Button source](src/components/ui/PROVENANCE.md) | shadcn-svelte | `1.7.2` |
| Controls | Bits UI | `2.20.2` |
| Icons | Lucide Svelte | `1.66.0` |
| Updates | Tauri Updater | `2.14.1` |

[Rust manifest](src-tauri/Cargo.toml) · 2024 edition · Rust `1.90+`

#### Conversion and OCR

| Category | Technology | Version |
| :--- | :--- | ---: |
| Media | FFmpeg | `8.1.1` |
| Probe | ffprobe | `8.1.1` |
| PDF | PDFium | `149.0.7825.0` |
| Text | `pdf-extract` | `0.12.0` |
| Images | `image` | `0.25.10` |
| SVG | `resvg` | `0.47.0` |
| OCR | `ONNX Runtime` | `1.26.0` |

- **OCR** — The [Rust multilingual engine](tools/ocr-runtime/native-ensemble/README.md) runs locally on every platform. The app fetches the official ONNX Runtime and Tesseract libraries once, then works offline.
- **Media** — FFmpeg and ffprobe versions apply to [Windows](tools/engine-packages.config.json) and [macOS](tools/engine-packages.macos.config.json). [Linux](docs/RELEASE_CHECKLIST_LINUX.md) stages them separately.
- **Other engines** — [LibreOffice, Pandoc and libvips](docs/THIRD_PARTY_ENGINES.md) builds depend on the platform.

#### Build and tests

| Category | Technology | Version |
| :--- | :--- | ---: |
| Scripts | Node.js | `24.x` |
| Packages | npm | `11.7.0` |
| Frontend build | Vite | `8.4.4` |
| [Static site](site/package.json) | Next.js | `16.4.5` |
| Site UI | React | `19.2.5` |
| Packaging | Tauri CLI | `2.11.2` |
| Unit tests | Vitest | `4.1.12` |
| Browser tests | Playwright | `1.62.1` |

[JavaScript dependencies](package-lock.json) · [Rust dependencies](src-tauri/Cargo.lock) · [Test suites](docs/TESTING.md)

<!-- stack:end -->

<details>
<summary><strong>Adding a format</strong></summary>

Start with the [recognized extensions](src-tauri/src/registry/catalog.rs) and [conversion routes](src-tauri/src/registry/routing.rs). A file can be readable without being an export option. After changing support, run `npm run catalog:generate` to update [formats.json](catalog/formats.json) and the [formats table](#supported-formats) together. Run `npm run catalog:check` with Python 3 to verify all three platforms. See the [catalog guide](catalog/README.md) for test fixtures and expected routes.

</details>

### Prerequisites

- Windows x64 for Windows development and packaging.
- macOS 15 or newer on Apple Silicon with Xcode Command Line Tools is required for V1.0.7 macOS packaging and validation.
- Linux x64 with WebKitGTK 4.1 development packages is required for Linux AppImage packaging and host validation.
- Node.js `>=24 <25` and npm `>=11 <12`.
- Rust and Cargo.
- The [Tauri prerequisites for Windows](https://v2.tauri.app/start/prerequisites/).

### Project Setup

```bash
git clone https://github.com/Amix29/Multi-Converter.git
cd Multi-Converter
npm ci
npm run dev
```

Open the address printed by Vite. Browser mode simulates file access and conversions.

### Running the App

Stop Vite with `Ctrl+C` before starting Tauri. A fresh clone needs the platform-specific FFmpeg and ffprobe binaries, engine inputs and OCR resources. See the [native testing guide](docs/TESTING.md) and the [Windows](docs/RELEASE_CHECKLIST_WINDOWS.md), [macOS](docs/RELEASE_CHECKLIST_MACOS.md) or [Linux](docs/RELEASE_CHECKLIST_LINUX.md) checklist for staging.

**Windows x64** — Follow the [Windows build workflow](.github/workflows/build.yml) to stage the native OCR worker and models. Prepare and verify them with `npm run prepare:ocr:release -- --tests`.

For a fresh Windows checkout, run these commands from PowerShell. The first downloads the upstream PDFium library and just the pinned renderer from the project's repair archive. It verifies both files before packaging.

```powershell
npm run prepare:pdfium-engine
npm run package:pdfium-engine
```

Set `$env:MULTI_CONVERTER_ENGINE_ASSET_DIR = (Resolve-Path dist-engines-advanced).Path` in the same session before preparing the engines. For a strict source rebuild, use `npm run prepare:pdfium-engine -- --from-source` on the [locked Windows toolchain](tools/pdfium-windows-x64.lock.json). Different MSVC installations may produce different checksums. The source build rejects mismatches.

**macOS and Linux** — Follow the host checklist above to stage the matching sidecars and engine archives. Set `MULTI_CONVERTER_ENGINE_ASSET_DIR` to the staged directory containing `engines-manifest.json`.

**On the target computer**, after staging the engines and OCR resources, run these commands from the repository root.

```bash
npm run prepare:bundled-engines
npm run validate:bundled-engines
npm run validate:embedded-manifest
npm start
```

`npm start` runs `npm run tauri:dev` and regenerates the format catalog and README tables before launch. Use the desktop app for real file operations and an installed package for update and repair tests.

### Running the Marketing Site

The static marketing site has its own locked dependencies:

```bash
npm --prefix site ci
npm run site:dev
```

Open [the local site](http://127.0.0.1:3000/Multi-Converter/) and stop the server with Ctrl+C. Use `npm run site:build` for a static export or `npm run site:check` for
typechecking, the production export and the SEO audit.

### Useful Commands

**Interface and translations** — These checks need only the root npm dependencies.

```bash
npm run typecheck
npm run typecheck:tests
npm run validate:i18n
npm run test:unit
npm run test:ui-layout
```

For browser tests, install Chromium once and repeat the install when Playwright changes. On Linux, use `npx playwright install --with-deps chromium` if browser libraries are missing.

```bash
npx playwright install chromium
npm run test:ui:preview
```

**Generated documentation** — With Rust, Cargo and Python 3 installed, check the dependency versions and the format catalog against the source.

```bash
npm run stack:check
npm run catalog:check
```

**Native checks** — Stage the engines before running `npm run check`. Install missing Rust tools with `rustup component add rustfmt clippy`.

`npm run test:pdfium-wrapper` needs the native PDFium library. If it is outside the staged engine directory, set `MULTI_CONVERTER_TEST_PDFIUM_LIBRARY` to its full file path. Without the library, use `npm run test:pdfium-wrapper:compile` to check compilation only.

```bash
npm run check
npm run test:rust
npm run test:pdfium-wrapper
```

For the native conversion matrix, install Pillow in your Python 3 environment and run `npm run test:conversions` with real engines. Use `npm run test:ocr:runtime` and `npm run test:ocr:corpus` with the staged models and PDFium.

`npm run check` covers installer asset generation, bundled engine validation, embedded manifest validation, i18n validation, TypeScript typechecking and engine packaging validation.

To test the engine packaging scripts with synthetic inputs, run `npm run validate:engines`. To build the production frontend and verify that it excludes simulated data, run `npm run build`.

**Build an installer** — Run only the command for your host after staging its resources.

| Host | Command | Output |
| --- | --- | --- |
| Windows x64 | `npm run tauri:build` | NSIS installer |
| macOS 15+ on Apple Silicon | `npm run tauri:build:macos` | DMG |
| Linux x64 | `npm run tauri:build:linux` | AppImage |

The macOS build wrapper refuses this command on Windows/Linux. Build the DMG on an Apple Silicon Mac.

Rust formatting and linting:

```bash
npm run fmt:rust:check
npm run clippy:rust
npm run clippy:pdfium-wrapper
```

`npm run tauri:dev` and `npm run tauri:build` use a temporary `CARGO_TARGET_DIR` to avoid stale Tauri artifacts in `src-tauri/target`.

### Project Structure

This repository is standalone, with its own development rules and design
references.

```text
src/                         Svelte UI
src/i18n/                    UI translations
src-tauri/                   Tauri/Rust backend
src-tauri/tauri.macos.conf.json
src-tauri/binaries/          Base sidecars bundled for the current release target
src-tauri/engines-manifest.json
src/styles/theme/            Runtime theme files and icons
site/                        Static Next.js marketing site and public media
docs/                        License, security and third-party engine documentation
tools/                       Engine technical configuration
scripts/                     Build, validation and maintenance scripts
```

Generated folders (`dist`, `node_modules`, build caches, local engine sources, engine archives, test results) must not be committed.

### Conversion Engines

**Multi-Converter** works with bundled engine groups:

| Group | Role | Distribution |
| --- | --- | --- |
| Base | Common conversions available with the app | Integrated engines or bundled sidecars |
| Advanced | More accurate or more advanced conversions | Bundled Tauri resources prepared from verified engine ZIPs |

The Windows x64 base engines `ffmpeg` and `ffprobe` are bundled in `src-tauri/binaries`. Advanced engines are prepared into `src-tauri/bundled-engines` and bundled as Tauri resources. Both groups are validated before each build.

From V1.0.7, macOS builds support Apple Silicon only; Windows x64 and Linux x64 remain supported. The V1.0.6 universal downloads above remain the published baseline until a new release is verified and published. Advanced macOS engines must not be advertised unless the release workflow stages reviewed `macos-aarch64` entries with verified archives, licenses, notices and checksums and the final DMG passes macOS validation.

After completing the [platform setup](#running-the-app), restore and validate the bundled engines:

```bash
npm run prepare:bundled-engines
npm run validate:bundled-engines
```

To work locally on engine scripts, place temporary sources under:

```text
engine-sources/windows-x64/<engineId>/
engine-sources/macos-aarch64/<engineId>/
```

> **Important**
> Do not commit generated archives, local engine sources, release checksums, DMGs or engine version changes without explicit approval from a maintainer. macOS app bundles and DMGs must be rebuilt from source/config; do not hand-edit the generated `.app` after packaging.

See [tools/ENGINE_PACKAGING.md](tools/ENGINE_PACKAGING.md) and [docs/THIRD_PARTY_ENGINES.md](docs/THIRD_PARTY_ENGINES.md) for technical context.

For the platform test split, see [docs/TESTING.md](docs/TESTING.md).


---

## Contact

For general questions, feedback or partnership requests, contact [amixdigital0@gmail.com](mailto:amixdigital0@gmail.com).

---

## Contributing

Contributions are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request.

Expected contributions include **bug fixes**, **optimizations**, **UI improvements**, **translations**, **tests** and **feature suggestions**. Before submitting a change, run the checks relevant to the area you modified.

---

## Code of Conduct

Multi-Converter is an open source project. Everyone is expected to participate with respect, clarity and good faith.

### Expected Behavior

- Be respectful and welcoming to contributors of all experience levels.
- Keep discussions constructive, technical when possible, and focused on the project.
- When reporting a bug, include what happened, what you expected, and how to reproduce it.
- When reviewing code, focus on the change, the behavior, and concrete improvements.

### Unacceptable Behavior

- Harassment, insults, discriminatory language, personal attacks or threats.
- Spam, repeated off-topic messages, advertising, or low-effort comments that disrupt the project.
- Deliberately misleading reports, hostile reviews, or behavior intended to waste maintainer time.
- Sharing private information without permission.

### Enforcement

Maintainers may edit, hide or remove comments, close discussions, or block users when behavior harms the project or its contributors.

---

## Security

To report a vulnerability or security issue, use GitHub private vulnerability reporting when available. Do not post exploit details, crafted files or sensitive logs in a public issue. See [SECURITY.md](SECURITY.md) for scope and safe reporting instructions.

---

## Star History

[![Star History Chart](https://api.star-history.com/svg?repos=Amix29/Multi-Converter&type=Date)](https://www.star-history.com/#Amix29/Multi-Converter&Date)
