"""Exercise the advertised video profiles with real decoding and hostile settings."""

import hashlib
import itertools
import sys
from array import array
from fractions import Fraction
from pathlib import Path

from verify_outputs import probe, require, run, video_frames


# An independent list of advertised combinations and the expected decoded representation.
CODECS = {
    "h264": ("h264", ("mp4", "mov", "mkv"), (
        ("baseline", "Constrained Baseline", "yuv420p"),
        ("main", "Main", "yuv420p"),
        ("high", "High", "yuv420p"),
        ("high10", "High 10", "yuv420p10le"),
    )),
    "hevc": ("hevc", ("mp4", "mov", "mkv"), (
        ("main", "Main", "yuv420p"),
        ("main10", "Main 10", "yuv420p10le"),
    )),
    "vp9": ("vp9", ("webm", "mkv"), (
        ("0", "Profile 0", "yuv420p"),
        ("2", "Profile 2", "yuv420p10le"),
    )),
    "av1": ("av1", ("mp4", "webm", "mkv"), (
        ("main", "Main", "yuv420p"),
        ("main10", "Main", "yuv420p10le"),
    )),
    "prores": ("prores", ("mov",), (
        ("proxy", "Proxy", "yuv422p10le"),
        ("lt", "LT", "yuv422p10le"),
        ("standard", "Standard", "yuv422p10le"),
        ("hq", "HQ", "yuv422p10le"),
        ("4444", "4444", "yuva444p12le"),
    )),
    "dnxhr": ("dnxhd", ("mov",), (
        ("dnxhr_lb", "DNXHR LB", "yuv422p"),
        ("dnxhr_sq", "DNXHR SQ", "yuv422p"),
        ("dnxhr_hq", "DNXHR HQ", "yuv422p"),
        ("dnxhr_hqx", "DNXHR HQX", "yuv422p10le"),
    )),
    "ffv1": ("ffv1", ("mkv",), (("source", None, "yuv420p"),)),
}
CONTAINERS = {"mp4": "mp4", "mov": "mov", "mkv": "matroska", "webm": "webm"}
DEFAULTS = dict(codec="h264", profile="high", speed="balanced", rate="quality",
                value=23, audio="none", audioKbps=128, color="source")


def fixture(ffmpeg, path, video, *options):
    run(ffmpeg, "-nostdin", "-v", "error", "-f", "lavfi", "-i", video,
        *options, "-c:v", "libx264", "-threads:v", "2", "-preset", "ultrafast", path)


def media_job(source, target, name, settings):
    return dict(id=name, inputPath=str(source), targetFormat=target,
                qualityProfile="balanced", videoSettings={**DEFAULTS, **settings})


def published(call, root, job):
    result = call("convert", job={**job, "outputDir": str(root), "batchConcurrency": 3})
    output = Path(result["outputPath"]).resolve()
    require(output.parent == root / job["id"] and output.suffix == "." + job["targetFormat"],
            "wrong publication path")
    require(0 < output.stat().st_size == result["outputBytes"], "wrong published size")
    return output


def encode(call, tools, root, job, expected, fps, dimensions, frames):
    call("estimate", request={**job, "id": "size-" + job["id"], "validateOnly": True})
    output = published(call, root, job)
    data = probe(output, tools)
    [video] = [s for s in data["streams"] if s["codec_type"] == "video"]
    require(CONTAINERS[job["targetFormat"]] in data["format"]["format_name"].split(","),
            "wrong container")
    actual = (video["codec_name"], video.get("profile"), video["pix_fmt"])
    require(actual == expected, f"decoder reported {actual}, expected {expected}")
    require((video["width"], video["height"]) == dimensions, "wrong decoded dimensions")
    require(abs(Fraction(video["avg_frame_rate"]) - Fraction(fps)) < Fraction(1, 200),
            "wrong decoded cadence")
    frame_count = int(video["nb_read_frames"])
    require(frame_count == frames, f"decoded {frame_count} frames, expected {frames}")
    expected_duration = float(frames / Fraction(fps))
    require(abs(float(data["format"]["duration"]) - expected_duration) < 0.045, "wrong output duration")
    video_frames(output, tools["ffmpeg"])
    return output, data["streams"]


