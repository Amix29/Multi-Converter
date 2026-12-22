"""Run three independent app starts and enforce the import budgets."""
import json
import math
import os
from pathlib import Path
import statistics
import sys

from measure import run

SCHEMA = 1


def summarize(cases, trials, prior=None):
    if len(trials) != 3:
        raise ValueError("Expected three complete runs")
    expected = {(c["name"], p): c for c in cases
                for p in (["first", "repeat"] if c["count"] == 1 else ["batch"])}
    grouped = {key: [] for key in expected}
    failures = []
    for trial in trials:
        seen = set()
        for row in trial["rows"]:
            key = row["name"], row["pass"]
            if key not in expected or key in seen:
                raise ValueError(f"Unexpected or duplicate measurement {key}")
            seen.add(key)
            if row["count"] != expected[key]["count"] or row["size"] != expected[key]["size"]:
                raise ValueError(f"Workload mismatch {key}")
            metrics = [row[k] for k in ("feedbackMs", "readyMs", "stallMs")]
            if not all(math.isfinite(x) and x >= 0 for x in metrics) or not 0 < row["readyMs"] >= row["feedbackMs"]:
                raise ValueError(f"Invalid timing {key}")
            grouped[key].append(row)
        if seen != set(expected) or not trial["samples"] or trial["peakRssMiB"] <= 0:
            raise ValueError("Incomplete import measurements")
    summary = {}
    for key, rows in grouped.items():
        name = "/".join(key)
        limit = expected[key]["budgetMs"]
        values = {k: statistics.median(r[k] for r in rows) for k in ("readyMs", "feedbackMs", "stallMs")}
        summary[name] = values
        for metric, ceiling in [("readyMs", limit), ("feedbackMs", 1000), ("stallMs", 1000)]:
            if values[metric] > ceiling:
                failures.append(f"{name} {metric} {values[metric]} > {ceiling}")
            before = (prior or {}).get(name, {}).get(metric)
            if before and values[metric] > max(before * 1.5, before + (1000 if key[1] == "batch" else 300)):
                failures.append(f"{name} {metric} regression {before} -> {values[metric]}")
    for metric, margin in [("peakRssMiB", 300), ("cpuSeconds", 10)]:
        value = statistics.median(t[metric] for t in trials)
        summary[metric] = value
        before = (prior or {}).get(metric)
        if before and value > max(2 * before, before + margin):
            failures.append(f"{metric} regression {before} -> {value}")
    return summary, failures


def benchmark(executable, directory, output, platform):
    cases = json.loads((directory / "cases.json").read_text())
    baseline = directory.parent / "baseline/import-performance.json"
    old = json.loads(baseline.read_text()) if baseline.exists() else None
    if old and (old["platform"] != platform or old["schema"] != SCHEMA):
        raise ValueError("Incorrect import baseline")
    report = dict(platform=platform, schema=SCHEMA, commit=os.getenv("GITHUB_SHA"),
                  previous=old["commit"] if old else None, cases=cases, trials=[])
    for i in range(3):
        print(f"Installed import pass {i + 1} on {platform}", flush=True)
        report["trials"].append(run(executable, directory, cases))
        output.write_text(json.dumps(report))
    summary, failures = summarize(cases, report["trials"], old["summary"] if old else None)
    report.update(summary=summary, failures=failures)
    output.write_text(json.dumps(report))
    print(len(cases), "workloads,", len(report["trials"][0]["rows"]), "measurements per run")
    print("Baseline", report["previous"], "RSS MiB", summary["peakRssMiB"], "CPU seconds", summary["cpuSeconds"])
    for key in ("large.txt/first", "large.mp4/first", "batch-100/batch", "batch-1000/batch"):
        print(key, summary[key])
    if failures:
        raise RuntimeError("\n".join(failures))


if __name__ == "__main__":
    root = Path(os.environ["RUNNER_TEMP"])
    benchmark(Path(sys.argv[1]), root / "import-inputs", root / "import-performance.json", sys.argv[2])
