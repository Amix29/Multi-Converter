"""Run long-lived README commands on a CI host, then stop only their process tree."""
import os
import shutil
import signal
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

mode = sys.argv[1]
windows = os.name == "nt"
desktop = mode == "desktop"
command, address = {
    "desktop": (["start"], "http://localhost:1420"),
    "site": (["run", "site:dev"], "http://127.0.0.1:3000/Multi-Converter/"),
    "web": (["run", "dev"], "http://localhost:1420"),
}[mode]

with tempfile.TemporaryDirectory() as temp:
    log = Path(temp, "startup.log")
    with log.open("wb") as stream:
        process = subprocess.Popen(
            [shutil.which("npm.cmd" if windows else "npm"), *command],
            start_new_session=not windows, stderr=subprocess.STDOUT, stdout=stream,
        )
        try:
            deadline = time.monotonic() + (1500 if desktop else 180)
            while process.poll() is None and time.monotonic() < deadline:
                time.sleep(2)
                if desktop:
                    output = log.read_text(errors="replace").replace(chr(92), "/")
                    if "debug/multi-converter" not in output:
                        continue
                try:
                    with urllib.request.urlopen(address, timeout=15) as result:
                        if result.status != 200 or b"<html" not in result.read().lower():
                            continue
                except OSError:
                    continue
                time.sleep(5)
                if process.poll() is None:
                    print("README startup passed", mode)
                    break
            else:
                print(log.read_text(errors="replace")[-3500:])
                raise RuntimeError("README startup failed: " + mode)
        finally:
            if windows:
                if process.poll() is None:
                    subprocess.run(["taskkill", "/T", "/F", "/PID", str(process.pid)], check=True)
            else:
                try:
                    os.killpg(process.pid, signal.SIGTERM)
                except ProcessLookupError:
                    pass
            process.wait(timeout=30)