def reject(call, root, job, reason):
    for op, payload in (
        ("estimate", {"request": {**job, "id": "size-" + job["id"], "validateOnly": True}}),
        ("convert", {"job": {**job, "outputDir": str(root)}}),
    ):
        try:
            call(op, **payload)
        except ValueError as error:
            require(reason in str(error), f"{op}: {error}")
        else:
            raise ValueError(f"{op} accepted settings that should be refused ({reason})")
    require(not list((root / job["id"]).glob("*")), "failed job published or staged an output")


def matrix_cases(call, tools, root, source):
    from verify_video_profiles import expect_vp9_high_depth
    high_depth = expect_vp9_high_depth(tools, call("describe", input=str(source))["videoInfo"])
    index = 0
    for codec, (probe_codec, targets, profiles) in CODECS.items():
        rates = ("quality", "bitrate") if codec in {"h264", "hevc", "vp9", "av1"} else ("intrinsic",)
        for target, (profile, expected_profile, pixels), rate in itertools.product(targets, profiles, rates):
            name = f"{target}-{codec}-{profile}-{rate}"
            speed = ("fast", "balanced", "slow")[index % 3]
            fps = ("24", "25", "30", "50", "60", "24000/1001", "30000/1001", "60000/1001")[index % 8]
            index += 1
            height = 360 if index % 2 else 0
            settings = dict(codec=codec, profile=profile, rate=rate, speed=speed,
                            value={"quality": 24, "bitrate": 1500, "intrinsic": 0}[rate],
                            height=height, frameRate=fps)
            if codec == "ffv1":
                settings.update(height=0, frameRate="")
                fps, height = "25", 0
            job = media_job(source, target, name, settings)
            if codec == "vp9" and profile == "2" and not high_depth:
                yield name + "-reject", lambda job=job: reject(call, root, job, "indisponible")
                continue
            yield name, lambda job=job, fps=fps, height=height, expected=(probe_codec, expected_profile, pixels): (
                encode(call, tools, root, job, expected, fps,
                       (640, 360) if height else (768, 432), round(2 * Fraction(fps)))
            )


def channel_tones(ffmpeg, path):
    signals = "|".join(f"0.25*sin(2*PI*{freq}*t)" for freq in (220, 330, 440, 60, 550, 660))
    fixture(ffmpeg, path, "testsrc2=s=320x240:r=25:d=2",
            "-f", "lavfi", "-i", f"aevalsrc={signals}:s=48000:d=2:c=5.1(side)", "-c:a", "ac3")


def verify_tones(ffmpeg, output, frequencies, track=0):
    raw = run(ffmpeg, "-v", "error", "-xerror", "-i", output, "-map", f"0:a:{track}",
              "-ss", "0.5", "-t", "0.5", "-ar", "8000", "-f", "s16le", "-")
    samples = array("h", raw)
    if sys.byteorder != "little":
        samples.byteswap()
    channels = len(frequencies)
    require(len(samples) == 4000 * channels, "audio lost samples or channels")
    for channel, frequency in enumerate(frequencies):
        middle = samples[channel::channels]
        crossings = sum(a <= 0 < b for a, b in itertools.pairwise(middle))
        require(max(middle) - min(middle) > 400 and abs(crossings - frequency / 2) <= 4,
                f"signal missing or misplaced on track {track}, channel {channel}: {crossings}")


