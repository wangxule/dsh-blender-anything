#!/usr/bin/env python3
"""Optional relative-only image grader for reference/render pairs.

Usage:
    python scripts/ba_grader.py --pairs-json '<json>' [--report <report.json>] \\
        [--project-dir DIR] [--iteration N] [--metrics ssim[,lpips,clip]] \\
        [--history <history.json>] [--disable-optional]
    python scripts/ba_grader.py --probe

--pairs-json is a JSON array of 1..6 {reference, render, label?, key?} objects. A pair
key identifies the same pair across iterations (defaults to the label, then the file
names). Relative paths resolve against --project-dir, otherwise the current working
directory.

Metrics:
  ssim   Always available with Pillow and NumPy. Whole-image grayscale SSIM after both
         images are resized to 256x256; higher means more similar.
  lpips  Optional: requires torch and lpips; lower means more similar.
  clip   Optional: requires torch and transformers plus CLIP weights; higher means
         more similar. Set BA_GRADER_CLIP_MODEL to choose the model id.

Optional metrics never fail the run: missing dependencies or runtime errors are
reported under "skipped" with a reason. Every value is relative-only: compare the same
pair across iterations only. There is no fidelity score and no pass/fail threshold; the
grader never closes acceptance gates. With --history, runs are appended to a
schemaVersion 1 history file and the report adds same-pair, earlier-iteration
comparisons only.
"""

from __future__ import annotations

import argparse
import importlib.util
import json
import os
import sys
import tempfile
from datetime import datetime, timezone
from typing import Any, Sequence

import numpy as np
from PIL import Image, ImageOps

GRADER_SCHEMA_VERSION = 1
HISTORY_SCHEMA_VERSION = 1
MAX_PAIRS = 6
SSIM_SIZE = 256
SSIM_WINDOW = 11
SSIM_SIGMA = 1.5
SSIM_K1 = 0.01
SSIM_K2 = 0.03
SUPPORTED_METRICS = ("ssim", "lpips", "clip")
OPTIONAL_METRIC_DEPS = {"lpips": ("torch", "lpips"), "clip": ("torch", "transformers")}
OPTIONAL_DEPENDENCY_NAMES = ("torch", "lpips", "transformers")

NOTE = (
    "Relative-only diagnostics for the same pair across iterations. Values are not "
    "fidelity, not an accuracy score, and there is no pass/fail threshold. The grader "
    "is optional and never closes acceptance gates."
)
HISTORY_NOTE = (
    "SchemaVersion 1 grader run history: per-run pair metrics only. Same-pair, "
    "earlier-iteration comparisons are derived from these runs; there is no aggregate score."
)

try:
    RESAMPLE_LANCZOS = Image.Resampling.LANCZOS
except AttributeError:  # Pillow < 9.1
    RESAMPLE_LANCZOS = Image.LANCZOS


class GraderError(Exception):
    """An expected, user-facing error: reported as JSON on stdout with exit code 2."""


class MetricSkipped(Exception):
    """An optional metric is unavailable; the run continues and records the reason."""


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def _round(value: float, digits: int = 6) -> float:
    rounded = round(float(value), digits)
    return 0.0 if rounded == 0 else rounded


def _abspath(value: str) -> str:
    return os.path.abspath(value)


def _require_path(value: Any, where: str, base_dir: str | None = None) -> str:
    if not isinstance(value, str) or not value.strip():
        raise GraderError(f"{where} must be a non-empty string path")
    candidate = value if os.path.isabs(value) else os.path.join(base_dir, value) if base_dir else value
    return _abspath(candidate)


def _parse_json_arg(raw: str, flag: str) -> Any:
    try:
        return json.loads(raw)
    except json.JSONDecodeError as exc:
        raise GraderError(f"{flag} is not valid JSON: {exc}") from None


