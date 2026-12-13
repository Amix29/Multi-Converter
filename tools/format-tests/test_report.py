"""Exercise the format report lifecycle without native engines."""

import json
import sys
import tempfile
import time
import unittest
from contextlib import nullcontext
from pathlib import Path
from unittest.mock import patch

import run


class FormatReportTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.path = Path(folder.name) / "résultats.json"
        self.path.write_text('{"passed": true}', encoding="utf-8")

    def read_report(self):
        return json.loads(self.path.read_bytes())

    def test_intermediate_snapshot_cannot_advertise_success(self):
        def stop_after_source(call, report, selected, root, profiles_only, video_stress, checkpoint):
            self.assertFalse(self.read_report()["passed"])
            self.assertEqual(self.read_report()["pairs"], [])
            for target in run.targets("png"):
                report["pairs"].append(dict(source="png", target=target, status="pass",
                                             expectedProfiles=run.STANDARD_PROFILES))
            checkpoint()
            snapshot = self.read_report()
            self.assertFalse(snapshot["passed"])
            self.assertEqual(len(snapshot["pairs"]), len(run.targets("png")))
            self.assertEqual(snapshot["expectedProfileConversions"], 3 * snapshot["expectedPairs"])
            raise RuntimeError("interrupted")

        args = ["run.py", "--source", "png", "--source", "wav", "--report", str(self.path)]
        with patch.object(sys, "argv", args), patch.object(run, "driver", return_value=nullcontext()), \
                patch.object(run, "exercise", side_effect=stop_after_source):
            with self.assertRaisesRegex(RuntimeError, "interrupted"):
                run.main()
        result = self.read_report()
        self.assertTrue(result["partial"])
        self.assertFalse(result["passed"])
        self.assertEqual(result["error"], "interrupted")

    def test_failed_write_preserves_previous_snapshot(self):
        report = dict(passed=False, expectedPairs=1, pairs=[])
        run.write_report(self.path, report, time.monotonic())
        before = self.read_report()
        report["passed"] = True
        with patch.object(Path, "replace", side_effect=OSError("failed publish")):
            with self.assertRaisesRegex(OSError, "failed publish"):
                run.write_report(self.path, report, time.monotonic())
        self.assertEqual(self.read_report(), before)
        self.assertEqual(list(self.path.parent.iterdir()), [self.path])