def boundary_cases(call, tools, root, source):
    ffmpeg = tools["ffmpeg"]
    surround = root / "pistes 5.1.mkv"
    channel_tones(ffmpeg, surround)
    portrait = root / "portrait.mp4"
    fixture(ffmpeg, portrait, "testsrc2=s=300x1000:r=25:d=2")
    drop_frame = root / "cadence NTSC.mov"
    fixture(ffmpeg, drop_frame, "testsrc2=s=320x240:r=30000/1001:d=2",
            "-timecode", "01:01:00;02")
    tagged = root / "langues régionales.mkv"
    fixture(ffmpeg, tagged, "testsrc2=s=320x240:r=25:d=2",
            "-f", "lavfi", "-i", "sine=f=440:d=2",
            "-f", "lavfi", "-i", "sine=f=660:d=2", "-map", "0:v", "-map", "1:a", "-map", "2:a",
            "-c:a", "aac", "-metadata:s:a:0", "language=fr-CA", "-metadata:s:a:1", "language=fr")

    def size_limit(target, codec, profile, cap):
        name = f"cap-{target}-{cap}mb"
        job = media_job(source, target, name, dict(codec=codec, profile=profile, rate="size", value=cap))
        output = published(call, root, job)
        require(output.stat().st_size <= cap * 1_000_000, "file exceeds its maximum size")
        video_frames(output, ffmpeg)

    from verify_video_profiles import expect_vp9_high_depth
    high_depth = expect_vp9_high_depth(tools, call("describe", input=str(source))["videoInfo"])
    for target, codec, profile in (("mp4", "h264", "high"), ("webm", "vp9", "2" if high_depth else "0")):
        for cap in (1, 200):
            yield f"cap-{target}-{cap}mb", lambda t=target, c=codec, p=profile, n=cap: size_limit(t, c, p, n)

    def surround_webm():
        job = media_job(surround, "webm", "surround-webm",
                        dict(codec="vp9", profile="0", audio="encode", audioKbps=320))
        output = published(call, root, job)
        audio = next(s for s in probe(output, tools)["streams"] if s["codec_type"] == "audio")
        require(audio["codec_name"] == "opus" and audio["channels"] == 6, "wrong Opus layout")
        verify_tones(ffmpeg, output, [220, 330, 440, 60, 550, 660])

    def regional_language():
        job = media_job(tagged, "mkv", "regional-language",
                        dict(audio="copy", language="FR-ca", metadata=True))
        output = published(call, root, job)
        audio = [s for s in probe(output, tools)["streams"] if s["codec_type"] == "audio"]
        require(len(audio) == 1 and audio[0].get("tags", {}).get("language") == "fr-CA",
                "lost the regional language")
        verify_tones(ffmpeg, output, [440])

    def multitrack_size():
        job = media_job(tagged, "mp4", "cap-two-pistes", dict(rate="size", value=1, audio="encode",
                        audioKbps=192, tracks=[2, 1]))
        estimate = call("estimate", request={**job, "id": "size-cap-two-pistes"})
        require(estimate["estimated"] and 0 < estimate["outputBytes"] <= 1_000_000, "invalid size estimate")
        output = published(call, root, job)
        require(output.stat().st_size <= 1_000_000, "size cap with two tracks exceeded")
        require(len([s for s in probe(output, tools)["streams"] if s["codec_type"] == "audio"]) == 2,
                "second audio track is missing")
        verify_tones(ffmpeg, output, [660], track=0)
        verify_tones(ffmpeg, output, [440], track=1)

    def timecode():
        job = media_job(drop_frame, "mp4", "drop-frame-preserved", dict(timecode=True))
        streams = probe(published(call, root, job), tools)["streams"]
        require(any(s.get("codec_tag_string") == "tmcd" and s["tags"]["timecode"] == "01:01:00;02"
                    for s in streams), "wrong drop-frame timecode")

    yield "surround-webm", surround_webm
    yield "regional-language", regional_language
    yield "cap-two-pistes", multitrack_size
    yield "drop-frame-preserved", timecode
    for name, path, target, settings, reason in [
        ("drop-frame-25fps", drop_frame, "mp4", dict(timecode=True, frameRate="25"), "timecode"),
        ("dnxhr-narrow-scaled", portrait, "mov", dict(codec="dnxhr", profile="dnxhr_lb",
          rate="intrinsic", height=360), "256 × 120"),
        ("zero-crf", source, "mp4", dict(value=0), "débit"),
        ("vp9-crf-overflow", source, "webm", dict(codec="vp9", profile="0", value=64), "débit"),
        ("hevc-size", source, "mp4", dict(codec="hevc", profile="main", rate="size"), "débit"),
        ("ffv1-rescale", source, "mkv", dict(codec="ffv1", profile="source", rate="intrinsic",
          height=360), "géométrie"),
        ("invalid-cadence", source, "mp4", dict(frameRate="1/0"), "Cadence"),
        ("invalid-height", source, "mp4", dict(height=361), "Définition"),
        ("invalid-h264-level", source, "mp4", dict(level="3.0", frameRate="60"), "trop bas"),
    ]:
        job = media_job(path, target, name, settings)
        yield name, lambda job=job, reason=reason: reject(call, root, job, reason)


