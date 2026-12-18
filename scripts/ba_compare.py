#!/usr/bin/env python3
"""Compose reference-vs-render comparison sheets and render galleries.

Usage:
    python scripts/ba_compare.py --out <sheet.jpg> --report <report.json> \\
        (--pairs-json '<json>' | --gallery-json '<json>') \\
        [--overlay-dir DIR] [--project-dir DIR] \\
        [--panel-width 640] [--panel-height 480]

--pairs-json is a JSON array of 1..6 {label?, reference, render, referenceMask?,
renderMask?} objects. Each pair becomes one row: the reference on the left and the
render on the right. --gallery-json is a JSON array of 1..12 {label?, path} objects
laid out in a grid of at most four columns.

Relative image and mask paths resolve against --project-dir when given, otherwise the
current working directory (review action=compare runs with cwd=projectDir). An optional
referenceMask/renderMask is a silhouette image (luma >= 128, or translucent alpha, is
foreground). A supplied mask takes precedence over the automatic border-background or
GrabCut mask for that side; the pair reports maskSource "explicit-mask" when both sides
are explicit and "mixed" when only one side is explicit.

Every image is scaled with its aspect ratio preserved ("contain") into a dark
panel-width x panel-height panel. The sheet is written as a JPEG (quality 90). A JSON
report with heuristic pixel metrics is written to --report and printed once to stdout.
On failure the exit code is 2 and stdout contains {"ok": false, "error": "..."}.

The pixel metrics are diagnostics only: they are not an accuracy score.
"""

from __future__ import annotations

import argparse
import io
import json
import math
import os
import re
import sys
import tempfile
from functools import lru_cache
from typing import Any, Sequence

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageOps

MAX_PAIRS = 6
MAX_GALLERY_IMAGES = 12
MAX_COLUMNS = 4
DEFAULT_PANEL_WIDTH = 640
DEFAULT_PANEL_HEIGHT = 480
MIN_PANEL = 48
MAX_PANEL = 8192
MAX_PANEL_AREA = 12_000_000
JPEG_QUALITY = 90

# Silhouette diagnostics: mask estimation is conservative and only runs when the
# image border reads as a uniform background. All shape comparison happens after each
# foreground bounding box is scaled uniformly into the same square canvas.
SILHOUETTE_CANVAS = 256
SILHOUETTE_MAX_MASK_SIDE = 384
# Generous enough for light studio gradients (the desk-lamp references need ~36), but still
# requires a border-connected background and a plausible foreground fraction.
SILHOUETTE_BG_TOLERANCE = 36.0
SILHOUETTE_MIN_BORDER_MATCH = 0.80
SILHOUETTE_MIN_FOREGROUND = 0.004
SILHOUETTE_MAX_FOREGROUND = 0.97
SILHOUETTE_MIN_LARGEST_COMPONENT = 0.65
SILHOUETTE_GRABCUT_MIN_SHARE = 0.80
SILHOUETTE_GRABCUT_ITERATIONS = 5
SILHOUETTE_OVERLAP_COLOR = (128, 132, 140)
SILHOUETTE_REFERENCE_ONLY_COLOR = (70, 210, 110)
SILHOUETTE_RENDER_ONLY_COLOR = (235, 80, 170)
SILHOUETTE_EXPLICIT_MASK_SOURCE = "explicit-mask"
SILHOUETTE_MASK_THRESHOLD = 128
SILHOUETTE_MASK_ALPHA_OPAQUE_MIN = 250
SILHOUETTE_MASK_INTERMEDIATE_LOW = 24
SILHOUETTE_MASK_INTERMEDIATE_HIGH = 231
SILHOUETTE_MASK_MAX_INTERMEDIATE = 0.5

OUTER_MARGIN = 20
COLUMN_GAP = 24
ROW_GAP = 24

SHEET_BG = (18, 20, 24)
PANEL_BG = (33, 36, 42)
PANEL_BORDER = (60, 65, 75)
IMAGE_BORDER = (70, 76, 87)
TEXT_PRIMARY = (238, 240, 244)
TEXT_MUTED = (152, 159, 170)
ACCENT = (122, 184, 255)
RULE = (48, 52, 60)

METRICS_NOTE = (
    "Pixel metrics are heuristic diagnostics only and are not an accuracy score. "
    "mean_luma, contrast (population standard deviation of BT.601 luma) and mean_rgb use "
    "0-255 sRGB values; mean_saturation is the mean HSV saturation (max-min)/max on 0-1; "
    "edge_density is the mean Sobel gradient magnitude divided by 255 (it can exceed 1 on "
    "hard, high-contrast edges). "
    "Silhouette metrics (when available) compare foreground masks after each mask's "
    "bounding box is scaled uniformly onto a 256x256 canvas (bbox-normalized). They "
    "are shape diagnostics only: not same-camera alignment and not an accuracy score. "
    "A supplied referenceMask/renderMask path overrides the automatic mask for that side; "
    "explicit masks are thresholded at 128 (translucent alpha when present, else luma)."
)

try:
    RESAMPLE_LANCZOS = Image.Resampling.LANCZOS
except AttributeError:  # Pillow < 9.1
    RESAMPLE_LANCZOS = Image.LANCZOS
try:
    RESAMPLE_NEAREST = Image.Resampling.NEAREST
except AttributeError:  # Pillow < 9.1
    RESAMPLE_NEAREST = Image.NEAREST

_CJK_RE = re.compile(r"[\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]")


class CompareError(Exception):
    """An expected, user-facing error: reported as JSON on stdout with exit code 2."""


# ---------------------------------------------------------------------------
# Fonts and text helpers
# ---------------------------------------------------------------------------

def _font_dirs() -> list[str]:
    directories: list[str] = []
    for env_name in ("WINDIR", "SystemRoot"):
        value = os.environ.get(env_name)
        if value:
            directories.append(os.path.join(value, "Fonts"))
    directories.extend(
        [
            "C:/Windows/Fonts",
            "/usr/share/fonts/truetype/dejavu",
            "/usr/share/fonts/truetype/liberation",
            "/usr/share/fonts/truetype/noto",
            "/usr/share/fonts/opentype/noto",
            "/System/Library/Fonts/Supplemental",
            "/Library/Fonts",
        ]
    )
    unique: list[str] = []
    for directory in directories:
        if directory not in unique:
            unique.append(directory)
    return unique


