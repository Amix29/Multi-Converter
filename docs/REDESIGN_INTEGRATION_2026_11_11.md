# Goal-based redesign — integration and acceptance

Updated 2026-11-11. Worktree: `native-test-reliability`, branch
`codex/native-test-reliability`. This is integrated Svelte/Tauri source, not a
standalone HTML mockup. No public release or new installer is claimed.

## Delivered interaction

- Entry objectives are Convert, Compress, Extract text, in that order. One file
  receives direct settings; multiple files receive a virtualized table with
  individual settings and compatible bulk settings. Format metadata remains
  visible while long filenames use ordinary trailing ellipsis.
- The warm graph-paper tokens, light orange/dark green accents, dense sans-serif
  titles, rounded surfaces and Lucide icons carry through the new workspace.
  Short hover/press transitions respect reduced-motion preferences.
- File quality reaches the native job and recovery plan. Old recovery plans keep
  their batch-quality fallback. Changing quality invalidates previous output.
  Compression exposes supported lossy media settings, not PDF compression; the
  resulting size remains visible and a smaller file is not guaranteed.
- Native import, goal filtering, implicit paste, folder analysis, conversion,
  cancellation, retry, export, settings and recovery remain connected. Imports
  cannot mutate the batch behind an open modal.
- OCR opens a full-window reader with mutually exclusive Document / Extracted
  text views, Copy text, TXT export and Close. A batch runs sequentially, retains
  successful results, and registers cancellation with the application session
  guard. Closing and reopening reuses completed results.
- PDFs have real left thumbnails, continuous pages, editable page/zoom,
  whole-page/width fit and left 90-degree rotation. Page position survives the
  document/text switch. Synthetic 9:16 pages are included in UI tests; real files
  retain their dimensions. There is no bottom navigation bar. Previous/next file
  controls are lateral and inset, with scroll clearance below the last page.
- Images use a freely pannable canvas, pointer-anchored Ctrl/wheel zoom,
  select/hand tools, recenter and left rotation. No PDF fit modes appear.

## OCR processing follow-up — 2026-11-11

The old empty waiting screen and browser-default progress element are removed.
The processing view places the active original beside a compact status panel:
native phase, aggregate batch percentage, three phase indicators and a bounded
queue showing ready/active/waiting/failed files. The filename remains visible,
and PDF page counts are distinct from file counts. The subdued grid, rounded
surfaces, Lucide icons and orange/green theme tokens follow the application.
Short preview fades and working indicators respect reduced motion.

Reader modes, copy/export and file navigation are absent while the batch runs.
Returned results alone count as ready; the percentage stays below 100 until
results arrive, without fabricated timers or time estimates. Completion opens
the existing reader. Cancellation and incomplete batches keep previews and
successful results, with resume/retry, access to results and expandable error
details. New preview failures cannot prevent extraction or cancellation.

Verification:

- 78 frontend unit tests pass, including aggregate-progress bounds and phase
  mapping. Svelte reports zero errors/warnings; 461 keys validate in all six
  languages. Test typechecking, source budgets, UI layout and the design contract
  pass. The [production build](audits/2026-11-11/ocr-processing/production-build.log)
  excludes preview fixtures; `git diff --check` passes.
- The broad browser run passed 37 scenarios; three new clock-driven checks
  initially used an invalid past timestamp. Their fixture clock was corrected.
  The complete focused OCR suite then passed nine cases with one project skip,
  covering processing, cancellation/resume, partial failure/retry, preview
  fallback, page/file transitions, focus and eight responsive theme captures.
  See [the final run](audits/2026-11-11/ocr-processing/browser-final.log).
- Rendered previews were inspected at reference widths, including
  [dark desktop](audits/2026-11-11/ocr-processing/dark-1440.png) and
  [light narrow](audits/2026-11-11/ocr-processing/light-375.png).
  The preview adapter supplies synthetic files/events in these browser captures.
- The actual Windows Tauri GUI imported `clean-fr.png` and `pdf-scanned.pdf`.
  It displayed the image during recognition, then cancellation stopped the PDF
  while retaining the first result. Resume started at file 2/2 and 50 percent.
  Both recognized texts opened with French accents preserved, Copy returned its
  confirmation, and Escape restored visible focus to the extraction trigger.
  See [the native receipt and limits](audits/2026-11-11/ocr-processing/native-ui.json).

