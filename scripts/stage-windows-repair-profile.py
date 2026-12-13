"""Pin the CI installer to the publicly repairable native OCR profile."""
import hashlib
import os
from pathlib import Path
import subprocess
import tempfile
import urllib.request
import zipfile

SHA256 = "e39d82837da010a79ff4dc55c337e3546b58047647faf77bd02ab1851b9fe72b"
URL = f"https://github.com/Amix29/Multi-Converter/releases/download/repair-windows-{SHA256[:24]}/windows-x64.zip"
PREFIX = "ocr/native-v1/"


def stage(destination):
    with urllib.request.urlopen(URL, timeout=120) as response:
        data = response.read(150 * 1024 * 1024)
    if hashlib.sha256(data).hexdigest() != SHA256:
        raise ValueError("Incorrect repair profile SHA-256")
    import io
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        for entry in archive.infolist():
            if not entry.filename.startswith(PREFIX):
                continue
            path = destination / entry.filename[len(PREFIX):]
            if not path.resolve().is_relative_to(destination.resolve()):
                raise ValueError(entry.filename)
            path.parent.mkdir(parents=True, exist_ok=True)
            with path.open("xb") as stream:
                stream.write(archive.read(entry))
    if not (destination / "runtime/windows-x64/ocr-worker.exe").is_file():
        raise ValueError("Missing native OCR worker")


def require_ci_workspace(env):
    # The Build job rebuilds the worker on pushes, pull requests and manual runs.
    # Only its disposable checkout may replace the source-built profile and locks.
    workspace = env.get("GITHUB_WORKSPACE")
    if (env.get("GITHUB_ACTIONS") != "true" or env.get("GITHUB_JOB") != "quality-gate"
            or not workspace or Path(workspace).resolve() != Path.cwd().resolve()):
        raise RuntimeError("Only for the Windows quality gate in its GitHub Actions workspace")


if __name__ == "__main__":
    require_ci_workspace(os.environ)
    root = Path("src-tauri/bundled-engine-profiles/windows-x64/native-system/ocr")
    scratch = Path(tempfile.mkdtemp(dir=root.parent, prefix=".ci-profile-"))
    stage(scratch / "published")
    # Keep the independent source build and its locks for inspection on this runner.
    root.rename(scratch / "from-source")
    (scratch / "published").rename(root)
    for name in ("windows-native-ocr-profile.json", "ocr-runtime-lock.json"):
        path = Path("src-tauri") / name
        path.rename(scratch / name)
        path.write_bytes(subprocess.check_output(["git", "show", f"HEAD:src-tauri/{name}"]))
