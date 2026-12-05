"""Native sizing/preview regression through the production Tauri commands."""
import base64
import hashlib
import io
import json
import os
import sys
import tempfile
import uuid
from pathlib import Path
from PIL import Image
from run import driver, ROOT


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def main():
    report = {"platform": sys.platform, "previews": [], "measurements": []}
    fixtures = ROOT / "tests/fixtures/formats"
    with tempfile.TemporaryDirectory(prefix="mc-inspection-test-") as folder, driver() as call:
        output = Path(folder)
        for ext in ["png", "jpg", "webp", "tif", "bmp", "gif", "ico", "svg"]:
            source = fixtures / f"sample.{ext}"
            before = digest(source)
            preview = call("preview", input=str(source))
            assert preview["image"].startswith("data:image/png;base64,")
            image = Image.open(io.BytesIO(base64.b64decode(preview["image"].split(",", 1)[1])))
            image.load()
            assert image.width <= 1200 and image.height <= 900
            assert image.size == (preview["width"], preview["height"])
            assert digest(source) == before
            report["previews"].append({"source": ext, "width": image.width, "height": image.height})
        for source_ext, target in [("png", "jpg"), ("md", "html"), ("wav", "m4a"), ("mp4", "webm")]:
            source = fixtures / f"sample.{source_ext}"
            before = digest(source)
            outputs = []
            for quality in ["compact", "balanced", "high"]:
                request = dict(id=f"size-{uuid.uuid4()}", inputPath=str(source), targetFormat=target, qualityProfile=quality, mediaMode="convert")
                estimate = call("estimate", request=request)
                result = call("convert", job={**request, "id": str(uuid.uuid4()), "outputDir": folder, "batchConcurrency": 2})
                assert estimate["inputBytes"] == source.stat().st_size
                assert estimate["outputBytes"] > 0
                if source_ext in ["png", "md"]:
                    assert not estimate["estimated"]
                    assert estimate["outputBytes"] == result["outputBytes"]
                else:
                    assert estimate["estimated"]
                    # A homogeneous short fixture is a useful sanity bound, not
                    # an accuracy guarantee for arbitrary long recordings.
                    ratio = estimate["outputBytes"] / result["outputBytes"]
                    assert 0.5 <= ratio <= 2.0, ratio
                assert digest(source) == before
                outputs.append(estimate["outputBytes"])
                report["measurements"].append({"source": source_ext, "target": target, "quality": quality, "calculated": estimate["outputBytes"], "actual": result["outputBytes"], "estimated": estimate["estimated"]})
            if source_ext == "png":
                assert outputs[0] < outputs[1] < outputs[2], outputs
        request = dict(id=f"size-{uuid.uuid4()}", inputPath=str(fixtures / "sample.png"), targetFormat="jpg", qualityProfile="high", mediaMode="convert")
        try:
            call("estimate", request=request, cancelAfterMs=1)
        except ValueError:
            pass
        else:
            raise AssertionError("Canceled calculation published a result")
        request["id"] = f"size-{uuid.uuid4()}"
        assert call("estimate", request=request)["outputBytes"] > 0
        report["cancellationAndRetry"] = True
        try:
            call("estimate", request={**request, "outputDir": str(output)})
        except ValueError:
            pass
        else:
            raise AssertionError("Caller-controlled output directory accepted")
        report["outputDirectoryInjectionRejected"] = True
    destination = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "output/inspection-native.json"
    destination.parent.mkdir(parents=True, exist_ok=True)
    destination.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(f"Native inspection passed: {len(report['previews'])} previews, {len(report['measurements'])} measured presets, cancellation/retry and source integrity.")


if __name__ == "__main__":
    main()
