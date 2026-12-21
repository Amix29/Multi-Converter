"""Exercise advertised format pairs through the desktop conversion command."""

import argparse
import hashlib
import json
import os
import platform
import shutil
import subprocess
import sys
import tempfile
import time
from contextlib import contextmanager
from csv import Error as CsvError
from functools import partial
from pathlib import Path
from xml.etree.ElementTree import ParseError
from zipfile import BadZipFile

from check_catalog import catalog_routes
from expectations import ALL, COMPRESSIBLE, DOCUMENTS, EXTENSION, FIXTURES, targets
from verify_outputs import jpeg_luma_quantization, require, run, verify
from verify_video_minimum import exercise_video_minimum
from verify_video_profiles import exercise_video_profiles
from verify_video_stress import exercise_video_stress

ROOT = Path(__file__).resolve().parents[2]
STANDARD_PROFILES = ("compact", "balanced", "high")


@contextmanager
def driver():
    command = [
        "node",
        "scripts/cargo-test-temp.mjs",
        "test",
        "--locked",
        "--manifest-path",
        "src-tauri/Cargo.toml",
        "--features",
        "native-format-tests",
        "--test",
        "format_matrix_driver",
    ]
    if executable := os.environ.get("MULTI_CONVERTER_FORMAT_TEST_DRIVER"):
        command = [str(Path(executable).resolve(strict=True))]
    # On a headless Linux runner GTK still needs a display to initialize Tauri.
    if sys.platform.startswith("linux") and not os.environ.get("DISPLAY"):
        command = ["xvfb-run", "-a", *command]
    child = subprocess.Popen(
        command,
        cwd=ROOT,
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        encoding="utf-8",
        env={**os.environ, "CARGO_TERM_COLOR": "never"},
    )

    def call(op, **fields):
        child.stdin.write(json.dumps({"op": op, **fields}) + "\n")
        child.stdin.flush()
        for line in child.stdout:
            if line.startswith("MC_FORMAT_REPLY "):
                reply = json.loads(line.removeprefix("MC_FORMAT_REPLY "))
                break
            print(line, end="", file=sys.stderr)
        else:
            raise RuntimeError(f"native driver stopped (status {child.poll()})")
        if "error" in reply:
            raise ValueError(reply["error"])
        return reply["ok"]

    try:
        yield call
    finally:
        try:
            child.stdin.close()
        except OSError:
            if child.poll() is None:
                raise
        try:
            status = child.wait(timeout=30)
        finally:
            child.stdout.close()
        require(status == 0, f"driver exit {status}")


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def check_set(actual, expected, context):
    actual = list(actual)
    missing = expected - set(actual)
    extra = set(actual) - expected
    require(
        not missing and not extra and len(actual) == len(expected),
        f"{context}: missing={sorted(missing)}, extra={sorted(extra)}, entries={len(actual)}",
    )


def rejected(label, check, report, reason):
    try:
        check()
    except ValueError as error:
        require(reason in str(error), f"{label}: unexpected failure: {error}")
        report["negativeControls"].append(label)
    else:
        raise ValueError(f"negative control escaped detection: {label}")


def controls(tools, folder, report):
    rejected(
        "missing advertised pair",
        lambda: check_set(["png"], {"png", "jpg"}, "mutant"),
        report,
        "missing=['jpg']",
    )
    impostor = folder / "impostor.webp"
    shutil.copyfile(FIXTURES / "sample.png", impostor)
    rejected(
        "PNG renamed to WebP", lambda: verify(impostor, "png", "webp", tools), report, "wrong image format"
    )
    empty = folder / "data.json"
    empty.write_text('{"value":"unrelated"}', encoding="utf-8")
    rejected(
        "valid JSON missing the source text",
        lambda: verify(empty, "txt", "json", tools),
        report,
        "lost 'Café'",
    )
    silent = folder / "silent.wav"
    run(tools["ffmpeg"], "-v", "error", "-f", "lavfi", "-i", "anullsrc=r=8000:cl=mono", "-t", "0.8", silent)
    rejected(
        "valid WAV with a silent track",
        lambda: verify(silent, "mp3", "wav", tools),
        report,
        "lost audio signal",
    )
    frozen = folder / "frozen.mp4"
    run(
        tools["ffmpeg"],
        "-v",
        "error",
        "-f",
        "lavfi",
        "-i",
        "color=black:s=64x64:r=25",
        "-t",
        "0.8",
        "-c:v",
        "libx264",
        frozen,
    )
    rejected(
        "playable video frozen on one frame",
        lambda: verify(frozen, "animated-gif", "mp4", tools),
        report,
        "lost video motion",
    )
    replaced = folder / "wrong-colors.mp4"
    run(
        tools["ffmpeg"],
        "-v",
        "error",
        "-i",
        FIXTURES / "sample.mkv",
        "-vf",
        "negate",
        "-c:v",
        "libx264",
        "-c:a",
        "copy",
        replaced,
    )
    rejected(
        "moving video with wrong pixels and intact audio",
        lambda: verify(replaced, "mkv", "mp4", tools),
        report,
        "wrong video content",
    )


