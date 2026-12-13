"""Lossless presets and same-format compression through real Tauri commands.

Decoded data is compared, not filenames, encoder arguments or exit status alone.
All inputs are temporary; their hashes must survive every operation unchanged.
"""
import hashlib
import json
import random
import subprocess
import struct
import sys
import tempfile
import uuid
from pathlib import Path
from PIL import Image
from run import driver, ROOT
from expectations import COMPRESSIBLE, EXTENSION, FIXTURES
from verify_outputs import verify


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def main():
    report = {"platform": sys.platform, "lossless": [], "compression": [], "rejections": []}
    with tempfile.TemporaryDirectory(prefix="mc-lossless-") as folder, driver() as call:
        root = Path(folder)
        tools = call("tools")

        def ff(*args):
            return subprocess.check_output([tools["ffmpeg"], "-nostdin", "-v", "error", "-y", *map(str, args)], stderr=subprocess.PIPE)

        def probe(path):
            return json.loads(subprocess.check_output([tools["ffprobe"], "-v", "error", "-show_streams", "-of", "json", str(path)]))["streams"]

        def raw(path, kind, audio_format="s32le"):
            options = ["-map", "0:v:0", "-c:v", "rawvideo", "-pix_fmt", "+", "-fps_mode", "passthrough", "-f", "rawvideo"] if kind == "video" else ["-map", "0:a:0", "-c:a", f"pcm_{audio_format}", "-f", audio_format]
            return ff("-i", path, *options, "pipe:1")

        def convert(source, target, quality="lossless", operation="convert"):
            before = digest(source)
            result = call("convert", job=dict(id=str(uuid.uuid4()), inputPath=str(source), targetFormat=target,
                outputDir=str(root / "results"), qualityProfile=quality, mediaMode="convert", operation=operation, batchConcurrency=2))
            output = Path(result["outputPath"])
            assert output.is_file() and output.stat().st_size > 0
            assert digest(source) == before, "source was changed"
            assert result["inputBytes"] == source.stat().st_size
            assert result["outputBytes"] == output.stat().st_size
            assert result["qualityProfile"] == quality
            return output, result

        def reject(label, source, target, quality="lossless", operation="convert", reason=None):
            before = digest(source)
            outputs = sorted((root / "results").rglob("*.*"))
            try:
                convert(source, target, quality, operation)
            except ValueError as error:
                if reason:
                    assert reason in str(error), f"{label}: unexpected failure: {error}"
                assert digest(source) == before
                assert sorted((root / "results").rglob("*.*")) == outputs, f"{label}: published a file"
                report["rejections"].append(label)
            else:
                raise AssertionError(f"Invalid operation accepted: {label}")

        # Integer 24-bit PCM exercises the bits that a 16-bit comparison would miss.
        audio = root / "integer24.wav"
        ff("-f", "lavfi", "-i", "aevalsrc=0.21*sin(2*PI*431*t)+0.11*sin(2*PI*7013*t):s=48000:d=1", "-c:a", "pcm_s24le", audio)
        for target in ["m4a", "ogg"]:
            output, result = convert(audio, target)
            assert raw(audio, "audio") == raw(output, "audio"), f"{target} changed PCM samples"
            expected = "alac" if target == "m4a" else "flac"
            assert probe(output)[0]["codec_name"] == expected
            report["lossless"].append({"target": target, "audioSamplesEqual": True, "codec": expected})

        video = root / "integer-video.mkv"
        ff("-f", "lavfi", "-i", "testsrc2=size=160x96:rate=12:duration=1", "-i", audio,
           "-c:v", "ffv1", "-c:a", "pcm_s24le", "-shortest", video)
        for target in ["mp4", "mkv", "mov", "avi", "webm", "mts"]:
            source = video
            audio_format = "s32le"
            if target in ["webm", "mts"]:
                source = root / ("source.webm" if target == "webm" else "source.mts")
                ff("-i", video, "-c:v", "libvpx-vp9" if target == "webm" else "libx264", "-c:a", "libopus" if target == "webm" else "aac", "-f", "webm" if target == "webm" else "mpegts", source)
                audio_format = "f64le"
            output, result = convert(source, target)
            assert probe(source)[0]["pix_fmt"] == probe(output)[0]["pix_fmt"], f"{target} changed pixel format"
            assert raw(source, "video") == raw(output, "video"), f"{target} changed decoded pixels/frames"
            assert raw(source, "audio", audio_format) == raw(output, "audio", audio_format), f"{target} changed decoded audio"
            report["lossless"].append({"target": target, "pixelsEqual": True, "audioSamplesEqual": True})
            print(f"Lossless {target}: decoded pixels and audio match", flush=True)

        aac_video = root / "aac-trimming.mkv"
        ff("-i", video, "-c:v", "copy", "-c:a", "aac", aac_video)
        reject("MTS cannot discard AAC priming metadata", aac_video, "mts")

        recording = root / "capture-h264-aac.mp4"
        ff("-i", video, "-map", "0:v:0", "-map", "0:a:0", "-map", "0:a:0", "-map", "0:a:0",
           "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", recording)
        described = call("describe", input=str(recording))
        assert "webm" in [target["format"] for target in described["targets"]]
        assert "losslessMediaTargets" in described, "file description must expose native lossless eligibility"
        assert "webm" not in described["losslessMediaTargets"], "AAC cannot be copied losslessly into WebM"
        assert "mkv" in described["losslessMediaTargets"], "compatible tracks can be preserved in MKV"
        reject("H.264 with three AAC tracks cannot become lossless WebM", recording, "webm",
               reason="Le mode Sans perte ne peut pas préserver")
        for quality in ["compact", "balanced", "high"]:
            output, result = convert(recording, "webm", quality)
            assert [track["codec_name"] for track in probe(output)] == ["vp9", "opus"]
            assert raw(output, "video") and raw(output, "audio")
            assert any(w["code"] == "media-primary-streams" for w in result["warnings"])
        output, result = convert(recording, "mkv")
        assert raw(recording, "video") == raw(output, "video")
        assert raw(recording, "audio", "f64le") == raw(output, "audio", "f64le")
        assert any(w["code"] == "media-primary-streams" for w in result["warnings"])
        report["lossless"].append({"source": "h264-with-three-aac-tracks", "target": "mkv",
                                   "pixelsEqual": True, "audioSamplesEqual": True})
        report["webmRecordingProfiles"] = ["compact", "balanced", "high"]

        mp3_source = FIXTURES / "sample.avi"
        assert "m4a" not in call("describe", input=str(mp3_source))["losslessMediaTargets"]
        reject("MP3 cannot be copied into an M4A container", mp3_source, "m4a",
               reason="Le mode Sans perte ne peut pas préserver")
        output, _ = convert(mp3_source, "m4a", "balanced")
        assert [track["codec_name"] for track in probe(output)] == ["aac"]

        for target in ["mp4", "m4a"]:
            assert target not in call("describe", input=str(aac_video))["losslessMediaTargets"]
            reject(f"MKV AAC trim cannot be preserved in {target}", aac_video, target,
                   reason="Le mode Sans perte ne peut pas préserver")
        for target in ["mp4", "m4a"]:
            assert target in described["losslessMediaTargets"], "native MP4 AAC timing is compatible"

        opus_webm = FIXTURES / "sample.webm"
        assert "ogg" not in call("describe", input=str(opus_webm))["losslessMediaTargets"]
        reject("WebM Opus trim cannot be preserved in OGG", opus_webm, "ogg",
               reason="Le mode Sans perte ne peut pas préserver")
        opus_ogg = FIXTURES / "sample.opus"
        assert "ogg" in call("describe", input=str(opus_ogg))["losslessMediaTargets"]
        output, _ = convert(opus_ogg, "ogg")
        assert raw(opus_ogg, "audio", "f64le") == raw(output, "audio", "f64le")
        report["lossless"].append({"source": "ogg-opus", "target": "ogg", "audioSamplesEqual": True})

        silent = root / "silent-h264.mp4"
        ff("-i", recording, "-c:v", "copy", "-an", silent)
        assert "webm" in call("describe", input=str(silent))["losslessMediaTargets"]
        output, _ = convert(silent, "webm")
        assert [track["codec_name"] for track in probe(output)] == ["vp9"]
        assert raw(silent, "video") == raw(output, "video")
        report["lossless"].append({"source": "silent-h264", "target": "webm", "pixelsEqual": True})

        # Try to fool the actual production lossless verifier with valid but
        # altered files. A decoder exit code alone would accept both mutants.
        for label, options in [("altered pixels", ["-vf", "negate"]),
                               ("altered samples", ["-af", "volume=0.5"])]:
            mutant = root / f"{label}.mkv"
            ff("-i", video, *options, "-c:v", "ffv1", "-c:a", "pcm_s24le", mutant)
            try:
                call("verifyLossless", input=str(video), output=str(mutant), target="mkv")
            except ValueError as error:
                assert "différence" in str(error), f"unexpected verifier error: {error}"
                report["rejections"].append(f"runtime verifier rejects {label}")
            else:
                raise AssertionError(f"lossless verifier accepted {label}")

        high_depth = root / "ten-bit.mkv"
        ff("-i", video, "-an", "-c:v", "ffv1", "-pix_fmt", "yuv420p10le", high_depth)
        for target in ["mkv", "mp4", "webm"]:
            encoder = {"mkv": "ffv1", "mp4": "libx264", "webm": "libvpx-vp9"}[target]
            capabilities = ff("-hide_banner", "-h", f"encoder={encoder}").decode()
            advertised = next((line.split(":", 1)[1].split() for line in capabilities.splitlines()
                               if "Supported pixel formats:" in line), [])
            if target != "mkv" and "yuv420p10le" not in advertised:
                reject(f"{target} cannot silently reduce unsupported 10-bit pixels", high_depth, target)
                continue
            output, _ = convert(high_depth, target)
            assert probe(output)[0]["pix_fmt"] == "yuv420p10le"
            assert raw(high_depth, "video") == raw(output, "video")
            report["lossless"].append({"target": target, "depth": 10, "pixelsEqual": True})
        alpha = root / "alpha.mkv"
        ff("-f", "lavfi", "-i", "color=red@0.4:size=48x32:rate=3:duration=1,format=bgra", "-c:v", "ffv1", alpha)
        reject("alpha must not be discarded for MP4", alpha, "mp4")
        output, _ = convert(alpha, "mkv")
        assert raw(alpha, "video") == raw(output, "video")
        report["lossless"].append({"target": "mkv", "alphaPreserved": True})

        floating = root / "float.wav"
        ff("-i", audio, "-c:a", "pcm_f32le", floating)
        integer32 = root / "integer32.wav"
        ff("-i", audio, "-c:a", "pcm_s32le", integer32)
        reject("float to ALAC cannot silently quantize", floating, "m4a")
        reject("32-bit to FLAC cannot silently truncate", integer32, "ogg")
        for target in ["mp3", "wav", "aac", "wma"]:
            reject(f"no fake lossless {target}", audio, target)

        image = Image.new("RGBA", (640, 360))
        image.putdata([((x//20)*7 % 256, (y//20)*11 % 256, (x+y)//7 % 256, 64+(x%192)) for y in range(360) for x in range(640)])
        png = root / "image.png"
        image.save(png, compress_level=0)
        image.save(root / "image.webp", lossless=True, method=0)
        image.save(root / "image.tiff", compression="raw")
        image.convert("RGB").save(root / "image.jpg", quality=98)
        for ext in ["png", "webp", "tiff", "jpg"]:
            source = root / f"image.{ext}"
            profile = "compact" if ext == "jpg" else "lossless"
            output, result = convert(source, ext, profile, "compress")
            assert output.suffix == source.suffix
            assert output.stat().st_size <= source.stat().st_size
            decoded = Image.open(output); decoded.load()
            assert decoded.size == image.size
            if ext != "jpg":
                assert Image.open(source).convert("RGBA").tobytes() == decoded.convert("RGBA").tobytes(), f"{ext} optimization changed pixels/alpha"
            if ext in ["png", "tiff", "jpg"]:
                assert output.stat().st_size < source.stat().st_size, f"{ext} fixture was not compressed"
            estimate = call("estimate", request=dict(id=f"size-{uuid.uuid4()}", inputPath=str(source), targetFormat=ext,
                qualityProfile=profile, mediaMode="convert", operation="compress"))
            assert estimate["outputBytes"] == result["outputBytes"]
            report["compression"].append({"format": ext, "input": source.stat().st_size, "output": output.stat().st_size})

        # Continuous colors and translucency exercise actual quantization, not
        # just the presence of selector labels. Keep dimensions and format.
        photo = Image.new("RGBA", (384, 256))
        noise = random.Random(20261112)
        photo.putdata([((x*5+y*3+noise.randrange(32))%256,
                       (x+y*7+noise.randrange(32))%256, (x*3+y*5+noise.randrange(32))%256,
                       0 if x < 8 else 64 + x%192) for y in range(256) for x in range(384)])
        for ext, options in [("png", {"compress_level": 0}), ("webp", {"lossless": True, "method": 0}),
                             ("tiff", {"compression": "raw"})]:
            source = root / f"photo.{ext}"
            photo.save(source, **options)
            original = Image.open(source).convert("RGBA")
            sizes, errors = {}, {}
            for profile in ["compact", "balanced", "high", "lossless"]:
                output, result = convert(source, ext, profile, "compress")
                decoded = Image.open(output).convert("RGBA")
                assert decoded.size == original.size
                assert output.stat().st_size <= source.stat().st_size
                assert decoded.getchannel("A").getextrema()[0] == 0, "transparency was flattened"
                error = sum(abs(a-b) for a,b in zip(original.tobytes(), decoded.tobytes(), strict=True)) / len(original.tobytes())
                if profile == "lossless": assert error == 0, f"{ext} lossless changed pixels"
                else: assert error < 25, f"{ext}/{profile} excessive pixel error: {error}"
                estimate = call("estimate", request=dict(id=f"size-{uuid.uuid4()}", inputPath=str(source), targetFormat=ext,
                    qualityProfile=profile, mediaMode="convert", operation="compress"))
                assert not estimate["estimated"] and estimate["outputBytes"] == result["outputBytes"]
                sizes[profile], errors[profile] = output.stat().st_size, error
                report["compression"].append({"format": ext, "quality": profile, "input": source.stat().st_size,
                    "output": sizes[profile], "meanPixelError": error, "calculatedBytesMatch": True})
            assert len(set(sizes.values())) >= 3, f"{ext}: compression profiles have no measured effect: {sizes}"
            assert errors["high"] < errors["compact"], f"{ext}: High did not retain more detail"

        # Color precision settings must not silently turn a 16-bit image into 8-bit.
        depth = Image.frombytes("I;16", (64, 64), b"".join(struct.pack("<H", (i*37)%65536) for i in range(4096)))
        for ext in ["png", "tiff"]:
            source = root / f"sixteen.{ext}"
            depth.save(source)
            for profile in ["high", "lossless"]:
                output, result = convert(source, ext, profile, "compress")
                decoded = Image.open(output)
                assert decoded.mode.startswith("I;16"), f"{ext}/{profile} reduced sample depth"
                assert decoded.size == depth.size
                for y in range(64):
                    for x in range(64):
                        assert abs(depth.getpixel((x,y))-decoded.getpixel((x,y))) <= (1 if profile == "high" else 0)
                assert result["outputBytes"] <= result["inputBytes"]
                report["compression"].append({"format": ext, "quality": profile, "depthPreserved": 16})

        # Requesting a heavier JPEG must return an exact copy, not just clamp the displayed size.
        small_jpeg = root / "small.jpeg"
        image.convert("RGB").save(small_jpeg, quality=15, optimize=True)
        output, result = convert(small_jpeg, "jpg", "high", "compress")
        assert output.suffix == ".jpeg"
        assert digest(output) == digest(small_jpeg)
        assert any(w["code"] == "compression-no-gain" for w in result["warnings"])
        report["compression"].append({"format": "jpeg", "largerCandidateDiscarded": True, "originalBytesPreserved": True})
        reject("compression may not change format", png, "jpg", "compact", "compress")
        for target in ["jpg", "png", "webp", "tiff"]:
            reject(f"no misleading image preset {target}", png, target)

        # Same-format video: every quality profile obeys the real output-size cap.
        source = root / "source.mp4"
        ff("-i", video, "-c:v", "libx264", "-crf", "10", "-c:a", "aac", source)
        for quality in ["compact", "balanced", "high", "lossless"]:
            output, result = convert(source, "mp4", quality, "compress")
            assert output.suffix == ".mp4"
            assert output.stat().st_size <= source.stat().st_size
            assert raw(output, "video")
            if any(w["code"] == "compression-no-gain" for w in result["warnings"]):
                assert digest(output) == digest(source)
            report["compression"].append({"format": "mp4", "quality": quality, "input": source.stat().st_size, "output": output.stat().st_size})
        flac = root / "source.flac"
        ff("-i", audio, "-c:a", "flac", "-compression_level", "0", flac)
        output, _ = convert(flac, "flac", "balanced", "compress")
        assert raw(flac, "audio") == raw(output, "audio")
        assert output.stat().st_size <= flac.stat().st_size
        report["compression"].append({"format": "flac", "samplesEqual": True, "input": flac.stat().st_size, "output": output.stat().st_size})

        # Every exposed compression format must work with every normal profile.
        # Independent output validators also reject broken containers, lost text,
        # silent audio and frozen video; a small file alone is not success.
        for target in sorted(COMPRESSIBLE):
            source = FIXTURES / f"sample.{EXTENSION.get(target, target)}"
            for quality in ["compact", "balanced", "high"]:
                output, result = convert(source, target, quality, "compress")
                assert output.suffix == source.suffix
                assert output.stat().st_size <= source.stat().st_size
                unchanged = any(w["code"] == "compression-no-gain" for w in result["warnings"])
                verify(output, target, target, tools, None if unchanged else quality)
                if unchanged:
                    assert digest(output) == digest(source)
                report["compression"].append({"format": target, "quality": quality,
                    "input": source.stat().st_size, "output": output.stat().st_size})
            print(f"Compression {target}: all three profiles decoded and size-checked", flush=True)

    destination = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "output/lossless-compression-native.json"
    destination.parent.mkdir(parents=True, exist_ok=True)
    destination.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(f"Native validation passed: {len(report['lossless'])} lossless cases, {len(report['compression'])} compression cases, {len(report['rejections'])} rejections.")


if __name__ == "__main__":
    main()
