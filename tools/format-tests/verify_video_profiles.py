
"""Validate advanced settings through the native Tauri conversion command."""

import hashlib
import json
import sys
from pathlib import Path

from verify_outputs import probe, require, run


def expect_vp9_high_depth(tools, described):
    # Only the exact pinned Apple Silicon executable has the 8-bit limitation.
    # A regression in a new sidecar must not turn a positive test into a skip.
    expected = not (sys.platform == "darwin" and
                    hashlib.sha256(Path(tools["ffmpeg"]).read_bytes()).hexdigest() ==
                    "ef4fe121377039053b0d7bed4a9aa46e7912918f5ba6424a1dd155f4eed625b0")
    require(described["vp9HighDepth"] is expected, "unexpected VP9 profile 2 capability")
    return expected


def exercise_video_profiles(call, tools, root):
    root.mkdir()
    ffmpeg = tools["ffmpeg"]
    source = root / "source multilingue.mov"
    subtitles = root / "subtitles.srt"
    subtitles.write_text("1\n00:00:00,100 --> 00:00:01,000\nUne ligne\n", encoding="utf-8")
    chapters = root / "chapters.txt"
    chapters.write_text(";FFMETADATA1\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=0\nEND=2000\ntitle=Introduction\n", encoding="utf-8")
    run(ffmpeg, "-v", "error", "-f", "lavfi", "-i", "testsrc2=s=640x384:r=25:d=2",
        "-f", "lavfi", "-i", "sine=f=440:d=2", "-f", "lavfi", "-i", "sine=f=660:d=2",
        "-i", subtitles, "-i", chapters, "-map", "0:v", "-map", "1:a", "-map", "2:a", "-map", "3:s",
        "-map_chapters", "4",
        "-c:v", "libx264", "-threads", "2", "-c:a", "aac", "-c:s", "mov_text",
        "-metadata", "title=Native profiles", "-metadata:s:a:0", "language=fra",
        "-metadata:s:a:1", "language=eng", "-timecode", "01:00:00:00", source)
    source_hash = hashlib.sha256(source.read_bytes()).digest()
    described = call("describe", input=str(source))["videoInfo"]
    require(described["width"] == 640 and described["height"] == 384 and not described["hdr"],
            "wrong source video properties")
    vp9_high_depth = expect_vp9_high_depth(tools, described)
    audio = [stream for stream in described["tracks"] if stream["kind"] == "audio"]
    require([stream["language"] for stream in audio] == ["fra", "eng"], "wrong audio track languages")
    defaults = dict(codec="h264", profile="high", speed="fast", rate="quality", value=23, height=0,
                    frameRate="", color="source", audio="encode", audioKbps=128,
                    metadata=True, chapters=True, subtitles=True)
    records = []

    def request(name, target, settings, input_path=source):
        return dict(id=name, inputPath=str(input_path), targetFormat=target, qualityProfile="balanced",
                    videoSettings={**defaults, **settings})

    def encode(name, target, settings, input_path=source):
        payload = request(name, target, settings, input_path)
        call("estimate", request={**payload, "id": "size-check-" + name, "validateOnly": True})
        result = call("convert", job={**payload, "outputDir": str(root), "batchConcurrency": 2})
        output = Path(result["outputPath"])
        require(output.parent == root / name and result["outputBytes"] == output.stat().st_size,
                "invalid publication")
        data = probe(output, tools)
        video = next(stream for stream in data["streams"] if stream["codec_type"] == "video")
        source_frames = int(video["nb_read_frames"])
        count = round(2 * float(settings.get("frameRate", "25") or "25"))
        require(abs(source_frames - count) <= 1, (name, source_frames, count))
        records.append(dict(name=name, codec=video["codec_name"], profile=video.get("profile"),
                            pixels=video["pix_fmt"], bytes=output.stat().st_size))
        print(f"Advanced video: {name}", flush=True)
        return output, data, video

    _, data, video = encode("avc-baseline", "mp4", dict(profile="baseline", level="3.1", height=360,
                            frameRate="30", tracks=[audio[1]["index"], audio[0]["index"]], timecode=True))
    require(video["profile"] == "Constrained Baseline" and video["level"] == 31 and
            video["height"] == 360 and video["avg_frame_rate"] == "30/1", video)
    require([stream.get("tags", {}).get("language") for stream in data["streams"] if stream["codec_type"] == "audio"] ==
            ["eng", "fra"], "audio stream order not preserved")
    require(any(stream.get("codec_tag_string") == "tmcd" for stream in data["streams"]), "timecode missing")
    require(data["format"]["tags"].get("title") == "Native profiles", "metadata missing")
    chapter_data = json.loads(run(tools["ffprobe"], "-v", "error", "-show_chapters", "-of", "json", Path(data["format"]["filename"])))
    require(len(chapter_data.get("chapters", [])) == 1, "chapter missing")

    cases = [
        ("avc-main", "mp4", "h264", "main", "h264", "yuv420p"),
        ("avc-high10", "mkv", "h264", "high10", "h264", "yuv420p10le"),
        ("hevc-main", "mp4", "hevc", "main", "hevc", "yuv420p"),
        ("hevc-main10", "mp4", "hevc", "main10", "hevc", "yuv420p10le"),
        ("vp9-profile0", "webm", "vp9", "0", "vp9", "yuv420p"),
        ("vp9-profile2", "webm", "vp9", "2", "vp9", "yuv420p10le"),
        ("av1-main", "mp4", "av1", "main", "av1", "yuv420p"),
        ("av1-10bit", "webm", "av1", "main10", "av1", "yuv420p10le"),
        ("prores-422", "mov", "prores", "hq", "prores", "yuv422p10le"),
        ("prores-4444", "mov", "prores", "4444", "prores", "yuva444p12le"),
        ("dnxhr-sq", "mov", "dnxhr", "dnxhr_sq", "dnxhd", "yuv422p"),
        ("dnxhr-hqx", "mov", "dnxhr", "dnxhr_hqx", "dnxhd", "yuv422p10le"),
        ("ffv1", "mkv", "ffv1", "source", "ffv1", "yuv420p"),
    ]
    masters = {"prores", "dnxhr", "ffv1"}
    for name, target, codec, profile, expected_codec, pixels in cases:
        settings = dict(codec=codec, profile=profile, audio="copy" if target != "webm" else "encode",
                        rate="intrinsic" if codec in masters else "quality", language="fra")
        if name == "vp9-profile2" and not vp9_high_depth:
            from verify_video_stress import reject
            reject(call, root, request(name, target, settings), "indisponible")
            records.append(dict(name=name, status="rejected", reason="8-bit-only libvpx"))
            print("Verified rejection of unsupported VP9 profile 2", flush=True)
            continue
        output, data, video = encode(name, target, settings)
        require(video["codec_name"] == expected_codec and video["pix_fmt"] == pixels, video)
        require(len([s for s in data["streams"] if s["codec_type"] == "audio"]) == 1, "wrong audio count")
        require(len([s for s in data["streams"] if s["codec_type"] == "subtitle"]) == 1, "subtitle missing")
        if codec == "ffv1":
            def pixel_hash(path):
                return run(ffmpeg, "-v", "error", "-i", path, "-map", "0:V:0", "-c:v", "rawvideo",
                           "-threads:v", "1", "-f", "streamhash", "-")
            require(pixel_hash(source) == pixel_hash(output), "FFV1 changed decoded pixels")

    hdr = root / "hdr.mkv"
    run(ffmpeg, "-v", "error", "-f", "lavfi", "-i", "testsrc2=s=640x384:r=25:d=2",
        "-vf", "setparams=range=limited:color_primaries=bt2020:color_trc=smpte2084:colorspace=bt2020nc",
        "-c:v", "libx264", "-threads", "2", "-pix_fmt", "yuv420p10le", hdr)
    require(call("describe", input=str(hdr))["videoInfo"]["hdr"], "PQ HDR not detected")
    _, _, video = encode("hdr-to-sdr", "mp4", dict(color="toneMap", audio="none"), hdr)
    require(video.get("color_transfer") == "bt709" and video["pix_fmt"] == "yuv420p", video)
    _, _, video = encode("hdr-main10", "mp4", dict(codec="hevc", profile="main10", audio="none"), hdr)
    require(video.get("color_transfer") == "smpte2084" and video.get("color_primaries") == "bt2020", video)

    for target, codec, profile in [("mp4", "h264", "high"), ("webm", "vp9", "0")]:
        output, data, _ = encode("size-" + codec, target, dict(codec=codec, profile=profile, rate="size",
                                 value=1, audio="none", subtitles=False, metadata=False, chapters=False))
        require(output.stat().st_size <= 1_000_000, "strict size cap exceeded")
        require(not {"audio", "subtitle", "data"} & {s["codec_type"] for s in data["streams"]}, "unexpected stream")
        require("title" not in data["format"].get("tags", {}), "metadata was not stripped")

    size = call("estimate", request=request("size-video-sample", "mp4", dict(rate="bitrate", value=800)))
    require(size["estimated"] and size["outputBytes"] > 0, "missing advanced size estimate")

    for name, target, settings, expected in [
        ("wrong-container", "webm", {}, "incompatible"),
        ("wrong-profile", "mp4", {"profile": "made-up"}, "incompatible"),
        ("missing-track", "mp4", {"tracks": [999]}, "absente"),
        ("duplicate-track", "mp4", {"tracks": [audio[0]["index"]] * 2}, "répétée"),
        ("bad-rate", "mp4", {"rate": "bitrate", "value": 500000}, "incompatible"),
        ("audio-copy-webm", "webm", {"codec": "vp9", "profile": "0", "audio": "copy"}, "copiée"),
        ("size-copy-audio", "mp4", {"rate": "size", "value": 2, "audio": "copy"}, "débit audio"),
    ]:
        payload = request("size-" + name, target, settings)
        for op, args in [("estimate", {"request": {**payload, "validateOnly": True}}),
                         ("convert", {"job": {**payload, "outputDir": str(root)}})]:
            try:
                call(op, **args)
            except ValueError as error:
                require(expected in str(error), f"{name}: {error}")
            else:
                raise ValueError(f"{name} passed invalid settings through {op}")
        require(not list((root / payload["id"]).glob("*")), "invalid output was published")
        records.append(dict(name=name, status="rejected"))
    require(hashlib.sha256(source.read_bytes()).digest() == source_hash, "source modified")
    return records