def _load_rgb(path: str, role: str) -> Image.Image:
    if not os.path.exists(path):
        raise GraderError(f"{role} image not found: {path}")
    if os.path.isdir(path):
        raise GraderError(f"{role} path is a directory, not an image file: {path}")
    try:
        with Image.open(path) as handle:
            handle.load()
            image = ImageOps.exif_transpose(handle).convert("RGB")
    except Exception as exc:  # Pillow raises several unrelated exception types for bad files.
        raise GraderError(f"Cannot read {role} image {path}: {exc}") from None
    return image


def _parse_metrics(raw: str) -> list[str]:
    names: list[str] = []
    for part in str(raw).split(","):
        name = part.strip().lower()
        if not name:
            continue
        if name not in SUPPORTED_METRICS:
            raise GraderError(f"Unknown grader metric '{name}'. Supported metrics: {', '.join(SUPPORTED_METRICS)}")
        if name not in names:
            names.append(name)
    if not names:
        raise GraderError("--metrics must name at least one metric: " + ", ".join(SUPPORTED_METRICS))
    return names


def _parse_iteration(raw: Any) -> int | None:
    if raw is None:
        return None
    if isinstance(raw, bool) or not isinstance(raw, int) or raw < 1:
        raise GraderError("--iteration must be a positive integer")
    return raw


def _parse_pairs(raw: str, base_dir: str | None) -> list[dict[str, Any]]:
    data = _parse_json_arg(raw, "--pairs-json")
    if not isinstance(data, list):
        raise GraderError("--pairs-json must be a JSON array of {reference, render, label?, key?} objects")
    if len(data) == 0:
        raise GraderError("--pairs-json must contain at least 1 pair (got 0)")
    if len(data) > MAX_PAIRS:
        raise GraderError(f"--pairs-json accepts at most {MAX_PAIRS} pairs (got {len(data)})")
    pairs: list[dict[str, Any]] = []
    seen_keys: dict[str, int] = {}
    for index, entry in enumerate(data):
        where = f"pairs[{index}]"
        if not isinstance(entry, dict):
            raise GraderError(f"{where} must be an object with reference and render paths")
        reference = _require_path(entry.get("reference"), f"{where}.reference", base_dir)
        render = _require_path(entry.get("render"), f"{where}.render", base_dir)
        label_raw = entry.get("label")
        if label_raw is not None and not isinstance(label_raw, str):
            raise GraderError(f"{where}.label must be a string when present")
        label_given = isinstance(label_raw, str) and bool(label_raw.strip())
        label = " ".join(label_raw.split()) if label_given else f"Pair {index + 1}"
        key_raw = entry.get("key") if entry.get("key") is not None else entry.get("id")
        if key_raw is not None and (not isinstance(key_raw, str) or not key_raw.strip()):
            raise GraderError(f"{where}.key must be a non-empty string when present")
        if isinstance(key_raw, str):
            key = " ".join(key_raw.split())
        elif label_given:
            key = label
        else:
            key = f"{os.path.basename(reference)} -> {os.path.basename(render)}"
        if len(key) > 160:
            raise GraderError(f"{where}.key must be at most 160 characters")
        if key in seen_keys:
            raise GraderError(f"{where}.key duplicates pairs[{seen_keys[key]}].key: {key!r}. Every pair needs a unique key.")
        seen_keys[key] = index
        pairs.append({"index": index + 1, "key": key, "label": label, "reference": reference, "render": render})
    return pairs


# ---------------------------------------------------------------------------
# Optional dependency probing and metric capabilities
# ---------------------------------------------------------------------------

def _probe_dependencies() -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []
    for name in OPTIONAL_DEPENDENCY_NAMES:
        try:
            spec = importlib.util.find_spec(name)
        except Exception as exc:  # pragma: no cover - defensive around a broken install
            items.append({"name": name, "available": False, "reason": f"probe failed: {exc}"})
            continue
        item: dict[str, Any] = {"name": name, "available": spec is not None}
        if spec is not None:
            try:
                from importlib import metadata
                item["version"] = metadata.version(name)
            except Exception:  # package metadata is best-effort
                pass
        items.append(item)
    return items


