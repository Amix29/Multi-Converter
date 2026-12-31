# Native OCR runtime provenance

The Rust worker opens ONNX Runtime and the Tesseract dependency chain directly. It does not import Python, install a wheel or run any of the wrapper code. The upstream wheels are read-only ZIP containers. Model weights, dictionaries and the Rust executable have separate checks.

## Distribution boundary

Only the native runtime **notices** go into the application under `legal/runtime/`. Keep the native libraries out of the installer, repair pack, source repository, GitHub release assets and caches shared with other users. The end user's machine obtains the exact native members directly from the upstream publisher's PyPI files. This needs a network connection for the first acquisition and for replacing damaged files. OCR inputs and results stay local.

| Target | Native files | Compressed bytes for all ranges | Installed bytes | Notice files |
| --- | ---: | ---: | ---: | ---: |
| Windows x64 | 29 | 28,718,522 | 74,505,968 | 34 |
| Linux x64 | 9 | 12,657,158 | 52,946,408 | 12 |
| macOS Apple Silicon | 11 | 11,168,994 | 37,082,584 | 14 |

Counts cover these libraries alone. The transfer column excludes protocol overhead and the separate model and worker payloads.

- [Wheel pins](../tools/ocr-runtime/native-ensemble/legal/runtime/wheels.json) identify the exact [ONNX Runtime 1.26.0](https://pypi.org/project/onnxruntime/1.26.0/#files) and [tesserocr 2.13.0](https://pypi.org/project/tesserocr/2.13.0/#files) archives by URL, byte length and SHA-256. The latter is a third-party build of Tesseract. Its [build scripts](https://github.com/sirfz/tesserocr/tree/v2.13.0/.github/build-scripts) identify [Tesseract 5.5.4](https://github.com/tesseract-ocr/tesseract/tree/5.5.4) and [Leptonica 1.87.0](https://github.com/DanBloomberg/leptonica/tree/1.87.0).
- [Library ranges](../tools/ocr-runtime/native-ensemble/legal/runtime/ranges.json) bind each worker-relative path to its compressed ZIP member and decoded bytes. Offsets point at data after the local header and its extra field. The inclusive end is `offset + compressed - 1`. Require HTTPS, identity encoding, a matching 206 range, the compressed hash, a bounded decode (stored or raw DEFLATE), and the native byte count and hash. Refuse a whole-archive 200 response to a range request. Never fall back to another wheel, a package manager or a system library.
- [The component inventory](../tools/ocr-runtime/native-ensemble/legal/runtime/policy.json) maps every native filename to its project, license and pinned notice sources. Versions in upstream install names can denote ABI revisions. For those libraries the exact identity is the wheel member and SHA-256. The inventory makes no claim that compiling an upstream tag reproduces a patched wheel member.

## Build and verification

Run the offline gate from a clean checkout with Node.js. The second command additionally downloads the six upstream archives and the notice sources into memory, reconstructs all 49 member ranges from the ZIP directories and checks live partial requests. Pass `--platform` to restrict the network test to one target.

```sh
node scripts/test-ensemble-runtime-legal.mjs
node scripts/test-ensemble-runtime-legal.mjs --verify-upstream
```

For each platform substitute the target from `wheels.json` and an existing worker directory. Prepare the notices **before** building the release profile. Preparation downloads the two pinned archives and additional notice sources. It writes only the selected notices and a generated attribution index. Repeating it validates existing files and refuses to overwrite a different copy.

```sh
node scripts/test-ensemble-runtime-legal.mjs --prepare-notices --platform windows-x64 --dir ./staging
node scripts/test-ensemble-runtime-legal.mjs --release --platform windows-x64 --dir ./staging
```

The release check runs offline, rejects links, additional notice files, missing or altered attribution, native libraries and renamed copies of pinned libraries. It covers the runtime portion of the staging tree. The full packaging check separately verifies the executable, model files and their licenses. After acquisition, check a local worker directory containing the same notices and all its native dependencies with the following command. Success here does not permit publication of that directory.

```sh
node scripts/test-ensemble-runtime-legal.mjs --verify-installed --platform windows-x64 --dir ./installed-worker
```

## Redistribution review

The project uses the same upstream-only rule across platforms. Receiving files directly does not grant permission to republish them. In particular, keep the following restrictions in mind before considering any change to that rule.

| Files | Evidence and release constraint |
| --- | --- |
| Windows `msvcp140-*.dll` | [Microsoft's terms](https://learn.microsoft.com/en-us/cpp/windows/redistributing-visual-cpp-files) restrict Visual C++ redistribution to licensed Visual Studio users under the applicable license. Redistribution rights for this renamed wheel member are unconfirmed. The generated index points to the upstream terms and identifies the text in the wheel by its hash. |
| Windows `charset-*.dll` and `iconv-*.dll` | [GNU libiconv](https://www.gnu.org/software/libiconv/) ships a [Lesser GPL](https://www.gnu.org/licenses/old-licenses/lgpl-2.1.en.html) notice. A binary redistribution review must address the exact modified sources, build instructions and the user's ability to replace or relink the library. Source links alone do not settle these obligations. |
| Linux `libjbig-*.so.2.1` | The [JBIG-KIT authors](https://www.cl.cam.ac.uk/~mgk25/jbigkit/) describe the scope of linking. In the [2.1 source archive](https://www.cl.cam.ac.uk/~mgk25/jbigkit/download/jbigkit-2.1.tar.gz) (`de7106b6bfaf495d6865c7dd7ac6ca1381bd12e0d81405ea81e7f2167263d932`), `libjbig/jbig.c` specifies GPL-2.0-or-later. The archive alone does not establish corresponding source for the wheel's modified, linked combination. Review the full chain before distributing a copy. |
| ONNX Runtime, all systems | Retain Microsoft's MIT license and wheel-specific third-party notices. The index includes [dependency pins](https://github.com/microsoft/onnxruntime/blob/v1.26.0/cmake/deps.txt), [build patches](https://github.com/microsoft/onnxruntime/tree/v1.26.0/cmake) and the [Eigen source revision](https://github.com/eigen-mirror/eigen/tree/1d8b82b0740839c0de7f1242a3585e3390ff5f33). |
| Windows `psl-*.dll` | In addition to libpsl notices, include the [Public Suffix List source and license](https://github.com/publicsuffix/list/tree/e1b8015c3b2f0f4f8c18659c2480fc1a22c07b20) under the [MPL](https://www.mozilla.org/en-US/MPL/2.0/FAQ/). |
| Image codecs | Preserve the copyright and patent notices in the per-platform inventory. [libjpeg-turbo](https://github.com/libjpeg-turbo/libjpeg-turbo/blob/3.2.1/LICENSE.md) requires the following acknowledgement. This software is based in part on the work of the Independent JPEG Group. |

## Updating the pins

1. Compare the archive filename, size and digest against the publisher's versioned PyPI file list. Review upstream build recipes and the actual native dependency graph on the target OS. Reject unsupported architectures and unexpected dynamic dependencies.
2. Use [the ZIP reader](../tools/ocr-runtime/native-ensemble/legal/runtime/wheels.mjs) on each verified archive. For each required entry call `wheel(bytes, pin).get(member).range()`. Use `onnxruntime/capi/`, `tesserocr.libs/` on Windows and Linux or `tesserocr/.dylibs/` on macOS. Match the filename exactly against the Rust pins in `src/models.rs`, `tess-windows.json` and `src/indic/tess-{linux,macos}.json`.
3. Review all new notices and source obligations, including transitive dependencies. Keep the upstream-only policy. Update the independent manifest digests in [the test](../scripts/test-ensemble-runtime-legal.mjs) only after that review. The digests cover the UTF-8 output of `JSON.stringify(JSON.parse(file))` in committed key order.
4. Repeat the online verification, prepare a fresh staging directory, then run both offline gates on their respective directories. Repeat native functional, repair and packaged-app tests on each OS. License checks alone cannot establish that a library loads or produces correct text.