def reject_invalid_jobs(call, root, report):
    for name, source, target, reason in [
        ("still GIF as video", "sample.gif", "mp4", "GIF est statique"),
        ("animated GIF as image", "animated.gif", "png", "GIF est animé"),
        ("legacy DOC output", "sample.txt", "doc", "DOC historique"),
    ]:
        path = root / source
        shutil.copyfile(FIXTURES / source, path)
        before = digest(path)
        job = {"id": "invalid", "inputPath": str(path), "outputDir": str(root), "targetFormat": target}
        rejected(name, partial(call, "convert", job=job), report, reason)
        require(digest(path) == before and not list((root / "invalid").glob("*")), "failed job damaged files")


def exercise_video(call, report, tools, root, extended):
    report["videoMinimum"] = exercise_video_minimum(call, tools, root / "video-minimum")
    report["videoProfiles"] = exercise_video_profiles(call, tools, root / "video-profiles")
    report["videoStress"] = []
    exercise_video_stress(call, tools, root / "video-stress", report["videoStress"], extended)


def exercise(call, report, selected, root, profiles_only, video_stress, checkpoint):
    hashes = json.loads((FIXTURES / "sha256.json").read_bytes())
    catalog = call("catalog")
    check_set((fmt["id"] for fmt in catalog), ALL, "registered source formats")
    tools = call("tools")
    report["tools"] = {name: Path(path).name for name, path in tools.items()}
    if profiles_only:
        exercise_video(call, report, tools, root, video_stress)
        return
    controls(tools, root, report)
    reject_invalid_jobs(call, root, report)
    advertised = catalog_routes(report["host"])
    for source in selected:
        fmt = {"animated-gif": "gif", "mixed-pdf": "pdf"}.get(source, source)
        ext = EXTENSION.get(fmt, fmt)
        filename = {"animated-gif": "animated.gif", "mixed-pdf": "mixed.pdf"}.get(source, "sample." + ext)
        expected = targets(source)
        source_path = root / ("entrée " + filename)
        shutil.copyfile(FIXTURES / filename, source_path)
        require(digest(source_path) == hashes[filename], f"fixture checksum: {filename}")
        if fmt == "pdf":
            inspection = root / "fixture-inspection.json"
            run(tools["pdfium"], "--inspect-text", source_path, inspection)
            pages = json.loads(inspection.read_bytes())["pages"]
            require([p["usable"] for p in pages] == [True, source == "pdf"], f"unexpected text layers: {source}")
        desc = call("describe", input=str(source_path))
        require(desc["sourceFormat"] == fmt, f"wrong imported format: {source}")
        check_set((t["format"] for t in desc["targets"]), expected, source)
        routes = advertised[source]
        check_set((t["format"] for t in desc["targets"]), set(routes), f"catalog {source}")
        for item in desc["targets"]:
            route = routes[item["format"]]
            require(item["engine"] in route["engines"], f"unexpected engine for {source}: {item}")
            require(item["extension"] == route["extension"], f"unexpected output extension for {source}: {item}")
        lossless_targets = set(desc["losslessMediaTargets"])
        require(lossless_targets <= expected, f"{source}: lossless profile for an absent route")
        for t in desc["targets"]:
            target = t["format"]
            operation = "compress" if fmt == target and fmt in COMPRESSIBLE else "convert"
            profiles = STANDARD_PROFILES + (("lossless",) if target in lossless_targets or
                operation == "compress" and target in {"png", "webp", "tiff"} else ())
            pair = source + "-" + target
            row = {"source": source, "target": target, "offeredEngine": t["engine"],
                   "operation": operation, "expectedProfiles": profiles}
            report["pairs"].append(row)
            row["profiles"] = {}
            for quality in profiles:
                attempt = {}
                row["profiles"][quality] = attempt
                job_id = f"{pair}-{quality}"
                try:
                    require(t["engineAvailable"], f"unavailable engine {t['engine']}")
                    job = {
                        "id": job_id, "inputPath": str(source_path), "outputDir": str(root),
                        "targetFormat": target, "qualityProfile": quality, "operation": operation,
                    }
                    result = call("convert", job=job)
                    output = Path(result["outputPath"]).resolve()
                    require(output.parent == root / job_id and output.suffix == "." + t["extension"],
                            "wrong output destination")
                    require(result["inputBytes"] == source_path.stat().st_size
                            and result["outputBytes"] == output.stat().st_size > 0, "invalid byte counts")
                    require(result["qualityProfile"] == quality, "wrong reported quality")
                    warnings = [w["code"] for w in result["warnings"]]
                    unchanged = "compression-no-gain" in warnings
                    if operation == "compress":
                        require(result["outputBytes"] <= result["inputBytes"], "compression increased size")
                        if unchanged:
                            require(digest(output) == hashes[filename], "no-gain output changed bytes")
                    if quality == "lossless" and target in lossless_targets:
                        if not unchanged:
                            call("verifyLossless", input=str(source_path), output=str(output), target=target)
                    elif not unchanged:
                        verify(output, source, target, tools, quality)
                    if target == "jpg" and fmt != "pdf" and operation == "convert":
                        attempt["lumaQuantization"] = jpeg_luma_quantization(output)
                    attempt.update(engine=result["engine"], bytes=result["outputBytes"],
                                   warnings=warnings, status="pass")
                    if quality == "balanced":
                        row.update(engine=attempt["engine"], warnings=attempt["warnings"])
                except (ValueError, BadZipFile, ParseError, CsvError, subprocess.TimeoutExpired) as error:
                    attempt.update(status="fail", error=str(error))
                    print(f"FAIL {job_id}: {error}", flush=True)
                if digest(source_path) != hashes[filename]:
                    row.update(status="fail", error="source was modified")
                    raise ValueError(f"{job_id} modified its input")
            row["status"] = "pass" if all(r["status"] == "pass" for r in row["profiles"].values()) else "fail"
            if row["status"] == "pass" and target == "jpg" and fmt != "pdf" and operation == "convert":
                compact, balanced, high = [row["profiles"][q]["lumaQuantization"] for q in STANDARD_PROFILES]
                if not compact > balanced > high:
                    row.update(status="fail", error="JPEG quantization does not follow the chosen quality")
                    print(f"FAIL {pair}: {row['error']}", flush=True)
        passed = sum(r["status"] == "pass" for r in report["pairs"] if r["source"] == source)
        checkpoint()
        print(f"{source}: {passed}/{len(expected)}", flush=True)
    if "mov" in selected or video_stress:
        exercise_video(call, report, tools, root, video_stress)