def _metric_capabilities(dependencies: list[dict[str, Any]] | None = None) -> dict[str, dict[str, Any]]:
    deps = {item["name"]: item for item in (dependencies if dependencies is not None else _probe_dependencies())}
    capabilities: dict[str, dict[str, Any]] = {
        "ssim": {
            "available": True,
            "kind": "classic",
            "relativeOnly": True,
            "dependencies": [],
            "direction": "higher-is-more-similar",
            "method": "ssim-grayscale-256x256",
        }
    }
    for name, required in OPTIONAL_METRIC_DEPS.items():
        missing = [dep for dep in required if not deps.get(dep, {}).get("available")]
        item: dict[str, Any] = {
            "available": not missing,
            "kind": "ml",
            "relativeOnly": True,
            "dependencies": list(required),
            "direction": "lower-is-more-similar" if name == "lpips" else "higher-is-more-similar",
        }
        if missing:
            item["reason"] = "optional dependency not installed: " + ", ".join(missing)
        capabilities[name] = item
    return capabilities


def _probe_payload() -> dict[str, Any]:
    dependencies = _probe_dependencies()
    return {
        "ok": True,
        "schemaVersion": GRADER_SCHEMA_VERSION,
        "mode": "probe",
        "metrics": _metric_capabilities(dependencies),
        "optionalDependencies": dependencies,
        "note": NOTE,
        "python": sys.version.split()[0],
    }


# ---------------------------------------------------------------------------
# SSIM (always available with Pillow + NumPy)
# ---------------------------------------------------------------------------

def _gaussian_kernel() -> np.ndarray:
    coordinates = np.arange(SSIM_WINDOW, dtype=np.float64) - (SSIM_WINDOW - 1) / 2.0
    kernel = np.exp(-(coordinates ** 2) / (2.0 * SSIM_SIGMA ** 2))
    return kernel / kernel.sum()


def _blur(matrix: np.ndarray, kernel: np.ndarray) -> np.ndarray:
    radius = len(kernel) // 2
    padded = np.pad(matrix, ((0, 0), (radius, radius)), mode="reflect")
    horizontal = np.lib.stride_tricks.sliding_window_view(padded, len(kernel), axis=1) @ kernel
    padded_vertical = np.pad(horizontal, ((radius, radius), (0, 0)), mode="reflect")
    return np.lib.stride_tricks.sliding_window_view(padded_vertical, len(kernel), axis=0) @ kernel


def _ssim_from_gray(first: np.ndarray, second: np.ndarray) -> float:
    """Wang et al. SSIM with an 11x11 Gaussian window (sigma 1.5) on 0-255 grayscale."""
    kernel = _gaussian_kernel()
    mu_one = _blur(first, kernel)
    mu_two = _blur(second, kernel)
    mu_one_sq = mu_one * mu_one
    mu_two_sq = mu_two * mu_two
    mu_one_two = mu_one * mu_two
    sigma_one_sq = _blur(first * first, kernel) - mu_one_sq
    sigma_two_sq = _blur(second * second, kernel) - mu_two_sq
    sigma_one_two = _blur(first * second, kernel) - mu_one_two
    c_one = (SSIM_K1 * 255.0) ** 2
    c_two = (SSIM_K2 * 255.0) ** 2
    numerator = (2.0 * mu_one_two + c_one) * (2.0 * sigma_one_two + c_two)
    denominator = (mu_one_sq + mu_two_sq + c_one) * (sigma_one_sq + sigma_two_sq + c_two)
    value = float(np.mean(numerator / denominator))
    return max(-1.0, min(1.0, value))


