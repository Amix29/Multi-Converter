# Multi-Converter format catalog

[formats.json](formats.json) describes the source at this Git revision. For a released build, read the file at the corresponding release tag. If an older tag lacks this file, do not substitute the development branch.

## Reading the catalog

- Check `schemaVersion` before reading. Schema 1 uses canonical format IDs and lowercase extensions without dots. The first extension is the default.
- Find a source in `formats` by matching an entry in `extensions`. An accepted alias such as `jpeg` resolves to the same format as `jpg`.
- Filter its `conversions` by the exact platform ID in `platforms`. A target is a format ID, while `extension` describes the exported file. PDF page images are delivered as ZIP files.
- Respect `input`. A GIF must be `static` or `animated` as indicated. Extracting audio requires an `audio-track`. The value `any` means no extra condition in this catalog.
- With `requiresAll`, all listed engines must be present. Otherwise `engines` lists candidates in preference order. Runtime checks, file contents and installed encoders still determine availability and lossless options.
- `compression` holds a same-format route or null. `ocr` distinguishes image recognition, document extraction and unsupported sources. OCR also needs the local worker and models.
- `counts` counts directed conversion pairs by platform, excluding compression, aliases and quality settings. A mixed PDF is another test case for PDF, not a separate source format.

## Updating the registry

Change the Rust registry or engine selection policy in the app. Run `npm run catalog:generate` to refresh the JSON and the marked README section. Local Tauri startup also runs this command. Generation needs Rust, Cargo and Node.js. The small tool compiles the same Rust modules as the desktop app.

Run `npm run catalog:check` with Python 3 available. This read-only check compares the generated files, runs registry tests and checks all platform projections against independent expectations. Review new routes in `tools/format-tests/expectations.py` and add representative fixtures. For PRs from `codex/test` or Dependabot to `main`, the [sync workflow](../.github/workflows/refresh-stack.yml) updates stale files in the same PR. On other branches, commit both generated files with the source change.

The Windows, macOS and Linux conversion suites compare each real import with the documented targets, selected engine and output extension before checking the resulting files. See [testing](../docs/TESTING.md).
