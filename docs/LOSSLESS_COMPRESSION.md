# Compression and lossless profiles

Implemented locally on `codex/native-test-reliability`, 2026-11-12. Unreleased;
this does not qualify an installer or another operating system.

## Compression contract

The Compress workspace keeps the source format and extension. It has no output
format selector. Conversion remains the separate workflow for changing formats.
The native `operation: "compress"` request enforces this distinction; hiding a
frontend control alone is insufficient. Legacy requests default to `convert`.
Recovery persists the operation and each file's quality.

A successful compressed output **must never exceed the original byte size**.
Validate the generated file, compare sizes before the atomic commit, and keep
the candidate only when it is strictly smaller. Otherwise replace the private
candidate with an exact copy of the source and display the localized no-gain
notice. Source changes during compression cause an error. Never overwrite the
source or return its path as a managed output. Errors/cancellation publish no
partial file. Estimates are capped too, but the real byte-size check is decisive.

Supported source formats: JPEG, PNG, WebP, TIFF, MP3, M4A/AAC, OGG, WMA, Opus,
AC3, MP2, FLAC, ALAC, MP4, MKV, WebM, MOV, AVI, WMV, MTS, MPEG-2 and OGV.
JPEG/TIFF and other recognized extension aliases keep their original extension.
Multipage TIFF remains refused rather than flattened to a single image.
PDF and other unsupported compression formats are not advertised.

Every supported compression format has a profile selector, per file and in
compatible batch settings. Changing the profile invalidates the old size and
recalculates it. Returning Home and reopening Compress preserves that choice.
No engine or dependency is added. A smaller output is not possible for every
already optimized input; the size then reads "No gain with this profile".

| Compression input | Profiles and effect |
| --- | --- |
| JPEG and lossy audio/video | Compact, Balanced, High; existing encoder quality settings, plus Lossless only for compatible formats below |
| PNG / TIFF | Compact, Balanced, High, Lossless; full-color precision steps 8 / 4 / 2 / unchanged before existing lossless encoding |
| WebP | Compact, Balanced, High, Lossless; existing libvips quality 40 / 75 / 95 / lossless, effort 6, exact alpha |
| FLAC / ALAC | Maximum, Balanced, Fast; encoder effort only, all preserve decoded audio quality |

PNG/TIFF profiles preserve dimensions, alpha and 8/16-bit sample depth. Maximum
color-sample rounding error is 4 / 2 / 1 / 0 respectively. PNG uses best
compression with adaptive filtering; TIFF uses Deflate after private PNG
normalization. Floating-point images require Lossless. FLAC uses compression
level 12 / 6 / 0; ALAC uses maximum prediction order 30 / 15 / 6.
These compression choices do not add misleading quality controls to the
unchanged PNG/WebP/TIFF conversion path.

Image sizes come from a disposable full production encode and include the
no-growth fallback. Uncapped audio and video sizes use a short sample and are
marked approximate. A capped video uses the requested ceiling to estimate its
output. The native engine checks the actual bytes before making the file available.

