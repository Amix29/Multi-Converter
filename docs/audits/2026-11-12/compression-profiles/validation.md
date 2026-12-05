# Compression profiles — 2026-11-12

Local development branch: `codex/native-test-reliability`, Windows x64.

## Native evidence

- `npm run test:lossless-compression -- docs/audits/2026-11-12/compression-profiles/native.json`
  passed: 12 lossless, 92 compression and 15 rejection cases. Real Tauri
  commands and bundled encoders, not the browser preview adapter.
- Rust library tests: 225 passed, 15 heavy tests intentionally ignored.
- Clippy passed with `--all-targets --features native-format-tests -- -D warnings`.
- The detailed PNG/WebP/TIFF fixture checks real differences in size and pixel
  error across Compact/Balanced/High/Lossless, transparency, native calculated
  versus delivered byte counts, and untouched source hashes. The 16-bit cases
  retain sample depth. Lossless comparisons reject even a changed low bit.
- A highly compressible initial WebP fixture triggered the original-byte
  fallback for its lossy profiles. The detailed fixture adds deterministic
  texture to exercise the encoder settings rather than assert that every input
  must shrink. The explicit no-gain test remains separate.

## Interface evidence

The focused Playwright suite covers file details, workspace navigation and
compression profiles at desktop/touch/reference widths: 24 passed, two
project-specific skips. The 84 frontend unit tests also pass. Browser fixtures are
mocked. FLAC guidance and effort choices are rendered and checked; its preview
adapter now uses the same source size/category as import and explicitly marks
sampled audio sizes as estimates. See `png-desktop-chromium.png` and `png-mobile-chromium.png` for the
visible profile and no-gain state. Unit tests cover profile eligibility,
per-file/batch behavior and preservation across Home and recovery.

The rebuilt Windows app was reopened. A real `clean-de.png` import displayed
its preview, the Compact profile, and a calculated 48 Ko → 35 Ko result.
Further manual menu checks could not be completed: Windows automation returned
`failed to activate captured window`, then `coordinate input geometry is
unavailable` after fresh window selection. No successful manual profile-change
or GUI export is claimed. Automated native tests cover the actual four encodes;
browser tests separately cover selecting them. The application remains open.

## Boundaries

No GitHub Actions run, new installer, full conversion-matrix rerun or new
macOS/Linux acceptance is claimed. Image calculations use a complete temporary
encode; audio/video values remain marked estimates. Final output size is
checked independently of every prediction, with an exact-original fallback.
