
# Advanced video profiles

The simple workspace still offers the existing output formats and qualities.
The sliders on a video file open its video settings. The batch button applies
the same plan to video files with a common output format after validating each
source. A saved preset stores the output container, encoder configuration and
language rules on this device. Source-specific audio track indexes stay on the
file. Recovery includes applied advanced settings when batch recovery is enabled.
Personal presets have a menu for renaming and deleting them. Renaming preserves
the preset's settings, and deleting asks for confirmation. Saving asks for a
distinct name and preserves the existing presets when the list is full.

The settings dialog uses the workspace's themed dropdowns, with usage hints
for video codecs and separate tabs for video, tracks and metadata. The action
buttons stay visible when the settings scroll. Arrow keys navigate menus and
tabs, and Escape closes the active menu before closing the dialog.

| Output | Video codecs |
|---|---|
| MP4 | H.264, HEVC, AV1 |
| MOV | H.264, HEVC, ProRes, DNxHR |
| MKV | H.264, HEVC, VP9, AV1, FFV1 |
| WebM | VP9, AV1 |

The app verifies the selected encoder and input pixel format against the
installed FFmpeg. The explicit profiles use deterministic CPU encoders with
applicable speed controls. Codec profiles determine bit depth and chroma
subsampling. The H.264 level is automatic or can be specified for eligible
quality and bitrate modes. The source cadence is preserved unless a constant
frame rate is selected. The height is a maximum and never requests upscaling.

The pinned Apple Silicon FFmpeg 8.1.1 sidecar supports VP9 profile 0 (8-bit).
The profile menu and personal presets only offer VP9 profile 2 if the installed
encoder accepts 10-bit pixels. Unsupported requests fail during preflight
and conversion without silently reducing bit depth. WebM also supports AV1
Main 10. The native tests verify both paths against the actual sidecar.

The Video tab configures rate, geometry and optional SDR tone mapping. Compatible
10-bit encoders retain supported PQ/HLG color signaling. The FFV1 preset
preserves the source pixel format and verifies matching decoded video hashes.
Dynamic HDR metadata and Dolby Vision are outside the profile contract.

The Tracks tab selects audio by index or language, encodes to AAC or Opus,
copies compatible audio, or omits audio. Text subtitles may be transcoded
according to the container. Bitmap subtitle support depends on MKV. The
Metadata tab controls metadata, chapters and MP4/MOV timecode. If a new
cadence cannot represent the source timecode, preflight asks to keep the original
cadence or disable timecode. Attachments,
cover artwork and alternate video streams are outside these profiles.

## Set a maximum file size

In **Convert** or **Compress**, enter a whole number up to 100,000 in
**Maximum size**, above the file's quality controls. One MB equals 1,000,000
bytes. Leave the field empty to remove the ceiling. The same value is editable
in **Video settings → Video → Rate control → Maximum size**. H.264 and VP9
support this mode when re-encoding with a lossy profile.

The smallest allowed value depends on the clip duration and selected audio
tracks. If the limit is too low, **Use minimum** applies the displayed value.
The app leaves a typed limit unchanged until you accept a different value.
Use the minus and plus buttons or the arrow keys to adjust it by one MB.
The batch dialog uses the highest required minimum among the selected files.

For a known duration the lower bound is
`max(1, ceil(seconds × (100 + selectedAudioTracks × audioKbps) / 7360))`.
This reserves 100 kb/s for video and 8% of the budget for overhead. Without
duration metadata the UI retains the 1 MB input floor and the native encoder
checks the duration again. The minimum allows an encoding attempt. Container
overhead, subtitles or encoder behavior can still make a file exceed the cap.

A change to the batch quality or a switch to a compatible output format or
codec keeps the file's ceiling. The previous simple quality remains available
when you remove the ceiling. Selecting **Lossless** or **Copy streams** exits
size-limited encoding. Invalid input blocks the run and identifies the affected
file, even if its row has scrolled out of view. If batch recovery is enabled,
it restores the last valid ceiling saved in the file's video settings.

FFmpeg encodes in two passes and reserves space for audio and the container.
It checks the actual file size before making the output available. A ceiling
that the selected settings cannot meet produces an error. **Compress** also
enforces the [original file size limit](LOSSLESS_COMPRESSION.md#compression-contract).
The displayed output size is an estimate.

## Validation

Run `npm run test:formats -- --video-profiles-only` for the focused native suite.
Add `--video-stress` to cross the supported containers, codecs, profiles and
quality/bitrate modes with different frame rates, speeds and resolutions. The
native format workflow runs this on Windows x64, macOS Apple Silicon and Linux
x64. The suite probes files generated through Tauri to check
codecs, frame size, frame rate, bit depth, audio selection and order, subtitles,
metadata, HDR signaling, decoded FFV1 pixels and size caps. It also checks
invalid combinations, 5.1 channel identity, regional language selection,
cancellation during a two-pass job and retry with the same identifier. It checks
that failed or cancelled jobs leave no staged or published output.