This follow-up changes the interface and its state presentation, not native
OCR models, inference, event schemas or packaging. It is development-app
acceptance on Windows; it does not establish a new installer or macOS/Linux
qualification. Partial-error recovery was verified with browser fault injection.

## File details follow-up — 2026-11-11

Single-image Convert, Compress and OCR workspaces show a real local preview,
with filename and compact format metadata beneath it. The removal control sits
in the card's upper-right corner. OCR file cards no longer duplicate the batch
extraction action. A Bits UI combobox adds a left search icon, case/accent
insensitive format/extension matching and keyboard selection/dismissal.

The settings show source size followed by output size for the current preset.
Images/documents use the actual production engine in a private disposable
directory; audio/video use a short encoded sample and display an approximation
marker. Fixed-format outputs can legitimately have the same size in each
quality. Final conversion results replace preliminary measurements. Work is
debounced and serialized; obsolete requests are cancelled and late results
discarded. Failures defer size to conversion without blocking it. The backend
requests cancellation after 20 seconds, but this is not a hard deadline for
operations that cannot be interrupted. No smaller-file guarantee is made.

The extra size row adjusts batch virtualization to 160 pixels on desktop and
320 in narrow layouts. On small windows, the single-card settings share a row
and the image preview is shorter. The remove button explicitly resets inherited
grid placement so it remains in the top corner at every breakpoint.

Verification for this follow-up:

- The [native Windows receipt](audits/2026-11-11/file-details/native-inspection.json)
  contains eight decoded image previews and twelve comparisons against real
  conversions: PNG/JPEG, Markdown/HTML, WAV/M4A and MP4/WebM, each in all three
  qualities. Image/document byte counts match the actual conversion. Sampled
  media estimates pass a sanity bound on the short fixtures only. Original
  hashes, cancellation/retry and injected-output-directory rejection pass.
- The final [focused browser run](audits/2026-11-11/file-details/browser-final.log)
  passes 23 tests, with five intentional project skips, after fixing the narrow
  corner placement. It covers previews across the three goals, format search,
  quality races, failure fallback, keyboard behavior, large lists and themes.
  Earlier broad evidence covers the remaining conversion/export/reader flows.
  Browser sizes and images are synthetic; native proof is the separate receipt.
- Svelte reports zero errors/warnings, all 437 keys validate in six languages,
  and the [production build](audits/2026-11-11/file-details/production-build.log)
  passes its check excluding preview fixtures and desktop React.
- All 76 frontend unit tests pass. The three new Rust inspection unit tests
  pass, including bounded preview dimensions without upscaling small images,
  invalid request rejection and duration/extrapolation edge cases. Rust format,
  IPC contracts, UI layout and frontend/Rust source budgets pass. Clippy passes
  for all targets with warnings denied; `git diff --check` passes.
- The final responsive captures were inspected in light and dark themes:
  [narrow](audits/2026-11-11/file-details/light-375.png) and
  [desktop](audits/2026-11-11/file-details/dark-1024.png).
- The rebuilt Windows app reached its home screen. Further GUI interaction was
  stopped by the user with Escape, so this follow-up has no completed manual
  native import/selection flow. The temporary test instance was stopped; the
  pre-existing instance was not targeted. No new installer, macOS/Linux test,
  full conversion matrix, push or publication is claimed.

## Navigation follow-up — 2026-11-11

The header now provides Home / Prepare / Results, with Files / Extracted text for
OCR. Preparation and results share their existing batch state. Results remain
disabled before processing and become unavailable when changed settings
invalidate the output. Home and preparation are disabled during conversion or
export; the existing guard still protects unexported results when leaving.
Completed OCR opens the cached reader and restores focus to its navigation
button on close. The reader itself keeps its full-window layout.

The empty "Choose a format" option is removed from individual selectors. Bulk
settings use "Keep current formats" to permit quality-only changes. Home has a
Lucide house icon, active steps have a short underline, and narrow windows put
navigation on a second header row. Both themes, keyboard focus and reduced
motion are retained. Narrow batch rows now reserve 280 pixels consistently in
CSS and virtualization so wrapped media controls do not overlap the next file.

