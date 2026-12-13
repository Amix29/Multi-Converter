"""Check the size floor against a real two-minute clip through the native driver."""

import tempfile
from pathlib import Path

from verify_outputs import probe, require, run
from verify_video_stress import media_job, published, reject


def exercise_video_minimum(call, tools, root):
    root.mkdir()
    source = root / "long.mp4"
    run(tools["ffmpeg"], "-nostdin", "-v", "error", "-f", "lavfi", "-i", "testsrc2=s=160x96:r=12:d=120",
        "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000:duration=120",
        "-c:v", "libx264", "-threads:v", "2", "-preset", "ultrafast", "-crf", "0",
        "-c:a", "aac", "-b:a", "256k", source)
    info = call("describe", input=str(source))["videoInfo"]
    require(abs(info["durationSeconds"] - 120) < 0.1, "wrong duration for the UI")

    def ceiling(mb, audio="encode"):
        settings = dict(rate="size", value=mb, audio=audio, audioKbps=160)
        return {**media_job(source, "mp4", f"limit-{audio}-{mb}", settings), "operation": "compress"}

    for mb in (1, 4):
        reject(call, root, ceiling(mb), "Minimum : 5 Mo")
    reject(call, root, ceiling(1, "none"), "Minimum : 2 Mo")
    job = ceiling(5)
    estimate = call("estimate", request={**job, "id": "size-minimum"})
    require(0 < estimate["outputBytes"] <= 5_000_000, "missing or excessive estimate")
    path = published(call, root, job)
    require(path.stat().st_size <= 5_000_000 < source.stat().st_size, "ceiling not enforced")
    data = probe(path, tools)
    require({s["codec_type"] for s in data["streams"]} == {"video", "audio"}, "stream lost")
    require(abs(float(data["format"]["duration"]) - 120) < 0.1, "result truncated")
    return dict(minimumMB=5, estimateBytes=estimate["outputBytes"], actualBytes=path.stat().st_size)


if __name__ == "__main__":
    from run import driver

    with tempfile.TemporaryDirectory(prefix="mc-limit-") as tmp, driver() as native:
        print(exercise_video_minimum(native, native("tools"), Path(tmp).resolve() / "limits"))
