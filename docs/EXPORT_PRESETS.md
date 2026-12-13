# Professional export presets

The regular workspace keeps its format and quality controls. The sliders beside
an eligible file open the advanced settings. In a batch, **Batch settings**
opens the advanced settings for each eligible family. The selected target
determines which files can be updated. Preflight checks each of those files
before applying changes. A failed preflight keeps the previous settings.

Video, audio, image and PDF share the same preset toolbar. The picker groups
built-in and personal presets. **Save** opens the preset name field, and the
actions menu for a personal preset offers rename and confirmed deletion.

## Audio

WAV, FLAC, MP3 and AAC in M4A support sample rate and channel selection.
WAV provides 16-bit and 24-bit PCM plus 32-bit float. FLAC provides 16-bit and
24-bit output. MP3 and AAC use the selected bitrate. Sample rates marked
**Source** retain the input rate when the selected codec can encode it.
Audio exports from video use the first audio track, as in simple conversion.

The broadcast preset uses WAV at 48 kHz and targets −23 LUFS. Optional loudness
normalization measures the input, encodes using the measured values and checks
the decoded output against the selected target and a true-peak ceiling.
Normalization supports mono or stereo without changing the source channel count.
Silence or material that cannot meet the measured target fails before publication.

## Images

JPEG, WebP, PNG and TIFF support maximum width and height without upscaling.
JPEG composites transparent pixels onto white. PNG, TIFF and WebP support
transparency. PNG and TIFF can retain 16 bits per component. WebP quality 100
uses the lossless WebP encoder. Other WebP qualities and JPEG encode with loss.

The output can keep the source RGB or grayscale ICC profile or convert to sRGB.
When the source has no profile, the sRGB option interprets its samples as sRGB.
The EXIF option is available for JPEG, PNG and WebP. Location removal retains a
small allowlist of camera and capture fields and discards GPS and private tags.
Orientation is applied to pixels. The original source is preserved.

## Video

The editing proxy uses ProRes Proxy up to 720 pixels high with the original
cadence, supported audio tracks and source timecode when present. Publishing
uses H.264 in MP4 and keeps source dimensions and cadence by default.
Compositing uses ProRes 4444 with alpha. Decoded alpha can round during 8-, 10-
and 12-bit conversion. The native regression uses a nontrivial transparency
ramp and measures decoded pixels across every frame.

## PDF

**Searchable PDF** retains native text pages and appends invisible, Unicode-
mapped OCR text to scanned pages. An optional confidence threshold excludes
low-confidence text blocks. PDF output is bounded and rejects corrupted,
encrypted or signed inputs. The OCR regression verifies selectable text and
pixel-identical rendering before and after the operation.

PDF/A and PDF/X production profiles require independent conformance validation.
PDF/X additionally requires an output intent for the print condition. These
standard-specific profiles have no selectable entry in this increment.

## Validation

Use the platform's bundled engines and Pillow 13.

```powershell
python -X utf8 -B tools/format-tests/verify_export_presets.py test-results/export-presets/windows-x64.json
npm run build:frontend:preview
npx playwright test tests/e2e/export-presets.spec.ts tests/e2e/video-settings.spec.ts
```

The reusable native CI workflow runs the export suite on Windows x64, macOS
Apple Silicon and Linux x64 and retains the JSON result for each platform.
