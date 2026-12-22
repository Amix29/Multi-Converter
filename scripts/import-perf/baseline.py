"""Find a comparable report from a successful push, never from a pull request."""
import json
import os
from pathlib import Path
import subprocess
import sys


def gh(*args):
    return json.loads(subprocess.check_output(["gh", *args]))


def select(runs, sha):
    return next((run for run in runs if run["headSha"] != sha), None)


if __name__ == "__main__":
    name = "import-performance-" + sys.argv[1]
    runs = gh("run", "list", "--workflow", "build.yml", "--branch", "codex/test",
              "--event", "push", "--status", "success", "--limit", "10",
              "--json", "databaseId,headSha")
    event = json.loads(Path(os.environ["GITHUB_EVENT_PATH"]).read_text(encoding="utf-8"))
    sha = event["pull_request"]["head"]["sha"] if "pull_request" in event else os.environ["GITHUB_SHA"]
    prior = select(runs, sha)
    if prior:
        run_id = str(prior["databaseId"])
        repository = os.environ["GITHUB_REPOSITORY"]
        artifacts = gh("api", f"repos/{repository}/actions/runs/{run_id}/artifacts?name={name}")
        if any(a["name"] == name and not a["expired"] for a in artifacts["artifacts"]):
            directory = Path(os.environ["RUNNER_TEMP"]) / "baseline"
            subprocess.run(["gh", "run", "download", run_id, "--name", name, "--dir", str(directory)], check=True)
            data = json.loads((directory / "import-performance.json").read_text())
            if data["commit"] != prior["headSha"] or data["failures"] or not data["summary"]:
                raise ValueError("Invalid baseline")
            print("Comparing against", prior["headSha"])
            sys.exit(0)
    print("No previous retained import report. Enforcing absolute budgets.")
