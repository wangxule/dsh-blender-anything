#!/usr/bin/env python3
"""Reference material palette sampler for dsh-blender-anything.

Sample median sRGB colours from explicit normalized regions of a reference
image or detail crop, and/or find the dominant non-background swatches. The
report converts sRGB to scene-linear RGB for a Principled BSDF Base Color
starting point and emits a ready-to-paste plan evidence snippet.

This is evidence guidance only: the script never reads or writes plan.json.
Reference pixels show lit appearance, not measured albedo or roughness.

CLI::

    python scripts/ba_palette.py --image <png|jpg> [--regions JSON]
        [--max-swatches 5] [--out report.json] [--source-id image-01-detail-01]

Prints one JSON document to stdout. Exit code 0 on success, 2 on handled errors.
"""

from __future__ import annotations

import argparse
import json
import math
import os
import statistics
import sys
from collections import Counter
from typing import Any, Iterable, Sequence

from PIL import Image


SCHEMA_VERSION = 1
DEFAULT_MAX_SWATCHES = 5
MAX_SWATCHES_LIMIT = 12
DEFAULT_BORDER_TOLERANCE = 24
DEFAULT_MIN_SHARE = 0.01
DEFAULT_MAX_SAMPLE_PIXELS = 120000
MERGE_DISTANCE = 48.0
BORDER_DETECT_COVERAGE = 0.70
UNIFORM_MEAN_DEV = 8.0
MODERATE_MEAN_DEV = 20.0
PBR_REFERENCE = "skills/blender-anything/references/pbr-values.md"


class PaletteError(Exception):
    """Handled validation error, reported as a single JSON error document."""


# ---------------------------------------------------------------------------
# Colour helpers
# ---------------------------------------------------------------------------


def srgb_to_linear(rgb: Sequence[float]) -> list[float]:
    """Convert 0-255 sRGB channels to scene-linear RGB (IEC 61966-2-1 EOTF)."""
    result = []
    for value in rgb:
        channel = max(0.0, min(1.0, float(value) / 255.0))
        if channel <= 0.04045:
            result.append(round(channel / 12.92, 6))
        else:
            result.append(round(((channel + 0.055) / 1.055) ** 2.4, 6))
    return result


def rgb_to_hex(rgb: Sequence[float]) -> str:
    """Return an uppercase #RRGGBB string for 0-255 channels."""
    channels = [int(max(0, min(255, round(float(value))))) for value in rgb[:3]]
    return "#%02X%02X%02X" % tuple(channels)


def _median_rgb(pixels: Sequence[tuple[int, int, int]]) -> list[int]:
    """Per-channel median of 0-255 RGB pixels (rounded to integers)."""
    return [
        int(round(statistics.median(pixel[channel] for pixel in pixels)))
        for channel in range(3)
    ]


def _uniformity(pixels: Sequence[tuple[int, int, int]], median: Sequence[int]) -> dict[str, Any]:
    """Mean absolute deviation from the median (0-255 units) and a plain level."""
    if not pixels:
        return {"meanAbsDeviation": 0.0, "level": "uniform", "pixels": 0}
    total = 0.0
    for pixel in pixels:
        total += (
            abs(pixel[0] - median[0]) + abs(pixel[1] - median[1]) + abs(pixel[2] - median[2])
        ) / 3.0
    mean_deviation = total / len(pixels)
    if mean_deviation <= UNIFORM_MEAN_DEV:
        level = "uniform"
    elif mean_deviation <= MODERATE_MEAN_DEV:
        level = "moderate"
    else:
        level = "noisy"
    return {
        "meanAbsDeviation": round(mean_deviation, 2),
        "level": level,
        "pixels": len(pixels),
    }


