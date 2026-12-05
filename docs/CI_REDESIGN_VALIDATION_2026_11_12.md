# Redesign and compression CI validation — 2026-11-12

The maintainer authorized publishing the accumulated workspace/OCR/compression
changes through `codex/test`, running the native CI gates, fixing failures and
delivering a verified Windows installer. This is not a public release approval.

## Audit and changes

- The installed-app acceptance test still targeted the removed file cards and
  OCR textarea. Updated it to the approved Home/workspace/reader journey.
- Added real installed PNG compression checks for Compact, Balanced, High and
  Lossless: measured size, final encoded size, source hash and native operation.
- Added the lossless/compression and preview/size-inspection gates to the full
  Windows pipeline and retained their machine-readable reports.
- Native macOS ARM64 and Linux x64 conversion gates now run automatically for
  pushes to `codex/test`, with independent failures and platform-scoped model
  artifacts. No compile placeholder is accepted as conversion evidence.

## Current evidence

- `npm run check`: passed on Windows.
- Full browser suite: 74 passed, 10 intentionally skipped (duplicate or
  desktop-only scenarios); this is preview-adapter UI evidence only.
- Native Windows Rust conversion matrix: 11 passed. The separate FFmpeg and
  ffprobe offline protocol test passed with its positive HTTP control.
- Published on `codex/test`. The [Build run](https://github.com/Amix29/Multi-Converter/actions/runs/47489974417)
  tests commit `eb64016f8362fae9b89ff23c5b79d23c46750f85` on all three platforms.
- The native format-pair gates and the exact installed Windows candidate are
  awaiting verification. The local packaging retry uses byte-identical verified
  model files in place of a local junction; CI stages regular files directly.

The final source SHA, Actions receipts, installer SHA-256 and acceptance result
must be recorded before presenting this candidate as delivered and verified.
