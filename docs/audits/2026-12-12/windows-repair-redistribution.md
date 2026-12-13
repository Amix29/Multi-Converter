# Can we host the Windows repair files on GitHub?

**Later Windows candidate, 2026-12-12.** The system-runtime build removes
the four VC++ DLLs and the Microsoft source-package XML from this inventory.
The [new distribution checklist](../../THIRD_PARTY_ENGINES.md#windows-repair-distribution)
supersedes those counts. The revised supplement is now published
with corresponding source and notices as described in that checklist. The following evidence is historical.

**Decision on 2026-12-12 — Hold the current combined ZIP.** The five official
ONNX models allow redistribution under Apache 2.0. Four Visual C++ DLLs need
a separate grant. Some other packages need a source offer or better notices.
This review covers the repair catalog of Windows x64 1.0.7 at `9a1eabf1`.
It is a technical review of license evidence, not legal clearance or release
authorization. It excludes historical engines outside the index and other OSes.

## Scope and evidence

The repair index at local commit `9a1eabf1` pins
the following inventory SHA-256 and supplemental ZIP SHA-256, respectively.

```text
fbeb7b1579bc0683dcd559c804aa7c3f7be7696c77329237037c76ca061794cd
38d03bfb3352ea337f4a9859a40acffff0386962cc86cd6058de948fb6e1512d
```

The index uses the first 24 hex digits of the ZIP digest in the tag name.
The full ZIP digest above was independently measured. All **10,458** segments
were read at their indexed offset, inflated when needed and compared by size
and SHA-256 to the compiled inventory. Six public ZIPs supply 9,717 entries.
The remaining 741 belong to the private supplement. Only indexed files are
counted. Rehosting entire upstream archives can distribute additional files.
The local CSV in `output/windows-selective-2026-12-12/evidence/repair-inventory.csv`
identifies each path, digest, family, archive and archive digest. Byte identity
does not establish redistribution rights.

| Resource | Public entries | Supplement | Decision for another public copy |
| --- | ---: | ---: | --- |
| FFmpeg and ffprobe 8.1.1 Gyan essentials | 2 | 0 | GPLv3 build. Complete the source delivery check first. |
| PDFium 149.0.7825.0 and wrapper | 17 | 5 | PDFium redistribution allowed with notices. Ship wrapper source and dependency notices. |
| LibreOffice 26.2.3 v3 | 9,475 | 179 | MPL 2.0 and bundled terms. Complete the modified-source and third-party review. |
| Pandoc 3.9.0.2 | 2 | 2 | GPL 2.0 or later with exceptions. Add the GPL text and corresponding source. |
| libvips web 8.18.2 | 221 | 1 | Hold for the exact Windows dependency notices and sources. |
| PaddlePaddle OCR weights, configuration, alphabet and lock | 0 | 12 | Apache 2.0 models. Include licensing and transformation information. |
| Rust OCR executable and runtime manifest | 0 | 2 | AGPL 3.0 or later project code. Supply corresponding source and notices. |
| ONNX Runtime 1.26.0 CPU | 0 | 2 | MIT with third-party notices. Keep both notice files. |
| Microsoft VC++ 14.51.36247.0 | 0 | 4 | Hold pending evidence of separate redistribution rights. |
| OCR notices and inventories | 0 | 534 | Keep required notices with what they cover. Review inherited files before mirroring. |

## OCR model evidence

For each publisher revision below, the Hugging Face model API returned
`apache-2.0`. Reversing the stored `MCOSHF01` byte shuffle reproduced the
publisher's exact LFS SHA-256 for each ONNX file. The five installed YAML
files matched the same revisions byte for byte. The original FP32 values are
unchanged. These are the native inputs, distinct from the older Paddle tar files.

| Role | Publisher revision | SHA-256 of original inference.onnx |
| --- | --- | --- |
| Page orientation | [PP-LCNet](https://huggingface.co/PaddlePaddle/PP-LCNet_x1_0_doc_ori_onnx/tree/7330ab7039123e46af2dc03154b9969aa412c61d) | `af9a0a4f317ff0709ce752067807f819cb15d883f8ecad89f28df1c6ee2d9c92` |
| Page unwarping | [UVDoc](https://huggingface.co/PaddlePaddle/UVDoc_onnx/tree/3bcf535371727d11e783101f79a504c68848aae3) | `54cab30dc2cf347b4f3d6971c833b1c3d84f5ef17280f1f6d15796bff20e63d6` |
| Line orientation | [PP-LCNet](https://huggingface.co/PaddlePaddle/PP-LCNet_x1_0_textline_ori_onnx/tree/7fdcf3cf7061163eda7183b224aa334bd33068f7) | `38aa97cd4be591e0ad304e659f07ba30d946f27a63315433f6659c69c8778345` |
| Detection | [PP-OCRv6 medium](https://huggingface.co/PaddlePaddle/PP-OCRv6_medium_det_onnx/tree/61323801669c338b7891481ec7bac61ce31b576a) | `eb13b44b25bb36f89528b68720af8a61d9cf381176107f465db1757b65d086e1` |
| Recognition | [PP-OCRv6 medium](https://huggingface.co/PaddlePaddle/PP-OCRv6_medium_rec_onnx/tree/50c7eacafc52fa7bcf4194e8cd08e46f8558504b) | `9c09abf0957f7968c7586464b7397b84ad2387a0497a351af40e9acc71b673ba` |

Follow [Apache 2.0 section 4](https://www.apache.org/licenses/LICENSE-2.0).
Provide the license, preserve applicable attribution and NOTICE information,
and identify changed files prominently. Identify the reversible encoding of
each stored model and the extraction of 18,708 entries from the recognition
YAML into `characters.txt` by [the preparation script](../../../tools/ocr-runtime/native-worker/prepare-models.py).
Keep the model lock and explicit per-file change records. The five revisions
list no standalone NOTICE. Avoid implying publisher endorsement.

## Runtime and Microsoft conditions

- The [native worker](../../../tools/ocr-runtime/native-worker/Cargo.toml)
  uses OAR 0.10.2. Its inventory includes 228 packages including the project
  and build dependencies. All declared notice paths exist. The only empty
  notice list is the build-only `simd_helpers` proc macro. Include the exact
  worker, vendored changes, Cargo locks, build scripts and the project
  [AGPL](../../../LICENSE) with equivalent access to source under
  [section 6](https://spdx.org/licenses/AGPL-3.0-or-later.html).
- The two ONNX DLLs are `onnxruntime.dll` and `onnxruntime_providers_shared.dll`.
  Preserve [Microsoft's MIT text](https://raw.githubusercontent.com/microsoft/onnxruntime/v1.26.0/LICENSE)
  and ThirdPartyNotices.txt. The 534 notice files comprise 422 Rust files,
  one Rust inventory, 107 legacy files, two ONNX notices, an OpenCV BSD
  notice and Microsoft installer metadata. Legacy Python notices do not
  establish which components are shipped. Do not remove any indexed notice
  from an existing build.
- The [provenance record](../2026-11-08/engine-lot4/microsoft-runtime-provenance.json)
  traces `MSVCP140.dll`, `MSVCP140_1.dll`, `VCRUNTIME140.dll` and
  `VCRUNTIME140_1.dll` to an extracted signed Microsoft redistributable.
  The [runtime terms](https://visualstudio.microsoft.com/license-terms/vs2026-ga-visualcpp-v14-redist-runtime/)
  authorize installation and use. Their scope clause restricts further
  distribution. The separate [Visual Studio redistribution list](https://learn.microsoft.com/en-us/visualstudio/releases/2026/redistribution)
  allows eligible licensees to ship listed unmodified files with their
  software subject to the applicable edition's terms. Verify the publisher's
  actual license, eligible origins and hashes, end-user terms and the scope
  of a public repair download. See the [Community example](https://visualstudio.microsoft.com/license-terms/vs2026-ga-community/).
  A signature and bootstrapper XML do not establish that grant. Review the
  same issue for the installer before public release.
- If that grant cannot be documented, exclude these four DLLs from hosting.
  One alternative is to rely on the [Microsoft-provided runtime](https://learn.microsoft.com/en-us/cpp/windows/latest-supported-vc-redist?view=msvc-170)
  with prerequisite detection and a tested installation path. This requires
  a change to the worker's local file checks and a new build. The current
  range downloader cannot install a Microsoft prerequisite.

## Engine-specific publication checks

The [first engine release](https://github.com/Amix29/Multi-Converter/releases/tag/engines-v0.1.0-alpha.0)
and [PDFium release](https://github.com/Amix29/Multi-Converter/releases/tag/engines-v0.1.1-alpha.0)
already supply the public ranges. A prior upload is not evidence that every
obligation was met. Review these assets even if no new copy will be made.

- **FFmpeg / ffprobe.** The exact ZIP notices identify Gyan GPLv3 and
  FFmpeg commit `239f2c733d`. Both archives carry GPL text and build
  information. Check corresponding source for the static builds including
  linked libraries, patches and build scripts. A link to the main FFmpeg
  commit alone does not demonstrate completeness. Place clear source
  directions beside the downloads and ensure continued access under
  [GPLv3 §6(d)](https://spdx.org/licenses/GPL-3.0-only.html).
  See [FFmpeg](https://www.ffmpeg.org/legal.html) and [Gyan](https://www.gyan.dev/ffmpeg/builds/).
- **PDFium.** Retain the [PDFium BSD conditions](https://pdfium.googlesource.com/pdfium/+/refs/heads/main/LICENSE),
  distributor MIT license and all 15 files under `pdfium-third-party`.
  Only 17 files come from the public package. The supplement supplies
  `engine.json`, three notices and the AGPL wrapper. Its measured hash matches
  [the current lock](../../../tools/pdfium-windows-x64.lock.json), not the
  historical wrapper with the same version. The local Cargo metadata for
  Windows includes 168 records including build and development dependencies.
  The supplied pdfium-render 0.9.1 file points to MIT/Apache terms. Supply
  the chosen license text, retain lopdf 0.42.0 MIT and audit the linked
  dependencies' notices. Supply exact wrapper source as for the OCR worker.
- **LibreOffice.** Keep LICENSE.html, license.txt, NOTICE, extension licenses
  and attributions. Supply accessible corresponding source for covered
  components, the 123 changed registry files and 56 changed dictionary
  registrations, with the [profile inputs](../../../tools/engine-profiles/).
  Each changed dictionary folder contains a license, copyright, notice or
  readme candidate. That check does not settle the individual terms of all
  hyphenation data, bundled JARs, Python components or the OpenSymbol font.
  Verify them against the exact MSI before approval. See [LibreOffice](https://www.libreoffice.org/licenses/)
  and [MPL 2.0 §§3.1–3.4](https://www.mozilla.org/en-US/MPL/2.0/).
- **Pandoc.** The executable and copyright file come from the public ZIP.
  The two local entries are metadata and an updated notice. The
  [version-specific copyright file](https://raw.githubusercontent.com/jgm/pandoc/3.9.0.2/COPYRIGHT)
  explains exceptions and points to COPYING. The four-entry public ZIP has
  no full GPL text. Include that text, preserve the exceptions and provide
  exact source and build inputs under [GPLv2 §3](https://spdx.org/licenses/GPL-2.0-or-later.html)
  or a permitted later version.
- **libvips.** The supplement contributes only `engine.json`. The public
  web build contains 38 DLLs, four executables and only two files under
  `licenses/`. The LGPL 2.1 text and short origin note do not cover the
  dependency set. Follow the [8.18.2 web build table](https://github.com/libvips/build-win64-mxe/blob/v8.18.2/README.md#libvips-web-dependencies).
  It specifies LGPLv3 for libvips and several libraries. Preserve the
  applicable [LGPLv3](https://spdx.org/licenses/LGPL-3.0-only.html) and GPLv3 texts,
  corresponding sources, modifications and any required relinking rights.
  Include notices for permissive dependencies as well. This build uses the
  BSD fork of libimagequant. Do not infer the terms of a different build
  from the DLL name. Map the exact compiler runtime DLLs to their license
  texts too, including any [LLVM exceptions](https://llvm.org/LICENSE.txt).

## Hosting plan after clearance

1. Keep the existing immutable ranges where possible. Complete the notice
   and source delivery review for existing assets. Use a dedicated engine
   prerelease in the main repository, separate from the desktop release and
   the updater's latest release. Do not add repair files to the app asset set.
2. Provide licensing and corresponding source alongside downloads and retain
   accessible notices with the installed software. Clients fetch individual
   ranges, so inclusion elsewhere in the ZIP alone may never deliver them.
   Do not assume GitHub's automatic source snapshot includes external code.
3. Keep the proposed tag `repair-windows-38d03bfb3352ea337f4a9859` and
   `windows-x64.zip` only for the exact approved bytes. Any change to that
   ZIP requires regenerating the index, a new content-derived tag and a
   rebuilt app. A release consisting of just the five models will not
   satisfy the current 741-entry index.
4. Verify actual public HTTP 206 responses, original hashes, compression,
   cleanup and retry with no local source or test mirror. Recheck release
   authorization and applicable jurisdiction-specific obligations including
   codec patents separately. No tag or release was created by this review.

## libvips web build inventory

The [upstream release table](https://raw.githubusercontent.com/libvips/build-win64-mxe/v8.18.2/README.md) lists the following 28 dependencies.
These are upstream declarations for this build, including linked components.
One package can ship multiple libraries. This table is a checklist for
collecting the actual texts, not a substitute for them.

| Upstream component | Version | Declared terms |
| --- | --- | --- |
| aom | 3.13.2 | BSD 2-Clause + Alliance for Open Media Patent License 1.0 |
| cairo | 1.18.4 | Mozilla Public License 2.0 |
| cgif | 0.5.3 | MIT license |
| expat | 2.7.5 | MIT license |
| fontconfig | 2.17.1 | fontconfig license (BSD-like) |
| freetype | 2.14.3 | freetype license (BSD-like) |
| fribidi | 1.0.16 | LGPLv3 |
| glib | 2.88.0 | LGPLv3 |
| harfbuzz | 13.2.1 | MIT license |
| highway | 1.3.0 | Apache-2.0 License, BSD 3-Clause |
| lcms | 2.18 | MIT license |
| libarchive | 3.8.6 | BSD 2-Clause |
| libexif | 0.6.25 | LGPLv3 |
| libffi | 3.5.2 | MIT license |
| libheif | 1.21.2 | LGPLv3 |
| libimagequant | 2.4.1 (lovell fork) | BSD 2-Clause |
| libpng | 1.6.56 | libpng License version 2 |
| librsvg | 2.62.1 | LGPLv3 |
| libtiff | 4.7.1 | libtiff License (BSD-like) |
| libultrahdr | 1.4.0 | Apache-2.0 License |
| libvips | 8.18.2 | LGPLv3 |
| libwebp | 1.6.0 | New BSD License |
| libxml2 | 2.15.2 | MIT license |
| mozjpeg | 0826579 | zlib License, IJG License, BSD 3-Clause |
| pango | 1.57.1 | LGPLv3 |
| pixman | 0.46.4 | MIT license |
| proxy-libintl | 0.5 | LGPLv3 |
| zlib-ng | 2.3.3 | zlib-ng license |

DLL names measured in the exact repair inventory.

```text
libaom.dll
libarchive-13.dll
libc++.dll
libcairo-2.dll
libcgif-0.dll
libexif-12.dll
libexpat-1.dll
libffi-8.dll
libfontconfig-1.dll
libfreetype-6.dll
libfribidi-0.dll
libgio-2.0-0.dll
libglib-2.0-0.dll
libgmodule-2.0-0.dll
libgobject-2.0-0.dll
libharfbuzz-0.dll
libheif.dll
libhwy.dll
libimagequant.dll
libjpeg-62.dll
liblcms2-2.dll
libpango-1.0-0.dll
libpangocairo-1.0-0.dll
libpangoft2-1.0-0.dll
libpixman-1-0.dll
libpng16-16.dll
librsvg-2-2.dll
libsharpyuv-0.dll
libtiff-6.dll
libuhdr.dll
libunwind.dll
libvips-42.dll
libvips-cpp-42.dll
libwebp-7.dll
libwebpdemux-2.dll
libwebpmux-3.dll
libxml2-16.dll
libz1.dll
```