def _roughness_guidance() -> dict[str, Any]:
    """Plausible starting point for roughness; never a measured value."""
    return {
        "startingPoint": 0.5,
        "plausibleRange": [0.35, 0.65],
        "confidence": "low",
        "basis": (
            "Blender Principled BSDF defaults: Roughness 0.5, Metallic 0.0. "
            "0.35-0.65 is a conservative starting band for an unknown dielectric."
        ),
        "byMaterialClass": (
            "Use references/pbr-values.md for class ranges: matte rubber 0.8-0.95, "
            "painted/metal 0.25-0.45, unvarnished wood 0.6-0.8, glass 0.0-0.05."
        ),
        "note": (
            "A photo swatch shows lighting, not physical roughness or metallic. "
            "Treat these values as a starting point for render comparison, never as measured data."
        ),
    }


def _colour_fields(median: Sequence[int]) -> dict[str, Any]:
    """Derive hex, sRGB, scene-linear, Base Color and starting Principled values."""
    rgb = [int(value) for value in median[:3]]
    linear = srgb_to_linear(rgb)
    return {
        "medianRgb": rgb,
        "hex": rgb_to_hex(rgb),
        "srgb": [round(value / 255.0, 4) for value in rgb],
        "linear": linear,
        "baseColor": [linear[0], linear[1], linear[2], 1.0],
        "suggestedPrincipled": {
            "baseColor": [linear[0], linear[1], linear[2], 1.0],
            "roughness": 0.5,
            "metallic": 0.0,
        },
        "roughnessGuidance": {
            "startingPoint": 0.5,
            "plausibleRange": [0.35, 0.65],
            "confidence": "low",
        },
    }


# ---------------------------------------------------------------------------
# Region validation
# ---------------------------------------------------------------------------


def validate_regions(raw: Any) -> list[dict[str, Any]]:
    """Validate explicit normalized regions: [x0,y0,x1,y1] in 0..1 with x0<x1, y0<y1.

    Accepts a JSON string, a single region object, a list of objects with
    x0/y0/x1/y1 or box:[x0,y0,x1,y1], or a list of four-number arrays.
    """
    if raw is None:
        return []
    if isinstance(raw, str):
        if not raw.strip():
            return []
        try:
            raw = json.loads(raw)
        except Exception as exc:
            raise PaletteError("--regions is not valid JSON: %s" % exc) from None
    if isinstance(raw, dict):
        raw = [raw]
    if not isinstance(raw, list):
        raise PaletteError("--regions must be a JSON array of normalized regions")
    regions = []
    for index, item in enumerate(raw):
        label = None
        if isinstance(item, dict):
            if item.get("label") is not None:
                label = str(item["label"]).strip()[:80] or None
            elif item.get("name") is not None:
                label = str(item["name"]).strip()[:80] or None
            if all(key in item for key in ("x0", "y0", "x1", "y1")):
                values = [item["x0"], item["y0"], item["x1"], item["y1"]]
            elif all(key in item for key in ("x", "y", "w", "h")):
                try:
                    values = [
                        float(item["x"]),
                        float(item["y"]),
                        float(item["x"]) + float(item["w"]),
                        float(item["y"]) + float(item["h"]),
                    ]
                except (TypeError, ValueError):
                    raise PaletteError("regions[%d] x, y, w, h must be finite numbers" % index) from None
            elif isinstance(item.get("box"), (list, tuple)) and len(item["box"]) == 4:
                values = list(item["box"])
            else:
                raise PaletteError(
                    "regions[%d] must have x0, y0, x1, y1; x, y, w, h; or box:[x0,y0,x1,y1]" % index
                )
        elif isinstance(item, (list, tuple)) and len(item) == 4:
            values = list(item)
        else:
            raise PaletteError("regions[%d] must be an object or [x0, y0, x1, y1]" % index)
        numbers = []
        for value in values:
            if isinstance(value, bool) or not isinstance(value, (int, float)):
                raise PaletteError("regions[%d] x0/y0/x1/y1 must be finite numbers between 0 and 1" % index)
            number = float(value)
            if not math.isfinite(number):
                raise PaletteError("regions[%d] x0/y0/x1/y1 must be finite numbers between 0 and 1" % index)
            numbers.append(number)
        x0, y0, x1, y1 = numbers
        if not (0.0 <= x0 < x1 <= 1.0 and 0.0 <= y0 < y1 <= 1.0):
            raise PaletteError(
                "regions[%d] must satisfy 0 <= x0 < x1 <= 1 and 0 <= y0 < y1 <= 1; got %s"
                % (index, numbers),
            )
        region = {"x0": x0, "y0": y0, "x1": x1, "y1": y1}
        if label:
            region["label"] = label
        regions.append(region)
    if len(regions) > 8:
        raise PaletteError("At most 8 explicit regions per call are supported (got %d)" % len(regions))
    return regions