_FONT_DIRS = _font_dirs()

_LATIN_FONT_FILES = {
    False: ["segoeui.ttf", "arial.ttf", "DejaVuSans.ttf", "LiberationSans-Regular.ttf", "Arial.ttf"],
    True: ["segoeuib.ttf", "arialbd.ttf", "DejaVuSans-Bold.ttf", "LiberationSans-Bold.ttf", "Arial Bold.ttf"],
}
_CJK_FONT_FILES = {
    False: ["msyh.ttc", "msyh.ttf", "simhei.ttf", "simsun.ttc", "NotoSansCJK-Regular.ttc", "NotoSansCJKsc-Regular.otf"],
    True: ["msyhbd.ttc", "msyhbd.ttf", "simhei.ttf", "NotoSansCJK-Bold.ttc", "NotoSansCJKsc-Bold.otf"],
}


@lru_cache(maxsize=64)
def _font_candidates(bold: bool, cjk: bool) -> tuple[str, ...]:
    names: list[str] = []
    if cjk:
        names.extend(_CJK_FONT_FILES[bold])
    names.extend(_LATIN_FONT_FILES[bold])
    paths: list[str] = []
    for directory in _FONT_DIRS:
        for name in names:
            paths.append(os.path.join(directory, name))
    return tuple(paths)


@lru_cache(maxsize=256)
def _load_font(size: int, bold: bool = False, cjk: bool = False) -> Any:
    for candidate in _font_candidates(bold, cjk):
        try:
            if os.path.isfile(candidate):
                return ImageFont.truetype(candidate, size)
        except OSError:
            continue
    try:
        return ImageFont.load_default(size=size)
    except TypeError:  # Pillow < 10.1 has a fixed-size bitmap default font
        return ImageFont.load_default()


def _text_size(draw: ImageDraw.ImageDraw, text: str, font: Any) -> tuple[int, int]:
    if not text or font is None:
        return 0, 0
    box = draw.textbbox((0, 0), text, font=font)
    return int(math.ceil(box[2] - box[0])), int(math.ceil(box[3] - box[1]))


def _draw_text(draw: ImageDraw.ImageDraw, x: int, y: int, text: str, font: Any, fill: tuple[int, int, int]) -> tuple[int, int]:
    """Draw text with the top-left corner of its ink box at (x, y); return its size."""
    if not text or font is None:
        return 0, 0
    box = draw.textbbox((0, 0), text, font=font)
    draw.text((x - box[0], y - box[1]), text, font=font, fill=fill)
    return int(math.ceil(box[2] - box[0])), int(math.ceil(box[3] - box[1]))


def _fit_text(
    draw: ImageDraw.ImageDraw,
    text: str,
    max_width: int,
    *,
    size: int,
    bold: bool = False,
    min_size: int = 10,
) -> tuple[str, Any]:
    """Fit text inside max_width by shrinking the font, then ellipsizing on one line.

    Returns (text, font); ("", None) when even an ellipsis cannot fit.
    """
    if not text or max_width <= 0:
        return "", None
    cjk = bool(_CJK_RE.search(text))
    for candidate_size in range(max(size, min_size), min_size - 1, -1):
        font = _load_font(candidate_size, bold=bold, cjk=cjk)
        if _text_size(draw, text, font)[0] <= max_width:
            return text, font
    font = _load_font(min_size, bold=bold, cjk=cjk)
    ellipsis = "..."
    if _text_size(draw, ellipsis, font)[0] > max_width:
        return "", None
    best = ellipsis
    low, high = 0, len(text) - 1
    while low <= high:
        middle = (low + high) // 2
        candidate = text[:middle].rstrip() + ellipsis
        if _text_size(draw, candidate, font)[0] <= max_width:
            best = candidate
            low = middle + 1
        else:
            high = middle - 1
    return best, font


# ---------------------------------------------------------------------------
# Image loading and heuristic metrics
# ---------------------------------------------------------------------------

def _round_metric(value: float, digits: int = 4) -> float:
    rounded = round(float(value), digits)
    return 0.0 if rounded == 0 else rounded


def _compute_metrics(rgb: Image.Image, width: int, height: int) -> dict[str, Any]:
    """Compute heuristic pixel diagnostics for an RGB image.

    mean_luma/contrast use BT.601 luma on 0-255 sRGB values. mean_saturation is the
    mean HSV saturation on 0-1; edge_density is the mean Sobel gradient magnitude / 255.
    """
    pixels = np.asarray(rgb, dtype=np.float32)
    red = pixels[..., 0]
    green = pixels[..., 1]
    blue = pixels[..., 2]
    luma = 0.299 * red + 0.587 * green + 0.114 * blue

    mean_luma = float(luma.mean(dtype=np.float64))
    contrast = float(luma.std(dtype=np.float64))

    highest = pixels.max(axis=2)
    lowest = pixels.min(axis=2)
    saturation = np.zeros_like(highest)
    np.divide(highest - lowest, highest, out=saturation, where=highest > 0)
    mean_saturation = float(saturation.mean(dtype=np.float64))

    luma_contiguous = np.ascontiguousarray(luma, dtype=np.float32)
    sobel_x = cv2.Sobel(luma_contiguous, cv2.CV_32F, 1, 0, ksize=3)
    sobel_y = cv2.Sobel(luma_contiguous, cv2.CV_32F, 0, 1, ksize=3)
    magnitude = np.hypot(sobel_x, sobel_y)
    edge_density = float(magnitude.mean(dtype=np.float64)) / 255.0

    mean_rgb = [float(value) for value in pixels.reshape(-1, 3).mean(axis=0, dtype=np.float64)]
    return {
        "width": int(width),
        "height": int(height),
        "mean_luma": _round_metric(mean_luma),
        "contrast": _round_metric(contrast),
        "mean_saturation": _round_metric(mean_saturation),
        "edge_density": _round_metric(edge_density),
        "mean_rgb": [_round_metric(value) for value in mean_rgb],
    }


# ---------------------------------------------------------------------------
# Silhouette diagnostics (bbox-normalized, conservative)
# ---------------------------------------------------------------------------