Follow-up verification:

- The broad browser run passed 45 scenarios with seven intentional project skips.
  Two new navigation cases initially requested quality controls for lossless WebP;
  that test fixture was corrected to JPEG, which supports quality selection.
  All six focused navigation cases then passed on desktop and touch emulation.
  Thus all 47 non-skipped scenarios have passing evidence across the broad and
  focused runs. See [broad run](audits/2026-11-11/navigation/browser-tests.log)
  and [final navigation run](audits/2026-11-11/navigation/navigation-tests.log).
- UI layout, test typechecking, source budgets and the design contract pass.
  Svelte reports zero errors/warnings; all 427 keys validate in six languages.
- The [production frontend build](audits/2026-11-11/navigation/production-build.log)
  passes, including the check excluding preview fixtures. `git diff --check`
  passes after the follow-up changes.
- Rendered light/dark captures were inspected at 375, 768, 1024 and 1440 pixels.
  The responsive browser check now measures that every format/quality control
  stays within its file row. See [desktop](audits/2026-11-11/navigation/svelte-light-1440.png),
  [narrow](audits/2026-11-11/navigation/svelte-dark-375.png) and
  [format menu](audits/2026-11-11/navigation/format-menu-desktop-chromium.png).
- These follow-up checks cover frontend interaction with mocked APIs, not new
  native conversion, installer or macOS/Linux qualification.

## Selection geometry and native resources

The Windows worker returns a companion PNG representing the actual coordinate
plane used for recognition, plus optional `coordinateSpace` metadata. This does
not change inference, precision, orientation/unwarping, dictionaries or any of
the five official full-precision medium modules. The supervisor validates frame
dimensions and boxes before publishing a process-local selection token.

Scanned PDFs are cropped for OCR as before. The reader restores the crop within
the full rendered page and transforms boxes back into page coordinates,
preserving margins and aspect ratio. The recognition region may be rectified;
this is not a claim of pixel identity with the unprocessed original. Source
files are never rewritten.

Native PDF text uses positioned glyphs, not the whole-page placeholder used by
text conversion. Unsupported native geometry (such as CropBox or pre-existing
rotation metadata) omits its overlay. Document and extracted text remain
available. Reader rotation of supported pages is covered.

The private frame store is bounded to 128 entries / 256 MiB, 24 MiB per frame,
with previews reduced to at most 2000 pixels per side. Tokens are source-bound
and cleared on normal exit. Eviction falls back to source preview with stale
selection disabled. Requests are serialized; offscreen PDF previews are released.
PDF inputs remain limited to 128 MiB / 2000 pages; decoded images to 120 million
pixels. TXT export has a 64 MiB input limit and uses collision-safe native export.

Staged Windows worker SHA-256:
`6778f64cd94f588f77f005c2f6dfbf5f0f9206ca8129ba49cc3c2efeb23ac9b1`.
`prepare:windows-native-ocr -- --check` verifies 541 runtime files / 28,822,022
bytes, aggregate `a2c5017ad37414e85bf8f73499c70c99fad1d7fe1e38a107f625cfac906b2f13`.
The unchanged model tree has 11 files / 184,084,883 bytes, aggregate
`13403729edccf21c324b077ee3ec573d11dca727c8a315d26b570d49beb3207d`.

## Evidence

- `npm run check` passed end to end after local engine restoration. Its
  [log](audits/2026-11-11/redesign/checks.log) includes engine integrity, OCR/PDFium,
  unit, packaging/workflow contracts and typechecking. Non-Windows packaging
  checks in this command are static/self-tests, not native platform acceptance.
- `npm run build:frontend` passed, including the production-bundle check excluding
  preview fixtures and the old desktop React runtime. `git diff --check` passed.
- Frontend: 73 unit tests; Svelte zero errors/warnings; 424 translated keys across
  six languages; source budgets, contrast and IPC/layout contracts.
- Rust: 213 passed, 15 heavy tests ignored; Clippy clean. Seven PDF tests rerun after
  the native fallback correction, including a new stale-geometry regression.
  Worker unit test and Clippy pass.
