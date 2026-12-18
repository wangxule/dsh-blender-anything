"""Tests for scripts/ba_compare.py.

Run from the repository root:
    python -m unittest discover -s tests/python -p 'test_compare.py' -v
"""

from __future__ import annotations

import io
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
SCRIPT = REPO_ROOT / "scripts" / "ba_compare.py"

METRIC_KEYS = {
    "width",
    "height",
    "mean_luma",
    "contrast",
    "mean_saturation",
    "edge_density",
    "mean_rgb",
}


def _solid(path: Path, size: tuple[int, int], color: tuple[int, int, int]) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    Image.new("RGB", size, color).save(path)
    return path


def _half_split(path: Path, size: tuple[int, int]) -> Path:
    image = Image.new("RGB", size, (0, 0, 0))
    draw = ImageDraw.Draw(image)
    draw.rectangle([size[0] // 2, 0, size[0] - 1, size[1] - 1], fill=(255, 255, 255))
    image.save(path)
    return path


def _silhouette_shape(path: Path, size: tuple[int, int], box: tuple[int, int, int, int]) -> Path:
    """Flat background + one dark rectangle: a mask the border-background heuristic can recover."""
    path.parent.mkdir(parents=True, exist_ok=True)
    image = Image.new("RGB", size, (245, 245, 245))
    ImageDraw.Draw(image).rectangle(box, fill=(28, 28, 28))
    image.save(path)
    return path


def _mask_rect(path: Path, size: tuple[int, int], box: tuple[int, int, int, int] | None, *, alpha: bool = False) -> Path:
    """Create a binary silhouette mask: white opaque foreground on black/transparent background."""
    path.parent.mkdir(parents=True, exist_ok=True)
    if alpha:
        image = Image.new("RGBA", size, (0, 0, 0, 0))
        if box is not None:
            ImageDraw.Draw(image).rectangle(box, fill=(255, 255, 255, 255))
    else:
        image = Image.new("L", size, 0)
        if box is not None:
            ImageDraw.Draw(image).rectangle(box, fill=255)
    image.save(path)
    return path


def _mask_gradient(path: Path, size: tuple[int, int]) -> Path:
    """A photo-like gradient: mostly intermediate values, not a binary silhouette mask."""
    path.parent.mkdir(parents=True, exist_ok=True)
    image = Image.new("L", size, 0)
    pixels = image.load()
    for y in range(size[1]):
        for x in range(size[0]):
            pixels[x, y] = int(round(255 * x / max(1, size[0] - 1)))
    image.save(path)
    return path


def _color_bbox(image: Image.Image, predicate) -> tuple[int, int, int, int] | None:
    """Return the inclusive bounding box of pixels matching predicate."""
    rgb = image.convert("RGB")
    pixels = rgb.load()
    min_x = min_y = None
    max_x = max_y = -1
    for y in range(rgb.height):
        for x in range(rgb.width):
            if predicate(*pixels[x, y]):
                if min_x is None or x < min_x:
                    min_x = x
                if max_x < x:
                    max_x = x
                if min_y is None or y < min_y:
                    min_y = y
                if max_y < y:
                    max_y = y
    if min_x is None:
        return None
    return min_x, min_y, max_x, max_y


class CompareCliTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls._tmp = tempfile.TemporaryDirectory(prefix="ba_compare_unittest_")
        cls.addClassCleanup(cls._tmp.cleanup)
        cls.root = Path(cls._tmp.name)
        fixtures = cls.root / "fixtures"
        fixtures.mkdir(parents=True, exist_ok=True)

        cls.red = _solid(fixtures / "red.png", (200, 100), (255, 0, 0))
        cls.gray = _solid(fixtures / "gray.png", (80, 60), (128, 128, 128))
        cls.blue = _solid(fixtures / "blue.png", (300, 200), (0, 0, 255))
        cls.split = _half_split(fixtures / "split.png", (256, 256))
        cls.wide_green = _solid(fixtures / "wide_green.png", (400, 100), (0, 255, 0))
        cls.tall_magenta = _solid(fixtures / "tall_magenta.png", (100, 400), (255, 0, 255))

        colors = [(255, 128, 0), (0, 128, 128), (128, 0, 255), (0, 200, 50), (255, 0, 128), (64, 64, 64)]
        sizes = [(240, 160), (160, 240), (180, 180), (300, 100), (100, 300), (200, 200)]
        cls.gallery_files: list[tuple[Path, tuple[int, int], tuple[int, int, int]]] = []
        for index, (color, size) in enumerate(zip(colors, sizes), start=1):
            gallery_file = _solid(fixtures / f"gallery_{index:02d}.png", size, color)
            cls.gallery_files.append((gallery_file, size, color))

        unicode_dir = cls.root / "unicode 目录 测试"
        unicode_dir.mkdir(parents=True, exist_ok=True)
        cls.unicode_ref = _solid(unicode_dir / "参考 图.png", (120, 80), (10, 200, 30))
        cls.unicode_render = _solid(unicode_dir / "渲染 图.jpg", (90, 120), (30, 10, 200))

        cls.corrupt = fixtures / "corrupt.png"
        cls.corrupt.write_bytes(b"this is not an image")

        cls.sil_reference = _silhouette_shape(fixtures / "silhouette_reference.png", (240, 140), (60, 20, 180, 120))
        cls.sil_same_scaled = _silhouette_shape(fixtures / "silhouette_same_scaled.png", (360, 210), (90, 30, 270, 180))
        cls.sil_narrow = _silhouette_shape(fixtures / "silhouette_narrow.png", (240, 140), (100, 20, 180, 120))

        # Explicit silhouette masks: white foreground on black, plus an alpha-channel variant.
        cls.mask_ref_200 = _mask_rect(fixtures / "mask_ref_200.png", (200, 100), (20, 20, 179, 79))
        cls.mask_render_300 = _mask_rect(fixtures / "mask_render_300.png", (300, 200), (30, 30, 269, 119))
        cls.mask_render_alpha_300 = _mask_rect(fixtures / "mask_render_alpha_300.png", (300, 200), (30, 30, 269, 119), alpha=True)
        cls.mask_ref_200_scaled = _mask_rect(fixtures / "mask_ref_200_scaled.png", (400, 200), (40, 40, 359, 159))
        cls.mask_sil_wide = _mask_rect(fixtures / "mask_sil_wide.png", (240, 140), (60, 20, 180, 120))
        cls.mask_empty = _mask_rect(fixtures / "mask_empty.png", (200, 100), None)
        cls.mask_full = _mask_rect(fixtures / "mask_full.png", (200, 100), (0, 0, 199, 99))
        cls.mask_gradient = _mask_gradient(fixtures / "mask_gradient.png", (200, 100))

    # -- helpers ---------------------------------------------------------

    def _run(self, *args: object):
        return subprocess.run(
            [sys.executable, str(SCRIPT), *[str(arg) for arg in args]],
            cwd=str(REPO_ROOT),
            capture_output=True,
            timeout=300,
        )

    def _assert_same_path(self, actual: str, expected: object) -> None:
        self.assertIsInstance(actual, str)
        self.assertTrue(os.path.isabs(actual), f"path is not absolute: {actual!r}")
        self.assertEqual(
            os.path.normcase(os.path.abspath(actual)),
            os.path.normcase(os.path.abspath(str(expected))),
        )

    def _json_stdout(self, proc) -> dict:
        text = proc.stdout.decode("utf-8")
        self.assertEqual(len(text.strip().splitlines()), 1, "stdout must contain exactly one JSON document")
        payload = json.loads(text)
        self.assertIsInstance(payload, dict)
        return payload

    def _assert_metrics(self, entry: dict) -> None:
        metrics = entry["metrics"]
        self.assertEqual(set(metrics), METRIC_KEYS)
        self.assertEqual(metrics["width"], entry["width"])
        self.assertEqual(metrics["height"], entry["height"])
        for key in ("mean_luma", "contrast", "mean_saturation", "edge_density"):
            value = metrics[key]
            self.assertIsInstance(value, (int, float))
            self.assertNotIsInstance(value, bool)
            self.assertTrue(math.isfinite(value), f"{key} is not finite")
        self.assertGreaterEqual(metrics["mean_luma"], 0.0)
        self.assertLessEqual(metrics["mean_luma"], 255.0)
        self.assertGreaterEqual(metrics["contrast"], 0.0)
        self.assertGreaterEqual(metrics["mean_saturation"], 0.0)
        self.assertLessEqual(metrics["mean_saturation"], 1.0)
        self.assertGreaterEqual(metrics["edge_density"], 0.0)
        self.assertEqual(len(metrics["mean_rgb"]), 3)
        for channel in metrics["mean_rgb"]:
            self.assertIsInstance(channel, (int, float))
            self.assertGreaterEqual(channel, 0.0)
            self.assertLessEqual(channel, 255.0)

    def _assert_cli_error(self, args: Sequence[object], *needles: str) -> dict:
        proc = self._run(*args)
        stdout = proc.stdout.decode("utf-8", "replace")
        stderr = proc.stderr.decode("utf-8", "replace")
        self.assertEqual(proc.returncode, 2, f"expected exit 2; stdout={stdout!r}; stderr={stderr!r}")
        self.assertNotIn("Traceback", stdout)
        self.assertNotIn("Traceback", stderr)
        self.assertEqual(len(stdout.strip().splitlines()), 1, f"expected one JSON error line, got {stdout!r}")
        payload = json.loads(stdout)
        self.assertIsInstance(payload, dict)
        self.assertIs(payload.get("ok"), False)
        self.assertIsInstance(payload.get("error"), str)
        self.assertTrue(payload["error"].strip())
        for needle in needles:
            self.assertIn(needle, payload["error"])
        return payload

    def _error_target(self, name: str) -> tuple[Path, Path]:
        directory = self.root / "errors"
        return directory / f"{name}.jpg", directory / f"{name}.json"

    # -- pairs -----------------------------------------------------------

    def test_pairs_default_panel_report_and_sheet(self) -> None:
        out = self.root / "pairs default" / "nested" / "sheet.jpg"
        report_path = self.root / "pairs default" / "nested" / "report.json"
        pairs = [
            {"label": "front", "reference": str(self.red), "render": str(self.blue)},
            {"reference": str(self.split), "render": str(self.gray)},
        ]
        proc = self._run("--out", out, "--report", report_path, "--pairs-json", json.dumps(pairs))
        self.assertEqual(proc.returncode, 0, proc.stderr.decode("utf-8", "replace"))
        self.assertEqual(proc.stderr.strip(), b"")
        report = self._json_stdout(proc)

        self.assertIs(report["ok"], True)
        self.assertEqual(report["mode"], "pairs")
        self._assert_same_path(report["sheetPath"], out)
        self.assertEqual(report["panel"], {"width": 640, "height": 480})
        self.assertIn("not an accuracy score", report["note"].lower())
        self.assertIn("diagnostic", report["note"].lower())
        self.assertEqual(json.loads(report_path.read_text(encoding="utf-8")), report)

        # Sheet width is 2 * panel-width plus the layout gap; one row is taller than a panel.
        gap = report["width"] - 2 * 640
        self.assertGreater(gap, 0)
        self.assertLessEqual(gap, 96)
        self.assertGreater(report["height"], 480 + 80)
        self.assertNotIn("images", report)

        with Image.open(out) as sheet:
            self.assertEqual(sheet.format, "JPEG")
            self.assertEqual(sheet.size, (report["width"], report["height"]))
            self.assertEqual(sheet.mode, "RGB")
            for corner in ((0, 0), (sheet.width - 1, sheet.height - 1)):
                pixel = sheet.getpixel(corner)
                self.assertLess(sum(pixel) / 3.0, 60.0, "sheet background should be dark")
            # quality=90 produces the same quantization tables as Pillow's quality=90 JPEG.
            buffer = io.BytesIO()
            Image.new("RGB", (16, 16), (0, 0, 0)).save(buffer, format="JPEG", quality=90)
            buffer.seek(0)
            with Image.open(buffer) as reference_jpeg:
                self.assertEqual(sheet.quantization, reference_jpeg.quantization)

        self.assertEqual(len(report["pairs"]), 2)
        self.assertEqual([pair["index"] for pair in report["pairs"]], [1, 2])
        self.assertEqual([pair["label"] for pair in report["pairs"]], ["front", "Pair 2"])
        for index, pair in enumerate(report["pairs"]):
            self._assert_same_path(pair["reference"]["path"], pairs[index]["reference"])
            self._assert_same_path(pair["render"]["path"], pairs[index]["render"])
            self._assert_metrics(pair["reference"])
            self._assert_metrics(pair["render"])

        red = report["pairs"][0]["reference"]
        self.assertEqual((red["width"], red["height"]), (200, 100))
        self.assertAlmostEqual(red["metrics"]["mean_luma"], 76.245, places=3)
        self.assertAlmostEqual(red["metrics"]["contrast"], 0.0, places=4)
        self.assertAlmostEqual(red["metrics"]["mean_saturation"], 1.0, places=4)
        self.assertAlmostEqual(red["metrics"]["edge_density"], 0.0, places=4)
        for got, want in zip(red["metrics"]["mean_rgb"], (255.0, 0.0, 0.0)):
            self.assertAlmostEqual(got, want, places=3)

        blue = report["pairs"][0]["render"]
        self.assertEqual((blue["width"], blue["height"]), (300, 200))
        self.assertAlmostEqual(blue["metrics"]["mean_luma"], 29.07, places=3)
        self.assertAlmostEqual(blue["metrics"]["mean_saturation"], 1.0, places=4)

        split = report["pairs"][1]["reference"]
        self.assertEqual((split["width"], split["height"]), (256, 256))
        self.assertAlmostEqual(split["metrics"]["mean_luma"], 127.5, places=3)
        self.assertAlmostEqual(split["metrics"]["contrast"], 127.5, places=3)
        self.assertAlmostEqual(split["metrics"]["mean_saturation"], 0.0, places=4)
        self.assertGreater(split["metrics"]["edge_density"], 0.0)
        for got, want in zip(split["metrics"]["mean_rgb"], (127.5, 127.5, 127.5)):
            self.assertAlmostEqual(got, want, places=3)

        gray = report["pairs"][1]["render"]
        self.assertAlmostEqual(gray["metrics"]["mean_luma"], 128.0, places=3)
        self.assertAlmostEqual(gray["metrics"]["contrast"], 0.0, places=4)
        self.assertAlmostEqual(gray["metrics"]["mean_saturation"], 0.0, places=4)
        for got, want in zip(gray["metrics"]["mean_rgb"], (128.0, 128.0, 128.0)):
            self.assertAlmostEqual(got, want, places=3)

    def test_pairs_contain_preserves_aspect_and_columns(self) -> None:
        out = self.root / "contain" / "sheet.jpg"
        report_path = self.root / "contain" / "report.json"
        pairs = [{"label": "aspect", "reference": str(self.wide_green), "render": str(self.tall_magenta)}]
        proc = self._run(
            "--out", out, "--report", report_path, "--pairs-json", json.dumps(pairs),
            "--panel-width", "320", "--panel-height", "240",
        )
        self.assertEqual(proc.returncode, 0, proc.stderr.decode("utf-8", "replace"))
        report = self._json_stdout(proc)
        self.assertEqual(report["panel"], {"width": 320, "height": 240})

        with Image.open(out) as sheet:
            green = _color_bbox(sheet, lambda r, g, b: g > 170 and r < 90 and b < 90)
            magenta = _color_bbox(sheet, lambda r, g, b: r > 170 and b > 170 and g < 90)

        self.assertIsNotNone(green, "green reference pixels missing from sheet")
        self.assertIsNotNone(magenta, "magenta render pixels missing from sheet")
        gx0, gy0, gx1, gy1 = green
        mx0, my0, mx1, my1 = magenta
        green_w, green_h = gx1 - gx0 + 1, gy1 - gy0 + 1
        magenta_w, magenta_h = mx1 - mx0 + 1, my1 - my0 + 1

        # A 400x100 source stays 4:1 and a 100x400 source stays 1:4 (contain, not stretched).
        self.assertAlmostEqual(green_w / green_h, 4.0, delta=0.16)
        self.assertAlmostEqual(magenta_w / magenta_h, 0.25, delta=0.03)
        self.assertLessEqual(green_w, 320)
        self.assertLessEqual(green_h, 240)
        self.assertLessEqual(magenta_w, 320)
        self.assertLessEqual(magenta_h, 240)
        self.assertGreater(green_w, 240, "reference should fill the panel width when contained")

        # REFERENCE is the left column, RENDER the right column.
        self.assertLess(gx1, report["width"] / 2)
        self.assertGreater(mx0, report["width"] / 2)
        # Both panels share the same row, so their contained images share a vertical centre.
        self.assertLessEqual(abs((gy0 + gy1) / 2 - (my0 + my1) / 2), 3)

        self.assertAlmostEqual(report["pairs"][0]["reference"]["metrics"]["mean_luma"], 149.685, places=3)
        self.assertAlmostEqual(report["pairs"][0]["render"]["metrics"]["mean_luma"], 105.315, places=3)

    def test_unicode_paths_and_long_label_do_not_overflow(self) -> None:
        long_label = "正视图 " + "超长标签" * 30 + "\n第二行\t尾部"
        pairs_long = [
            {"label": long_label, "reference": str(self.unicode_ref), "render": str(self.unicode_render)},
            {"label": "短标签", "reference": str(self.red), "render": str(self.gray)},
        ]
        out = self.root / "unicode out" / "long.jpg"
        report_path = self.root / "unicode out" / "long.json"
        proc = self._run(
            "--out", out, "--report", report_path,
            "--pairs-json", json.dumps(pairs_long, ensure_ascii=False),
            "--panel-width", "320", "--panel-height", "240",
        )
        self.assertEqual(proc.returncode, 0, proc.stderr.decode("utf-8", "replace"))
        report = self._json_stdout(proc)

        self.assertEqual(report["pairs"][0]["label"], " ".join(long_label.split()))
        self.assertIn("正视图", report["pairs"][0]["label"])
        self._assert_same_path(report["pairs"][0]["reference"]["path"], self.unicode_ref)
        self._assert_same_path(report["pairs"][0]["render"]["path"], self.unicode_render)
        self.assertEqual(report["pairs"][0]["reference"]["width"], 120)
        self.assertEqual(report["pairs"][0]["reference"]["height"], 80)
        self.assertIn("正视图", report_path.read_text(encoding="utf-8"), "report JSON must preserve Unicode labels")

        # A very long label must not grow the sheet: it shrinks/ellipsizes instead.
        pairs_short = [dict(pairs_long[0], label="正视图"), pairs_long[1]]
        out_short = self.root / "unicode out" / "short.jpg"
        report_short_path = self.root / "unicode out" / "short.json"
        proc_short = self._run(
            "--out", out_short, "--report", report_short_path,
            "--pairs-json", json.dumps(pairs_short, ensure_ascii=False),
            "--panel-width", "320", "--panel-height", "240",
        )
        self.assertEqual(proc_short.returncode, 0, proc_short.stderr.decode("utf-8", "replace"))
        report_short = self._json_stdout(proc_short)
        self.assertEqual(
            (report["width"], report["height"]),
            (report_short["width"], report_short["height"]),
            "long labels must not change the sheet size",
        )
        for path in (out, out_short):
            self.assertTrue(path.is_file())
            with Image.open(path) as image:
                self.assertEqual(image.format, "JPEG")

    # -- gallery ---------------------------------------------------------

    def test_gallery_grid_and_report(self) -> None:
        panel_w, panel_h = 200, 150
        labels = ["iso", "front", "side", "top", "detail"]
        paths = [str(item[0]) for item in self.gallery_files]
        gallery = [{"path": paths[i], "label": labels[i]} for i in range(5)] + [{"path": paths[5]}]

        out = self.root / "gallery" / "sheet.jpg"
        report_path = self.root / "gallery" / "report.json"
        proc = self._run(
            "--out", out, "--report", report_path, "--gallery-json", json.dumps(gallery),
            "--panel-width", str(panel_w), "--panel-height", str(panel_h),
        )
        self.assertEqual(proc.returncode, 0, proc.stderr.decode("utf-8", "replace"))
        report = self._json_stdout(proc)

        self.assertIs(report["ok"], True)
        self.assertEqual(report["mode"], "gallery")
        self._assert_same_path(report["sheetPath"], out)
        self.assertEqual(report["panel"], {"width": panel_w, "height": panel_h})
        self.assertNotIn("pairs", report)
        self.assertIn("not an accuracy score", report["note"].lower())
        self.assertEqual(json.loads(report_path.read_text(encoding="utf-8")), report)

        images = report["images"]
        self.assertEqual(len(images), 6)
        self.assertEqual([item["index"] for item in images], list(range(1, 7)))
        self.assertEqual([item["label"] for item in images], labels + ["Image 6"])
        for index, item in enumerate(images):
            self._assert_same_path(item["path"], paths[index])
            self._assert_metrics(item)

        first_size = self.gallery_files[0][1]
        first_color = self.gallery_files[0][2]
        self.assertEqual((images[0]["width"], images[0]["height"]), first_size)
        for got, want in zip(images[0]["metrics"]["mean_rgb"], first_color):
            self.assertAlmostEqual(got, want, places=3)
        self.assertAlmostEqual(images[0]["metrics"]["mean_saturation"], 1.0, places=3)

        with Image.open(out) as sheet:
            self.assertEqual(sheet.format, "JPEG")
            self.assertEqual(sheet.size, (report["width"], report["height"]))
        # Six images use at most 4 columns: the sheet is not 6 panels wide.
        self.assertGreaterEqual(report["width"], 4 * panel_w)
        self.assertLess(report["width"], 5 * panel_w)

        # Twelve images fill 4 columns x 3 rows: same width, taller sheet.
        gallery12 = [{"path": paths[i % 6], "label": f"view {i + 1}"} for i in range(12)]
        out12 = self.root / "gallery" / "sheet12.jpg"
        report12_path = self.root / "gallery" / "report12.json"
        proc12 = self._run(
            "--out", out12, "--report", report12_path, "--gallery-json", json.dumps(gallery12),
            "--panel-width", str(panel_w), "--panel-height", str(panel_h),
        )
        self.assertEqual(proc12.returncode, 0, proc12.stderr.decode("utf-8", "replace"))
        report12 = self._json_stdout(proc12)
        self.assertEqual(len(report12["images"]), 12)
        self.assertEqual(report12["width"], report["width"])
        self.assertGreater(report12["height"], report["height"] + panel_h)
        self.assertLess(report12["height"], 4 * panel_h + 400)
        with Image.open(out12) as sheet12:
            self.assertEqual(sheet12.size, (report12["width"], report12["height"]))

        # A single image uses one column and stays narrow.
        out1 = self.root / "gallery" / "sheet1.jpg"
        report1_path = self.root / "gallery" / "report1.json"
        proc1 = self._run(
            "--out", out1, "--report", report1_path,
            "--gallery-json", json.dumps([{"path": paths[2]}]),
            "--panel-width", "120", "--panel-height", "90",
        )
        self.assertEqual(proc1.returncode, 0, proc1.stderr.decode("utf-8", "replace"))
        report1 = self._json_stdout(proc1)
        self.assertEqual(len(report1["images"]), 1)
        self.assertEqual(report1["images"][0]["label"], "Image 1")
        self.assertLess(report1["width"], 2 * 120)
        with Image.open(out1) as single:
            self.assertEqual(single.size, (report1["width"], report1["height"]))

    # -- overwrite -------------------------------------------------------

    def test_overwrites_existing_outputs(self) -> None:
        out = self.root / "overwrite" / "sheet.jpg"
        report_path = self.root / "overwrite" / "report.json"
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_bytes(b"stale sheet bytes")
        report_path.write_text('{"stale": true}\n', encoding="utf-8")

        pairs = [{"label": "a", "reference": str(self.red), "render": str(self.gray)}]
        proc = self._run(
            "--out", out, "--report", report_path, "--pairs-json", json.dumps(pairs),
            "--panel-width", "160", "--panel-height", "120",
        )
        self.assertEqual(proc.returncode, 0, proc.stderr.decode("utf-8", "replace"))
        first = self._json_stdout(proc)
        self.assertEqual(first["mode"], "pairs")
        self.assertNotEqual(out.read_bytes(), b"stale sheet bytes")

        gallery = [{"path": str(self.red), "label": "a"}, {"path": str(self.blue), "label": "b"}]
        proc2 = self._run(
            "--out", out, "--report", report_path, "--gallery-json", json.dumps(gallery),
            "--panel-width", "160", "--panel-height", "120",
        )
        self.assertEqual(proc2.returncode, 0, proc2.stderr.decode("utf-8", "replace"))
        second = self._json_stdout(proc2)
        self.assertEqual(second["mode"], "gallery")
        self.assertEqual(len(second["images"]), 2)
        self.assertEqual(json.loads(report_path.read_text(encoding="utf-8")), second)
        with Image.open(out) as sheet:
            self.assertEqual(sheet.size, (second["width"], second["height"]))
        self.assertEqual(first["width"], second["width"])

    # -- invalid inputs --------------------------------------------------

    def test_errors_for_missing_and_conflicting_modes(self) -> None:
        out, report = self._error_target("mode")
        self._assert_cli_error(["--out", out, "--report", report], "--pairs-json")
        self._assert_cli_error(
            ["--out", out, "--report", report, "--pairs-json", "[]", "--gallery-json", "[]"],
            "not allowed",
        )
        self._assert_cli_error(["--report", report, "--pairs-json", "[]"], "--out")
        self._assert_cli_error(["--out", out, "--pairs-json", "[]"], "--report")
        self._assert_cli_error(["--out", out, "--report", report, "--pairs-json", "[]", "--bogus"], "bogus")
        self.assertFalse(out.exists())
        self.assertFalse(report.exists())

    def test_errors_for_bounds_and_json_shape(self) -> None:
        out, report = self._error_target("bounds")
        valid_pair = {"reference": str(self.red), "render": str(self.red)}
        gallery_item = {"path": str(self.red)}

        self._assert_cli_error(["--out", out, "--report", report, "--pairs-json", "[]"], "at least 1 pair")
        self._assert_cli_error(
            ["--out", out, "--report", report, "--pairs-json", json.dumps([valid_pair] * 7)], "at most 6"
        )
        self._assert_cli_error(["--out", out, "--report", report, "--gallery-json", "[]"], "at least 1 image")
        self._assert_cli_error(
            ["--out", out, "--report", report, "--gallery-json", json.dumps([gallery_item] * 13)], "at most 12"
        )
        self._assert_cli_error(["--out", out, "--report", report, "--pairs-json", "not json"], "not valid JSON")
        self._assert_cli_error(["--out", out, "--report", report, "--pairs-json", "{}"], "must be a JSON array")
        self._assert_cli_error(["--out", out, "--report", report, "--gallery-json", "{}"], "must be a JSON array")
        self._assert_cli_error(
            ["--out", out, "--report", report, "--pairs-json", json.dumps([valid_pair, "oops"])], "pairs[1]"
        )
        self._assert_cli_error(
            ["--out", out, "--report", report, "--pairs-json", json.dumps([{"reference": str(self.red)}])],
            "pairs[0].render",
        )
        self._assert_cli_error(
            ["--out", out, "--report", report, "--pairs-json", json.dumps([{"render": str(self.red)}])],
            "pairs[0].reference",
        )
        self._assert_cli_error(
            ["--out", out, "--report", report, "--pairs-json",
             json.dumps([{"reference": str(self.red), "render": str(self.red), "label": 7}])],
            "pairs[0].label",
        )
        self._assert_cli_error(
            ["--out", out, "--report", report, "--gallery-json", json.dumps([{"label": "no path"}])],
            "images[0].path",
        )
        self._assert_cli_error(
            ["--out", out, "--report", report, "--gallery-json", json.dumps([{"path": "  "}])],
            "images[0].path",
        )
        self.assertFalse(out.exists())
        self.assertFalse(report.exists())

    def test_errors_for_unreadable_paths_name_the_path(self) -> None:
        out, report = self._error_target("paths")
        missing = self.root / "does not exist" / "missing reference.png"
        self._assert_cli_error(
            ["--out", out, "--report", report, "--pairs-json",
             json.dumps([{"reference": str(missing), "render": str(self.red)}])],
            str(missing), "not found",
        )
        self._assert_cli_error(
            ["--out", out, "--report", report, "--gallery-json", json.dumps([{"path": str(self.corrupt)}])],
            str(self.corrupt), "Cannot read",
        )
        self._assert_cli_error(
            ["--out", out, "--report", report, "--pairs-json",
             json.dumps([{"reference": str(self.red), "render": str(self.corrupt)}])],
            str(self.corrupt),
        )
        self.assertFalse(out.exists())
        self.assertFalse(report.exists())

    def test_errors_for_invalid_panel_and_output_paths(self) -> None:
        out, report = self._error_target("panel")
        pair = json.dumps([{"reference": str(self.red), "render": str(self.red)}])
        self._assert_cli_error(
            ["--out", out, "--report", report, "--pairs-json", pair, "--panel-width", "0"], "--panel-width"
        )
        self._assert_cli_error(
            ["--out", out, "--report", report, "--pairs-json", pair, "--panel-height", "-5"], "--panel-height"
        )
        self._assert_cli_error(
            ["--out", out, "--report", report, "--pairs-json", pair, "--panel-width", "abc"], "--panel-width"
        )
        self._assert_cli_error(["--out", out, "--report", out, "--pairs-json", pair], "different")
        self.assertFalse(out.exists())
        self.assertFalse(report.exists())


    # -- silhouette diagnostics ------------------------------------------

    def test_silhouette_bbox_normalized_metrics_and_overlays(self) -> None:
        out = self.root / "silhouette" / "compare-01.jpg"
        report_path = self.root / "silhouette" / "compare-01.json"
        overlay_dir = self.root / "silhouette" / "overlays"
        pairs = [
            {"label": "same shape, scaled", "reference": str(self.sil_reference), "render": str(self.sil_same_scaled)},
            {"label": "narrower render", "reference": str(self.sil_reference), "render": str(self.sil_narrow)},
        ]
        proc = self._run(
            "--out", out, "--report", report_path, "--pairs-json", json.dumps(pairs),
            "--overlay-dir", overlay_dir, "--panel-width", "320", "--panel-height", "240",
        )
        self.assertEqual(proc.returncode, 0, proc.stderr.decode("utf-8", "replace"))
        report = self._json_stdout(proc)
        self.assertIn("bbox-normalized", report["note"].lower())

        same = report["pairs"][0]["silhouette"]
        self.assertIs(same["available"], True)
        self.assertEqual(same["alignment"], "bbox-normalized")
        self.assertEqual(same["maskSource"], "border-background")
        self.assertEqual(same["canvas"], 256)
        self.assertAlmostEqual(same["iou"], 1.0, places=3)
        self.assertAlmostEqual(same["boundaryMeanPx"], 0.0, places=3)
        self.assertAlmostEqual(same["areaRatio"], 1.0, places=3)
        self.assertLess(same["aspectDelta"], 0.01)
        self.assertEqual(Path(same["overlayPath"]).name, "compare-01-silhouette-01.png")
        self.assertTrue(Path(same["overlayPath"]).is_file())

        diff = report["pairs"][1]["silhouette"]
        self.assertIs(diff["available"], True)
        self.assertGreater(diff["iou"], 0.0)
        self.assertLess(diff["iou"], 1.0)
        self.assertGreater(diff["boundaryMeanPx"], 0.0)
        self.assertGreater(diff["aspectDelta"], 0.05)
        self.assertEqual(Path(diff["overlayPath"]).name, "compare-01-silhouette-02.png")
        self.assertEqual(sum(1 for pair in report["pairs"] if pair["silhouette"].get("overlayPath")), 2)

        with Image.open(diff["overlayPath"]) as overlay:
            self.assertEqual(overlay.format, "PNG")
            self.assertEqual(overlay.size, (256, 286))
            colors = {color: count for count, color in (overlay.getcolors(maxcolors=1_000_000) or [])}
        self.assertGreater(colors.get((70, 210, 110), 0), 0, "reference-only green pixels expected")
        self.assertGreater(colors.get((235, 80, 170), 0), 0, "render-only pink pixels expected")
        self.assertGreater(colors.get((128, 132, 140), 0), 0, "overlap grey pixels expected")

    def test_silhouette_unavailable_for_flat_solid_and_nonuniform_border(self) -> None:
        out = self.root / "silhouette-none" / "compare-01.jpg"
        report_path = self.root / "silhouette-none" / "compare-01.json"
        overlay_dir = self.root / "silhouette-none" / "overlays"
        pairs = [{"reference": str(self.red), "render": str(self.blue)}]
        proc = self._run(
            "--out", out, "--report", report_path, "--pairs-json", json.dumps(pairs),
            "--overlay-dir", overlay_dir, "--panel-width", "160", "--panel-height", "120",
        )
        self.assertEqual(proc.returncode, 0, proc.stderr.decode("utf-8", "replace"))
        report = self._json_stdout(proc)
        silhouette = report["pairs"][0]["silhouette"]
        self.assertIs(silhouette["available"], False)
        self.assertEqual(silhouette["alignment"], "bbox-normalized")
        self.assertIn("reason", silhouette)
        self.assertNotIn("overlayPath", silhouette)
        self.assertFalse(overlay_dir.exists(), "no overlay should be written for unavailable masks")


    def test_silhouette_grabcut_fallback_recovers_light_object_on_studio_gradient(self) -> None:
        reference = REPO_ROOT / "examples" / "desk-lamp" / "reference" / "nook01_01_hero_three_quarter.png"
        out = self.root / "silhouette-grabcut" / "compare-01.jpg"
        report_path = self.root / "silhouette-grabcut" / "compare-01.json"
        overlay_dir = self.root / "silhouette-grabcut" / "overlays"
        pairs = [{"label": "light lamp on studio gradient", "reference": str(reference), "render": str(self.sil_reference)}]
        proc = self._run(
            "--out", out, "--report", report_path, "--pairs-json", json.dumps(pairs),
            "--overlay-dir", overlay_dir, "--panel-width", "320", "--panel-height", "240",
        )
        self.assertEqual(proc.returncode, 0, proc.stderr.decode("utf-8", "replace"))
        report = self._json_stdout(proc)
        silhouette = report["pairs"][0]["silhouette"]
        self.assertIs(silhouette["available"], True)
        self.assertEqual(silhouette["reference"]["maskSource"], "grabcut-border-seeded")
        self.assertGreater(silhouette["reference"]["largestComponentShare"], 0.8)
        self.assertEqual(silhouette["render"]["maskSource"], "border-background")
        self.assertTrue(Path(silhouette["overlayPath"]).is_file())

    # -- explicit silhouette masks ---------------------------------------

    def test_explicit_masks_override_auto_masks_and_report_source(self) -> None:
        out = self.root / "explicit-mask" / "compare-01.jpg"
        report_path = self.root / "explicit-mask" / "compare-01.json"
        overlay_dir = self.root / "explicit-mask" / "overlays"
        pairs = [
            {
                "label": "explicit masks over different auto silhouettes",
                "reference": str(self.sil_reference),
                "render": str(self.sil_narrow),
                "referenceMask": str(self.mask_sil_wide),
                "renderMask": str(self.mask_sil_wide),
            },
            {
                "label": "reference mask only",
                "reference": str(self.sil_reference),
                "render": str(self.sil_narrow),
                "referenceMask": str(self.mask_sil_wide),
            },
        ]
        proc = self._run(
            "--out", out, "--report", report_path, "--pairs-json", json.dumps(pairs),
            "--overlay-dir", overlay_dir, "--panel-width", "160", "--panel-height", "120",
        )
        self.assertEqual(proc.returncode, 0, proc.stderr.decode("utf-8", "replace"))
        report = self._json_stdout(proc)
        self.assertEqual(report["warnings"], [])

        both = report["pairs"][0]["silhouette"]
        self.assertIs(both["available"], True)
        self.assertEqual(both["maskSource"], "explicit-mask")
        self.assertEqual(both["reference"]["maskSource"], "explicit-mask")
        self.assertEqual(both["render"]["maskSource"], "explicit-mask")
        self._assert_same_path(both["reference"]["maskPath"], self.mask_sil_wide)
        self._assert_same_path(both["render"]["maskPath"], self.mask_sil_wide)
        self.assertEqual((both["reference"]["maskWidth"], both["reference"]["maskHeight"]), (240, 140))
        self.assertEqual((both["render"]["maskWidth"], both["render"]["maskHeight"]), (240, 140))
        self.assertIs(both["reference"]["sizeMatchesImage"], True)
        self.assertEqual(both["reference"]["channel"], "luma")
        self.assertEqual(both["reference"]["threshold"], 128)
        self.assertGreater(both["reference"]["foregroundFraction"], 0.3)
        self.assertAlmostEqual(both["iou"], 1.0, places=3)
        self.assertAlmostEqual(both["boundaryMeanPx"], 0.0, places=3)
        self.assertAlmostEqual(both["areaRatio"], 1.0, places=3)
        self.assertLess(both["aspectDelta"], 0.01)
        self.assertEqual(Path(both["overlayPath"]).name, "compare-01-silhouette-01.png")
        self.assertTrue(Path(both["overlayPath"]).is_file())

        mixed = report["pairs"][1]["silhouette"]
        self.assertIs(mixed["available"], True)
        self.assertEqual(mixed["maskSource"], "mixed")
        self.assertEqual(mixed["reference"]["maskSource"], "explicit-mask")
        self.assertEqual(mixed["render"]["maskSource"], "border-background")
        self.assertLess(mixed["iou"], 1.0)
        self.assertEqual(Path(mixed["overlayPath"]).name, "compare-01-silhouette-02.png")

    def test_explicit_masks_enable_silhouette_for_solid_images_and_alpha_masks(self) -> None:
        out = self.root / "explicit-alpha" / "compare-01.jpg"
        report_path = self.root / "explicit-alpha" / "compare-01.json"
        overlay_dir = self.root / "explicit-alpha" / "overlays"
        pairs = [
            {
                "label": "solid images with explicit masks",
                "reference": str(self.red),
                "render": str(self.blue),
                "referenceMask": str(self.mask_ref_200),
                "renderMask": str(self.mask_render_alpha_300),
            }
        ]
        proc = self._run(
            "--out", out, "--report", report_path, "--pairs-json", json.dumps(pairs),
            "--overlay-dir", overlay_dir,
        )
        self.assertEqual(proc.returncode, 0, proc.stderr.decode("utf-8", "replace"))
        report = self._json_stdout(proc)
        silhouette = report["pairs"][0]["silhouette"]
        self.assertIs(silhouette["available"], True)
        self.assertEqual(silhouette["maskSource"], "explicit-mask")
        self.assertEqual(silhouette["reference"]["channel"], "luma")
        self.assertEqual(silhouette["render"]["channel"], "alpha")
        self.assertIs(silhouette["reference"]["sizeMatchesImage"], True)
        self.assertIs(silhouette["render"]["sizeMatchesImage"], True)
        self.assertAlmostEqual(silhouette["iou"], 1.0, places=3)
        self.assertAlmostEqual(silhouette["boundaryMeanPx"], 0.0, places=3)
        self.assertAlmostEqual(silhouette["areaRatio"], 1.0, places=3)
        self.assertLess(silhouette["aspectDelta"], 0.01)
        self.assertTrue(Path(silhouette["overlayPath"]).is_file())

    def test_explicit_masks_resolve_project_relative_paths_and_warn_on_size_mismatch(self) -> None:
        out = self.root / "explicit-relative" / "sheet.jpg"
        report_path = self.root / "explicit-relative" / "report.json"
        pairs = [
            {
                "label": "relative mask paths",
                "reference": "fixtures/red.png",
                "render": "fixtures/red.png",
                "referenceMask": "fixtures/mask_ref_200_scaled.png",
                "renderMask": "fixtures/mask_ref_200.png",
            }
        ]
        proc = self._run(
            "--out", out, "--report", report_path, "--project-dir", self.root,
            "--pairs-json", json.dumps(pairs), "--panel-width", "160", "--panel-height", "120",
        )
        self.assertEqual(proc.returncode, 0, proc.stderr.decode("utf-8", "replace"))
        report = self._json_stdout(proc)
        silhouette = report["pairs"][0]["silhouette"]
        self.assertEqual(silhouette["maskSource"], "explicit-mask")
        self.assertAlmostEqual(silhouette["iou"], 1.0, places=3)
        reference = silhouette["reference"]
        self.assertIs(reference["sizeMatchesImage"], False)
        self.assertEqual((reference["maskWidth"], reference["maskHeight"]), (400, 200))
        self._assert_same_path(reference["maskPath"], self.mask_ref_200_scaled)
        self._assert_same_path(silhouette["render"]["maskPath"], self.mask_ref_200)
        self.assertIs(silhouette["render"]["sizeMatchesImage"], True)
        self.assertEqual(len(report["warnings"]), 1)
        self.assertIn("pairs[0].referenceMask", report["warnings"][0])
        self.assertIn("400x200", report["warnings"][0])
        self.assertIn("200x100", report["warnings"][0])

    def test_explicit_mask_validation_errors_are_clear(self) -> None:
        out, report = self._error_target("explicit-mask-errors")
        base = {"reference": str(self.red), "render": str(self.red)}

        def pair_with(**extra: object) -> str:
            return json.dumps([{**base, **extra}])

        missing = self.root / "missing-mask.png"
        self._assert_cli_error(
            ["--out", out, "--report", report, "--pairs-json", pair_with(referenceMask=str(missing))],
            "pairs[0].referenceMask", "not found",
        )
        self._assert_cli_error(
            ["--out", out, "--report", report, "--pairs-json", pair_with(renderMask=str(self.corrupt))],
            "pairs[0].renderMask", "Cannot read",
        )
        self._assert_cli_error(
            ["--out", out, "--report", report, "--pairs-json", pair_with(referenceMask=str(self.root))],
            "pairs[0].referenceMask", "directory",
        )
        self._assert_cli_error(
            ["--out", out, "--report", report, "--pairs-json", pair_with(referenceMask=7)],
            "pairs[0].referenceMask", "non-empty string",
        )
        self._assert_cli_error(
            ["--out", out, "--report", report, "--pairs-json", pair_with(referenceMask="  ")],
            "pairs[0].referenceMask", "non-empty string",
        )
        self._assert_cli_error(
            ["--out", out, "--report", report, "--pairs-json", pair_with(referenceMask=str(self.mask_empty))],
            "pairs[0].referenceMask", "no usable foreground",
        )
        self._assert_cli_error(
            ["--out", out, "--report", report, "--pairs-json", pair_with(referenceMask=str(self.mask_full))],
            "pairs[0].referenceMask", "covers almost the whole image",
        )
        self._assert_cli_error(
            ["--out", out, "--report", report, "--pairs-json", pair_with(referenceMask=str(self.mask_gradient))],
            "pairs[0].referenceMask", "not a usable silhouette mask", "intermediate",
        )
        self.assertFalse(out.exists())
        self.assertFalse(report.exists())


if __name__ == "__main__":
    unittest.main()