def _ssim_pair(reference: Image.Image, render: Image.Image) -> float:
    def gray(image: Image.Image) -> np.ndarray:
        small = ImageOps.grayscale(image).resize((SSIM_SIZE, SSIM_SIZE), RESAMPLE_LANCZOS)
        return np.asarray(small, dtype=np.float64)

    return _ssim_from_gray(gray(reference), gray(render))


# ---------------------------------------------------------------------------
# Optional ML metrics (never required; any failure becomes a skip with a reason)
# ---------------------------------------------------------------------------

def _require_optional_dependencies(metric: str) -> None:
    missing = [name for name in OPTIONAL_METRIC_DEPS[metric] if importlib.util.find_spec(name) is None]
    if missing:
        raise MetricSkipped("optional dependency not installed: " + ", ".join(missing))


def _lpips_tensor(image: Image.Image, torch: Any) -> Any:
    small = image.resize((SSIM_SIZE, SSIM_SIZE), RESAMPLE_LANCZOS)
    array = np.asarray(small, dtype=np.float32) / 127.5 - 1.0
    return torch.from_numpy(array).permute(2, 0, 1).unsqueeze(0)


def compute_lpips(pair_images: Sequence[tuple[Image.Image, Image.Image]]) -> list[float]:
    """LPIPS distance for each pair (lower = more similar); raises MetricSkipped when unavailable."""
    _require_optional_dependencies("lpips")
    try:
        import torch
        import lpips
    except Exception as exc:
        raise MetricSkipped(f"optional dependency import failed: {type(exc).__name__}: {exc}") from None
    try:
        model = lpips.LPIPS(net="alex", verbose=False)
        model.eval()
        values: list[float] = []
        with torch.no_grad():
            for reference, render in pair_images:
                value = model(_lpips_tensor(reference, torch), _lpips_tensor(render, torch))
                values.append(float(value.item()))
        return values
    except Exception as exc:
        raise MetricSkipped(f"LPIPS could not run: {type(exc).__name__}: {exc}") from None


def compute_clip(pair_images: Sequence[tuple[Image.Image, Image.Image]]) -> list[float]:
    """CLIP image-embedding cosine similarity (higher = more similar); raises MetricSkipped when unavailable."""
    _require_optional_dependencies("clip")
    try:
        import torch
        from transformers import CLIPModel, CLIPProcessor
    except Exception as exc:
        raise MetricSkipped(f"optional dependency import failed: {type(exc).__name__}: {exc}") from None
    model_id = os.environ.get("BA_GRADER_CLIP_MODEL", "openai/clip-vit-base-patch32")
    try:
        model = CLIPModel.from_pretrained(model_id)
        processor = CLIPProcessor.from_pretrained(model_id)
        model.eval()
        values: list[float] = []
        with torch.no_grad():
            for reference, render in pair_images:
                inputs = processor(images=[reference, render], return_tensors="pt")
                features = model.get_image_features(**inputs)
                features = features / features.norm(dim=-1, keepdim=True)
                values.append(float((features[0] * features[1]).sum().item()))
        return values
    except Exception as exc:
        raise MetricSkipped(f"CLIP could not run with model {model_id}: {type(exc).__name__}: {exc}") from None


METRIC_DIRECTIONS = {
    "ssim": "higher-is-more-similar",
    "lpips": "lower-is-more-similar",
    "clip": "higher-is-more-similar",
}
METRIC_METHODS = {
    "ssim": "ssim-grayscale-256x256",
    "lpips": "lpips-alex-256x256",
    "clip": "clip-image-cosine",
}
METRIC_NOTES = {
    "ssim": "Relative-only whole-image similarity after grayscale 256x256 resize; compare the same pair across iterations, not fidelity and not a pass threshold.",
    "lpips": "Relative-only optional LPIPS distance; lower is more similar. Compare the same pair across iterations only.",
    "clip": "Relative-only optional CLIP image cosine similarity; higher is more similar. Compare the same pair across iterations only.",
}