def _foreground_mask(image: Image.Image) -> tuple[np.ndarray | None, dict[str, Any]]:
    """Estimate a foreground mask only when the image border is a uniform background.

    This is deliberately conservative: a complex photographic background returns
    maskSource="unavailable" instead of producing a misleading silhouette.
    """
    width, height = image.size
    scale = min(1.0, SILHOUETTE_MAX_MASK_SIDE / max(width, height, 1))
    if scale < 1.0:
        sample = image.resize(
            (max(1, int(round(width * scale))), max(1, int(round(height * scale)))),
            RESAMPLE_LANCZOS,
        )
    else:
        sample = image
    pixels = np.asarray(sample.convert("RGB"), dtype=np.float32)
    height, width = pixels.shape[0], pixels.shape[1]
    border = np.concatenate(
        [pixels[0, :, :], pixels[height - 1, :, :], pixels[:, 0, :], pixels[:, width - 1, :]],
        axis=0,
    )
    background = np.median(border, axis=0)
    diff = np.max(np.abs(pixels - background), axis=2)
    close = diff <= SILHOUETTE_BG_TOLERANCE
    border_mask = np.zeros((height, width), dtype=bool)
    border_mask[0, :] = True
    border_mask[height - 1, :] = True
    border_mask[:, 0] = True
    border_mask[:, width - 1] = True
    border_match = float(close[border_mask].mean()) if border_mask.any() else 0.0
    info: dict[str, Any] = {
        "maskSource": "unavailable",
        "maskWidth": int(width),
        "maskHeight": int(height),
        "borderFraction": _round_metric(border_match),
    }
    if border_match < SILHOUETTE_MIN_BORDER_MATCH:
        info["reason"] = "the image border is not a uniform background"
        return None, info
    labels_count, labels, _stats, _centroids = cv2.connectedComponentsWithStats(
        close.astype(np.uint8), connectivity=8
    )
    border_labels = np.unique(
        np.concatenate([labels[0, :], labels[height - 1, :], labels[:, 0], labels[:, width - 1]])
    )
    border_labels = border_labels[border_labels != 0]
    if border_labels.size == 0:
        info["reason"] = "no background region touches the image border"
        return None, info
    background_mask = np.isin(labels, border_labels)
    foreground = ~background_mask
    foreground_fraction = float(foreground.mean())
    info["foregroundFraction"] = _round_metric(foreground_fraction)
    if foreground_fraction < SILHOUETTE_MIN_FOREGROUND or foreground_fraction > SILHOUETTE_MAX_FOREGROUND:
        info["reason"] = "could not separate a foreground object from the border background"
        return None, info
    fg_count, _fg_labels, fg_stats, _fg_centroids = cv2.connectedComponentsWithStats(
        foreground.astype(np.uint8), connectivity=8
    )
    fg_areas = fg_stats[1:, cv2.CC_STAT_AREA] if fg_count > 1 else np.array([], dtype=np.int32)
    largest_share = float(fg_areas.max() / max(int(fg_areas.sum()), 1)) if fg_areas.size else 0.0
    info["largestComponentShare"] = _round_metric(largest_share)
    if largest_share < SILHOUETTE_MIN_LARGEST_COMPONENT:
        recovered, recover_info = _grabcut_foreground_mask(pixels)
        if recovered is None:
            info["reason"] = str(recover_info.get("reason", "foreground mask is fragmented"))
            return None, info
        info.update(recover_info)
        info["maskWidth"] = int(width)
        info["maskHeight"] = int(height)
        info["borderFraction"] = _round_metric(border_match)
        info["foregroundFraction"] = _round_metric(float(recovered.mean()))
        return recovered, info
    info["maskSource"] = "border-background"
    return foreground, info


