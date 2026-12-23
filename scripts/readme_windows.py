"""Stop the README command on Windows and verify the observed tree has exited."""
import subprocess

import psutil


def stop_tree(process, timeout=30):
    if process.poll() is not None:
        return
    try:
        root = psutil.Process(process.pid)
        children = root.children(recursive=True)
    except psutil.NoSuchProcess:
        process.wait(timeout=timeout)
        return

    # A child can exit while taskkill traverses the tree, yielding code 255
    # even after successful cleanup. Check process identities, not stderr text.
    result = None
    if process.poll() is None and root.is_running():
        result = subprocess.run(
            ["taskkill", "/T", "/F", "/PID", str(process.pid)],
            capture_output=True, timeout=timeout, check=False,
        )
    _, alive = psutil.wait_procs([root, *children], timeout=timeout)
    if alive:
        if result is not None:
            result.check_returncode()
        raise RuntimeError(f"README processes still running: {[p.pid for p in alive]}")
    process.wait(timeout=timeout)
    if result is not None and result.returncode:
        print(f"taskkill returned {result.returncode}, verified README tree exited")