def _metric_record(metric: str, value: float) -> dict[str, Any]:
    return {
        "value": _round(value),
        "relativeOnly": True,
        "direction": METRIC_DIRECTIONS[metric],
        "method": METRIC_METHODS[metric],
        "note": METRIC_NOTES[metric],
    }


# ---------------------------------------------------------------------------
# History and same-pair across-iteration comparisons
# ---------------------------------------------------------------------------

def _read_history(path: str) -> dict[str, Any]:
    if not os.path.exists(path):
        return {"schemaVersion": HISTORY_SCHEMA_VERSION, "updatedAt": None, "note": HISTORY_NOTE, "runs": []}
    try:
        with open(path, "r", encoding="utf-8") as handle:
            raw = json.load(handle)
    except Exception as exc:
        raise GraderError(f"Cannot read grader history {path}: {exc}") from None
    if not isinstance(raw, dict) or raw.get("schemaVersion") != HISTORY_SCHEMA_VERSION or not isinstance(raw.get("runs"), list):
        raise GraderError(f"Grader history {path} is not a schemaVersion {HISTORY_SCHEMA_VERSION} history file")
    raw.setdefault("note", HISTORY_NOTE)
    return raw


def _build_comparisons(
    runs: Sequence[Any],
    report_pairs: Sequence[dict[str, Any]],
    iteration: int | None,
    run_id: str,
) -> list[dict[str, Any]]:
    """Compare a pair only with the same pair key + reference file on an earlier iteration."""
    if iteration is None:
        return []
    comparisons: list[dict[str, Any]] = []
    for pair in report_pairs:
        for metric, record in pair["metrics"].items():
            best: tuple[tuple[int, str], dict[str, Any], float] | None = None
            for run in runs:
                if not isinstance(run, dict):
                    continue
                previous_iteration = run.get("iteration")
                if isinstance(previous_iteration, bool) or not isinstance(previous_iteration, int):
                    continue
                if previous_iteration >= iteration:
                    continue
                previous_pairs = run.get("pairs") if isinstance(run.get("pairs"), list) else []
                for previous_pair in previous_pairs:
                    if not isinstance(previous_pair, dict) or previous_pair.get("key") != pair["key"]:
                        continue
                    if previous_pair.get("reference") != pair["reference"]:
                        continue
                    previous_metrics = previous_pair.get("metrics") if isinstance(previous_pair.get("metrics"), dict) else {}
                    previous_metric = previous_metrics.get(metric)
                    previous_value = previous_metric.get("value") if isinstance(previous_metric, dict) else previous_metric
                    if isinstance(previous_value, bool) or not isinstance(previous_value, (int, float)):
                        continue
                    candidate = (previous_iteration, str(run.get("runId", "")))
                    if best is None or candidate >= best[0]:
                        best = (candidate, run, float(previous_value))
            if best is None:
                continue
            _, previous_run, previous_value = best
            comparisons.append(
                {
                    "key": pair["key"],
                    "label": pair["label"],
                    "metric": metric,
                    "previousRunId": previous_run.get("runId"),
                    "previousIteration": previous_run.get("iteration"),
                    "previousValue": _round(previous_value),
                    "currentRunId": run_id,
                    "currentIteration": iteration,
                    "currentValue": record["value"],
                    "delta": _round(record["value"] - previous_value),
                    "direction": record.get("direction", METRIC_DIRECTIONS.get(metric, "higher-is-more-similar")),
                    "note": "Same-pair, same-reference across-iteration comparison only; relative diagnostic, not fidelity and not a pass threshold.",
                }
            )
    return comparisons


# ---------------------------------------------------------------------------
# IO and command entry point
# ---------------------------------------------------------------------------