# ---------------------------------------------------------------------------
# Image sampling
# ---------------------------------------------------------------------------


def _pixel_list(image: Image.Image) -> list[tuple[int, int, int]]:
    """Return RGB pixel tuples without relying on Pillow's deprecated getdata()."""
    getter = getattr(image, "get_flattened_data", None)
    if getter is not None:
        return list(getter())
    return list(image.getdata())


def _read_rgb(image_path: str) -> tuple[Image.Image, str]:
    try:
        with Image.open(image_path) as opened:
            opened.load()
            mode = opened.mode
            rgb = opened.convert("RGB")
    except Exception as exc:
        raise PaletteError("Could not read image %s: %s" % (image_path, exc)) from None
    return rgb, mode


def _sample_region_pixels(
    rgb: Image.Image, region: dict[str, Any], max_sample_pixels: int
) -> tuple[list[tuple[int, int, int]], list[int], bool]:
    """Crop one normalized region and return (sampled pixels, pixel box, sampled)."""
    width, height = rgb.size
    left = max(0, min(width - 1, int(math.floor(region["x0"] * width))))
    top = max(0, min(height - 1, int(math.floor(region["y0"] * height))))
    right = max(left + 1, min(width, int(math.ceil(region["x1"] * width))))
    bottom = max(top + 1, min(height, int(math.ceil(region["y1"] * height))))
    crop = rgb.crop((left, top, right, bottom))
    pixels = _pixel_list(crop)
    sampled = False
    if len(pixels) > max_sample_pixels:
        step = int(math.ceil(len(pixels) / float(max_sample_pixels)))
        pixels = pixels[::step]
        sampled = True
    return pixels, [left, top, right, bottom], sampled


def _sample_for_swatches(
    rgb: Image.Image, max_sample_pixels: int
) -> tuple[list[tuple[int, int, int]], int, int, bool]:
    """Return (pixels, sampled_width, sampled_height, reduced) for swatch analysis."""
    width, height = rgb.size
    total = width * height
    if total <= max_sample_pixels:
        return _pixel_list(rgb), width, height, False
    scale = math.sqrt(float(max_sample_pixels) / float(total))
    sampled_width = max(1, int(round(width * scale)))
    sampled_height = max(1, int(round(height * scale)))
    reduced = rgb.resize((sampled_width, sampled_height), Image.Resampling.NEAREST)
    return _pixel_list(reduced), sampled_width, sampled_height, True


