"""Verify customized exports through the native Tauri commands."""

import hashlib
import io
import json
import re
import subprocess
import tempfile
from pathlib import Path

from expectations import FIXTURES
from verify_outputs import probe, require, run


def scanned_pdf_with_indirect_streams(destination, raster):
    jpeg = io.BytesIO()
    raster.save(jpeg, format="JPEG", quality=98)
    image = jpeg.getvalue()
    width, height = raster.size
    # The source changes its coordinate system without restoring it. The OCR
    # layer needs page coordinates, and the indirect stream array must survive.
    drawing = b"520 0 0 380 20 30 cm\n/Image Do\n"
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 /MediaBox [0 0 570 440] /Rotate 90 >>",
        b"<< /Type /Page /Parent 2 0 R /CropBox [12 20 550 420] /Contents 4 0 R "
        b"/Resources << /XObject << /Image 6 0 R >> >> >>",
        b"[5 0 R]",
        f"<< /Length {len(drawing)} >>\nstream\n".encode() + drawing + b"endstream",
        (f"<< /Type /XObject /Subtype /Image /ColorSpace /DeviceRGB /BitsPerComponent 8 "
         f"/Width {width} /Height {height} /Length {len(image)} /Filter /DCTDecode >>\nstream\n").encode()
        + image + b"\nendstream",
    ]
    pdf = bytearray(b"%PDF-1.7\n")
    offsets = []
    for number, content in enumerate(objects, 1):
        offsets.append(len(pdf))
        pdf.extend(f"{number} 0 obj\n".encode() + content + b"\nendobj\n")
    xref = len(pdf)
    pdf.extend(f"xref\n0 {len(objects) + 1}\n0000000000 65535 f \n".encode())
    for offset in offsets:
        pdf.extend(f"{offset:010d} 00000 n \n".encode())
    pdf.extend(f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode())
    destination.write_bytes(pdf)


