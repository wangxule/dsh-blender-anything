"""Tests for scripts/ba_grader.py (optional relative-only grader).

Run from the repository root:
    python -m unittest discover -s tests/python -p 'test_grader.py' -v
"""

from __future__ import annotations

import json
import math
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from typing import Sequence

from PIL import Image, ImageDraw

REPO_ROOT = Path(__file__).resolve().parents[2]
SCRIPT = REPO_ROOT / "scripts" / "ba_grader.py"


def _shape(path: Path, size: tuple[int, int], box: tuple[int, int, int, int], color: tuple[int, int, int] = (30, 30, 30)) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    image = Image.new("RGB", size, (240, 240, 240))
    ImageDraw.Draw(image).rectangle(box, fill=color)
    image.save(path)
    return path


class GraderCliTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls._tmp = tempfile.TemporaryDirectory(prefix="ba_grader_unittest_")
        cls.addClassCleanup(cls._tmp.cleanup)
        cls.root = Path(cls._tmp.name)
        fixtures = cls.root / "fixtures"
        fixtures.mkdir(parents=True, exist_ok=True)
        cls.reference = _shape(fixtures / "reference.png", (120, 100), (20, 20, 99, 79))
        cls.same = _shape(fixtures / "same.png", (120, 100), (20, 20, 99, 79))
        cls.near = _shape(fixtures / "near.png", (120, 100), (22, 22, 99, 79))
        cls.bad = _shape(fixtures / "bad.png", (120, 100), (50, 40, 70, 60))

    def _run(self, *args: object):
        return subprocess.run(
            [sys.executable, str(SCRIPT), *[str(arg) for arg in args]],
            cwd=str(REPO_ROOT),
            capture_output=True,
            timeout=300,
        )

    def _json_stdout(self, proc) -> dict:
        text = proc.stdout.decode("utf-8")
        self.assertEqual(len(text.strip().splitlines()), 1, "stdout must contain exactly one JSON document")
        payload = json.loads(text)
        self.assertIsInstance(payload, dict)
        return payload

    def _assert_cli_error(self, args: Sequence[object], *needles: str) -> dict:
        proc = self._run(*args)
        stdout = proc.stdout.decode("utf-8", "replace")
        stderr = proc.stderr.decode("utf-8", "replace")
        self.assertEqual(proc.returncode, 2, f"expected exit 2; stdout={stdout!r}; stderr={stderr!r}")
        self.assertNotIn("Traceback", stdout)
        self.assertNotIn("Traceback", stderr)
        self.assertEqual(len(stdout.strip().splitlines()), 1, f"expected one JSON error line, got {stdout!r}")
        payload = json.loads(stdout)
        self.assertIs(payload.get("ok"), False)
        self.assertIsInstance(payload.get("error"), str)
        for needle in needles:
            self.assertIn(needle, payload["error"])
        return payload

    def _pair(self, render: Path, label: str) -> dict:
        return {"reference": str(self.reference), "render": str(render), "label": label}

    # -- SSIM --------------------------------------------------------------

    def test_ssim_is_deterministic_symmetric_and_relative_only(self) -> None:
        out = self.root / "ssim" / "report.json"
        pairs = [
            self._pair(self.same, "identical"),
            self._pair(self.bad, "different"),
            {"reference": str(self.bad), "render": str(self.reference), "label": "reversed"},
        ]
        proc = self._run("--pairs-json", json.dumps(pairs), "--report", out, "--metrics", "ssim")
        self.assertEqual(proc.returncode, 0, proc.stderr.decode("utf-8", "replace"))
        report = self._json_stdout(proc)
        self.assertEqual(json.loads(out.read_text(encoding="utf-8")), report)
        self.assertIs(report["ok"], True)
        self.assertEqual(report["mode"], "grade")
        self.assertEqual(report["metricsRequested"], ["ssim"])
        self.assertEqual(report["metricsComputed"], ["ssim"])
        self.assertEqual(report["skipped"], [])
        self.assertEqual(report["comparisons"], [])
        self.assertIsNone(report["runId"])
        self.assertIsNone(report["historyPath"])
        self.assertIn("relative-only", report["note"].lower())
        self.assertIn("threshold", report["note"].lower())
        for forbidden in ("pass", "score", "threshold", "grade"):
            self.assertNotIn(forbidden, report, f"grader report must not expose a {forbidden!r} gate")

        values = [pair["metrics"]["ssim"]["value"] for pair in report["pairs"]]
        self.assertEqual(values[0], 1.0)
        self.assertGreater(values[1], -1.0)
        self.assertLess(values[1], 1.0)
        self.assertEqual(values[2], values[1], "SSIM must be symmetric")
        self.assertLess(values[1], values[0])
        self.assertAlmostEqual(values[1], 0.648959, places=4)
        for pair in report["pairs"]:
            self.assertTrue(math.isfinite(pair["metrics"]["ssim"]["value"]))
            self.assertIs(pair["metrics"]["ssim"]["relativeOnly"], True)
            self.assertEqual(pair["metrics"]["ssim"]["direction"], "higher-is-more-similar")
            self.assertEqual(pair["metrics"]["ssim"]["method"], "ssim-grayscale-256x256")
            self.assertIn("relative-only", pair["metrics"]["ssim"]["note"].lower())
        self.assertEqual(report["pairs"][0]["key"], "identical")
        self.assertEqual(report["pairs"][0]["index"], 1)

        # A second run over the same inputs produces exactly the same metric values.
        proc2 = self._run("--pairs-json", json.dumps(pairs), "--report", out, "--metrics", "ssim")
        self.assertEqual(proc2.returncode, 0, proc2.stderr.decode("utf-8", "replace"))
        report2 = self._json_stdout(proc2)
        self.assertEqual([pair["metrics"]["ssim"]["value"] for pair in report2["pairs"]], values)

    def test_project_dir_resolves_relative_paths(self) -> None:
        out = self.root / "relative" / "report.json"
        pairs = [{"reference": "fixtures/reference.png", "render": "fixtures/bad.png", "label": "relative"}]
        proc = self._run(
            "--pairs-json", json.dumps(pairs), "--report", out,
            "--project-dir", self.root, "--metrics", "ssim",
        )
        self.assertEqual(proc.returncode, 0, proc.stderr.decode("utf-8", "replace"))
        report = self._json_stdout(proc)
        self.assertEqual(os.path.normcase(report["pairs"][0]["reference"]), os.path.normcase(str(self.reference)))
        self.assertEqual(os.path.normcase(report["pairs"][0]["render"]), os.path.normcase(str(self.bad)))
        self.assertAlmostEqual(report["pairs"][0]["metrics"]["ssim"]["value"], 0.648959, places=4)

    # -- optional dependencies --------------------------------------------

    def test_probe_and_optional_dependency_soft_skip(self) -> None:
        probe_proc = self._run("--probe")
        self.assertEqual(probe_proc.returncode, 0, probe_proc.stderr.decode("utf-8", "replace"))
        probe = self._json_stdout(probe_proc)
        self.assertIs(probe["ok"], True)
        self.assertEqual(probe["mode"], "probe")
        self.assertIs(probe["metrics"]["ssim"]["available"], True)
        for metric in ("lpips", "clip"):
            self.assertIn(metric, probe["metrics"])
            self.assertIsInstance(probe["metrics"][metric]["available"], bool)
        dependency_names = [item["name"] for item in probe["optionalDependencies"]]
        self.assertEqual(dependency_names, ["torch", "lpips", "transformers"])

        out = self.root / "optional" / "report.json"
        pairs = [self._pair(self.bad, "optional")]
        # Forced soft-skip works even on machines where torch et al. are installed.
        proc = self._run(
            "--pairs-json", json.dumps(pairs), "--report", out,
            "--metrics", "ssim,lpips,clip", "--disable-optional",
        )
        self.assertEqual(proc.returncode, 0, proc.stderr.decode("utf-8", "replace"))
        report = self._json_stdout(proc)
        self.assertIs(report["ok"], True)
        self.assertEqual(report["metricsComputed"], ["ssim"])
        self.assertEqual([item["metric"] for item in report["skipped"]], ["lpips", "clip"])
        for item in report["skipped"]:
            self.assertIn("--disable-optional", item["reason"])
        self.assertIn("ssim", report["pairs"][0]["metrics"])
        self.assertNotIn("lpips", report["pairs"][0]["metrics"])
        self.assertEqual(len(report["warnings"]), 2)

        missing = [name for name in ("lpips", "clip") if not probe["metrics"][name]["available"]]
        if missing:
            proc2 = self._run(
                "--pairs-json", json.dumps(pairs), "--report", out,
                "--metrics", "ssim,lpips,clip",
            )
            self.assertEqual(proc2.returncode, 0, proc2.stderr.decode("utf-8", "replace"))
            report2 = self._json_stdout(proc2)
            self.assertIs(report2["ok"], True)
            self.assertEqual(report2["metricsComputed"], ["ssim"])
            self.assertEqual([item["metric"] for item in report2["skipped"]], missing)
            for item in report2["skipped"]:
                self.assertIn("optional dependency not installed", item["reason"])
                self.assertGreater(len(item["reason"]), 20)
            self.assertIs(report2["capabilities"]["ssim"]["available"], True)

    # -- history ----------------------------------------------------------

    def test_history_compares_same_pair_across_iterations_only(self) -> None:
        history = self.root / "history" / "grader-history.json"
        r1 = self.root / "history" / "r1.json"
        r2 = self.root / "history" / "r2.json"
        r3 = self.root / "history" / "r3.json"

        proc1 = self._run(
            "--pairs-json", json.dumps([self._pair(self.bad, "front")]),
            "--report", r1, "--history", history, "--iteration", "1", "--metrics", "ssim",
        )
        self.assertEqual(proc1.returncode, 0, proc1.stderr.decode("utf-8", "replace"))
        rep1 = self._json_stdout(proc1)
        self.assertEqual(rep1["runId"], "run-0001")
        self.assertEqual(rep1["iteration"], 1)
        self.assertEqual(rep1["comparisons"], [])
        self.assertEqual(os.path.normcase(rep1["historyPath"]), os.path.normcase(str(history)))
        first_value = rep1["pairs"][0]["metrics"]["ssim"]["value"]

        stored = json.loads(history.read_text(encoding="utf-8"))
        self.assertEqual(stored["schemaVersion"], 1)
        self.assertEqual(len(stored["runs"]), 1)
        self.assertEqual(stored["runs"][0]["runId"], "run-0001")
        self.assertEqual(stored["runs"][0]["pairs"][0]["key"], "front")

        pairs2 = [self._pair(self.near, "front"), self._pair(self.bad, "detail")]
        proc2 = self._run(
            "--pairs-json", json.dumps(pairs2), "--report", r2,
            "--history", history, "--iteration", "2", "--metrics", "ssim",
        )
        self.assertEqual(proc2.returncode, 0, proc2.stderr.decode("utf-8", "replace"))
        rep2 = self._json_stdout(proc2)
        self.assertEqual(rep2["runId"], "run-0002")
        self.assertEqual(len(rep2["comparisons"]), 1)
        comparison = rep2["comparisons"][0]
        self.assertEqual(comparison["key"], "front")
        self.assertEqual(comparison["metric"], "ssim")
        self.assertEqual(comparison["previousRunId"], "run-0001")
        self.assertEqual(comparison["previousIteration"], 1)
        self.assertEqual(comparison["currentRunId"], "run-0002")
        self.assertEqual(comparison["currentIteration"], 2)
        self.assertEqual(comparison["previousValue"], first_value)
        second_value = rep2["pairs"][0]["metrics"]["ssim"]["value"]
        self.assertEqual(comparison["currentValue"], second_value)
        self.assertAlmostEqual(comparison["delta"], round(second_value - first_value, 6), places=6)
        self.assertEqual(comparison["direction"], "higher-is-more-similar")
        self.assertIn("same-pair", comparison["note"].lower())
        self.assertGreater(second_value, first_value, "near render should be more similar than the bad render")
        self.assertNotIn("detail", [item["key"] for item in rep2["comparisons"]], "new pairs must not be compared")

        # Re-grading the same iteration still compares only with earlier iterations.
        proc3 = self._run(
            "--pairs-json", json.dumps(pairs2), "--report", r3,
            "--history", history, "--iteration", "2", "--metrics", "ssim",
        )
        self.assertEqual(proc3.returncode, 0, proc3.stderr.decode("utf-8", "replace"))
        rep3 = self._json_stdout(proc3)
        self.assertEqual(rep3["runId"], "run-0003")
        self.assertEqual(len(rep3["comparisons"]), 1)
        self.assertEqual(rep3["comparisons"][0]["previousIteration"], 1)
        self.assertEqual(rep3["comparisons"][0]["previousRunId"], "run-0001")

        stored3 = json.loads(history.read_text(encoding="utf-8"))
        self.assertEqual(len(stored3["runs"]), 3)
        self.assertEqual([run["runId"] for run in stored3["runs"]], ["run-0001", "run-0002", "run-0003"])
        self.assertEqual(len(stored3["runs"][1]["pairs"]), 2)

    def test_history_without_iteration_records_run_but_skips_comparisons(self) -> None:
        history = self.root / "history-no-iter" / "history.json"
        out = self.root / "history-no-iter" / "report.json"
        proc = self._run(
            "--pairs-json", json.dumps([self._pair(self.bad, "front")]),
            "--report", out, "--history", history, "--metrics", "ssim",
        )
        self.assertEqual(proc.returncode, 0, proc.stderr.decode("utf-8", "replace"))
        report = self._json_stdout(proc)
        self.assertEqual(report["runId"], "run-0001")
        self.assertIsNone(report["iteration"])
        self.assertEqual(report["comparisons"], [])
        self.assertIn("without across-iteration comparisons", report["comparisonNote"])
        stored = json.loads(history.read_text(encoding="utf-8"))
        self.assertIsNone(stored["runs"][0]["iteration"])
        self.assertEqual(len(stored["runs"]), 1)

    # -- validation -------------------------------------------------------

    def test_validation_errors_are_clear(self) -> None:
        out = self.root / "errors" / "report.json"
        pairs = json.dumps([self._pair(self.bad, "front")])
        self._assert_cli_error(["--report", out], "--pairs-json")
        self._assert_cli_error(
            ["--pairs-json", pairs, "--report", out, "--metrics", "ssim,psnr"],
            "psnr", "Supported metrics",
        )
        self._assert_cli_error(
            ["--pairs-json", pairs, "--report", out, "--metrics", " , "], "--metrics",
        )
        self._assert_cli_error(["--pairs-json", pairs, "--report", out, "--iteration", "0"], "--iteration")
        self._assert_cli_error(["--pairs-json", "{}", "--report", out], "must be a JSON array")
        self._assert_cli_error(["--pairs-json", "[]", "--report", out], "at least 1 pair")
        self._assert_cli_error(
            ["--pairs-json", json.dumps([{"reference": str(self.reference)}]), "--report", out], "pairs[0].render",
        )
        self._assert_cli_error(
            ["--pairs-json", json.dumps([self._pair(self.bad, "front"), self._pair(self.near, "front")]), "--report", out],
            "duplicates", "front",
        )
        missing = self.root / "errors" / "missing.png"
        self._assert_cli_error(
            ["--pairs-json", json.dumps([{"reference": str(missing), "render": str(self.bad)}]), "--report", out],
            str(missing), "not found",
        )
        same_path = self.root / "errors" / "same.json"
        self._assert_cli_error(
            ["--pairs-json", pairs, "--report", same_path, "--history", same_path], "different files",
        )
        bad_history = self.root / "errors" / "bad-history.json"
        bad_history.parent.mkdir(parents=True, exist_ok=True)
        bad_history.write_text("not json", encoding="utf-8")
        self._assert_cli_error(
            ["--pairs-json", pairs, "--report", out, "--history", str(bad_history)], "Cannot read grader history",
        )
        history = self.root / "errors" / "history.json"
        history.write_text(json.dumps({"schemaVersion": 2, "runs": []}), encoding="utf-8")
        self._assert_cli_error(
            ["--pairs-json", pairs, "--report", out, "--history", str(history)], "schemaVersion 1",
        )
        self.assertFalse(out.exists())


if __name__ == "__main__":
    unittest.main()