def _border_background(
    pixels: Sequence[tuple[int, int, int]], width: int, height: int, tolerance: int
) -> tuple[dict[str, Any], list[tuple[int, int, int]]]:
    """Estimate a near-uniform border background and return (info, foreground pixels)."""
    band = max(1, int(round(min(width, height) * 0.02)))
    border: list[tuple[int, int, int]] = []
    for y in range(height):
        row = y * width
        for x in range(width):
            if y < band or y >= height - band or x < band or x >= width - band:
                border.append(pixels[row + x])
    if not border:
        return {"detected": False, "tolerance": tolerance, "note": "no border pixels"}, list(pixels)
    median = _median_rgb(border)
    near = 0
    for pixel in border:
        if max(abs(pixel[0] - median[0]), abs(pixel[1] - median[1]), abs(pixel[2] - median[2])) <= tolerance:
            near += 1
    coverage = near / float(len(border))
    detected = coverage >= BORDER_DETECT_COVERAGE
    info: dict[str, Any] = {
        "detected": detected,
        "tolerance": tolerance,
        "borderCoverage": round(coverage, 4),
    }
    if detected:
        info["medianRgb"] = median
        info["hex"] = rgb_to_hex(median)
        foreground = [
            pixel
            for pixel in pixels
            if max(
                abs(pixel[0] - median[0]), abs(pixel[1] - median[1]), abs(pixel[2] - median[2])
            ) > tolerance
        ]
        info["foregroundShare"] = round(len(foreground) / float(len(pixels)), 4) if pixels else 0.0
    else:
        info["note"] = "border is not near-uniform; all pixels were used for dominant swatches"
        foreground = list(pixels)
    return info, foreground


def _dominant_swatches(
    foreground: Sequence[tuple[int, int, int]], max_swatches: int, min_share: float
) -> tuple[list[dict[str, Any]], int]:
    """Cluster foreground pixels by 4-bit color bin and return median-colour swatches."""
    if not foreground:
        return [], 0
    bins: dict[tuple[int, int, int], list[float]] = {}
    for pixel in foreground:
        key = (pixel[0] >> 4, pixel[1] >> 4, pixel[2] >> 4)
        entry = bins.get(key)
        if entry is None:
            bins[key] = [float(pixel[0]), float(pixel[1]), float(pixel[2]), 1.0]
        else:
            entry[0] += pixel[0]
            entry[1] += pixel[1]
            entry[2] += pixel[2]
            entry[3] += 1.0
    candidates = sorted(bins.values(), key=lambda item: item[3], reverse=True)[:24]
    clusters: list[dict[str, Any]] = []
    for entry in candidates:
        center = [entry[0] / entry[3], entry[1] / entry[3], entry[2] / entry[3]]
        match = None
        for cluster in clusters:
            if math.dist(center, cluster["center"]) <= MERGE_DISTANCE:
                match = cluster
                break
        if match is None:
            clusters.append({"center": center, "weight": entry[3]})
        else:
            weight = match["weight"] + entry[3]
            match["center"] = [
                (match["center"][i] * match["weight"] + center[i] * entry[3]) / weight
                for i in range(3)
            ]
            match["weight"] = weight
    if not clusters:
        return [], 0
    assignments: list[list[tuple[int, int, int]]] = [[] for _ in clusters]
    for pixel in foreground:
        best = 0
        best_distance = float("inf")
        for index, cluster in enumerate(clusters):
            center = cluster["center"]
            distance = (
                (pixel[0] - center[0]) ** 2 + (pixel[1] - center[1]) ** 2 + (pixel[2] - center[2]) ** 2
            )
            if distance < best_distance:
                best_distance = distance
                best = index
        assignments[best].append(pixel)
    total = len(foreground)
    ranked = sorted(
        ((pixels, len(pixels) / float(total)) for pixels in assignments if pixels),
        key=lambda item: item[1],
        reverse=True,
    )
    swatches = []
    omitted = 0
    for pixels, share in ranked:
        if share < min_share:
            omitted += 1
            continue
        if len(swatches) >= max_swatches:
            omitted += 1
            continue
        median = _median_rgb(pixels)
        entry = _colour_fields(median)
        entry.update({
            "id": "swatch-%d" % (len(swatches) + 1),
            "rank": len(swatches) + 1,
            "label": "dominant-%d" % (len(swatches) + 1),
            "share": round(share, 4),
            "pixels": len(pixels),
        })
        swatches.append(entry)
    return swatches, omitted


# ---------------------------------------------------------------------------
# Report assembly
# ---------------------------------------------------------------------------