def cancel_and_retry(call, tools, root):
    source = root / "séquence longue 1080p.mp4"
    fixture(tools["ffmpeg"], source, "testsrc2=s=1920x1080:r=30000/1001:d=12")
    job = media_job(source, "mkv", "cancel-and-retry",
                    dict(rate="size", value=8, height=720, frameRate="25", speed="fast"))
    try:
        call("convert", job={**job, "outputDir": str(root)}, cancelAtPhase="Encodage vidéo · 2/2")
    except ValueError as error:
        require("Conversion annulée" in str(error), f"unexpected cancellation result: {error}")
    else:
        raise ValueError("two-pass conversion ignored cancellation")
    require(not list((root / job["id"]).glob("*")), "cancelled conversion left an output")
    output, _ = encode(call, tools, root, job, ("h264", "High", "yuv420p"),
                       "25", (1280, 720), 300)
    require(output.stat().st_size <= 8_000_000, "retried encode exceeds its maximum size")


def long_variable_rate(call, tools, root):
    ffmpeg = tools["ffmpeg"]
    source = root / "séquence VFR 1080p.mp4"
    # Keep every frame in the second half and alternate drops in the first half.
    fixture(ffmpeg, source, "testsrc2=s=1920x1080:r=30:d=60",
            "-vf", r"select=gte(t\,30)+not(mod(n\,2))", "-fps_mode", "vfr")
    [original] = probe(source, tools)["streams"]
    require(int(original["nb_read_frames"]) == 1350, "variable-rate fixture has the wrong frame count")
    job = media_job(source, "mkv", "vfr-1080p-to-24fps",
                    dict(rate="bitrate", value=1800, height=720, frameRate="24", speed="fast"))
    encode(call, tools, root, job, ("h264", "High", "yuv420p"), "24", (1280, 720), 1440)


def exercise_video_stress(call, tools, root, records, extended=False):
    root.mkdir()
    source = root / "Séquence de référence.mp4"
    fixture(tools["ffmpeg"], source, "testsrc2=s=768x432:r=25:d=2")
    with source.open("rb") as stream:
        before = hashlib.file_digest(stream, "sha256").digest()
    cases = itertools.chain(boundary_cases(call, tools, root, source), [
        ("cancel-and-retry", lambda: cancel_and_retry(call, tools, root)),
    ])
    if extended:
        cases = itertools.chain(cases, matrix_cases(call, tools, root, source), [
            ("vfr-1080p-to-24fps", lambda: long_variable_rate(call, tools, root)),
        ])
    for name, check in cases:
        try:
            check()
        except ValueError as error:
            records.append(dict(name=name, status="fail", error=str(error)))
            print(f"FAIL {name}: {error}", flush=True)
        else:
            records.append(dict(name=name, status="pass"))
            print(f"PASS {name}", flush=True)
    with source.open("rb") as stream:
        require(hashlib.file_digest(stream, "sha256").digest() == before, "source was modified")
    require(all(r["status"] == "pass" for r in records), "advanced video stress checks failed")
