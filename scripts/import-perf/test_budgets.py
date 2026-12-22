"""Regression gate contract tests with synthetic timings."""
import copy
import unittest

from baseline import select
from benchmark import summarize


class Budgets(unittest.TestCase):
    def setUp(self):
        self.cases = [dict(name="large.txt", count=1, size=9999980, budgetMs=2000),
                      dict(name="batch-1000", count=1000, size=100000, budgetMs=30000)]
        rows = [dict(name=c["name"], count=c["count"], size=c["size"], feedbackMs=60,
                     readyMs=500, stallMs=20, **{"pass": p})
                for c in self.cases for p in (["first", "repeat"] if c["count"] == 1 else ["batch"])]
        self.trials = [dict(samples=3, rows=copy.deepcopy(rows), cpuSeconds=12, peakRssMiB=300)
                       for _ in range(3)]

    def test_outlier_and_boundaries(self):
        for trial, value in zip(self.trials, [4000, 2000, 1999]):
            trial["rows"][0]["readyMs"] = value
        summary, failures = summarize(self.cases, self.trials)
        self.assertEqual(summary["large.txt/first"]["readyMs"], 2000)
        self.assertFalse(failures)

    def test_absolute(self):
        for trial in self.trials:
            trial["rows"][1].update(readyMs=2001, feedbackMs=1001, stallMs=1001)
            trial["rows"][2]["readyMs"] = 30001
        self.assertEqual(len(summarize(self.cases, self.trials)[1]), 4)

    def test_relative(self):
        previous, _ = summarize(self.cases, self.trials)
        for trial in self.trials:
            trial["rows"][0]["readyMs"] = 801
            trial["rows"][2]["readyMs"] = 1001
            trial.update(cpuSeconds=25, peakRssMiB=601)
        self.assertEqual(len(summarize(self.cases, self.trials, previous)[1]), 3)

    def test_bad_evidence(self):
        for change in (lambda rows: rows.pop(), lambda rows: rows.append(rows[0]),
                       lambda rows: rows[0].update(count=0), lambda rows: rows[0].update(readyMs=float("nan")),
                       lambda rows: rows[0].update(feedbackMs=600)):
            trials = copy.deepcopy(self.trials)
            change(trials[1]["rows"])
            with self.assertRaises(ValueError):
                summarize(self.cases, trials)

    def test_skip_same_revision(self):
        runs = [dict(headSha="current"), dict(headSha="prior")]
        self.assertEqual(select(runs, "current"), runs[1])
        self.assertIsNone(select(runs[:1], "current"))


if __name__ == "__main__":
    unittest.main()
