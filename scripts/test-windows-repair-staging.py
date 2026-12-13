"""Exercise the Windows gate plan without fetching or replacing any OCR files."""
import json
import os
from pathlib import Path
import runpy
import subprocess
import tempfile


ROOT = Path(__file__).resolve().parents[1]
require_ci_workspace = runpy.run_path(str(ROOT / "scripts/stage-windows-repair-profile.py"))["require_ci_workspace"]


def check(status, ref, expected, **overrides):
    env = dict(os.environ)
    env.update(GITHUB_ACTIONS="true", GITHUB_JOB="quality-gate", GITHUB_REF=ref, GITHUB_WORKSPACE=str(ROOT))
    env.update(overrides)
    try:
        require_ci_workspace(env)
    except RuntimeError:
        allowed = False
    else:
        allowed = True
    assert allowed == expected, f"Unexpected staging permission for {ref}"
    subprocess.run(["node", "scripts/test-windows-ci-gate.mjs", "--dry-run", "--status-file", str(status)],
                   cwd=ROOT, env=env, check=True, stdout=subprocess.DEVNULL)
    commands = [s["command"] for s in json.loads(status.read_text(encoding="utf-8"))["steps"]]
    stage = "python scripts/stage-windows-repair-profile.py"
    if expected:
        assert commands[-4:] == ["npm run build", stage, "npm run prepare:windows-native-ocr -- --check",
                                 "npm run tauri:build"], f"Missing or misplaced repair profile for {ref}"
    assert commands.count(stage) == int(expected), f"Incorrect staging count for {ref}"


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as tmp:
        status = Path(tmp) / "plan.json"
        for ref in ("refs/heads/codex/test", "refs/pull/9/merge", "refs/heads/main"):
            check(status, ref, True)
        check(status, "refs/heads/codex/test", False, GITHUB_ACTIONS="false")
        check(status, "refs/heads/main", False, GITHUB_JOB="release")
        try:
            require_ci_workspace({"GITHUB_ACTIONS": "true", "GITHUB_JOB": "quality-gate", "GITHUB_WORKSPACE": tmp})
        except RuntimeError:
            pass
        else:
            raise AssertionError("Staging allowed outside the runner checkout")
    print("Windows repair staging plans passed.")
