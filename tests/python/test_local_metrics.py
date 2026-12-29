"""Tests for scripts/ba_local_metrics.py argument normalization (pure Python)."""

from __future__ import annotations

import importlib.util
import unittest
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
SCRIPT = REPO_ROOT / "scripts" / "ba_local_metrics.py"
_SPEC = importlib.util.spec_from_file_location("ba_local_metrics_under_test", SCRIPT)
assert _SPEC is not None and _SPEC.loader is not None
ba_local_metrics = importlib.util.module_from_spec(_SPEC)
_SPEC.loader.exec_module(ba_local_metrics)


class NormalizePartsTests(unittest.TestCase):
    def test_preserves_exact_part_ids_and_object_names(self):
        parts = ba_local_metrics._normalize_parts(
            [{"id": "base", "objects": [" Base ", "  Trim"], "rotation_deg": [0, 0, 30]}]
        )
        self.assertEqual(parts[0]["id"], "base")
        self.assertEqual(parts[0]["objects"], [" Base ", "  Trim"])
        self.assertEqual(parts[0]["rotation_deg"], [0.0, 0.0, 30.0])

    def test_rejects_blank_ids_and_falls_back_for_blank_objects(self):
        with self.assertRaisesRegex(ValueError, "id must be a non-empty string"):
            ba_local_metrics._normalize_parts([{"id": "   "}])
        self.assertEqual(
            ba_local_metrics._normalize_parts([{"id": "base", "objects": ["  "] }]),
            [{"id": "base", "objects": ["base"], "rotation_deg": [0.0, 0.0, 0.0]}],
        )

    def test_rejects_duplicate_ids_and_invalid_rotations(self):
        with self.assertRaisesRegex(ValueError, "duplicated"):
            ba_local_metrics._normalize_parts([{"id": "base"}, {"id": "base"}])
        for rotation in ([0, 0], [0, 0, 1, 2], [0, 0, "30"], [0, 0, float("nan")], [0, True, 0]):
            with self.subTest(rotation=rotation), self.assertRaisesRegex(ValueError, "three finite numbers"):
                ba_local_metrics._normalize_parts([{"id": "base", "rotation_deg": rotation}])


if __name__ == "__main__":
    unittest.main()
