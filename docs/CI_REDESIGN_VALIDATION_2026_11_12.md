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
- Native conversion matrix and Windows packaging: running.
- GitHub Actions and exact installed candidate: pending publication/verification.

The final source SHA, Actions receipts, installer SHA-256 and acceptance result
must be recorded before presenting this candidate as delivered and verified.
