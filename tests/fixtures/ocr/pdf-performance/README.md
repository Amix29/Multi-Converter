# PDF reader benchmark

The [recipe](sources.json) pins two papers and their original one-based page numbers.
[DeepSeek-V3 Technical Report](https://arxiv.org/abs/2412.19437v2) supplies dense text
without drawings or images. [DeepSeek-OCR](https://arxiv.org/abs/2510.18234v1)
supplies prose with figures. Each selection is tested twice, once with its original
text layer and once as an image-only PDF rasterized by the app's PDFium wrapper.

| Selection | Pages per PDF | Selectable text | Image-only scan |
| --- | ---: | --- | --- |
| Plain, short | 1 | PDFium | OCR |
| Plain, long | 10 | PDFium | OCR |
| Illustrated, short | 1 | PDFium and OCR on image regions | OCR |
| Illustrated, long | 10 | PDFium and OCR on image regions | OCR |

These are excerpts. The short illustrated example also occurs in the long selection.
The scans isolate the effect of removing the text layer and do not simulate camera noise.
Keep downloaded papers, derived PDFs, anchors, raw results and reports under `.local-only/`.

## Prepare and verify the inputs

Run from the repository root with a local PDFium wrapper. Only fixture creation and
verification use Python and PyMuPDF (tested with Python 3.14 and PyMuPDF 2.3).
Install the latter in an isolated development environment. The desktop app and
benchmark runner have no dependency on this Python environment.

```sh
python -B scripts/prepare-ocr-pdf-performance.py --download --pdfium "$PDFIUM_EXE"
python -B scripts/test-ocr-pdf-fixtures.py --pdfium "$PDFIUM_EXE"
```

The default corpus directory is `.local-only/ocr-pdf-performance`. To change it,
pass `--output` to both commands. Without `--download`, supply the two original files
as `deepseek-v3.pdf` and `deepseek-ocr.pdf` in that directory. The script verifies
size and SHA-256 before parsing. Existing manifests trigger verification instead
of replacement. Use a fresh directory for a new build of the renderer.

Verification compares every page's text layer, image coverage and exact pixels at
144 dpi with its original. The fixture script derives three distinct three-word
anchors per page from PDFium's text, one from each third of the candidate phrases.
A scan must have exactly one full-page image and no selectable text.

## Measure and compare

Build the local host with `cargo build --locked --release --manifest-path tools/ocr-runtime/pdf-bench/Cargo.toml`.
Set `MC_BENCH_HOST`, `PDFIUM_EXE`, `MC_BASE_EXE`, `MC_BASE_MODELS`,
`MC_ENSEMBLE_EXE` and `MC_ENSEMBLE_MODELS` to absolute local paths.
Choose a new results directory for each run.

```sh
export MC_PDF_CORPUS=.local-only/ocr-pdf-performance
export MC_PDF_RESULTS="$MC_PDF_CORPUS/run-01"
node scripts/benchmark-ocr-pdf.mjs
node scripts/test-ocr-pdf-performance.mjs --report "$MC_PDF_RESULTS" "$MC_PDF_CORPUS"
```

Run `node scripts/test-ocr-pdf-performance.mjs` alone for offline integrity and
regression checks with synthetic receipts. A real report requires all 16 experiments,
with 44 pages and 33 OCR calls per reader. Elapsed time includes PDF inspection,
worker startup when needed, rendering, recognition and text assembly. A speedup above
one means the candidate finished faster. A single paired run cannot establish a
stable speedup across hardware.

The scorer checks file hashes, page sequence, coherent request timings and page text
rebuilt from blocks. It requires three anchor hits on selectable pages and at least
two on scans. Losing a baseline anchor fails that page. It also checks for truncation
and large timing regressions. See [the scoring rules](../../../../scripts/lib/ocr-pdf-performance.mjs)
for the numerical limits. Timing receipts and anchor coverage complement the exact-text
quality suite. They cannot establish perfect transcription of figures or formulas.
The JSON summary omits source text and anchor strings. Failed checks return a nonzero
exit code.

The runner records a SHA-256 inventory before and after each experiment, outside
the measured interval. It covers both model folders, the executable files, their
adjacent shared libraries, the Tesseract folders and any explicit PDFium library.
The inventory includes available runtime metadata and source crate versions and
locks. A crate version identifies the checkout. The executable hash identifies
the tested build. System libraries are outside this check.

Older measurements still produce a report marked `legacy-executables-only`.
Their executable checksums cannot establish which model files were present during
the run. Only measurements with consistent pre-run and post-run inventory digests
receive `integrity.verified = true`.