def _region_evidence(region: dict[str, Any], source: str, evidence_id: str) -> dict[str, Any]:
    label = region.get("label") or region["id"]
    box = region["box"]
    observation = (
        "Median colour of region '%s' (normalized box x %.3f-%.3f, y %.3f-%.3f) is RGB %s = %s "
        "(linear %.3f, %.3f, %.3f). Suggested Principled Base Color [%.3f, %.3f, %.3f, 1.0]; "
        "roughness starting point 0.5 for an unknown dielectric (not measured). Uniformity: %s "
        "(mean deviation %.1f/255). Treat as estimated colour evidence; lighting and white balance affect it."
    ) % (
        label,
        box[0],
        box[2],
        box[1],
        box[3],
        ", ".join(str(value) for value in region["medianRgb"]),
        region["hex"],
        region["linear"][0],
        region["linear"][1],
        region["linear"][2],
        region["linear"][0],
        region["linear"][1],
        region["linear"][2],
        region["uniformity"]["level"],
        region["uniformity"]["meanAbsDeviation"],
    )
    return {"id": evidence_id, "source": source, "observation": observation, "confidence": "estimated"}


def _swatch_evidence(swatch: dict[str, Any], source: str, evidence_id: str) -> dict[str, Any]:
    by = _colour_fields(swatch["medianRgb"])
    observation = (
        "Dominant non-background swatch %d covers %.1f%% of sampled foreground pixels: median RGB %s = %s "
        "(linear %.3f, %.3f, %.3f). Suggested Principled Base Color [%.3f, %.3f, %.3f, 1.0]; "
        "roughness starting point 0.5 for an unknown dielectric (not measured). Treat as estimated "
        "colour evidence; the photo shows lit appearance, not albedo."
    ) % (
        swatch["rank"],
        swatch["share"] * 100.0,
        ", ".join(str(value) for value in swatch["medianRgb"]),
        swatch["hex"],
        by["linear"][0],
        by["linear"][1],
        by["linear"][2],
        by["linear"][0],
        by["linear"][1],
        by["linear"][2],
    )
    return {"id": evidence_id, "source": source, "observation": observation, "confidence": "estimated"}


CAVEATS = [
    "A reference pixel is lit appearance, not albedo: exposure, white balance, shadows, highlights, gloss and compression all change the measured RGB.",
    "Median RGB is 8-bit sRGB. Blender Principled Base Color expects scene-linear RGB; use the linear values or the suggested baseColor, not the hex string, for socket default_value.",
    "Roughness and metallic cannot be measured from a photo swatch; the guidance is a starting point for render comparison, not a measurement.",
    "Alpha is ignored: transparent pixels are sampled by their RGB values.",
    "The sampler never reads or writes plan.json; planEvidence is a text snippet to copy into the plan yourself and keep at confidence estimated unless you have another measurement.",
]