For eligible H.264 and VP9 compression, **Maximum size** appears above the
compression profile and in the advanced video settings. The published output
must fit both the requested ceiling and the original file size. An original
copy can be returned on no gain only if it also fits the ceiling. See
[how to set or clear the video ceiling](VIDEO_PROFILES.md#set-a-maximum-file-size).

## Meaning of Sans perte

High remains a quality preset, not a lossless promise. The extra Lossless choice
appears only beside existing qualities when the native inspection of the
source tracks and available encoder pixel formats permits it. The encoder
revalidates eligibility at execution. For example, an H.264 recording with AAC
audio can use the normal WebM profiles or Lossless MKV, while WebM Lossless
requires compatible Opus/Vorbis audio or a silent source:

| Target | Encoding policy |
| --- | --- |
| M4A | Copy ALAC or AAC from the MOV/MP4 family; otherwise integer ALAC up to 24 bits |
| OGG | Copy Vorbis, FLAC or Opus from an Ogg container; otherwise integer FLAC up to 24 bits |
| MKV / AVI | FFV1 video and matching PCM audio |
| MOV | Lossless H.264 and matching PCM audio |
| MP4 | Lossless H.264, copied compatible audio or integer ALAC; AAC copy requires a MOV/MP4 source |
| WebM | Lossless VP9; copies Vorbis or Opus from the Matroska/WebM family if audio exists |
| MTS | Lossless H.264 and copied compatible audio, only from existing MPEG-TS |

This preserves the selected decoded image/audio data, without additional loss.
It does not restore previously lost detail or promise all metadata or all tracks.
The existing extra-track warning still applies. Conversion may produce a larger
file; Compress still obeys the no-growth guard. In Compress, PNG/WebP/TIFF also
offer Lossless alongside their three quality profiles. FLAC/ALAC have three
effort settings, without a redundant singleton Lossless choice. JPEG has no lossless option.
Animated GIF is excluded because its existing conversion changes frame cadence.

Do not silently quantize float/32-bit audio into ALAC/FLAC, discard alpha, reduce
chroma/depth or use a lossy hardware fallback. Incompatible cases fail clearly.
MPEG-TS cannot preserve cross-container audio priming/trimming metadata here;
the MTS restriction follows actual decoded-sample mismatches in native tests.
AAC copied from MKV into M4A or MP4 can also change the decoded sample stream
through different trimming. The profile is withheld for that route. The M4A
muxer rejects MP3 packet copy, although the MP4 muxer accepts it.

Before committing a lossless conversion, FFmpeg decodes source and candidate and
compares SHA-256 stream hashes (original pixel format; full-width integer or
float64 PCM). The check is cancellable. A mismatch rejects the candidate. An
exact-original compression fallback needs no second decoded comparison.
Lossless image compression separately compares oriented decoded dimensions,
color type and every sample byte, including low bits of 16-bit images and alpha.
Encoder option references: [FFmpeg codecs](https://ffmpeg.org/ffmpeg-codecs.html)
and [strict pixel formats](https://ffmpeg.org/ffmpeg.html#Advanced-Video-options).

## Evidence and CI

`npm run test:lossless-compression -- <report.json>` uses real Tauri commands,
staged native engines and temporary fixtures. It checks source hashes, byte
sizes, decoded content, 24-bit audio, 10-bit video, alpha and forbidden presets.
The runtime lossless verifier must reject intentionally altered pixels and
samples even though those files decode successfully.

Windows x64 receipt: [native.json](audits/2026-11-12/compression-profiles/native.json),
rerun on 2026-11-12: **12 lossless cases, 92 compression cases, 15 rejection
controls passed**. This includes each of the 22 compression formats under all
three standard qualities and all four MP4 profiles. A deliberately oversized
JPEG candidate returns a byte-identical `.jpeg` original copy.

The 393,667-byte detailed PNG fixture yields 155,554 / 195,642 / 236,218 /
272,715 bytes for Compact / Balanced / High / Lossless. Native size calculations
match delivered bytes for all twelve PNG/WebP/TIFF detailed-image cases.
Average decoded pixel error decreases with increasing fidelity, and Lossless
matches exactly. These are fixture measurements, not promised ratios for users.

Rust: 225 passed, 15 heavy cases ignored; Clippy passes with warnings denied,
including the native test driver. Production frontend build and the no-mock
bundle guard pass. Frontend: 84 unit tests; 24 focused
browser tests passed, two project-specific skips; reference-width screenshots
inspected. Browser results use mocks and do not prove native file I/O.
The new native gate is wired into the existing Windows/macOS/Linux reusable
workflow, with a separate evidence artifact. No new GitHub run or macOS/Linux
native qualification is claimed. The Windows app was reopened and its real
PNG preview/Compact size calculation was observed; further manual menu checks
were blocked by window automation. See [the detailed validation boundaries](audits/2026-11-12/compression-profiles/validation.md).
The full conversion matrix and installed
package acceptance remain separate gates.

## Results navigation

The batch report is now a secondary action in the top-right ellipsis menu of
Results. Its privacy explanation stays inside that menu. Keyboard dismissal
returns focus to the trigger. Main export actions remain directly available.
Compression uses its own progress/completion/restart labels. Returning Home
does not reset the operation or immediately reopen the previous workspace.