def _grabcut_foreground_mask(sample: np.ndarray) -> tuple[np.ndarray | None, dict[str, Any]]:
    """Recover a light, low-contrast object when the plain border mask is fragmented."""
    height, width = sample.shape[0], sample.shape[1]
    frame = np.ascontiguousarray(sample.astype(np.uint8))
    mask = np.full((height, width), cv2.GC_PR_FGD, dtype=np.uint8)
    border = max(2, min(6, min(height, width) // 40))
    mask[:border, :] = cv2.GC_BGD
    mask[-border:, :] = cv2.GC_BGD
    mask[:, :border] = cv2.GC_BGD
    mask[:, -border:] = cv2.GC_BGD
    try:
        background_model = np.zeros((1, 65), dtype=np.float64)
        foreground_model = np.zeros((1, 65), dtype=np.float64)
        cv2.grabCut(
            frame, mask, None, background_model, foreground_model,
            SILHOUETTE_GRABCUT_ITERATIONS, cv2.GC_INIT_WITH_MASK,
        )
    except cv2.error as exc:
        return None, {"reason": "foreground mask is fragmented and GrabCut is unavailable: %s" % exc}
    except Exception as exc:  # pragma: no cover - defensive around an optional heuristic
        return None, {"reason": "foreground mask is fragmented and GrabCut failed: %s" % exc}
    recovered = (mask == cv2.GC_FGD) | (mask == cv2.GC_PR_FGD)
    count, _labels, stats, _centroids = cv2.connectedComponentsWithStats(recovered.astype(np.uint8), connectivity=8)
    areas = stats[1:, cv2.CC_STAT_AREA] if count > 1 else np.array([], dtype=np.int32)
    total = int(areas.sum()) if areas.size else 0
    share = float(areas.max() / max(total, 1)) if areas.size else 0.0
    fraction = float(recovered.mean())
    if share < SILHOUETTE_GRABCUT_MIN_SHARE or fraction < SILHOUETTE_MIN_FOREGROUND or fraction > SILHOUETTE_MAX_FOREGROUND:
        return None, {"reason": "foreground mask is fragmented and could not be recovered reliably", "largestComponentShare": _round_metric(share)}
    return recovered, {
        "maskSource": "grabcut-border-seeded",
        "largestComponentShare": _round_metric(share),
    }


def _load_explicit_mask(
    path: str, where: str, image_size: tuple[int, int]
) -> tuple[np.ndarray, dict[str, Any]]:
    """Load a supplied silhouette mask and return its foreground mask plus source info.

    A translucent alpha channel is used when present; otherwise the mask is read as
    BT.601 luma. Coverage >= 128 is foreground. Masks that are mostly intermediate
    values (photo-like), empty or nearly full-frame are rejected with CompareError.
    The foreground is downscaled with the same max-side cap as automatic masks before
    the shared bbox normalization.
    """
    if not os.path.exists(path):
        raise CompareError(f"{where} mask image not found: {path}")
    if os.path.isdir(path):
        raise CompareError(f"{where} mask path is a directory, not an image file: {path}")
    try:
        with Image.open(path) as handle:
            handle.load()
            image = ImageOps.exif_transpose(handle)
            image.load()
    except Exception as exc:  # Pillow raises several unrelated exception types for bad files.
        raise CompareError(f"Cannot read {where} mask image {path}: {exc}") from None
    original_width, original_height = image.size
    rgba = np.asarray(image.convert("RGBA"), dtype=np.uint8)
    alpha = rgba[..., 3]
    if int(alpha.min()) < SILHOUETTE_MASK_ALPHA_OPAQUE_MIN:
        coverage = alpha
        channel = "alpha"
    else:
        rgb = rgba[..., :3].astype(np.float32)
        coverage = np.clip(
            np.rint(0.299 * rgb[..., 0] + 0.587 * rgb[..., 1] + 0.114 * rgb[..., 2]),
            0,
            255,
        ).astype(np.uint8)
        channel = "luma"
    intermediate = float(
        (
            (coverage > SILHOUETTE_MASK_INTERMEDIATE_LOW)
            & (coverage < SILHOUETTE_MASK_INTERMEDIATE_HIGH)
        ).mean()
    )
    if intermediate > SILHOUETTE_MASK_MAX_INTERMEDIATE:
        raise CompareError(
            f"{where} mask image {path} is not a usable silhouette mask: {intermediate:.0%} of "
            "pixels are intermediate values; expected a binary white-on-black or "
            "opaque-on-transparent mask (foreground coverage >= 128)"
        )
    height, width = coverage.shape
    scale = min(1.0, SILHOUETTE_MAX_MASK_SIDE / max(height, width, 1))
    if scale < 1.0:
        coverage = np.asarray(
            Image.fromarray(coverage).resize(
                (max(1, int(round(width * scale))), max(1, int(round(height * scale)))),
                RESAMPLE_NEAREST,
            )
        )
    foreground = coverage >= SILHOUETTE_MASK_THRESHOLD
    foreground_fraction = float(foreground.mean())
    if foreground_fraction < SILHOUETTE_MIN_FOREGROUND:
        raise CompareError(
            f"{where} mask image {path} has no usable foreground (foreground fraction "
            f"{foreground_fraction:.4f} < {SILHOUETTE_MIN_FOREGROUND})"
        )
    if foreground_fraction > SILHOUETTE_MAX_FOREGROUND:
        raise CompareError(
            f"{where} mask image {path} covers almost the whole image (foreground fraction "
            f"{foreground_fraction:.4f} > {SILHOUETTE_MAX_FOREGROUND}); leave background around "
            "the silhouette"
        )
    info: dict[str, Any] = {
        "maskSource": SILHOUETTE_EXPLICIT_MASK_SOURCE,
        "maskPath": path,
        "maskWidth": int(original_width),
        "maskHeight": int(original_height),
        "foregroundFraction": _round_metric(foreground_fraction),
        "threshold": SILHOUETTE_MASK_THRESHOLD,
        "channel": channel,
        "sizeMatchesImage": (original_width, original_height)
        == (int(image_size[0]), int(image_size[1])),
    }
    return foreground, info


def _normalized_silhouette_mask(mask: np.ndarray) -> np.ndarray | None:
    """Crop to the mask bbox, scale uniformly to fit the canvas, then centre it."""
    ys, xs = np.nonzero(mask)
    if ys.size == 0:
        return None
    crop = mask[ys.min() : ys.max() + 1, xs.min() : xs.max() + 1]
    height, width = crop.shape
    factor = min(SILHOUETTE_CANVAS / width, SILHOUETTE_CANVAS / height)
    target_w = max(1, min(SILHOUETTE_CANVAS, int(round(width * factor))))
    target_h = max(1, min(SILHOUETTE_CANVAS, int(round(height * factor))))
    resized = Image.fromarray(crop.astype(np.uint8) * 255).resize((target_w, target_h), RESAMPLE_NEAREST)
    canvas = np.zeros((SILHOUETTE_CANVAS, SILHOUETTE_CANVAS), dtype=bool)
    offset_x = (SILHOUETTE_CANVAS - target_w) // 2
    offset_y = (SILHOUETTE_CANVAS - target_h) // 2
    canvas[offset_y : offset_y + target_h, offset_x : offset_x + target_w] = np.asarray(resized) > 127
    return canvas


def _mask_boundary(mask: np.ndarray) -> np.ndarray:
    binary = mask.astype(np.uint8)
    eroded = cv2.erode(binary, np.ones((3, 3), dtype=np.uint8), iterations=1)
    boundary = (binary > 0) & (eroded == 0)
    if not boundary.any():
        return binary > 0
    return boundary


def _compare_silhouettes(
    reference: Image.Image,
    render: Image.Image,
    reference_explicit: tuple[np.ndarray, dict[str, Any]] | None = None,
    render_explicit: tuple[np.ndarray, dict[str, Any]] | None = None,
) -> tuple[dict[str, Any], np.ndarray | None, np.ndarray | None]:
    """Compare bbox-normalized foreground silhouettes; return (report, normalized masks).

    A supplied (explicit) mask tuple takes precedence over the automatic border/GrabCut
    heuristic for that side. Explicit and automatic masks both go through the same
    bbox-normalization, IoU and boundary-distance computation.
    """
    if reference_explicit is not None:
        reference_mask, reference_info = reference_explicit
        reference_info = dict(reference_info)
    else:
        reference_mask, reference_info = _foreground_mask(reference)
    if render_explicit is not None:
        render_mask, render_info = render_explicit
        render_info = dict(render_info)
    else:
        render_mask, render_info = _foreground_mask(render)
    result: dict[str, Any] = {
        "available": False,
        "alignment": "bbox-normalized",
        "reference": reference_info,
        "render": render_info,
    }
    if reference_mask is None or render_mask is None:
        reasons = []
        if reference_mask is None:
            reasons.append("reference: " + str(reference_info.get("reason", "mask unavailable")))
        if render_mask is None:
            reasons.append("render: " + str(render_info.get("reason", "mask unavailable")))
        result["reason"] = "; ".join(reasons)
        return result, None, None

    reference_norm = _normalized_silhouette_mask(reference_mask)
    render_norm = _normalized_silhouette_mask(render_mask)
    if reference_norm is None or render_norm is None:
        result["reason"] = "a foreground bounding box was empty"
        return result, None, None

    ref_ys, ref_xs = np.nonzero(reference_mask)
    render_ys, render_xs = np.nonzero(render_mask)
    ref_aspect = float((ref_xs.max() - ref_xs.min() + 1) / (ref_ys.max() - ref_ys.min() + 1))
    render_aspect = float((render_xs.max() - render_xs.min() + 1) / (render_ys.max() - render_ys.min() + 1))
    intersection = int(np.logical_and(reference_norm, render_norm).sum())
    union = int(np.logical_or(reference_norm, render_norm).sum())
    iou = float(intersection / union) if union > 0 else 0.0
    reference_area = int(reference_norm.sum())
    render_area = int(render_norm.sum())
    area_ratio = float(reference_area / render_area) if render_area > 0 else 0.0
    aspect_delta = abs(ref_aspect - render_aspect) / max(ref_aspect, render_aspect, 1e-9)

    reference_boundary = _mask_boundary(reference_norm)
    render_boundary = _mask_boundary(render_norm)
    distance_to_reference = cv2.distanceTransform(
        (~reference_boundary).astype(np.uint8), cv2.DIST_L2, 5
    )
    distance_to_render = cv2.distanceTransform(
        (~render_boundary).astype(np.uint8), cv2.DIST_L2, 5
    )
    boundary_mean = float(
        (distance_to_reference[render_boundary].mean() + distance_to_render[reference_boundary].mean()) / 2.0
    )

    reference_source = reference_info.get("maskSource")
    render_source = render_info.get("maskSource")
    if reference_source == SILHOUETTE_EXPLICIT_MASK_SOURCE and render_source == SILHOUETTE_EXPLICIT_MASK_SOURCE:
        mask_source = SILHOUETTE_EXPLICIT_MASK_SOURCE
    elif SILHOUETTE_EXPLICIT_MASK_SOURCE in (reference_source, render_source):
        mask_source = "mixed"
    else:
        # Automatic-mask reports keep their historical top-level value; per-side
        # `reference.maskSource` / `render.maskSource` still name GrabCut fallbacks.
        mask_source = "border-background"
    result.update(
        {
            "available": True,
            "maskSource": mask_source,
            "iou": _round_metric(iou),
            "boundaryMeanPx": _round_metric(boundary_mean, 3),
            "areaRatio": _round_metric(area_ratio),
            "aspectDelta": _round_metric(aspect_delta),
            "referenceAspect": _round_metric(ref_aspect),
            "renderAspect": _round_metric(render_aspect),
            "canvas": SILHOUETTE_CANVAS,
        }
    )
    return result, reference_norm, render_norm


def _silhouette_overlay(reference_mask: np.ndarray, render_mask: np.ndarray) -> Image.Image:
    """Grey = overlap, green = reference only (missing), pink = render only (extra)."""
    legend_h = 30
    pixels = np.empty((SILHOUETTE_CANVAS, SILHOUETTE_CANVAS, 3), dtype=np.uint8)
    pixels[:] = SHEET_BG
    pixels[reference_mask & render_mask] = SILHOUETTE_OVERLAP_COLOR
    pixels[reference_mask & ~render_mask] = SILHOUETTE_REFERENCE_ONLY_COLOR
    pixels[~reference_mask & render_mask] = SILHOUETTE_RENDER_ONLY_COLOR
    overlay = Image.new("RGB", (SILHOUETTE_CANVAS, SILHOUETTE_CANVAS + legend_h), SHEET_BG)
    overlay.paste(Image.fromarray(pixels), (0, 0))
    draw = ImageDraw.Draw(overlay)
    text, font = _fit_text(
        draw,
        "grey overlap · green reference only · pink render only",
        SILHOUETTE_CANVAS - 12,
        size=11,
        bold=False,
    )
    if text and font:
        _draw_text(draw, 6, SILHOUETTE_CANVAS + 7, text, font, TEXT_MUTED)
    return overlay


def _load_image_entry(path: str, role: str) -> dict[str, Any]:
    """Open an image, compute its metrics and return the RGB image plus metadata."""
    if not os.path.exists(path):
        raise CompareError(f"{role} image not found: {path}")
    if os.path.isdir(path):
        raise CompareError(f"{role} path is a directory, not an image file: {path}")
    try:
        with Image.open(path) as handle:
            handle.load()
            rgb = ImageOps.exif_transpose(handle).convert("RGB")
            width, height = rgb.size
    except Exception as exc:  # Pillow raises several unrelated exception types for bad files.
        raise CompareError(f"Cannot read {role} image {path}: {exc}") from None
    return {
        "path": path,
        "width": int(width),
        "height": int(height),
        "image": rgb,
        "metrics": _compute_metrics(rgb, width, height),
    }


# ---------------------------------------------------------------------------
# Sheet layout
# ---------------------------------------------------------------------------

def _panel_padding(panel_w: int, panel_h: int) -> int:
    return max(4, min(22, int(round(min(panel_w, panel_h) * 0.035))))


def _contain_into(sheet: Image.Image, image: Image.Image, box: tuple[int, int, int, int]) -> tuple[int, int, int, int]:
    """Scale image to fit the box preserving aspect ratio and center it; return bounds."""
    box_x, box_y, box_w, box_h = box
    scale = min(box_w / image.width, box_h / image.height)
    target_w = max(1, min(box_w, int(round(image.width * scale))))
    target_h = max(1, min(box_h, int(round(image.height * scale))))
    resized = image.resize((target_w, target_h), RESAMPLE_LANCZOS)
    offset_x = box_x + (box_w - target_w) // 2
    offset_y = box_y + (box_h - target_h) // 2
    sheet.paste(resized, (offset_x, offset_y))
    return offset_x, offset_y, target_w, target_h


def _paint_panel(
    sheet: Image.Image,
    draw: ImageDraw.ImageDraw,
    x: int,
    y: int,
    panel_w: int,
    panel_h: int,
    image: Image.Image,
    caption: tuple[str, Any] | None = None,
    caption_band_h: int = 0,
) -> None:
    """Paint one dark panel with its contained image, optional top caption and border."""
    draw.rectangle([x, y, x + panel_w - 1, y + panel_h - 1], fill=PANEL_BG)
    pad = _panel_padding(panel_w, panel_h)
    top_inset = 0
    if caption is not None:
        text, font = caption
        if text and font:
            _draw_text(draw, x + pad, y + pad, text, font, TEXT_PRIMARY)
        top_inset = pad + caption_band_h + 8
    box_w = panel_w - 2 * pad
    box_h = panel_h - top_inset - 2 * pad
    if box_w > 0 and box_h > 0:
        offset_x, offset_y, target_w, target_h = _contain_into(
            sheet, image, (x + pad, y + top_inset + pad, box_w, box_h)
        )
        draw.rectangle(
            [offset_x - 1, offset_y - 1, offset_x + target_w, offset_y + target_h],
            outline=IMAGE_BORDER,
        )
    draw.rectangle([x, y, x + panel_w - 1, y + panel_h - 1], outline=PANEL_BORDER)


def _compose_pairs(loaded_pairs: Sequence[dict[str, Any]], panel_w: int, panel_h: int) -> Image.Image:
    """Compose rows of [REFERENCE | RENDER] panels."""
    count = len(loaded_pairs)
    content_w = 2 * panel_w + COLUMN_GAP
    width = content_w + 2 * OUTER_MARGIN
    unit = min(panel_w, panel_h)
    column_size = max(11, min(26, int(round(unit * 0.038))))
    title_size = max(12, min(34, int(round(unit * 0.048))))

    scratch = ImageDraw.Draw(Image.new("RGB", (1, 1)))

    column_items: list[tuple[int, str, Any]] = []
    for offset, text in ((0, "REFERENCE"), (panel_w + COLUMN_GAP, "RENDER")):
        fitted, font = _fit_text(scratch, text, panel_w, size=column_size, bold=True)
        column_items.append((OUTER_MARGIN + offset, fitted, font))

    header_h = 0
    for _, text, font in column_items:
        if text and font:
            header_h = max(header_h, _text_size(scratch, text, font)[1])

    fitted_titles: list[tuple[str, Any]] = []
    title_h = 0
    for index, pair in enumerate(loaded_pairs, start=1):
        fitted, font = _fit_text(scratch, f"{index} · {pair['label']}", content_w, size=title_size, bold=True)
        fitted_titles.append((fitted, font))
        if fitted and font:
            title_h = max(title_h, _text_size(scratch, fitted, font)[1])

    header_top = OUTER_MARGIN
    accent_y = header_top + header_h + 5
    rule_y = header_top + header_h + 16
    grid_top = rule_y + 14

    y = grid_top
    row_positions: list[tuple[int, int]] = []
    for index in range(count):
        title_y = y
        y += title_h + 10
        panel_y = y
        y += panel_h
        row_positions.append((title_y, panel_y))
        if index != count - 1:
            y += ROW_GAP
    height = y + OUTER_MARGIN

    sheet = Image.new("RGB", (width, height), SHEET_BG)
    draw = ImageDraw.Draw(sheet)

    for column_x, text, font in column_items:
        if text and font:
            text_w, _ = _draw_text(draw, column_x, header_top, text, font, TEXT_PRIMARY)
            bar_w = min(text_w, max(24, column_size * 2))
            draw.rectangle(
                [column_x, accent_y, column_x + bar_w - 1, accent_y + 2],
                fill=ACCENT,
            )
    draw.line([(OUTER_MARGIN, rule_y), (width - OUTER_MARGIN - 1, rule_y)], fill=RULE)

    left_x = OUTER_MARGIN
    right_x = OUTER_MARGIN + panel_w + COLUMN_GAP
    for index, pair in enumerate(loaded_pairs):
        title_y, panel_y = row_positions[index]
        title_text, title_font = fitted_titles[index]
        if title_text and title_font:
            _draw_text(draw, left_x, title_y, title_text, title_font, TEXT_PRIMARY)
        _paint_panel(sheet, draw, left_x, panel_y, panel_w, panel_h, pair["reference"]["image"])
        _paint_panel(sheet, draw, right_x, panel_y, panel_w, panel_h, pair["render"]["image"])

    return sheet


def _compose_gallery(loaded_images: Sequence[dict[str, Any]], panel_w: int, panel_h: int) -> Image.Image:
    """Compose a grid (at most four columns) of labelled panels."""
    count = len(loaded_images)
    columns = min(MAX_COLUMNS, count)
    rows = (count + columns - 1) // columns
    content_w = columns * panel_w + (columns - 1) * COLUMN_GAP
    width = content_w + 2 * OUTER_MARGIN

    unit = min(panel_w, panel_h)
    heading_size = max(11, min(26, int(round(unit * 0.038))))
    label_size = max(12, min(30, int(round(unit * 0.042))))
    pad = _panel_padding(panel_w, panel_h)

    scratch = ImageDraw.Draw(Image.new("RGB", (1, 1)))

    captions: list[tuple[str, Any]] = []
    caption_h = 0
    for index, item in enumerate(loaded_images, start=1):
        fitted, font = _fit_text(
            scratch,
            f"{index} · {item['label']}",
            max(1, panel_w - 2 * pad),
            size=label_size,
            bold=True,
        )
        captions.append((fitted, font))
        if fitted and font:
            caption_h = max(caption_h, _text_size(scratch, fitted, font)[1])

    count_text = "1 image" if count == 1 else f"{count} images"
    count_text, count_font = _fit_text(scratch, count_text, content_w, size=heading_size, bold=False)
    count_w = _text_size(scratch, count_text, count_font)[0] if count_text else 0
    heading_max_w = max(1, content_w - count_w - 20) if count_w else content_w
    heading_text, heading_font = _fit_text(scratch, "RENDER GALLERY", heading_max_w, size=heading_size, bold=True)

    heading_h = 0
    if heading_text and heading_font:
        heading_h = max(heading_h, _text_size(scratch, heading_text, heading_font)[1])
    if count_text and count_font:
        heading_h = max(heading_h, _text_size(scratch, count_text, count_font)[1])

    header_top = OUTER_MARGIN
    accent_y = header_top + heading_h + 5
    rule_y = header_top + heading_h + 16
    grid_top = rule_y + 14
    height = grid_top + rows * panel_h + (rows - 1) * ROW_GAP + OUTER_MARGIN

    sheet = Image.new("RGB", (width, height), SHEET_BG)
    draw = ImageDraw.Draw(sheet)

    if heading_text and heading_font:
        text_w, _ = _draw_text(draw, OUTER_MARGIN, header_top, heading_text, heading_font, TEXT_PRIMARY)
        bar_w = min(text_w, max(24, heading_size * 2))
        draw.rectangle([OUTER_MARGIN, accent_y, OUTER_MARGIN + bar_w - 1, accent_y + 2], fill=ACCENT)
    if count_text and count_font:
        count_x = width - OUTER_MARGIN - count_w
        _draw_text(draw, count_x, header_top, count_text, count_font, TEXT_MUTED)
    draw.line([(OUTER_MARGIN, rule_y), (width - OUTER_MARGIN - 1, rule_y)], fill=RULE)

    for index, item in enumerate(loaded_images):
        row, column = divmod(index, columns)
        cell_x = OUTER_MARGIN + column * (panel_w + COLUMN_GAP)
        cell_y = grid_top + row * (panel_h + ROW_GAP)
        _paint_panel(
            sheet,
            draw,
            cell_x,
            cell_y,
            panel_w,
            panel_h,
            item["image"],
            caption=captions[index],
            caption_band_h=caption_h,
        )

    return sheet


# ---------------------------------------------------------------------------
# CLI parsing, validation and IO
# ---------------------------------------------------------------------------

def _abspath(value: str) -> str:
    return os.path.abspath(value)


def _require_path(value: Any, where: str, base_dir: str | None = None) -> str:
    if not isinstance(value, str) or not value.strip():
        raise CompareError(f"{where} must be a non-empty string path")
    candidate = value if os.path.isabs(value) else os.path.join(base_dir, value) if base_dir else value
    return _abspath(candidate)


def _clean_label(value: Any, where: str, fallback: str) -> str:
    if value is None:
        return fallback
    if not isinstance(value, str):
        raise CompareError(f"{where} must be a string when present")
    cleaned = " ".join(value.split())
    return cleaned if cleaned else fallback


def _parse_json_arg(raw: str, flag: str) -> Any:
    try:
        return json.loads(raw)
    except json.JSONDecodeError as exc:
        raise CompareError(f"{flag} is not valid JSON: {exc}") from None


def _parse_pairs(raw: str, base_dir: str | None = None) -> list[dict[str, str]]:
    data = _parse_json_arg(raw, "--pairs-json")
    if not isinstance(data, list):
        raise CompareError("--pairs-json must be a JSON array of {reference, render, label?, referenceMask?, renderMask?} objects")
    if len(data) == 0:
        raise CompareError("--pairs-json must contain at least 1 pair (got 0)")
    if len(data) > MAX_PAIRS:
        raise CompareError(f"--pairs-json accepts at most {MAX_PAIRS} pairs (got {len(data)})")
    pairs: list[dict[str, str]] = []
    for index, entry in enumerate(data):
        where = f"pairs[{index}]"
        if not isinstance(entry, dict):
            raise CompareError(f"{where} must be an object with reference and render paths")
        pair = {
            "reference": _require_path(entry.get("reference"), f"{where}.reference", base_dir),
            "render": _require_path(entry.get("render"), f"{where}.render", base_dir),
            "label": _clean_label(entry.get("label"), f"{where}.label", f"Pair {index + 1}"),
        }
        for mask_field in ("referenceMask", "renderMask"):
            mask_value = entry.get(mask_field)
            if mask_value is not None:
                pair[mask_field] = _require_path(mask_value, f"{where}.{mask_field}", base_dir)
        pairs.append(pair)
    return pairs


def _parse_gallery(raw: str, base_dir: str | None = None) -> list[dict[str, str]]:
    data = _parse_json_arg(raw, "--gallery-json")
    if not isinstance(data, list):
        raise CompareError("--gallery-json must be a JSON array of {path, label?} objects")
    if len(data) == 0:
        raise CompareError("--gallery-json must contain at least 1 image (got 0)")
    if len(data) > MAX_GALLERY_IMAGES:
        raise CompareError(f"--gallery-json accepts at most {MAX_GALLERY_IMAGES} images (got {len(data)})")
    images: list[dict[str, str]] = []
    for index, entry in enumerate(data):
        where = f"images[{index}]"
        if not isinstance(entry, dict):
            raise CompareError(f"{where} must be an object with a path field")
        images.append(
            {
                "path": _require_path(entry.get("path"), f"{where}.path", base_dir),
                "label": _clean_label(entry.get("label"), f"{where}.label", f"Image {index + 1}"),
            }
        )
    return images


def _validate_panel(panel_w: int, panel_h: int) -> None:
    for flag, value in (("--panel-width", panel_w), ("--panel-height", panel_h)):
        if value < MIN_PANEL or value > MAX_PANEL:
            raise CompareError(f"{flag} must be an integer between {MIN_PANEL} and {MAX_PANEL} (got {value})")
    if panel_w * panel_h > MAX_PANEL_AREA:
        raise CompareError(
            f"panel size {panel_w}x{panel_h} is too large (limit {MAX_PANEL_AREA} pixels per panel)"
        )


def _image_report(entry: dict[str, Any]) -> dict[str, Any]:
    return {
        "path": entry["path"],
        "width": entry["width"],
        "height": entry["height"],
        "metrics": entry["metrics"],
    }


def _load_pair_explicit_mask(
    pair: dict[str, str],
    side: str,
    index: int,
    image_entry: dict[str, Any],
    warnings: list[str],
) -> tuple[np.ndarray, dict[str, Any]] | None:
    """Load one optional explicit mask for a pair and record a size-mismatch warning."""
    field = side + "Mask"
    mask_path = pair.get(field)
    if mask_path is None:
        return None
    explicit = _load_explicit_mask(
        mask_path, f"pairs[{index}].{field}", (image_entry["width"], image_entry["height"])
    )
    info = explicit[1]
    if not info["sizeMatchesImage"]:
        warnings.append(
            f"pairs[{index}].{field} is {info['maskWidth']}x{info['maskHeight']} "
            f"but the {side} image is {image_entry['width']}x{image_entry['height']}; "
            "the mask is bbox-normalized, so verify it belongs to that image"
        )
    return explicit


def _write_atomic(path: str, data: bytes, label: str) -> None:
    parent = os.path.dirname(path) or os.curdir
    try:
        os.makedirs(parent, exist_ok=True)
    except OSError as exc:
        raise CompareError(f"Cannot create directory for {label} {path}: {exc}") from None
    temp_path: str | None = None
    try:
        handle, temp_path = tempfile.mkstemp(prefix=".ba_compare_", suffix=".tmp", dir=parent)
        with os.fdopen(handle, "wb") as stream:
            stream.write(data)
        os.replace(temp_path, path)
        temp_path = None
    except OSError as exc:
        raise CompareError(f"Cannot write {label} {path}: {exc}") from None
    finally:
        if temp_path is not None:
            try:
                os.unlink(temp_path)
            except OSError:
                pass


def _write_outputs(sheet: Image.Image, out_path: str, report: dict[str, Any], report_path: str) -> None:
    buffer = io.BytesIO()
    try:
        sheet.save(buffer, format="JPEG", quality=JPEG_QUALITY)
    except Exception as exc:
        raise CompareError(f"Cannot encode JPEG for {out_path}: {exc}") from None
    report_text = json.dumps(report, ensure_ascii=False, indent=2, allow_nan=False) + "\n"
    _write_atomic(out_path, buffer.getvalue(), "sheet")
    _write_atomic(report_path, report_text.encode("utf-8", "replace"), "report")


def _run(args: argparse.Namespace) -> dict[str, Any]:
    _validate_panel(args.panel_width, args.panel_height)
    out_path = _abspath(args.out)
    report_path = _abspath(args.report)
    if os.path.normcase(out_path) == os.path.normcase(report_path):
        raise CompareError("--out and --report must point to different files")
    overlay_dir = _abspath(args.overlay_dir) if getattr(args, "overlay_dir", None) else None
    project_dir = _abspath(args.project_dir) if getattr(args, "project_dir", None) else None
    sheet_stem = os.path.splitext(os.path.basename(out_path))[0]

    if args.pairs_json is not None:
        pairs = _parse_pairs(args.pairs_json, project_dir)
        loaded_pairs: list[dict[str, Any]] = []
        warnings: list[str] = []
        for index, pair in enumerate(pairs):
            reference = _load_image_entry(pair["reference"], f"pairs[{index}].reference")
            render = _load_image_entry(pair["render"], f"pairs[{index}].render")
            reference_explicit = _load_pair_explicit_mask(pair, "reference", index, reference, warnings)
            render_explicit = _load_pair_explicit_mask(pair, "render", index, render, warnings)
            silhouette, reference_mask, render_mask = _compare_silhouettes(
                reference["image"], render["image"], reference_explicit, render_explicit
            )
            if overlay_dir is not None and silhouette.get("available") and reference_mask is not None and render_mask is not None:
                overlay_path = os.path.join(overlay_dir, f"{sheet_stem}-silhouette-{index + 1:02d}.png")
                buffer = io.BytesIO()
                _silhouette_overlay(reference_mask, render_mask).save(buffer, format="PNG")
                _write_atomic(overlay_path, buffer.getvalue(), "silhouette overlay")
                silhouette["overlayPath"] = overlay_path
            loaded_pairs.append({"label": pair["label"], "reference": reference, "render": render, "silhouette": silhouette})
        sheet = _compose_pairs(loaded_pairs, args.panel_width, args.panel_height)
        report: dict[str, Any] = {
            "ok": True,
            "mode": "pairs",
            "sheetPath": out_path,
            "width": sheet.width,
            "height": sheet.height,
            "panel": {"width": args.panel_width, "height": args.panel_height},
            "pairs": [
                {
                    "index": index,
                    "label": item["label"],
                    "reference": _image_report(item["reference"]),
                    "render": _image_report(item["render"]),
                    "silhouette": item["silhouette"],
                }
                for index, item in enumerate(loaded_pairs, start=1)
            ],
            "warnings": warnings,
            "note": METRICS_NOTE,
        }
    else:
        images = _parse_gallery(args.gallery_json, project_dir)
        loaded_images: list[dict[str, Any]] = []
        for index, item in enumerate(images):
            loaded = _load_image_entry(item["path"], f"images[{index}].path")
            loaded["label"] = item["label"]
            loaded_images.append(loaded)
        sheet = _compose_gallery(loaded_images, args.panel_width, args.panel_height)
        report = {
            "ok": True,
            "mode": "gallery",
            "sheetPath": out_path,
            "width": sheet.width,
            "height": sheet.height,
            "panel": {"width": args.panel_width, "height": args.panel_height},
            "images": [
                {
                    "index": index,
                    "label": item["label"],
                    "path": item["path"],
                    "width": item["width"],
                    "height": item["height"],
                    "metrics": item["metrics"],
                }
                for index, item in enumerate(loaded_images, start=1)
            ],
            "warnings": [],
            "note": METRICS_NOTE,
        }

    _write_outputs(sheet, out_path, report, report_path)
    return report


def _build_parser() -> argparse.ArgumentParser:
    class _Parser(argparse.ArgumentParser):
        def error(self, message: str) -> None:
            raise CompareError(message)

    parser = _Parser(
        prog="ba_compare.py",
        description="Compose reference-vs-render comparison sheets and render galleries.",
    )
    parser.add_argument("--out", required=True, metavar="JPG", help="output comparison sheet path (JPEG)")
    parser.add_argument("--report", required=True, metavar="JSON", help="output report JSON path")
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--pairs-json", metavar="JSON", help="JSON array of 1..6 {label?, reference, render, referenceMask?, renderMask?} pairs")
    group.add_argument("--gallery-json", metavar="JSON", help="JSON array of 1..12 {label?, path} images")
    parser.add_argument("--panel-width", type=int, default=DEFAULT_PANEL_WIDTH, metavar="PX", help="panel width (default 640)")
    parser.add_argument("--panel-height", type=int, default=DEFAULT_PANEL_HEIGHT, metavar="PX", help="panel height (default 480)")
    parser.add_argument("--overlay-dir", metavar="DIR", help="optional directory for silhouette PNG overlays (green=reference only, pink=render only)")
    parser.add_argument("--project-dir", metavar="DIR", help="resolve relative image and mask paths against this directory (default: current working directory)")
    return parser


def _emit(payload: dict[str, Any]) -> None:
    """Print exactly one JSON document to stdout."""
    line = json.dumps(payload, ensure_ascii=True, allow_nan=False)
    try:
        sys.stdout.write(line + "\n")
        sys.stdout.flush()
    except (BrokenPipeError, OSError):
        pass


def main(argv: Sequence[str] | None = None) -> int:
    try:
        args = _build_parser().parse_args(argv)
        report = _run(args)
    except CompareError as exc:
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