def write_report(output, report, started):
    # Keep the last complete snapshot readable even if the host stops mid-write.
    remaining = report["expectedPairs"] - len(report["pairs"])
    profiles = sum(len(row["expectedProfiles"]) for row in report["pairs"])
    snapshot = {
        **report,
        "expectedProfileConversions": profiles + len(STANDARD_PROFILES) * remaining,
        "seconds": round(time.monotonic() - started, 2),
    }
    with tempfile.TemporaryDirectory(dir=output.parent, prefix=".mc-report-") as folder:
        staging = Path(folder) / "report.json"
        staging.write_text(json.dumps(snapshot, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        staging.replace(output)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sources = ALL | {"animated-gif", "mixed-pdf"}
    parser.add_argument("--source", action="append", choices=sorted(sources))
    parser.add_argument("--report", type=Path)
    parser.add_argument("--video-profiles-only", action="store_true")
    parser.add_argument("--video-stress", action="store_true",
                        help="cross advanced codec/profile/container combinations with quality and bitrate modes")
    args = parser.parse_args()
    selected = [] if args.video_profiles_only else sorted(set(args.source or sources), key=lambda s: (s not in DOCUMENTS, s))
    expected = sum(len(targets(source)) for source in selected)
    host = {"win32": "windows-x64", "darwin": "macos-aarch64", "linux": "linux-x64"}[sys.platform]
    architecture = platform.machine().lower()
    require(
        architecture in (("arm64", "aarch64") if sys.platform == "darwin" else ("amd64", "x86_64")),
        "unexpected host architecture",
    )
    output = args.report or ROOT / "test-results/native-formats" / (
        host + ("-video-profiles" if args.video_profiles_only else "-partial" if args.source else "") + ".json"
    )
    output.parent.mkdir(parents=True, exist_ok=True)
    report = {
        "host": host,
        "partial": bool(args.source or args.video_profiles_only),
        "expectedPairs": expected,
        "negativeControls": [],
        "pairs": [],
        "passed": False,
    }
    started = time.monotonic()
    checkpoint = partial(write_report, output, report, started)
    checkpoint()  # Invalidate any previous success before starting the driver.
    try:
        with tempfile.TemporaryDirectory(prefix="mc-native-formats-") as tmp, driver() as call:
            exercise(call, report, selected, Path(tmp).resolve(), args.video_profiles_only, args.video_stress, checkpoint)
        check_set(
            (r["source"] + "-" + r["target"] for r in report["pairs"]),
            {s + "-" + t for s in selected for t in targets(s)},
            "executed pairs",
        )
        for row in report["pairs"]:
            check_set(row["profiles"], set(row["expectedProfiles"]), "executed quality profiles")
        failures = [r for r in report["pairs"] if r["status"] != "pass"]
        require(not failures, f"{len(failures)} failed pairs, see {output}")
        report["passed"] = True
    except Exception as error:
        report["error"] = str(error)
        raise
    finally:
        checkpoint()
    if args.video_profiles_only:
        count = len(report["videoProfiles"]) + len(report["videoStress"])
        print(f"PASS {count} advanced video checks on {host}. Report: {output}")
    else:
        print(f"PASS {expected}/{expected} format pairs on {host}. Report: {output}")


if __name__ == "__main__":
    main()
