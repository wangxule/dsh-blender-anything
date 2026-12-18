"""Tests for scripts/ba_palette.py (reference material palette sampler).

Run from the repository root::

    python -m unittest discover -s tests/python -p "test_palette.py" -v
"""

from __future__ import annotations

import importlib.util
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from PIL import Image, ImageDraw

REPO_ROOT = Path(__file__).resolve().parents[2]
SCRIPT = REPO_ROOT / "scripts" / "ba_palette.py"


def _load_module():
    spec = importlib.util.spec_from_file_location("ba_palette_under_test", SCRIPT)
    module = importlib.util.module_from_spec(spec)
    assert spec.loader is not None
    spec.loader.exec_module(module)
    return module


ba_palette = _load_module()


class PaletteCliTests(unittest.TestCase):
    maxDiff = None

    @classmethod
    def setUpClass(cls) -> None:
        cls._tmp = tempfile.TemporaryDirectory(prefix="ba_palette_unittest_")
        cls.addClassCleanup(cls._tmp.cleanup)
        cls.root = Path(cls._tmp.name)
        fixtures = cls.root / "fixtures"
        fixtures.mkdir(parents=True, exist_ok=True)

        flat = Image.new("RGB", (400, 300), (240, 240, 240))
        draw = ImageDraw.Draw(flat)
        draw.rectangle([40, 60, 220, 240], fill=(160, 80, 40))     # rust, 180 x 180
        draw.rectangle([240, 60, 360, 240], fill=(40, 80, 160))    # blue, 120 x 180
        draw.rectangle([300, 250, 390, 290], fill=(30, 30, 30))    # dark, 90 x 40
        cls.flat = fixtures / "flat.png"
        flat.save(cls.flat)

        rgba = flat.convert("RGBA")
        pixels = rgba.load()
        for x in range(40, 220):
            for y in range(60, 240):
                r, g, b, _a = pixels[x, y]
                pixels[x, y] = (r, g, b, 0)
        cls.rgba = fixtures / "flat_rgba.png"
        rgba.save(cls.rgba)

        busy = Image.new("RGB", (120, 120), (255, 0, 0))
        busy_draw = ImageDraw.Draw(busy)
        for y in range(0, 120, 8):
            for x in range(0, 120, 8):
                if (x // 8 + y // 8) % 2 == 0:
                    busy_draw.rectangle([x, y, x + 7, y + 7], fill=(0, 255, 0))
        busy_draw.rectangle([40, 40, 80, 80], fill=(90, 90, 90))
        cls.busy_border = fixtures / "busy_border.png"
        busy.save(cls.busy_border)

        cls.corrupt = fixtures / "corrupt.png"
        cls.corrupt.write_bytes(b"this is not an image")

        cls.tiny = fixtures / "tiny.png"
        Image.new("RGB", (1, 1), (12, 34, 56)).save(cls.tiny)

    def _run(self, *args: object):
        return subprocess.run(
            [sys.executable, str(SCRIPT), *[str(arg) for arg in args]],
            cwd=str(REPO_ROOT),
            capture_output=True,
            timeout=120,
        )

    def _json(self, proc) -> dict:
        text = proc.stdout.decode("utf-8")
        lines = [line for line in text.strip().splitlines() if line.strip()]
        self.assertEqual(len(lines), 1, "stdout must contain exactly one JSON document: %r" % text[:500])
        payload = json.loads(lines[0])
        self.assertIsInstance(payload, dict)
        return payload

    # -- pure helpers ---------------------------------------------------

    def test_srgb_to_linear_matches_the_standard_transfer_function(self):
        self.assertEqual(ba_palette.srgb_to_linear([0, 0, 0]), [0.0, 0.0, 0.0])
        self.assertEqual(ba_palette.srgb_to_linear([255, 255, 255]), [1.0, 1.0, 1.0])
        self.assertAlmostEqual(ba_palette.srgb_to_linear([128, 128, 128])[0], 0.215861, places=5)
        self.assertAlmostEqual(ba_palette.srgb_to_linear([10, 10, 10])[0], 0.003035, places=5)
        self.assertAlmostEqual(ba_palette.srgb_to_linear([50, 50, 50])[0], 0.031896, places=5)
        self.assertEqual(ba_palette.rgb_to_hex([160, 80, 40]), "#A05028")

    def test_validate_regions_accepts_objects_arrays_and_rejects_bad_boxes(self):
        regions = ba_palette.validate_regions([
            {"x0": 0.1, "y0": 0.2, "x1": 0.3, "y1": 0.4, "label": "shade"},
            [0.5, 0.0, 1.0, 1.0],
            {"box": [0.0, 0.0, 0.5, 0.5]},
        ])
        self.assertEqual(len(regions), 3)
        self.assertEqual(regions[0]["label"], "shade")
        self.assertEqual(regions[1], {"x0": 0.5, "y0": 0.0, "x1": 1.0, "y1": 1.0})
        named = ba_palette.validate_regions([{"name": "shade", "x": 0.2, "y": 0.1, "w": 0.3, "h": 0.5, "weight": 1}])
        self.assertEqual(named, [{"x0": 0.2, "y0": 0.1, "x1": 0.5, "y1": 0.6, "label": "shade"}])
        with self.assertRaises(ba_palette.PaletteError):
            ba_palette.validate_regions([{"x": 0.2, "y": 0.1, "w": 0, "h": 0.5}])
        for bad in ([[0.5, 0.0, 0.5, 1.0]], [[-0.1, 0.0, 0.5, 1.0]], [[0.0, 0.0, 1.1, 1.0]], [["a", 0, 1, 1]]):
            with self.assertRaises(ba_palette.PaletteError):
                ba_palette.validate_regions(bad)
        with self.assertRaises(ba_palette.PaletteError):
            ba_palette.validate_regions([{"x0": 0.1}])
        with self.assertRaises(ba_palette.PaletteError):
            ba_palette.validate_regions("not json")

    # -- explicit regions -----------------------------------------------

    def test_explicit_region_reports_median_hex_linear_and_evidence(self):
        proc = self._run(
            "--image", self.flat,
            "--regions", json.dumps([{"x0": 0.12, "y0": 0.3, "x1": 0.5, "y1": 0.75, "label": "enamel"}]),
            "--no-auto", "--source-id", "image-01-detail-01",
        )
        self.assertEqual(proc.returncode, 0, msg=proc.stderr.decode("utf-8", "replace"))
        report = self._json(proc)
        self.assertTrue(report["ok"])
        self.assertEqual(report["schemaVersion"], 1)
        self.assertEqual(report["image"]["width"], 400)
        self.assertEqual(report["image"]["height"], 300)
        self.assertEqual(report["image"]["source"], "image-01-detail-01")
        self.assertEqual(report["swatches"], [])
        self.assertTrue(report["sampling"]["borderBackground"]["detected"])
        region = report["regions"][0]
        self.assertEqual(region["label"], "enamel")
        self.assertEqual(region["medianRgb"], [160, 80, 40])
        self.assertEqual(region["hex"], "#A05028")
        self.assertEqual(region["pixelBox"], [48, 90, 200, 225])
        self.assertEqual(region["pixels"], 152 * 135)
        self.assertFalse(region["sampled"])
        for got, want in zip(region["linear"], (0.351533, 0.08022, 0.021219)):
            self.assertAlmostEqual(got, want, places=5)
        self.assertEqual(region["baseColor"], region["linear"] + [1.0])
        self.assertEqual(region["suggestedPrincipled"]["baseColor"], region["baseColor"])
        self.assertEqual(region["suggestedPrincipled"]["roughness"], 0.5)
        self.assertEqual(region["suggestedPrincipled"]["metallic"], 0.0)
        self.assertEqual(region["uniformity"]["level"], "uniform")
        self.assertEqual(region["uniformity"]["meanAbsDeviation"], 0.0)
        self.assertEqual(region["roughnessGuidance"]["confidence"], "low")
        evidence = report["planEvidence"]
        self.assertEqual(len(evidence), 1)
        self.assertEqual(evidence[0]["id"], "E-palette-1")
        self.assertEqual(evidence[0]["source"], "image-01-detail-01")
        self.assertEqual(evidence[0]["confidence"], "estimated")
        self.assertIn("#A05028", evidence[0]["observation"])
        self.assertIn("Suggested Principled Base Color", evidence[0]["observation"])
        self.assertIn("enamel", evidence[0]["observation"])
        self.assertIn("not measured", evidence[0]["observation"])
        self.assertTrue(report["caveats"])
        self.assertIn("planNote", report)
        self.assertEqual(report["warnings"], [])
        self.assertNotIn("planPath", report)

    def test_overlapping_region_maps_to_floor_ceil_pixel_box(self):
        proc = self._run("--image", self.flat, "--regions", "[[0.333,0.333,0.666,0.666]]", "--no-auto")
        report = self._json(proc)
        region = report["regions"][0]
        self.assertEqual(region["pixelBox"], [133, 99, 267, 200])
        self.assertTrue(0 < region["pixels"] <= 134 * 101)

    def test_noisy_region_warns_and_is_marked(self):
        proc = self._run("--image", self.flat, "--regions", "[[0.02,0.02,0.98,0.98]]", "--no-auto")
        report = self._json(proc)
        region = report["regions"][0]
        self.assertEqual(region["uniformity"]["level"], "noisy")
        self.assertGreater(region["uniformity"]["meanAbsDeviation"], 20)
        joined = " ".join(report["warnings"])
        self.assertIn("not uniform", joined)
        self.assertIn("region-1", joined)

    def test_alpha_channel_is_ignored_for_colour(self):
        proc = self._run("--image", self.rgba, "--regions", "[[0.12,0.3,0.5,0.75]]", "--no-auto")
        report = self._json(proc)
        self.assertEqual(report["regions"][0]["medianRgb"], [160, 80, 40])
        self.assertEqual(report["regions"][0]["uniformity"]["level"], "uniform")

    # -- automatic swatches ---------------------------------------------

    def test_auto_swatches_use_border_background_and_median_cluster_colours(self):
        proc = self._run("--image", self.flat, "--max-swatches", "4")
        self.assertEqual(proc.returncode, 0, msg=proc.stderr.decode("utf-8", "replace"))
        report = self._json(proc)
        background = report["sampling"]["borderBackground"]
        self.assertTrue(background["detected"])
        self.assertEqual(background["medianRgb"], [240, 240, 240])
        self.assertEqual(background["hex"], "#F0F0F0")
        self.assertGreater(background["borderCoverage"], 0.99)
        self.assertAlmostEqual(background["foregroundShare"], 58393 / 120000, places=4)
        swatches = report["swatches"]
        self.assertEqual([s["hex"] for s in swatches], ["#A05028", "#2850A0", "#1E1E1E"])
        self.assertEqual([s["rank"] for s in swatches], [1, 2, 3])
        self.assertAlmostEqual(swatches[0]["share"], 0.5610, places=3)
        self.assertAlmostEqual(swatches[1]["share"], 0.3751, places=3)
        self.assertAlmostEqual(swatches[2]["share"], 0.0639, places=3)
        self.assertNotIn("#F0F0F0", [s["hex"] for s in swatches])
        self.assertEqual(len(report["planEvidence"]), 3)
        self.assertEqual([e["id"] for e in report["planEvidence"]], ["E-palette-1", "E-palette-2", "E-palette-3"])
        self.assertIn("Dominant non-background swatch 1", report["planEvidence"][0]["observation"])
        self.assertEqual(report["image"]["source"], "flat.png")

    def test_max_swatches_limits_and_min_share_filters_swatches(self):
        limited = self._json(self._run("--image", self.flat, "--max-swatches", "1"))
        self.assertEqual([s["hex"] for s in limited["swatches"]], ["#A05028"])
        filtered = self._json(self._run("--image", self.flat, "--min-share", "0.1"))
        self.assertEqual([s["hex"] for s in filtered["swatches"]], ["#A05028", "#2850A0"])
        self.assertEqual(filtered["sampling"]["omittedSwatches"], 1)

    def test_no_auto_suppresses_swatches_but_keeps_explicit_regions(self):
        report = self._json(self._run("--image", self.flat, "--no-auto", "--regions", "[[0.12,0.3,0.5,0.75]]"))
        self.assertEqual(report["swatches"], [])
        self.assertEqual(len(report["regions"]), 1)
        self.assertEqual(report["sampling"]["autoSwatches"], False)
        self.assertEqual(len(report["planEvidence"]), 1)

    def test_non_uniform_border_falls_back_to_all_pixels(self):
        report = self._json(self._run("--image", self.busy_border, "--max-swatches", "4"))
        self.assertFalse(report["sampling"]["borderBackground"]["detected"])
        self.assertIn("not near-uniform", report["sampling"]["borderBackground"]["note"])
        self.assertGreater(len(report["swatches"]), 0)

    def test_uniform_image_yields_no_swatches_and_a_warning(self):
        report = self._json(self._run("--image", self.tiny))
        self.assertEqual(report["swatches"], [])
        self.assertTrue(report["warnings"])
        self.assertIn("No dominant non-background swatch", " ".join(report["warnings"]))
        self.assertTrue(report["ok"])

    # -- output and error handling --------------------------------------

    def test_out_writes_the_report_file(self):
        out = self.root / "nested" / "palette-report.json"
        proc = self._run("--image", self.flat, "--regions", "[[0.12,0.3,0.5,0.75]]", "--out", out)
        self.assertEqual(proc.returncode, 0, msg=proc.stderr.decode("utf-8", "replace"))
        report = self._json(proc)
        self.assertEqual(os.path.normcase(os.path.abspath(report["reportPath"])), os.path.normcase(str(out)))
        self.assertTrue(out.is_file())
        raw = out.read_text(encoding="utf-8")
        self.assertTrue(raw.endswith("\n"))
        written = json.loads(raw)
        written.pop("reportPath", None)
        emitted = dict(report)
        emitted.pop("reportPath", None)
        self.assertEqual(written, emitted)

    def test_empty_stdout_is_avoided_for_errors(self):
        cases = [
            ("--image", self.corrupt),
            ("--image", self.root / "missing.png"),
            ("--image", self.flat, "--regions", "[[0.5,0,0.4,1]]"),
            ("--image", self.flat, "--regions", "not json"),
            ("--image", self.flat, "--max-swatches", "0"),
            ("--image", self.flat, "--border-tolerance", "500"),
        ]
        for args in cases:
            proc = self._run(*args)
            self.assertNotEqual(proc.returncode, 0, msg="expected failure for %r" % (args,))
            payload = self._json(proc)
            self.assertFalse(payload["ok"], msg=repr(args))
            self.assertTrue(payload["error"], msg=repr(args))

    def test_missing_image_error_names_the_path(self):
        missing = self.root / "does-not-exist.png"
        payload = self._json(self._run("--image", missing))
        self.assertIn("does-not-exist.png", payload["error"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