- Browser: 41 passed, seven skipped across desktop/mobile projects. Covered
  direct/batch settings, abort/retry/export, clipboard, modal import isolation,
  focus restoration, 120/2000-file virtualization, repeated overlay cleanup,
  themes/languages and 375/768/1024/1440 widths plus a short window. After the final
  page-preservation/image-layer cleanup, the focused reader/workflow rerun passed
  five tests with three intentional project skips. Browser APIs are mocked and
  do not establish native conversion or OCR behavior.
- Windows Tauri app: native import of PNG, scanned and mixed two-page PDF;
  selection directly on image and scan; manual page input and thumbnails;
  PDF rotation; full extracted text; copy and TXT export; goal switching;
  compact PNG-to-JPEG through libvips and export. The JPEG decodes at 2000 × 570,
  52,145 bytes. Its source was 48 KiB: this monochrome document is not made smaller
  by JPEG conversion. TXT was read back as UTF-8 with French accents intact.
- JPEG SHA-256:
  `52026bb7d9535b174294ffda2ee50ac1b24378ac965161787b1fdb6e80d761a7`.
- Worker lifecycle: invalid input, malformed/oversized requests, source protection,
  cancellation/restart, non-clobbering output/preview reservations, frame bounds
  and actual local DLL paths pass with the staged worker. See
  [the receipt](audits/2026-11-11/redesign/native-ocr-lifecycle.json).
- The 40-case real Windows OCR corpus passes on 20 distinct inputs, including
  scanned/mixed PDFs, seven languages, difficult images and five image formats.
  This finite corpus does not imply perfect recognition of arbitrary documents.
  See [the report](audits/2026-11-11/redesign/ocr-corpus.json).

Visual evidence: [image selection](audits/2026-11-11/redesign/native-image-selection.png),
[scan selection](audits/2026-11-11/redesign/native-scanned-pdf.png),
[mixed PDF text](audits/2026-11-11/redesign/native-mixed-pdf-text.png),
[conversion/export](audits/2026-11-11/redesign/native-conversion-export.png).
Responsive light/dark and reader captures are in the same directory.
The [native UI receipt](audits/2026-11-11/redesign/native-ui.json) records the
payload checks, output hash and development-build boundary.

The configuration-merge contract now resolves the dependency from the Vite
plugin itself, compares its exact patched source bytes, and exercises both the
local and resolved implementations against prototype payloads. This avoids a
false failure from function identity when worktrees share `node_modules` without
relaxing the requirement to use the patched implementation. OCR/layout contracts
were updated to follow the extracted platform helper and adaptive workspace.

## Reader spacing follow-up — 2026-11-11

- OCR toolbar controls are grouped by spacing only: selection/pan, zoom, then
  fit/rotation. Groups remain intact when wrapping. Desktop spacing is 10 px
  within a group and 24 px between groups; narrow windows use 8 px and 16 px.
  PDF zoom and display controls follow the same layout. Mode spacing remains
  6 px and export/copy spacing 12 px.
- Typechecking and layout contracts pass. Existing browser reader/responsive
  checks pass (13 passed, one desktop-only pointer case skipped on mobile),
  including widths 375, 768, 1024 and 1440 px; rendered captures inspected.
- This layout adjustment does not change OCR inference or native file handling.

## Qualification boundaries

The 2026-11-12 follow-up adds true same-format compression, conditional lossless
quality and secondary batch-report export. Native Windows decoded-content/size
checks, responsive screenshots and navigation/export browser checks are recorded
in [the compression contract](LOSSLESS_COMPRESSION.md). Returning to Home retains
the batch instead of retriggering the automatic import navigation.

- Windows GUI proof is a development app, not installed NSIS acceptance. The
  shared development PDFium wrapper was subsequently replaced in an isolated
  tree by the exact locked wrapper; the corpus was rerun with that wrapper.
- Python reference-worker source emits optional selection frames, but no new
  macOS/Linux runtime has been built or qualified for this change. Existing
  runtimes retain source viewing and extracted-text fallback. Platform staging
  must rebuild and attest the worker before claiming equivalent image layers.
- The full conversion matrix and clean installed-package tests have not been
  repeated. Earlier release/installed-size receipts describe their original
  binaries, not this changed worker or interface.
- No new dependency, version bump, push, release, model quantization or editor
  workspace. See [local staging recovery](LOCAL_WORKSPACE.md).
