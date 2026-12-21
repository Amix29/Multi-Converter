"""Run long-lived README commands on a CI host, then stop only their process tree."""
import os
import shutil
import signal
import subprocess
import sys
import threading
import time
import urllib.request

mode = sys.argv[1]
windows = os.name == "nt"
desktop = mode == "desktop"
command, address = {
    "desktop": (["start"], "http://localhost:1420"),
    "site": (["run", "site:dev"], "http://127.0.0.1:3000/Multi-Converter/"),
    "web": (["run", "dev"], "http://localhost:1420"),
}[mode]

# On Windows a WebView child may hold an inherited log handle even after
# taskkill returns. Keep a bounded diagnostic tail and no file to unlink.
launched = threading.Event()
tail = bytearray()


def capture(pipe):
    with pipe:
        while chunk := pipe.read1(8192):
            tail.extend(chunk)
            del tail[:-16384]
            if b"debug/multi-converter" in tail.replace(b"\\", b"/"):
                launched.set()


process = subprocess.Popen(
    [shutil.which("npm.cmd" if windows else "npm"), *command],
    start_new_session=not windows, stderr=subprocess.STDOUT, stdout=subprocess.PIPE,
)
reader = threading.Thread(target=capture, args=(process.stdout,), daemon=True)
reader.start()
try:
    deadline = time.monotonic() + (1500 if desktop else 180)
    while process.poll() is None and time.monotonic() < deadline:
        time.sleep(2)
        if desktop and not launched.is_set():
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
        print(tail[-3500:].decode(errors="replace"))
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
    reader.join(timeout=10)
