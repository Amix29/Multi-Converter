# Native multilingual OCR

This standalone Rust worker accepts Multi-Converter's V1 image jobs. It runs
on local pixels. It has no Python interpreter, Python bindings, network
fetcher or training pipeline. The CPU inference libraries are ONNX Runtime
and, for Gujarati and Gurmukhi, Tesseract via its C API.

This is the V1.0.7 desktop engine. The committed profiles in
[releases/](releases/) pin its exact files for each platform. Run
`npm run prepare:ocr:release -- --tests` from the repository root to fetch,
verify and stage them. A checkout contains the worker source and file digests. It does not contain a redistributable
set of the experimental model weights or native libraries.

## Build and test

Run these commands from the repository root with a current Rust toolchain.

```sh
cargo test --locked --manifest-path tools/ocr-runtime/native-ensemble/Cargo.toml
cargo build --locked --release --manifest-path tools/ocr-runtime/native-ensemble/Cargo.toml
```

The first command runs tests without a model installation. With a reviewed
local asset set, place the pinned ONNX Runtime library next to the executable
and the native Tesseract libraries in a sibling `tess/` directory. Put the
files named by [weights.json](weights.json) in a separate flat directory.
All files are checked against compiled digests before use. The models are
read without changing the source directory.

| Host | ONNX Runtime library | Tesseract library pins |
| --- | --- | --- |
| Windows x64 | `onnxruntime.dll` | [Windows](tess-windows.json) |
| macOS arm64 | `libonnxruntime.1.26.0.dylib` | [macOS](src/indic/tess-macos.json) |
| Linux x64 | `libonnxruntime.so.1.26.0` | [Linux](src/indic/tess-linux.json) |

For the model-backed Rust tests, stage those libraries next to the test
executables in Cargo's `deps/` directory too. Set these environment variables
to absolute paths.

| Variable | Value |
| --- | --- |
| `MC_ENSEMBLE_ASSETS` | Flat model directory |
| `MC_ENSEMBLE_TEST_LINE` | A synthetic RGB text crop for comparing single and batched inference |
| `MC_INDIC_FIXTURES` | `tests/fixtures/ocr/world/images` |

```sh
cargo test --locked --release --manifest-path tools/ocr-runtime/native-ensemble/Cargo.toml -- --include-ignored
```

For a published worker, set `RUSTFLAGS` with `--remap-path-prefix` for the
Cargo home and the checkout, so that the binary contains no build path.
[build.rs](build.rs) gives the Linux worker an `$ORIGIN` run path. Without it,
AppImage packaging rewrites the file and the installed copy no longer matches
its checksum. Pass a new Linux worker through `linuxdeploy` and compare it
with the original before publishing it.

## Measure the real worker

Point `MULTI_CONVERTER_OCR_CORPUS_EXECUTABLE` at the local
`mc-ocr-ensemble` binary and `MULTI_CONVERTER_OCR_CORPUS_MODELS` at the
same flat model directory. Use a fixed CPU budget, for example set
`MULTI_CONVERTER_OCR_CORPUS_PREFIX` to `["--threads","4"]`.
Run `npm run test:ocr:typography` and preserve the platform report under
`test-results/ocr-typography/` before a second run. Clear the overrides
before validating the released runtime. The harness assigns random job
names and checks both the reconstructed text and individual blocks. It
measures startup separately from requests. A result from this command
does not establish PDF conversion or installed-package support.

For a shorter CPU benchmark on the same configured worker, run
`npm run benchmark:ocr` from the repository root. It sends a
notice and a poster in each of the ten interface languages twice. It uses
a fresh job and file name every time. The report under
`test-results/ocr-latency/` includes the startup time, both passes, the
overall distribution, the observed CPU and the executable digest for
direct runs. Initial load and page timings are separate. Page times include
IPC, image decoding, recognition, preview and result I/O.

Optional `--startup-ms=N`, `--p50-ms=N`, `--p95-ms=N` and `--max-ms=N`
ceilings use positive integer milliseconds. Use a baseline from repeated
measurements on the same runner class and CPU budget. An incorrect page or
a breached ceiling fails the command. This short run cannot replace the
full corpus.

Run `npm run benchmark:ocr:reference` on a comparable four-thread host
with the same environment variables. This regression check allows 2,000 ms
to reach ready, 2,000 ms for p95 and 3,500 ms for the slowest of the 40
requests. Keep these limits separate from full-document, repair and import
budgets. The short benchmark requires exact text even on a slow host.
The report distinguishes a disabled network probe from a completed sample.
Set `MC_OCR_OBSERVE_NETWORK=1` on Unix to require the lsof probe.

On Windows the worker requests [HighQoS](https://learn.microsoft.com/windows/win32/api/processthreadsapi/nf-processthreadsapi-setprocessinformation)
during startup and active jobs on AC power. It respects an explicit process
policy and Energy Saver. It restores the prior policy between requests.
The CPU sessions release scratch memory between calls so that one unusually
large input cannot leave a peak-sized allocator in each recognizer.
A persistent process accepts `--serve --models <directory> --provider cpu`.
It reads one JSON job per line and writes each response to a fresh output
path along with a sibling `.preview.png` in original image coordinates.
The single-job interface accepts `--input`, `--output` and `--job-id` in
place of `--serve`. The process holds model sessions between requests.
No page text, pixels or recognition results are cached between jobs.

To exercise the desktop supervisor, use the same two absolute paths and
run the following test from the repository root. It uses the real worker
process, normalized images, IPC, selection previews and result normalization
for ten languages. It checks process reuse and shutdown. It does not certify
the installer or replace the packaged resource validation.

```sh
cargo test --locked --manifest-path src-tauri/Cargo.toml native_ensemble_reuses_worker -- --ignored
```

## Accuracy and speed

The detector first checks whether simple high-contrast ink bands can propose
text rows. Only selected, high-confidence reads can take this shortcut.
Ambiguous pages return to the neural detector. The router uses all lines on
the page even when encoding them in batches. Specialist recognizers load
only for the scripts and uncertainties that require them. PG-OCR and Waraqa
keep INT8 weights but compute with float activations, because rounded
activations gave different readings on different processors. They
process one line at a time.
Small punctuation, clipped vowel signs and suspected orientation errors
can require extra reads.

Use `--full` as a comparison mode to bypass projection, reduced detection
and reader selection. `--diagnostics` includes candidate text and coordinates
in the result. Use it only on synthetic data and keep raw output local.
Neither option changes references or scoring rules.