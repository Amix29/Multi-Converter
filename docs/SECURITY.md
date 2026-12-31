# Multi-Converter Desktop Security Architecture

Reviewed for the conversion-only scope on **2026-10-29**. Development metadata
is `1.0.7`; this document does not certify release or multiplatform readiness.
See repository `SECURITY.md` for vulnerability reporting.

## GLib on Linux

GTK 3 requires the 0.18 series. The desktop and the
[Ubuntu CSS probe](audits/2026-11-01/tailwind4-ubuntu/reproduce/README.md)
both select the same local copy of GLib 0.18.5 with the upstream fix for
RUSTSEC-2024-0429. `npm run test:rust-contracts` checks both resolutions.
[Provenance and verification](../vendor/glib/PATCH.md) cover the patch,
the Linux test and the removal condition. The original version remains
visible to dependency scanners. No advisory exception was added.

## Local Threat Model

Untrusted inputs include selected/dropped/pasted files, folders, archives, XML,
engine output and fetched release metadata. Protected assets are original files,
conversion outputs, recognized text, application data and bundled runtimes.
The application does not protect against an already compromised OS or upstream
engine vulnerabilities outside its enforced packaging and invocation boundaries.

## Native And Filesystem Boundaries

The typed frontend facade exposes conversion, source inspection, OCR, export,
preferences and external-link operations. The Tauri handler registers 27
commands as of 2026-11-11. Document/PDF
editing, asset/draft management and system font-enumeration commands are removed.
Old drafts are left untouched; removal does not authorize deleting user data.

Native conversion engines run with bounded output capture, timeouts and process
tree termination. Windows children start without console windows; Unix children
use process groups. The persistent OCR worker has its own supervisor/protocol.

Export accepts canonical regular files inside managed temporary output roots.
Links/reparse points and escaping paths are rejected. Outputs are staged,
validated and atomically published without overwriting source files. Clipboard
imports use private temporary files with bounded sizes and validated formats.
DOCX/EPUB/ODT text readers, engine archives and OCR archives enforce their own
entry, path, type, compression and expanded-size limits before parsing/extraction.

Background size inspection accepts a local source and supported conversion
settings, never an output directory. Image/document inputs are capped at
128 MiB and use the production conversion path in a private disposable
directory. Media inspection samples at most three seconds, caps the sample at
64 MiB and bounds each encoder attempt to 12 seconds. Inspection requests
cancellation after 20 seconds; operations without cancellation support may
finish later. Only one sizing task and one image preview run at a time.
Image previews use the existing image memory budget and return a PNG data URL
bounded to 1200 by 900 pixels and 8 MiB. None of these operations uploads input.

## Windows repair boundary

Windows installation checks may retrieve missing or damaged application
resources, including exact packaged OCR files. Range requests use fixed
release paths over HTTPS. The optional local profile and loopback test
mirror are documented in [Testing](TESTING.md#installed-windows-maintenance).
Downloaded content cannot supply paths or expected digests. The installer
and application share the same optional Windows compression policy.
A successful update is the only way to change the compiled resource hashes.
The application sends no document metadata, input or OCR results for repair.

## Local OCR Boundary

OCR runs on the CPU from hash-verified files and has no cloud fallback. The
installer carries the worker, models and notices. The app fetches the official
ONNX Runtime and Tesseract libraries once from PyPI, pinned by size and
SHA-256. Later runs are offline. A repair may fetch only the damaged file, from
PyPI or from the project repair archive. No image, text or file name is sent. Image-text
copy is explicit and the clipboard plugin grants only `allow-write-text`.
PDF conversion retains usable native text and OCRs pages that need recognition;
there is no PDF mutation or editor-only text-layer command.

The OCR boundary rejects remote paths, false file types, corrupt inputs and
password-protected PDFs. Sources are capped at 128 MiB, images at 120 megapixels
and 32,768 pixels per side, PDFs at 2,000 pages and normalized text at 64 MiB.
Recognition has a 180-second page timeout. Temporary renders/results remain
scoped to unpredictable temporary directories; originals are never modified.

Runtime extraction rejects traversal, links and expansion overruns. File counts,
sizes, relative paths and every SHA-256 are verified against packaged manifests.
Cancellation is checked during extraction, hashing, verification and inference;
failed/cancelled verification is not cached. Cancelled UI jobs ignore late
results and progress, permitting a clean retry. See `V1_0_7_OCR.md` for locks,
fixtures, license inventory and native proof limits.

## Content And Network Boundaries

The WebView renders release-note Markdown with Svelte elements and constrained
links; application content is not inserted as arbitrary HTML. Editor HTML
imports, DOMPurify, Tiptap/ProseMirror, docx.js workers and editor asset URLs no
longer exist in the application frontend.

The CSP in `src-tauri/tauri.conf.json` restricts scripts to `self`, blocks eval,
objects, forms and frames, and limits connections to IPC/development origins,
GitHub release metadata and optional Google release-note translation. Files and
recognized text must never be sent to these endpoints. Unavailable translation
falls back to the original English release notes.

The existing `style-src 'unsafe-inline'` exception remains needed for bounded
progress/virtualization and release-note table styles. Script restrictions
remain strict. The existing image-source allowlist is unchanged by this removal.

## Engine Provenance And Dependency Scope

Conversion engines and OCR resources retain their existing hashes and provenance
locks. The PDFium source wrapper no longer exposes editor commands; packaged
engine archives are not rewritten here. Its Cargo manifest/lock stay pinned to
the reviewed graph until a separate engine rebuild updates fingerprints/notices.
Application/frontend editor-only dependencies are removed without upgrading
unrelated locked packages.

## Verification And Proof Limits

See `V1_0_7_VALIDATION.md` for checks performed on this change. Browser mocks prove
UI behavior only. Rust and wrapper runtime tests prove their named contracts;
installed packages, real inference, platform packaging and final publication
require their own evidence. Earlier editor security reviews are historical.

### OCR build dependency audit

Pillow 13.0.0 is a transitive Python build dependency. The OCR worker does not
use ImageMath. Both PyInstaller configurations exclude PIL.ImageMath and
PIL._imagingmath. Packaging rejects the extension in the staged runtime, and
the Windows native profile checks its verified inventory too.

The Python audit reports [CVE-2026-137940](https://github.com/advisories/GHSA-rr9w-vmjp-9cg9)
as a warning only for that exact Pillow version while the advisory lists no
fix. A listed fix, any other finding or an incomplete audit blocks CI. Upgrade
the locks and remove the exception when a patched distribution is available.