def exercises(call, tools, root):
    def job(name, source, target, settings, operation="convert"):
        return dict(id=name, inputPath=str(source), targetFormat=target, operation=operation,
                    qualityProfile="balanced", exportSettings=settings)

    def export(request, exact_size=False):
        size = {**request, "id": "size-" + request["id"]}
        call("estimate", request={**size, "validateOnly": True})
        source = Path(request["inputPath"])
        before = hashlib.sha256(source.read_bytes()).digest()
        result = call("convert", job={**request, "outputDir": str(root), "batchConcurrency": 2})
        output = Path(result["outputPath"]).resolve()
        require(output.parent == root / request["id"] and output.stat().st_size == result["outputBytes"] > 0,
                "publication or size mismatch")
        require(hashlib.sha256(source.read_bytes()).digest() == before, "source changed")
        if exact_size:
            estimate = call("estimate", request=size)
            require(not estimate["estimated"] and estimate["outputBytes"] == output.stat().st_size,
                    "measurement differs from the native export")
        return output

    def reject(request, expected):
        commands = [
            ("estimate", dict(request={**request, "id": "size-" + request["id"], "validateOnly": True})),
            ("convert", dict(job={**request, "outputDir": str(root)})),
        ]
        for operation, payload in commands:
            try:
                call(operation, **payload)
            except ValueError as error:
                require(expected.lower() in str(error).lower(), f"{operation}: {error}")
            else:
                raise ValueError(f"{operation} accepted invalid settings")
        require(not list((root / request["id"]).glob("*")), "a rejected export left an output")

    ffmpeg = tools["ffmpeg"]
    audio = root / "Voix et musique.wav"
    run(ffmpeg, "-v", "error", "-f", "lavfi", "-i", "sine=frequency=997:sample_rate=44100:duration=5",
        "-af", "volume=0.25", "-c:a", "pcm_s24le", "-metadata", "title=Local preset", audio)
    wav = dict(kind="audio", sampleRate=48000, bits=24, channels=1, bitrate=0, loudness=None, metadata=True)
    for target, codec, bits, rate, bitrate, channels in [
        ("wav", "pcm_s24le", 24, 48000, 0, 1),
        ("wav", "pcm_f32le", 32, 96000, 0, 2),
        ("wav", "pcm_s16le", 16, 44100, 0, 0),
        ("flac", "flac", 24, 0, 0, 0),
        ("flac", "flac", 16, 48000, 0, 1),
        ("mp3", "mp3", 0, 48000, 128, 1),
        ("m4a", "aac", 0, 44100, 192, 2),
    ]:
        name = f"audio-{target}-{bits}-{rate}"
        settings = {**wav, "sampleRate": rate, "bits": bits, "channels": channels,
                    "bitrate": bitrate, "metadata": target != "mp3"}
        output = export(job(name, audio, target, settings), exact_size=target == "wav")
        data = probe(output, tools)
        [stream] = data["streams"]
        require(stream["codec_name"] == codec and int(stream["sample_rate"]) == (rate or 44100)
                and stream["channels"] == (channels or 1), f"{name}: wrong audio settings")
        require(not bits or int(stream.get("bits_per_raw_sample", stream.get("bits_per_sample", 0))) == bits,
                f"{name}: wrong bit depth")
        require(data["format"].get("tags", {}).get("title") == ("Local preset" if target != "mp3" else None),
                f"{name}: wrong metadata policy")
        if target == "flac" and bits == 24:
            def pcm(path):
                return run(ffmpeg, "-v", "error", "-i", path, "-map", "0:a:0", "-f", "s24le", "-")
            require(pcm(audio) == pcm(output), "24-bit FLAC changed the samples")
        yield name

    for target, level in [("wav", -23), ("m4a", -16)]:
        settings = {**wav, "bits": 24 if target == "wav" else 0,
                    "bitrate": 0 if target == "wav" else 192, "loudness": level}
        output = export(job(f"loudness-{target}", audio, target, settings))
        logs = subprocess.run([ffmpeg, "-hide_banner", "-i", output, "-af",
            "ebur128=peak=true", "-f", "null", "-"], capture_output=True, timeout=30, check=True).stderr.decode()
        loudness = float(re.findall(r"I:\s+(-?[\d.]+) LUFS", logs)[-1])
        peak = float(re.findall(r"Peak:\s+(-?[\d.]+) dBFS", logs)[-1])
        require(abs(loudness - level) < 0.8 and peak <= -1.0, f"{target}: {loudness} LUFS, {peak} dBTP")
        yield f"loudness-{target}"

    reject(job("audio-wrong-depth", audio, "mp3", wav), "profondeur")
    reject(job("audio-wrong-rate", audio, "flac", {**wav, "sampleRate": 999999}), "plage")
    reject(job("audio-wrong-bitrate", audio, "m4a", {**wav, "bits": 0, "bitrate": 177}), "incompatibles")
    yield "audio-invalid-settings"
    compressed_source = root / "Tiny-source.mp3"
    run(ffmpeg, "-v", "error", "-i", audio, "-b:a", "64k", compressed_source)
    compressed = export(job("preset-no-growth", compressed_source, "mp3",
        {**wav, "bits": 0, "bitrate": 320, "sampleRate": 44100}, operation="compress"), exact_size=True)
    require(compressed.read_bytes() == compressed_source.read_bytes(), "a growing compression replaced the source bytes")
    yield "audio-compression-no-growth"

    from PIL import Image, ImageCms, ImageChops
    with Image.open(FIXTURES / "sample.png") as original:
        picture = original.convert("RGBA").resize((192, 128))
    picture.putalpha(Image.linear_gradient("L").resize(picture.size))
    exif = Image.Exif()
    exif[274] = 6
    exif[270] = "Titre privé"
    exif[272] = "Camera test"
    # Explicit coordinates safely model the metadata users may want stripped.
    exif[34853] = {1: "N", 2: (48, 51, 24), 3: "E", 4: (2, 21, 8)}
    original_icc = ImageCms.ImageCmsProfile(ImageCms.createProfile("sRGB")).tobytes()
    image = root / "Image test ICC.png"
    picture.save(image, exif=exif, icc_profile=original_icc)
    defaults = dict(kind="image", maxWidth=64, maxHeight=100, depth=8,
                    quality=82, color="preserve", keepExif=False)
    for target in ["jpg", "png", "webp", "tiff"]:
        suffix = ".tif" if target == "tiff" else "." + target
        output = export(job("image-" + target, image, target, defaults), exact_size=True)
        require(output.suffix == suffix, "wrong filename")
        with Image.open(output) as decoded:
            require(decoded.size == (64, 96) and decoded.info.get("icc_profile") == original_icc,
                    f"{target}: geometry or ICC")
            require(34853 not in decoded.getexif() and 270 not in decoded.getexif(), f"{target}: leaked EXIF")
            if target != "jpg":
                require(decoded.convert("RGBA").getchannel("A").getextrema()[0] < 5
                        and decoded.convert("RGBA").getchannel("A").getextrema()[1] > 250,
                        f"{target}: transparency missing")
        yield "image-" + target
    kept = export(job("image-keep-exif", image, "png", {**defaults, "keepExif": True}))
    with Image.open(kept) as decoded:
        require(34853 in decoded.getexif() and decoded.getexif().get(274, 1) == 1, "EXIF retention or orientation")
    yield "image-keep-exif"
    scrubbed = export(job("image-remove-location", image, "png", {**defaults, "keepExif": True, "stripLocation": True}))
    with Image.open(scrubbed) as decoded:
        require(34853 not in decoded.getexif() and 270 not in decoded.getexif()
                and decoded.getexif().get(272) == "Camera test", f"EXIF: {dict(decoded.getexif())}")
    yield "image-remove-location"
    result = export(job("image-srgb", image, "png", {**defaults, "color": "srgb"}))
    with Image.open(result) as decoded:
        require(decoded.info.get("icc_profile") and decoded.info["icc_profile"] != original_icc, "sRGB profile absent")
    yield "image-srgb"
    deep = root / "Image 16 bits.png"
    Image.frombytes("I;16", (64, 64), bytes(range(256)) * 32).save(deep, icc_profile=original_icc)
    converted = export(job("image-depth", deep, "tiff",
                           {**defaults, "depth": 16, "maxWidth": 0, "maxHeight": 0}))
    with Image.open(io.BytesIO(deep.read_bytes())) as original, Image.open(io.BytesIO(converted.read_bytes())) as decoded:
        require(decoded.tag_v2[258] == (16,) and decoded.tobytes() == original.tobytes(),
                "TIFF failed to preserve the original 16-bit samples")
    yield "image-depth"
    reject(job("image-invalid", image, "jpg", {**defaults, "depth": 16}), "incompatibles")
    yield "image-invalid-settings"
    tiny = root / "Tiny private.png"
    Image.new("RGB", (4, 4), "red").save(tiny, optimize=True, exif=exif)
    private = job("image-no-private-fallback", tiny, "png", {**defaults, "keepExif": True,
                  "stripLocation": True, "maxWidth": 0, "maxHeight": 0}, operation="compress")
    try:
        clean = export(private)
    except ValueError as error:
        require("ne réduit pas la taille" in str(error), f"unexpected compression outcome: {error}")
        require(not list((root / private["id"]).glob("*")), "privacy failure published an output")
    else:
        with Image.open(clean) as decoded:
            require(34853 not in decoded.getexif(), "no-gain fallback restored private location")
    yield "image-no-private-fallback"

    for name in ["sample.pdf", "mixed.pdf"]:
        source = FIXTURES / name
        output = export(job("pdf-" + source.stem, source, "pdf", dict(kind="pdf", searchable=True)))
        page_dir = root / (source.stem + "-page-check")
        page_dir.mkdir()
        for path, label in [(source, "input"), (output, "output")]:
            run(tools["pdfium"], "--inspect-text", path, page_dir / (label + ".json"))
        original = json.loads((page_dir / "input.json").read_bytes())["pages"]
        extracted = json.loads((page_dir / "output.json").read_bytes())["pages"]
        require(len(extracted) == len(original) == 2, "wrong PDF page count")
        require(extracted[0]["text"] == original[0]["text"], "native text changed")
        if name == "mixed.pdf":
            require(not original[1]["usable"] and extracted[1]["usable"], f"OCR text missing: {extracted[1]}")
        for page in [1, 2]:
            rasters = [page_dir / f"{label}-{page}.png" for label in ["input", "output"]]
            for path, raster in zip([source, output], rasters):
                run(tools["pdfium"], "--render", path, raster, "--page", str(page), "--format", "png", "--dpi", "110")
            with Image.open(rasters[0]) as before, Image.open(rasters[1]) as after:
                require(before.size == after.size and ImageChops.difference(before.convert("RGB"),
                        after.convert("RGB")).getbbox() is None, "OCR changed visible page pixels")
        yield "pdf-" + source.stem
    broken = root / "Invalid.pdf"
    broken.write_bytes(b"%PDF-1.7\ntruncated")
    reject(job("pdf-invalid", broken, "pdf", dict(kind="pdf", searchable=True)), "PDF illisible")
    reject(job("pdf-threshold-invalid", FIXTURES / "mixed.pdf", "pdf",
               dict(kind="pdf", searchable=True, minConfidence=100)), "incompatible")
    selected = export(job("pdf-confidence", FIXTURES / "mixed.pdf", "pdf",
                          dict(kind="pdf", searchable=True, minConfidence=60)))
    output = root / "pdf-confidence-text.json"
    run(tools["pdfium"], "--inspect-text", selected, output)
    require(json.loads(output.read_bytes())["pages"][1]["usable"], "valid OCR confidence threshold removed the scan text")
    yield "pdf-threshold-and-invalid"

    raster_path = root / "rotated-scan.png"
    run(tools["pdfium"], "--render", FIXTURES / "mixed.pdf", raster_path,
        "--page", "2", "--format", "png", "--dpi", "110")
    rotated = root / "Scan with rotated crop.pdf"
    with Image.open(raster_path) as raster:
        scanned_pdf_with_indirect_streams(rotated, raster.convert("RGB").transpose(Image.Transpose.ROTATE_90))
    annotated = export(job("pdf-rotated-indirect-streams", rotated, "pdf", dict(kind="pdf", searchable=True)))
    rotated_text = root / "rotated-text.json"
    run(tools["pdfium"], "--inspect-text", annotated, rotated_text)
    text = json.loads(rotated_text.read_bytes())["pages"][0]["text"]
    require("Budget 41911" in " ".join(text.split()), f"rotated PDF OCR text is missing: {text!r}")
    before_path, after_path = root / "rotated-before.png", root / "rotated-after.png"
    for path, target in [(rotated, before_path), (annotated, after_path)]:
        run(tools["pdfium"], "--render", path, target, "--page", "1", "--format", "png", "--dpi", "110")
    with Image.open(before_path) as before, Image.open(after_path) as after:
        require(before.size == after.size and ImageChops.difference(before.convert("RGB"),
                after.convert("RGB")).getbbox() is None, "rotated PDF lost its visible content")
    yield "pdf-rotated-indirect-streams"

    def video(name, source, target, settings):
        return export({**job(name, source, target, None), "videoSettings": {
            "codec": "h264", "profile": "high", "rate": "quality", "value": 19,
            "audio": "none", "color": "source", **settings}})

    timed = root / "Proxy 29.97.mov"
    run(ffmpeg, "-v", "error", "-f", "lavfi", "-i", "testsrc2=s=1280x800:r=30000/1001:d=1",
        "-f", "lavfi", "-i", "sine=f=990:r=48000:d=1",
        "-c:v", "libx264", "-threads", "2", "-preset", "ultrafast", "-c:a", "pcm_s24le",
        "-timecode", "01:01:00;02", timed)
    result = video("video-edit-proxy", timed, "mov", dict(codec="prores", profile="proxy", rate="intrinsic",
                   value=0, height=720, audio="copy", timecode=True))
    streams = probe(result, tools)["streams"]
    require(streams[0]["profile"] == "Proxy" and streams[0]["height"] == 720
            and streams[0]["avg_frame_rate"] == "30000/1001", "proxy lost geometry/cadence")
    require(any(s.get("codec_tag_string") == "tmcd" and s["tags"]["timecode"] == "01:01:00;02" for s in streams),
            "proxy lost timecode")
    require(any(s["codec_name"] == "pcm_s24le" for s in streams), "proxy lost audio")
    yield "video-edit-proxy"

    publication = video("video-publishing", timed, "mp4", dict(audio="encode", audioKbps=192))
    streams = probe(publication, tools)["streams"]
    require(streams[0]["codec_name"] == "h264" and streams[0]["height"] == 800
            and streams[0]["avg_frame_rate"] == "30000/1001" and streams[1]["codec_name"] == "aac",
            "publication changed cadence, dimensions, or codecs")
    require(publication.read_bytes().index(b"moov") < publication.read_bytes().index(b"mdat"), "MP4 faststart is missing")
    yield "video-publishing"

    alpha = root / "Composite original.mov"
    run(ffmpeg, "-v", "error", "-f", "lavfi", "-i",
        "color=red:s=192x128:r=25:d=1,format=rgba,geq=r=200:g=40:b=20:a=255*X/W",
        "-c:v", "qtrle", alpha)
    result = video("video-composite", alpha, "mov",
                   dict(codec="prores", profile="4444", rate="intrinsic", value=0))
    def alpha_pixels(path):
        return run(ffmpeg, "-v", "error", "-i", path, "-vf", "format=rgba,alphaextract",
                   "-c:v", "rawvideo", "-threads:v", "1", "-f", "rawvideo", "-")
    decoded = alpha_pixels(result)
    original = alpha_pixels(alpha)
    require(len(decoded) == len(original) and len(set(decoded)) > 100
            and max(abs(left - right) for left, right in zip(original, decoded)) <= 1,
            "ProRes changed the transparency ramp beyond rounding")
    yield "video-composite"


def main():
    import sys
    from run import driver

    destination = Path(sys.argv[1])
    destination.parent.mkdir(parents=True, exist_ok=True)
    report = {"host": sys.platform, "passed": False, "cases": []}
    try:
        with tempfile.TemporaryDirectory(prefix="mc-pro-presets-") as directory, driver() as call:
            for name in exercises(call, call("tools"), Path(directory).resolve()):
                report["cases"].append(name)
                print("PASS", name, flush=True)
        report["passed"] = True
    except Exception as error:
        report["error"] = str(error)
        raise
    finally:
        destination.write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
