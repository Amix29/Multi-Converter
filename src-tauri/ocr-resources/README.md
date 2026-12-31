# OCR runtime staging

V1.0.7 installers use the OCR ensemble, staged with
`npm run prepare:ocr:release -- --tests`. The files below belong to the
earlier single-model runtime, kept for its own tests.

This directory is populated by `npm run prepare:ocr-runtime` from the locked
runtime and model artifacts in `src-tauri/ocr-runtime-lock.json`.

Generated binaries and models are intentionally ignored by Git. A package built
with it must contain exactly one platform runtime under `runtime/` and the
five verified `PP-OCRv6_medium` modules under `models/`. No application runtime
code downloads these resources.