def _write_json_atomic(path: str, value: dict[str, Any], label: str) -> None:
    parent = os.path.dirname(path) or os.curdir
    try:
        os.makedirs(parent, exist_ok=True)
    except OSError as exc:
        raise GraderError(f"Cannot create directory for {label} {path}: {exc}") from None
    text = json.dumps(value, ensure_ascii=False, indent=2, allow_nan=False) + "\n"
    temp_path: str | None = None
    try:
        handle, temp_path = tempfile.mkstemp(prefix=".ba_grader_", suffix=".tmp", dir=parent)
        with os.fdopen(handle, "w", encoding="utf-8") as stream:
            stream.write(text)
        os.replace(temp_path, path)
        temp_path = None
    except OSError as exc:
        raise GraderError(f"Cannot write {label} {path}: {exc}") from None
    finally:
        if temp_path is not None:
            try:
                os.unlink(temp_path)
            except OSError:
                pass


def _run_grade(args: argparse.Namespace) -> dict[str, Any]:
    if args.pairs_json is None:
        raise GraderError("Grade mode requires --pairs-json (or use --probe).")
    report_path = _abspath(args.report) if getattr(args, "report", None) else None
    history_path = _abspath(args.history) if getattr(args, "history", None) else None
    if report_path and history_path and os.path.normcase(report_path) == os.path.normcase(history_path):
        raise GraderError("--report and --history must point to different files")
    metrics_requested = _parse_metrics(args.metrics)
    iteration = _parse_iteration(args.iteration)
    project_dir = _abspath(args.project_dir) if getattr(args, "project_dir", None) else None
    pairs = _parse_pairs(args.pairs_json, project_dir)
    pair_images = [
        (
            _load_rgb(pair["reference"], f"pairs[{pair['index'] - 1}].reference"),
            _load_rgb(pair["render"], f"pairs[{pair['index'] - 1}].render"),
        )
        for pair in pairs
    ]
    dependencies = _probe_dependencies()
    capabilities = _metric_capabilities(dependencies)

    skipped: list[dict[str, Any]] = []
    computed: dict[str, list[float]] = {}
    disabled = bool(getattr(args, "disable_optional", False))
    for metric in metrics_requested:
        if metric == "ssim":
            computed["ssim"] = [_ssim_pair(reference, render) for reference, render in pair_images]
            continue
        if disabled:
            skipped.append({"metric": metric, "reason": "optional ML metric disabled by --disable-optional"})
            continue
        capability = capabilities[metric]
        if not capability.get("available"):
            skipped.append({"metric": metric, "reason": capability.get("reason", "optional metric unavailable")})
            continue
        try:
            if metric == "lpips":
                values = compute_lpips(pair_images)
            elif metric == "clip":
                values = compute_clip(pair_images)
            else:
                raise MetricSkipped(f"unknown optional metric {metric}")
            if len(values) != len(pairs):
                raise MetricSkipped(f"{metric} returned {len(values)} value(s) for {len(pairs)} pair(s)")
        except MetricSkipped as exc:
            skipped.append({"metric": metric, "reason": str(exc)})
            continue
        except Exception as exc:  # pragma: no cover - defensive around an optional metric
            skipped.append({"metric": metric, "reason": f"{metric} failed: {type(exc).__name__}: {exc}"})
            continue
        computed[metric] = values

    metrics_computed = [metric for metric in metrics_requested if metric in computed]
    report_pairs: list[dict[str, Any]] = []
    for index, pair in enumerate(pairs):
        pair_metrics: dict[str, Any] = {}
        for metric in metrics_requested:
            if metric in computed:
                pair_metrics[metric] = _metric_record(metric, computed[metric][index])
        report_pairs.append(
            {
                "index": pair["index"],
                "key": pair["key"],
                "label": pair["label"],
                "reference": pair["reference"],
                "render": pair["render"],
                "metrics": pair_metrics,
            }
        )

    created_at = _now_iso()
    run_id: str | None = None
    comparisons: list[dict[str, Any]] = []
    history_state: dict[str, Any] | None = None
    if history_path is None:
        comparison_note = "No --history path was supplied, so no across-iteration comparisons were computed."
    else:
        history_state = _read_history(history_path)
        run_id = f"run-{len(history_state['runs']) + 1:04d}"
        comparisons = _build_comparisons(history_state["runs"], report_pairs, iteration, run_id)
        if iteration is None:
            comparison_note = "No integer --iteration was supplied, so this run was recorded without across-iteration comparisons."
        else:
            comparison_note = (
                "Comparisons exist only for the same pair key, same reference file and same metric on an "
                "earlier iteration; no cross-pair or aggregate score is produced."
            )

    warnings = [f"{item['metric']} skipped: {item['reason']}" for item in skipped]
    report: dict[str, Any] = {
        "ok": True,
        "schemaVersion": GRADER_SCHEMA_VERSION,
        "mode": "grade",
        "createdAt": created_at,
        "projectDir": project_dir,
        "iteration": iteration,
        "runId": run_id,
        "metricsRequested": metrics_requested,
        "metricsComputed": metrics_computed,
        "pairs": report_pairs,
        "comparisons": comparisons,
        "skipped": skipped,
        "optionalDependencies": dependencies,
        "capabilities": capabilities,
        "comparisonNote": comparison_note,
        "warnings": warnings,
        "historyPath": history_path,
        "note": NOTE,
    }
    if report_path:
        _write_json_atomic(report_path, report, "grader report")
    if history_state is not None and history_path is not None and run_id is not None:
        history_state["runs"].append(
            {
                "runId": run_id,
                "at": created_at,
                "iteration": iteration,
                "metricsRequested": metrics_requested,
                "metricsComputed": metrics_computed,
                "skipped": skipped,
                "pairs": report_pairs,
            }
        )
        history_state["updatedAt"] = created_at
        _write_json_atomic(history_path, history_state, "grader history")
    return report


