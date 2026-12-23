"""Regression cases for disappearing WebView children during Windows CI."""
import subprocess
import sys
import unittest
from unittest.mock import patch

import psutil

from readme_windows import stop_tree


def sleeper():
    return subprocess.Popen([sys.executable, "-c", "import time; time.sleep(60)"])


class Cleanup(unittest.TestCase):
    def setUp(self):
        self.process = sleeper()
        self.addCleanup(self.process.wait, timeout=10)
        self.addCleanup(self.process.kill)

    def test_running_tree(self):
        stop_tree(self.process)
        self.assertIsNotNone(self.process.poll())

    def test_surviving_child_is_detected(self):
        child = sleeper()
        self.addCleanup(child.wait, timeout=10)
        self.addCleanup(child.kill)

        def stop_parent_only(command, **kwargs):
            self.process.kill()
            self.process.wait(timeout=10)
            return subprocess.CompletedProcess(command, 0)

        with patch.object(psutil.Process, "children", return_value=[psutil.Process(child.pid)]), \
                patch("readme_windows.subprocess.run", side_effect=stop_parent_only):
            with self.assertRaisesRegex(RuntimeError, str(child.pid)):
                stop_tree(self.process, timeout=0.1)

    def test_already_exited(self):
        self.process.kill()
        self.process.wait(timeout=10)
        with patch("readme_windows.subprocess.run") as kill:
            stop_tree(self.process)
            kill.assert_not_called()

    def test_exit_during_taskkill(self):
        def race(command, **kwargs):
            self.process.kill()
            self.process.wait(timeout=10)
            return subprocess.CompletedProcess(command, 255)

        with patch("readme_windows.subprocess.run", side_effect=race):
            stop_tree(self.process)

    def test_live_process_fails_even_with_success_code(self):
        for code, error in [(0, RuntimeError), (255, subprocess.CalledProcessError)]:
            with self.subTest(code=code), patch("readme_windows.subprocess.run",
                    return_value=subprocess.CompletedProcess(["taskkill"], code)):
                with self.assertRaises(error):
                    stop_tree(self.process, timeout=0.1)


if __name__ == "__main__":
    unittest.main()