def sample_palette(
    image_path: str,
    *,
    regions: Any = None,
    max_swatches: int = DEFAULT_MAX_SWATCHES,
    no_auto: bool = False,
    border_tolerance: int = DEFAULT_BORDER_TOLERANCE,
    min_share: float = DEFAULT_MIN_SHARE,
    max_sample_pixels: int = DEFAULT_MAX_SAMPLE_PIXELS,
    source_id: str | None = None,
) -> dict[str, Any]:
    """Sample a reference image and return the palette report (never touches plan.json)."""
    if not isinstance(max_swatches, int) or isinstance(max_swatches, bool) or not (1 <= max_swatches <= MAX_SWATCHES_LIMIT):
        raise PaletteError("--max-swatches must be an integer between 1 and %d" % MAX_SWATCHES_LIMIT)
    if not isinstance(border_tolerance, int) or isinstance(border_tolerance, bool) or not (0 <= border_tolerance <= 120):
        raise PaletteError("--border-tolerance must be an integer between 0 and 120")
    try:
        min_share = float(min_share)
    except Exception:
        raise PaletteError("--min-share must be a number between 0 and 1") from None
    if not math.isfinite(min_share) or not (0.0 <= min_share <= 1.0):
        raise PaletteError("--min-share must be a number between 0 and 1")
    try:
        max_sample_pixels = int(max_sample_pixels)
    except Exception:
        raise PaletteError("--max-sample-pixels must be an integer between 1000 and 4000000") from None
    if not (1000 <= max_sample_pixels <= 4000000):
        raise PaletteError("--max-sample-pixels must be an integer between 1000 and 4000000")

    absolute = os.path.abspath(os.path.expanduser(str(image_path)))
    if not os.path.isfile(absolute):
        raise PaletteError("Image not found: %s" % absolute)
    normalized_regions = validate_regions(regions)
    rgb, mode = _read_rgb(absolute)
    width, height = rgb.size
    source = (str(source_id).strip() if source_id else "") or os.path.basename(absolute)

    warnings: list[str] = []
    region_entries: list[dict[str, Any]] = []
    plan_evidence: list[dict[str, Any]] = []

    for index, region in enumerate(normalized_regions, start=1):
        pixels, pixel_box, sampled = _sample_region_pixels(rgb, region, max_sample_pixels)
        if not pixels:
            warnings.append("Region %d is empty after pixel mapping; skipped." % index)
            continue
        median = _median_rgb(pixels)
        entry = _colour_fields(median)
        uniformity = _uniformity(pixels, median)
        label = region.get("label") or "region-%d" % index
        entry.update({
            "id": "region-%d" % index,
            "label": label,
            "box": [region["x0"], region["y0"], region["x1"], region["y1"]],
            "pixelBox": pixel_box,
            "pixels": len(pixels),
            "sampled": sampled,
            "uniformity": uniformity,
        })
        if uniformity["level"] == "noisy":
            warnings.append(
                "Region '%s' is not uniform (mean absolute deviation %.1f/255); pick a flatter patch or keep the evidence estimated."
                % (label, uniformity["meanAbsDeviation"]),
            )
        elif uniformity["level"] == "moderate":
            warnings.append(
                "Region '%s' is only moderately uniform (mean absolute deviation %.1f/255); check that the box sits on one material."
                % (label, uniformity["meanAbsDeviation"]),
            )
        region_entries.append(entry)
        plan_evidence.append(_region_evidence(entry, source, "E-palette-%d" % (len(plan_evidence) + 1)))

    swatches: list[dict[str, Any]] = []
    omitted = 0
    pixels, sampled_width, sampled_height, reduced = _sample_for_swatches(rgb, max_sample_pixels)
    sampled_pixels = len(pixels)
    # Border background describes the image even when automatic swatches are skipped.
    background_info, foreground = _border_background(pixels, sampled_width, sampled_height, border_tolerance)
    if not no_auto:
        swatches, omitted = _dominant_swatches(foreground, max_swatches, min_share)
        if not swatches:
            warnings.append(
                "No dominant non-background swatch was found; pass explicit normalized --regions to sample this image."
            )
        for swatch in swatches:
            plan_evidence.append(
                _swatch_evidence(swatch, source, "E-palette-%d" % (len(plan_evidence) + 1))
            )

    if not region_entries and not swatches:
        warnings.append("No palette sample was produced; check the image, regions and border background.")

    report: dict[str, Any] = {
        "ok": True,
        "schemaVersion": SCHEMA_VERSION,
        "image": {
            "path": absolute,
            "width": width,
            "height": height,
            "mode": mode,
            "source": source,
        },
        "sampling": {
            "regionSpace": "normalized",
            "borderTolerance": border_tolerance,
            "borderBackground": background_info,
            "autoSwatches": not no_auto,
            "sampledPixels": sampled_pixels,
            "sampledImageReduced": reduced,
            "minShare": min_share,
            "omittedSwatches": omitted,
            "maxSamplePixels": max_sample_pixels,
        },
        "regions": region_entries,
        "swatches": swatches,
        "roughnessGuidance": _roughness_guidance(),
        "planEvidence": plan_evidence,
        "planNote": (
            "Ready-to-paste entries for plan.evidence (placeholder ids E-palette-N; rename if they collide). "
            "Cite them from the matching parts[].evidence. This sampler never edits plan.json; keep "
            "confidence estimated unless another measurement supports the colour."
        ),
        "caveats": CAVEATS,
        "reference": PBR_REFERENCE,
        "warnings": warnings,
        "note": (
            "Palette readings describe lit sRGB appearance and are evidence guidance only: not a hard "
            "parameter, not measured albedo, roughness or metallic."
        ),
    }
    return report


# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------


def _build_parser() -> argparse.ArgumentParser:
    class _Parser(argparse.ArgumentParser):
        def error(self, message: str) -> None:
            raise PaletteError(message)

    parser = _Parser(
        prog="ba_palette.py",
        description="Sample reference material palette colours and emit plan evidence guidance.",
    )
    parser.add_argument("--image", required=True, metavar="PATH", help="reference image or detail crop path")
    parser.add_argument(
        "--regions",
        metavar="JSON",
        help="JSON normalized regions: [{x0,y0,x1,y1,label?}, ...] or [[x0,y0,x1,y1], ...]",
    )
    parser.add_argument("--max-swatches", type=int, default=DEFAULT_MAX_SWATCHES, metavar="N", help="dominant swatches to report (1-12, default 5)")
    parser.add_argument("--no-auto", action="store_true", help="skip automatic dominant non-background swatches")
    parser.add_argument("--border-tolerance", type=int, default=DEFAULT_BORDER_TOLERANCE, metavar="N", help="border-background colour tolerance in 0-255 units (default 24)")
    parser.add_argument("--min-share", type=float, default=DEFAULT_MIN_SHARE, metavar="F", help="minimum foreground share for a swatch (default 0.01)")
    parser.add_argument("--max-sample-pixels", type=int, default=DEFAULT_MAX_SAMPLE_PIXELS, metavar="N", help="sampling cap (default 120000)")
    parser.add_argument("--source-id", default=None, metavar="ID", help="plan evidence source, e.g. image-01-detail-01 (default: image file name)")
    parser.add_argument("--out", default=None, metavar="JSON", help="optional report JSON path to write")
    return parser


def _emit(payload: dict[str, Any]) -> None:
    """Print exactly one JSON document to stdout."""
    line = json.dumps(payload, ensure_ascii=True, allow_nan=False)
    try:
        sys.stdout.write(line + "\n")
        sys.stdout.flush()
    except (BrokenPipeError, OSError):
        pass


def _write_report(path_value: str, report: dict[str, Any]) -> str:
    path = os.path.abspath(os.path.expanduser(path_value))
    parent = os.path.dirname(path)
    if parent:
        os.makedirs(parent, exist_ok=True)
    with open(path, "w", encoding="utf-8", newline="\n") as handle:
        handle.write(json.dumps(report, indent=2, ensure_ascii=False))
        handle.write("\n")
    return path


def main(argv: Sequence[str] | None = None) -> int:
    try:
        args = _build_parser().parse_args(argv)
        report = sample_palette(
            args.image,
            regions=args.regions,
            max_swatches=args.max_swatches,
            no_auto=args.no_auto,
            border_tolerance=args.border_tolerance,
            min_share=args.min_share,
            max_sample_pixels=args.max_sample_pixels,
            source_id=args.source_id,
        )
        if args.out:
            report["reportPath"] = _write_report(args.out, report)
    except PaletteError as exc:
        _emit({"ok": False, "error": str(exc)})
        return 2
    except KeyboardInterrupt:
        _emit({"ok": False, "error": "Interrupted"})
        return 2
    except Exception as exc:  # Never let a traceback masquerade as a successful run.
        _emit({"ok": False, "error": "Unexpected error: %s: %s" % (type(exc).__name__, exc)})
        return 2
    _emit(report)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
