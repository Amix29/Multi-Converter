"""Exercise the installed app and sample its process tree without timing fixture generation."""
import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import threading
import time

import psutil

HERE = Path(__file__).resolve().parent


def sample(pid, stop, samples):
    proc = psutil.Process(pid)
    previous = {}
    while not stop.is_set():
        try:
            children = [proc, *proc.children(recursive=True)]
        except psutil.NoSuchProcess:
            break
        current = {}
        rss = cpu = 0
        for child in children:
            try:
                with child.oneshot():
                    times = child.cpu_times()
                    rss += child.memory_info().rss
                    current[child.pid] = times.user + times.system
                    cpu += max(0, current[child.pid] - previous.get(child.pid, 0))
            except (psutil.NoSuchProcess, psutil.AccessDenied):
                continue
        previous = current
        samples.append((time.time_ns() // 1_000_000, rss, cpu))
        stop.wait(.15)


def run(executable, directory, cases):
    env = os.environ.copy()
    windows = sys.platform == "win32"
    samples = []
    stop = threading.Event()
    if windows:
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = env.get("MC_TEST_WEBVIEW_PORT", str(sock.getsockname()[1]))
        profile = tempfile.mkdtemp(prefix="mc-import-")
        env.update(WEBVIEW2_USER_DATA_FOLDER=profile, TEMP=profile, TMP=profile,
                   WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=f"--remote-debugging-port={port} --remote-debugging-address=127.0.0.1")
    else:
        env["PATH"] = "/usr/bin:/bin:/usr/sbin:/sbin"
        for key in list(env):
            if key.startswith(("MULTI_CONVERTER_", "TAURI_", "GH_TOKEN", "CARGO_", "RUST", "FFMPEG")):
                del env[key]
        for proxy in ("http_proxy", "https_proxy", "all_proxy"):
            env[proxy] = env[proxy.upper()] = "http://127.0.0.1:1"
        env["MC_PACKAGE_PROOF"] = json.dumps(dict(phase="imports", directory=str(directory), cases=cases))
    with tempfile.TemporaryFile() as logs:
        app = subprocess.Popen([executable], cwd=directory.parent, env=env, stdout=logs, stderr=subprocess.STDOUT)
        try:
            reader = threading.Thread(target=sample, args=(app.pid, stop, samples), daemon=True)
            reader.start()
            if windows:
                output = subprocess.check_output(["node", str(HERE / "windows.mjs"), str(directory), port],
                                                 timeout=650, text=True, encoding="utf-8")
            else:
                status = app.wait(timeout=650)
                logs.seek(0)
                output = logs.read().decode(errors="replace")
                if status:
                    raise RuntimeError(output[-1500:])
        finally:
            stop.set()
            reader.join(5)
            if app.poll() is None:
                app.kill()
            app.wait(timeout=30)
    reply = next(line for line in output.splitlines() if line.startswith("MC_PACKAGE_RESULT "))
    report = json.loads(reply.split(" ", 1)[1])
    if not report.get("passed"):
        raise ValueError(report.get("error"))
    rows = report["imports"]
    start = min(row["startedAt"] for row in rows)
    end = max(row["startedAt"] + row["readyMs"] for row in rows)
    measured = [(rss, cpu) for t, rss, cpu in samples if start <= t <= end]
    return dict(rows=rows, peakRssMiB=round(max(rss for rss, _ in measured) / 2**20, 1),
                cpuSeconds=round(sum(cpu for _, cpu in measured), 3), samples=len(measured))


if __name__ == "__main__":
    folder = Path(sys.argv[2]).resolve()
    inputs = json.loads((folder / "cases.json").read_text())
    result = run(Path(sys.argv[1]).resolve(), folder, inputs)
    Path(sys.argv[3]).write_text(json.dumps(result, indent=2))