def _build_parser() -> argparse.ArgumentParser:
    class _Parser(argparse.ArgumentParser):
        def error(self, message: str) -> None:
            raise GraderError(message)

    parser = _Parser(
        prog="ba_grader.py",
        description="Optional relative-only SSIM/LPIPS/CLIP diagnostics for reference/render pairs.",
    )
    parser.add_argument("--probe", action="store_true", help="print optional dependency and metric availability, then exit")
    parser.add_argument("--pairs-json", metavar="JSON", help="JSON array of 1..6 {reference, render, label?, key?} pairs")
    parser.add_argument("--report", metavar="JSON", help="optional output path for the grading report JSON")
    parser.add_argument("--project-dir", metavar="DIR", help="directory for resolving relative image paths (default: current working directory)")
    parser.add_argument("--iteration", type=int, help="positive build iteration for this run (enables across-iteration comparisons)")
    parser.add_argument("--metrics", default="ssim", metavar="LIST", help="comma-separated metrics: ssim (default), lpips, clip")
    parser.add_argument("--history", metavar="JSON", help="append this run to a schemaVersion 1 grader history JSON file")
    parser.add_argument("--disable-optional", action="store_true", help="soft-skip optional ML metrics even when their dependencies are installed")
    return parser


def _emit(payload: dict[str, Any]) -> None:
    line = json.dumps(payload, ensure_ascii=True, allow_nan=False)
    try:
        sys.stdout.write(line + "\n")
        sys.stdout.flush()
    except (BrokenPipeError, OSError):
        pass


def main(argv: Sequence[str] | None = None) -> int:
    try:
        args = _build_parser().parse_args(argv)
        report = _probe_payload() if args.probe else _run_grade(args)
    except GraderError as exc:
        _emit({"ok": False, "error": str(exc)})
        return 2
    except KeyboardInterrupt:
        _emit({"ok": False, "error": "Interrupted"})
        return 2
    except Exception as exc:  # Never let a traceback masquerade as a successful run.
        _emit({"ok": False, "error": f"Unexpected error: {type(exc).__name__}: {exc}"})
        return 2
    _emit(report)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
