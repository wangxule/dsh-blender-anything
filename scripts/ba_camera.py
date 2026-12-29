#!/usr/bin/env python3
"""Planar homography and OpenCV-convention camera pose estimation.

Standalone helper module for M6 (`reference.planar_pose`). It depends only on
the Python standard library and NumPy: no bpy, no scipy, no OpenCV. It does not
read or write files and never exits the process; callers import:

    from ba_camera import planar_pose, call
    result = planar_pose(args)
    result = call("planar_pose", args)

Only the single op `"planar_pose"` is supported by `call`; an unknown op raises
a clear ValueError. Bad input or degenerate geometry is reported as an
`{"ok": False, "error": ...}` dict (never a silent fake result) so the engine
can return a receipt without crashing.

Inputs (JSON-serialisable dict)
-------------------------------
image_points   at least 4 [u, v] pixel positions (finite numbers); y points down.
world_points   same length, each [X, Y] or [X, Y, Z] on the plane Z = 0
               (|Z| <= 1e-8 required; 2D points are treated as Z = 0).
focal_px       optional positive focal length in pixels.
               Alternatively focal_length_mm + sensor_width_mm + image_width
               derive focal_px = focal_length_mm * image_width / sensor_width_mm.
principal_point  optional [cx, cy]; otherwise both image_width and image_height
               give the image-centre principal point.
image_width    optional positive image width (pixels); also used for output and
image_height   optional positive image height (pixels).   [for focal derivation]
refine         optional bool, default True: bounded Levenberg-Marquardt
               refinement of the homography in normalised image coordinates.

Algorithm
---------
1. Hartley normalisation of world and image points (centroid + mean distance
   sqrt(2)) and a check for coincident/collinear configurations.
2. Normalised DLT: SVD of the 2n x 9 design matrix; the last right singular
   vector gives H (world plane -> pixels). The DLT design condition number is
   checked; rank-deficient / very ill-conditioned inputs fail explicitly.
3. Optional LM refinement (at most 30 outer passes): H is rescaled so its
   largest-magnitude entry is fixed to 1 (8 free parameters); residual and
   analytic Jacobian are evaluated in normalised image coordinates. Steps that
   make denominators cross zero, vanish, or increase the cost are rejected. The
   refined homography is kept only if it is valid and lowers the pixel
   reprojection RMS by at least MIN_REFINE_IMPROVEMENT_PX; otherwise the DLT
   homography is retained and `method` stays "normalized_dlt".
4. Output H is scaled to unit Frobenius norm and signed so that every observed
   denominator w_i = H[2] . [X_i, Y_i, 1] is positive. Mixed signs, a vanishing
   denominator or a vanishing relative denominator are rejected explicitly.
5. Pose decomposition runs only when K is fully known: focal (pixel or
   mm/sensor/width) AND principal point (explicit or image centre). With
   M = K^-1 H, r1/r2 are taken from the first two columns, scaled by
   2 / (||m1|| + ||m2||), normalised, and R = [r1, r2, r1 x r2] is projected
   onto SO(3) with an SVD. t = scale * m3. Both global signs are evaluated;
   the solution with all world points at positive depth is chosen. For the
   intended front-side target this camera is on the +Z side (and t_z > 0 when
   the world origin is in view). A back-side view returns its positive-depth
   (-Z side) solution with a warning. det(R) = +1 by construction.

Conventions
-----------
* OpenCV camera coordinates: Xc = R Xw + t, +Z forward, +Y down, +X right.
  Pixels: u = f * Xc_x / Xc_z + cx, v = f * Xc_y / Xc_z + cy.
* K is square-pixel, zero-skew, distortion-free:
  [[f, 0, cx], [0, f, cy], [0, 0, 1]].
* cameraPositionWorld = -R^T t; forwardWorld = R^T [0, 0, 1];
  upWorld = R^T [0, -1, 0].
* Units: positions, translations and look_at follow world_points units. Plan
  camera fields use the *_m suffix and therefore assume world_points are metres.
* Residuals are reported in pixels (input image-point units) with 0-based
  indices. Top-level reprojectionRmsPx / reprojectionMaxPx are measured from H;
  pose.reprojectionRmsPx mirrors that overall solve RMS, while the extra
  pose.poseReprojectionRmsPx is measured from K [R | t] for the plane points.

Output (ok=True)
----------------
{ok, method: "normalized_dlt" | "refined_dlt", refined, iterations, homography,
 pointCount, reprojectionRmsPx, reprojectionMaxPx,
 residuals: [{index, errorPx}], intrinsics: null | {focalPx, cx, cy,
 imageWidth?, imageHeight?}, pose: null | {convention: "opencv", R, t,
 cameraPositionWorld, forwardWorld, upWorld, reprojectionRmsPx,
 poseReprojectionRmsPx},
 suggestedPlanCamera: null | {position_m, look_at_m, focal_length_mm?,
 sensor_width_mm?, confidence: "estimated", source: "planar_pose", notes},
 warnings: [str], note: str}

Without full intrinsics, pose and suggestedPlanCamera are null and warnings
include "pose requires focal/intrinsics". suggestedPlanCamera is returned only
with a solved pose; it is never written to plan.json. look_at_m is the point on
the solved optical axis at the target centroid's mean depth (it equals the
world centroid when the target is centred on the optical axis). Camera roll is
not representable by plan.camera; the pose's upWorld is authoritative.

Limits
------
Planar target only (Z = 0, 2D or 3D points); single view; no lens distortion,
no skew, no principal-point solving; focal is required for pose and is not
guessed; a planar homography has a front/back two-fold ambiguity resolved by
positive depth (front-side +Z convention); this is not multi-view SfM.
"""

from __future__ import annotations

import json
import math
from typing import Any

import numpy as np

__all__ = ["SUPPORTED_OPS", "call", "planar_pose"]

SUPPORTED_OPS = ("planar_pose",)

MIN_POINTS = 4
PLANE_TOLERANCE = 1e-8

MAX_REFINE_ITERATIONS = 30
MAX_INNER_STEPS = 12
INITIAL_DAMPING = 1e-3
MAX_DAMPING = 1e12
MIN_REFINE_IMPROVEMENT_PX = 1e-9

MAX_DLT_CONDITION = 1e8
WARN_DLT_CONDITION = 1e5
COLLINEAR_RATIO = 1e-8
DUPLICATE_DECIMALS = 12

DENOM_REL_FLOOR = 1e-9
DENOM_CANCELLATION_FLOOR = 1e-12

NOTE = (
    "Planar homography on the world plane Z=0; pixels are (u right, v down). "
    "pose uses OpenCV camera coordinates (Xc = R Xw + t; +Z forward, +Y down); "
    "cameraPositionWorld = -R^T t, forwardWorld = R^T [0,0,1], upWorld = R^T [0,-1,0]. "
    "Intrinsics assume square pixels, zero skew and no lens distortion. "
    "Positions and t use world_points units; suggestedPlanCamera fields are named *_m "
    "and assume world_points are metres. "
    "look_at_m is the optical-axis point at the target centroid's mean depth "
    "(camera roll is not encoded by plan.camera). "
    "suggestedPlanCamera is an estimated suggestion only and is never written to plan.json. "
    "It includes focal_length_mm and sensor_width_mm only when those millimetre inputs were supplied; "
    "with focal_px-only intrinsics it omits them and cannot be saved as plan.camera directly: convert "
    "with focal_length_mm = focal_px * sensor_width_mm / image_width (or pass the millimetre inputs). "
    "method is refined_dlt only when LM refinement reduced the pixel reprojection RMS; "
    "iterations counts LM passes attempted (at most 30). Residual indices are 0-based. "
    "pose.reprojectionRmsPx mirrors the overall solve RMS; pose.poseReprojectionRmsPx "
    "is measured from K [R | t]."
)

SUGGESTED_CAMERA_NOTES = "Planar homography pose; verify against your scene and units."


class _CameraError(ValueError):
    """Internal failure carrying any warnings collected before the failure."""

    def __init__(self, message: str, warnings: list[str] | None = None) -> None:
        super().__init__(message)
        self.warnings = list(warnings or [])


def _fail(message: Any, warnings: list[str] | None = None) -> dict[str, Any]:
    return {
        "ok": False,
        "error": str(message),
        "warnings": [str(item) for item in (warnings or [])],
    }


def _is_bool(value: Any) -> bool:
    return isinstance(value, (bool, np.bool_))


def _number(value: Any, label: str, *, positive: bool = False) -> float:
    if _is_bool(value) or not isinstance(value, (int, float, np.integer, np.floating)):
        suffix = " greater than 0" if positive else ""
        raise _CameraError("%s must be a finite number%s" % (label, suffix))
    number = float(value)
    if not math.isfinite(number):
        raise _CameraError("%s must be a finite number" % label)
    if positive and number <= 0.0:
        raise _CameraError("%s must be greater than 0" % label)
    return number


def _optional_number(args: dict[str, Any], key: str, *, positive: bool = False) -> float | None:
    if key not in args or args[key] is None:
        return None
    return _number(args[key], key, positive=positive)


def _as_sequence(value: Any, label: str) -> list[Any]:
    if isinstance(value, np.ndarray):
        if value.ndim == 0:
            raise _CameraError("%s must be an array or list" % label)
        return value.tolist()
    if isinstance(value, (list, tuple)):
        return list(value)
    raise _CameraError("%s must be an array or list" % label)


def _parse_image_points(args: dict[str, Any]) -> list[tuple[float, float]]:
    if "image_points" not in args or args["image_points"] is None:
        raise _CameraError("image_points is required (at least %d [u, v] pixel points)" % MIN_POINTS)
    raw = _as_sequence(args["image_points"], "image_points")
    points: list[tuple[float, float]] = []
    for index, item in enumerate(raw):
        coords = _as_sequence(item, "image_points[%d]" % index)
        if len(coords) != 2:
            raise _CameraError("image_points[%d] must be [u, v] (got %d coordinate(s))" % (index, len(coords)))
        u = _number(coords[0], "image_points[%d][0]" % index)
        v = _number(coords[1], "image_points[%d][1]" % index)
        points.append((u, v))
    return points


def _parse_world_points(args: dict[str, Any]) -> list[tuple[float, float]]:
    if "world_points" not in args or args["world_points"] is None:
        raise _CameraError("world_points is required (at least %d points on the plane Z=0)" % MIN_POINTS)
    raw = _as_sequence(args["world_points"], "world_points")
    points: list[tuple[float, float]] = []
    for index, item in enumerate(raw):
        coords = _as_sequence(item, "world_points[%d]" % index)
        if len(coords) not in (2, 3):
            raise _CameraError(
                "world_points[%d] must be [X, Y] or [X, Y, Z] on the plane Z=0 (got %d coordinate(s))"
                % (index, len(coords))
            )
        x = _number(coords[0], "world_points[%d][0]" % index)
        y = _number(coords[1], "world_points[%d][1]" % index)
        if len(coords) == 3:
            z = _number(coords[2], "world_points[%d][2]" % index)
            if abs(z) > PLANE_TOLERANCE:
                raise _CameraError(
                    "world_points[%d] is not on the Z=0 plane (z=%s; |Z| must be <= %g); "
                    "non-coplanar or offset planes are not supported"
                    % (index, format(z, ".9g"), PLANE_TOLERANCE)
                )
        points.append((x, y))
    return points


def _image_dimension_value(value: float) -> int | float:
    rounded = round(value)
    if abs(value - rounded) < 1e-9 and rounded >= 1:
        return int(rounded)
    return float(value)


def _normalize_points(
    points: np.ndarray,
    label: str,
    warnings: list[str],
) -> tuple[np.ndarray, np.ndarray, float]:
    """Hartley-normalise 2D points and reject coincident/collinear layouts."""
    centroid = points.mean(axis=0)
    if not np.all(np.isfinite(centroid)):
        raise _CameraError("%s centroid is non-finite; coordinate magnitudes are too large" % label, warnings)
    centered = points - centroid
    distances = np.hypot(centered[:, 0], centered[:, 1])
    mean_distance = float(distances.mean())
    coord_scale = float(np.max(np.abs(points))) if points.size else 0.0
    if (
        not math.isfinite(mean_distance)
        or mean_distance <= 0.0
        or mean_distance <= 1e-15 * max(1.0, coord_scale)
    ):
        raise _CameraError(
            "%s are degenerate: all points are identical or effectively coincident (mean spread %s)"
            % (label, format(mean_distance, ".6g")),
            warnings,
        )
    scale = math.sqrt(2.0) / mean_distance
    normalized = centered * scale
    if not np.all(np.isfinite(normalized)):
        raise _CameraError("%s could not be normalised to finite values; check coordinate magnitudes" % label, warnings)
    # Collinearity: second singular value of the centred normalised points.
    try:
        singular = np.linalg.svd(normalized - normalized.mean(axis=0), compute_uv=False)
    except np.linalg.LinAlgError as exc:
        raise _CameraError("%s normalisation SVD failed: %s" % (label, exc), warnings) from None
    if singular.size < 2 or not np.all(np.isfinite(singular)) or float(singular[0]) <= 0.0:
        raise _CameraError("%s are degenerate: no usable 2D spread" % label, warnings)
    spread_ratio = float(singular[1] / singular[0])
    if spread_ratio <= COLLINEAR_RATIO:
        raise _CameraError(
            "%s are degenerate: all points are collinear (spread ratio %.3g <= %g); "
            "at least four points in general position are required"
            % (label, spread_ratio, COLLINEAR_RATIO),
            warnings,
        )
    transform = np.array(
        [
            [scale, 0.0, -scale * float(centroid[0])],
            [0.0, scale, -scale * float(centroid[1])],
            [0.0, 0.0, 1.0],
        ],
        dtype=float,
    )
    return normalized, transform, scale


def _invert_normalization(transform: np.ndarray) -> np.ndarray:
    scale = float(transform[0, 0])
    return np.array(
        [
            [1.0 / scale, 0.0, -float(transform[0, 2]) / scale],
            [0.0, 1.0 / scale, -float(transform[1, 2]) / scale],
            [0.0, 0.0, 1.0],
        ],
        dtype=float,
    )


def _unique_count(keys: list[tuple[float, ...]]) -> int:
    return len(set(keys))


def _estimate_dlt(
    world_xy: np.ndarray,
    image_uv: np.ndarray,
    warnings: list[str],
) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """Normalised DLT. Returns raw H (pixel domain), H_norm, wn, inn, Tw, Ti."""
    wn, transform_w, _ = _normalize_points(world_xy, "world_points", warnings)
    inn, transform_i, _ = _normalize_points(image_uv, "image_points", warnings)

    world_keys = [tuple(np.round(row, DUPLICATE_DECIMALS)) for row in wn]
    image_keys = [tuple(np.round(row, DUPLICATE_DECIMALS)) for row in inn]
    pair_keys = list(zip(world_keys, image_keys))
    unique_world = _unique_count(world_keys)
    unique_image = _unique_count(image_keys)
    unique_pairs = _unique_count(pair_keys)
    repeated_world = len(world_keys) - unique_world
    repeated_image = len(image_keys) - unique_image
    repeated_pairs = len(pair_keys) - unique_pairs
    if unique_pairs < MIN_POINTS:
        raise _CameraError(
            "fewer than %d distinct correspondences after removing duplicate points (got %d); "
            "the homography is underdetermined"
            % (MIN_POINTS, unique_pairs),
            warnings,
        )
    if unique_world < MIN_POINTS or unique_image < MIN_POINTS:
        raise _CameraError(
            "fewer than %d distinct %s points (got world=%d, image=%d); "
            "the homography is underdetermined or the correspondences are inconsistent"
            % (MIN_POINTS, "world" if unique_world < MIN_POINTS else "image", unique_world, unique_image),
            warnings,
        )
    if repeated_pairs or repeated_world or repeated_image:
        warnings.append(
            "duplicate correspondences detected (%d repeated pair(s), %d repeated world point(s), "
            "%d repeated image point(s)); duplicates add no independent constraints"
            % (repeated_pairs, repeated_world, repeated_image)
        )

    n = len(wn)
    design = np.zeros((2 * n, 9), dtype=float)
    x = wn[:, 0]
    y = wn[:, 1]
    u = inn[:, 0]
    v = inn[:, 1]
    design[0::2, 3] = -x
    design[0::2, 4] = -y
    design[0::2, 5] = -1.0
    design[0::2, 6] = v * x
    design[0::2, 7] = v * y
    design[0::2, 8] = v
    design[1::2, 0] = x
    design[1::2, 1] = y
    design[1::2, 2] = 1.0
    design[1::2, 6] = -u * x
    design[1::2, 7] = -u * y
    design[1::2, 8] = -u

    try:
        # With 4 points the design matrix is 8x9; the null vector lives in the
        # 9th row of the full Vt and numpy's reduced SVD would omit it.
        if design.shape[0] < design.shape[1]:
            _, singular, vt = np.linalg.svd(design, full_matrices=True)
        else:
            _, singular, vt = np.linalg.svd(design, full_matrices=False)
    except np.linalg.LinAlgError as exc:
        raise _CameraError("DLT SVD did not converge: %s" % exc, warnings) from None

    if (
        singular.size < 8
        or not np.all(np.isfinite(singular))
        or float(singular[0]) <= 0.0
    ):
        raise _CameraError("degenerate point configuration: DLT design matrix has no usable singular values", warnings)
    smallest_signal = float(singular[7])
    condition = float(singular[0]) / smallest_signal if smallest_signal > 0.0 else float("inf")
    if not math.isfinite(condition) or condition > MAX_DLT_CONDITION:
        raise _CameraError(
            "degenerate or ill-conditioned point configuration: DLT design matrix condition number %s "
            "exceeds %g (points may be collinear, duplicated or clustered); homography not solved"
            % (format(condition, ".3g"), MAX_DLT_CONDITION),
            warnings,
        )
    if condition > WARN_DLT_CONDITION:
        warnings.append(
            "ill-conditioned point configuration: DLT condition number %.3g exceeds %.3g; "
            "the homography may be unstable" % (condition, WARN_DLT_CONDITION)
        )

    h_norm = vt[-1].reshape(3, 3)
    h_raw = _invert_normalization(transform_i) @ h_norm @ transform_w
    if not np.all(np.isfinite(h_raw)):
        raise _CameraError(
            "DLT produced a non-finite homography; check coordinate magnitudes and point configuration",
            warnings,
        )
    return h_raw, h_norm, wn, inn, transform_w, transform_i


def _project_homography(homography: np.ndarray, world_xy: np.ndarray) -> np.ndarray:
    homogeneous = np.column_stack([world_xy, np.ones(len(world_xy))])
    return (homography @ homogeneous.T).T


def _validate_homography(
    homography: np.ndarray,
    world_xy: np.ndarray,
    image_uv: np.ndarray,
    warnings: list[str],
    context: str,
) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """Check denominators, reject mixed signs, sign-normalise and measure error.

    The returned H has unit Frobenius norm and every observed denominator
    w_i = H[2] . [X_i, Y_i, 1] strictly positive.
    """
    if not np.all(np.isfinite(homography)):
        raise _CameraError("%s homography contains non-finite values" % context, warnings)
    frobenius = float(np.linalg.norm(homography))
    if not math.isfinite(frobenius) or frobenius <= 0.0:
        raise _CameraError("%s homography is zero or non-finite" % context, warnings)
    h = homography / frobenius
    q = _project_homography(h, world_xy)
    if not np.all(np.isfinite(q)):
        raise _CameraError("%s homography projects world points to non-finite values" % context, warnings)
    w = q[:, 2]
    abs_w = np.abs(w)
    max_w = float(np.max(abs_w))
    if not math.isfinite(max_w) or max_w <= 0.0:
        raise _CameraError("%s homography has a zero denominator for all world points" % context, warnings)

    homogeneous = np.column_stack([world_xy, np.ones(len(world_xy))])
    row3 = h[2]
    terms = (
        np.abs(homogeneous[:, 0] * row3[0])
        + np.abs(homogeneous[:, 1] * row3[1])
        + abs(float(row3[2]))
    )
    relative = abs_w / np.maximum(terms, np.finfo(float).tiny)
    cancelled = np.where(relative <= DENOM_CANCELLATION_FLOOR)[0]
    if cancelled.size:
        raise _CameraError(
            "%s homography denominator is near zero at point index %d (cancellation); "
            "the plane target lies on or too close to the horizon" % (context, int(cancelled[0])),
            warnings,
        )
    if float(np.min(abs_w)) <= DENOM_REL_FLOOR * max_w:
        index = int(np.argmin(abs_w))
        raise _CameraError(
            "%s homography denominator is near zero relative to the other points at index %d; "
            "the mapping is ill-conditioned" % (context, index),
            warnings,
        )

    positive = w > 0.0
    negative = w < 0.0
    if np.any(positive) and np.any(negative):
        raise _CameraError(
            "%s homography denominator changes sign across world points; no single camera can see "
            "all points in front of the plane" % context,
            warnings,
        )
    if np.all(negative):
        h = -h
        q = -q
    predicted = q[:, :2] / q[:, 2:3]
    errors = np.hypot(predicted[:, 0] - image_uv[:, 0], predicted[:, 1] - image_uv[:, 1])
    if not np.all(np.isfinite(errors)):
        raise _CameraError("%s reprojection errors are non-finite" % context, warnings)
    return h, q, predicted, errors


def _normalized_projection(
    h_norm: np.ndarray,
    wn: np.ndarray,
    inn: np.ndarray,
) -> tuple[float, np.ndarray] | None:
    """Cost and projection for a normalised-domain homography, or None if invalid."""
    homogeneous = np.column_stack([wn, np.ones(len(wn))])
    q = (h_norm @ homogeneous.T).T
    if not np.all(np.isfinite(q)):
        return None
    q3 = q[:, 2]
    abs_q3 = np.abs(q3)
    max_q3 = float(np.max(abs_q3))
    if not math.isfinite(max_q3) or max_q3 <= 0.0:
        return None
    if np.any((q3 > 0.0) != (q3[0] > 0.0)):
        return None
    if float(np.min(abs_q3)) <= DENOM_REL_FLOOR * max_q3:
        return None
    row3 = h_norm[2]
    terms = (
        np.abs(homogeneous[:, 0] * row3[0])
        + np.abs(homogeneous[:, 1] * row3[1])
        + abs(float(row3[2]))
    )
    if np.any(abs_q3 <= DENOM_CANCELLATION_FLOOR * np.maximum(terms, np.finfo(float).tiny)):
        return None
    predicted = q[:, :2] / q3[:, None]
    diff = predicted - inn
    cost = float(np.sum(diff * diff))
    if not math.isfinite(cost):
        return None
    return cost, q


def _residuals_and_jacobian(
    h_norm: np.ndarray,
    wn: np.ndarray,
    inn: np.ndarray,
) -> tuple[np.ndarray, np.ndarray]:
    """Residual vector (2n) and analytic Jacobian (2n x 9) in normalised space."""
    n = len(wn)
    residuals = np.empty(2 * n, dtype=float)
    jacobian = np.zeros((2 * n, 9), dtype=float)
    for i in range(n):
        p = np.array([wn[i, 0], wn[i, 1], 1.0], dtype=float)
        q = h_norm @ p
        inv_w = 1.0 / q[2]
        u = q[0] * inv_w
        v = q[1] * inv_w
        residuals[2 * i] = u - inn[i, 0]
        residuals[2 * i + 1] = v - inn[i, 1]
        jacobian[2 * i, 0:3] = p * inv_w
        jacobian[2 * i, 3:6] = 0.0
        jacobian[2 * i, 6:9] = -u * p * inv_w
        jacobian[2 * i + 1, 0:3] = 0.0
        jacobian[2 * i + 1, 3:6] = p * inv_w
        jacobian[2 * i + 1, 6:9] = -v * p * inv_w
    return residuals, jacobian


def _refine_homography_normalized(
    h_norm: np.ndarray,
    wn: np.ndarray,
    inn: np.ndarray,
    max_iterations: int = MAX_REFINE_ITERATIONS,
) -> tuple[np.ndarray, int, str]:
    """Bounded LM refinement of H in normalised image coordinates.

    The largest-magnitude entry of H is rescaled to 1 and held fixed (8 free
    parameters). Returns (h_norm, iterations, status) where iterations counts
    outer LM passes attempted (0..max_iterations).
    """
    flat = np.asarray(h_norm, dtype=float).reshape(9)
    gauge = int(np.argmax(np.abs(flat)))
    if not math.isfinite(float(flat[gauge])) or abs(float(flat[gauge])) <= 0.0:
        return h_norm, 0, "invalid"
    h = np.asarray(h_norm, dtype=float) / float(flat[gauge])
    h = h.reshape(3, 3).copy()
    free = [index for index in range(9) if index != gauge]
    initial = _normalized_projection(h, wn, inn)
    if initial is None:
        return h, 0, "invalid"
    cost = initial[0]
    damping = INITIAL_DAMPING
    iterations = 0
    status = "converged"

    for _ in range(max_iterations):
        iterations += 1
        residuals, jacobian = _residuals_and_jacobian(h, wn, inn)
        jac_free = jacobian[:, free]
        normal = jac_free.T @ jac_free
        gradient = jac_free.T @ residuals
        if not (np.all(np.isfinite(normal)) and np.all(np.isfinite(gradient))):
            status = "failed"
            break
        if float(np.linalg.norm(gradient)) <= 1e-16:
            break
        accepted = False
        finished = False
        for _attempt in range(MAX_INNER_STEPS):
            diag = np.maximum(np.diag(normal), 1e-12)
            damped = normal + damping * np.diag(diag)
            try:
                delta = np.linalg.solve(damped, -gradient)
            except np.linalg.LinAlgError:
                damping *= 10.0
                if damping > MAX_DAMPING:
                    break
                continue
            if not np.all(np.isfinite(delta)):
                damping *= 10.0
                if damping > MAX_DAMPING:
                    break
                continue
            candidate = h.copy()
            candidate.flat[free] += delta
            candidate.flat[gauge] = 1.0
            evaluation = _normalized_projection(candidate, wn, inn)
            if evaluation is not None and evaluation[0] < cost:
                relative_change = (cost - evaluation[0]) / max(cost, 1e-300)
                step = float(np.max(np.abs(delta)))
                h = candidate
                cost = evaluation[0]
                damping = max(damping * 0.3, 1e-12)
                accepted = True
                if relative_change < 1e-14 or step < 1e-14 * (1.0 + float(np.max(np.abs(h)))):
                    finished = True
                break
            damping *= 10.0
            if damping > MAX_DAMPING:
                break
        if finished:
            break
        if not accepted:
            # No step reduced the cost: converged to a local minimum or stalled.
            break

    return h, iterations, status


def _vector2(value: Any, label: str) -> list[float]:
    coords = _as_sequence(value, label)
    if len(coords) != 2:
        raise _CameraError("%s must be [x, y]" % label)
    return [_number(coords[0], "%s[0]" % label), _number(coords[1], "%s[1]" % label)]


def _solve_pose(
    homography: np.ndarray,
    intrinsics: dict[str, Any],
    world_xy: np.ndarray,
    image_uv: np.ndarray,
    warnings: list[str],
) -> tuple[dict[str, Any], np.ndarray, np.ndarray, float] | None:
    """Decompose H into an OpenCV pose.

    Returns (pose_dict_without_rms_fields, camera, forward, pose_rms) or None.
    """
    focal = float(intrinsics["focalPx"])
    cx = float(intrinsics["cx"])
    cy = float(intrinsics["cy"])
    k_inv = np.array(
        [
            [1.0 / focal, 0.0, -cx / focal],
            [0.0, 1.0 / focal, -cy / focal],
            [0.0, 0.0, 1.0],
        ],
        dtype=float,
    )
    m = k_inv @ homography
    if not np.all(np.isfinite(m)):
        warnings.append("pose not solved: K^-1 H is non-finite")
        return None
    m1 = m[:, 0]
    m2 = m[:, 1]
    m3 = m[:, 2]
    n1 = float(np.linalg.norm(m1))
    n2 = float(np.linalg.norm(m2))
    if not (math.isfinite(n1) and math.isfinite(n2)) or n1 <= 0.0 or n2 <= 0.0:
        warnings.append("pose not solved: homography/intrinsics are degenerate (zero column norm in K^-1 H)")
        return None
    if n1 <= 1e-12 * n2 or n2 <= 1e-12 * n1:
        warnings.append(
            "pose not solved: K^-1 H columns are extremely unbalanced; intrinsics are likely inconsistent "
            "with the homography"
        )
        return None
    scale = 2.0 / (n1 + n2)
    world3 = np.column_stack([world_xy, np.zeros(len(world_xy), dtype=float)])
    base_translation = scale * m3
    position_scale = max(
        float(np.linalg.norm(base_translation)),
        float(np.max(np.linalg.norm(world3, axis=1))),
        1e-300,
    )
    depth_tolerance = 1e-9 * position_scale

    candidates: list[dict[str, Any]] = []
    for sign in (1.0, -1.0):
        r1 = sign * scale * m1
        r2 = sign * scale * m2
        norm1 = float(np.linalg.norm(r1))
        norm2 = float(np.linalg.norm(r2))
        if norm1 <= 0.0 or norm2 <= 0.0 or not (math.isfinite(norm1) and math.isfinite(norm2)):
            continue
        u1 = r1 / norm1
        u2 = r2 / norm2
        approx = np.column_stack([u1, u2, np.cross(u1, u2)])
        try:
            u_mat, singular, vt = np.linalg.svd(approx)
        except np.linalg.LinAlgError:
            continue
        correction = np.eye(3)
        correction[2, 2] = 1.0 if float(np.linalg.det(u_mat @ vt)) >= 0.0 else -1.0
        rotation = u_mat @ correction @ vt
        translation = sign * scale * m3
        if not (np.all(np.isfinite(rotation)) and np.all(np.isfinite(translation))):
            continue
        depths = (rotation @ world3.T).T[:, 2] + translation[2]
        if not np.all(np.isfinite(depths)):
            continue
        camera = -rotation.T @ translation
        forward = rotation.T @ np.array([0.0, 0.0, 1.0])
        up = rotation.T @ np.array([0.0, -1.0, 0.0])
        candidates.append(
            {
                "sign": sign,
                "R": rotation,
                "t": translation,
                "depths": depths,
                "camera": camera,
                "forward": forward,
                "up": up,
                "all_front": bool(np.all(depths > depth_tolerance)),
                "singular_min": float(singular[-1]),
            }
        )

    if not candidates:
        warnings.append("pose not solved: decomposition produced no finite rotation/translation")
        return None

    front = [candidate for candidate in candidates if candidate["all_front"]]
    if len(front) == 1:
        chosen = front[0]
    elif len(front) == 2:
        # Only possible when all depths are essentially zero. Prefer +Z side.
        front.sort(key=lambda c: (bool(c["camera"][2] > 0.0), float(np.min(c["depths"]))), reverse=True)
        chosen = front[0]
        warnings.append(
            "pose sign is ambiguous: both decomposition signs place all points at positive depth "
            "(world points lie nearly in the camera plane); verify the front-side (+Z) convention"
        )
    else:
        warnings.append(
            "pose not solved: the homography does not place all world points in front of a camera "
            "(positive-depth check failed); the planar target may cross the horizon or the intrinsics "
            "may be inconsistent with the correspondences"
        )
        return None

    if chosen["singular_min"] < 1e-6:
        warnings.append(
            "pose decomposition is ill-conditioned: homography columns are nearly parallel "
            "(SVD ratio %.3g)" % chosen["singular_min"]
        )

    rotation = chosen["R"]
    translation = chosen["t"]
    camera = chosen["camera"]
    forward = chosen["forward"]
    up = chosen["up"]

    if float(camera[2]) <= 0.0:
        if float(translation[2]) > 0.0:
            warnings.append(
                "solved camera lies on the -Z side of the world plane (positive-depth solution, t_z > 0); "
                "the front-side (+Z) convention is not met"
            )
        else:
            warnings.append(
                "solved camera lies on the -Z side of the world plane and t_z <= 0; "
                "check the front-side (+Z) convention and world point ordering"
            )

    k = np.array([[focal, 0.0, cx], [0.0, focal, cy], [0.0, 0.0, 1.0]], dtype=float)
    camera_points = (rotation @ world3.T).T + translation
    if np.any(camera_points[:, 2] <= 0.0):
        warnings.append("pose not solved: positive-depth check failed after rotation projection")
        return None
    projected_h = (k @ camera_points.T).T
    if not np.all(np.isfinite(projected_h)) or np.any(projected_h[:, 2] <= 0.0):
        warnings.append("pose not solved: K [R | t] produced non-finite or non-positive-depth projections")
        return None
    projected = projected_h[:, :2] / projected_h[:, 2:3]
    pose_errors = np.hypot(projected[:, 0] - image_uv[:, 0], projected[:, 1] - image_uv[:, 1])
    if not np.all(np.isfinite(pose_errors)):
        warnings.append("pose not solved: pose reprojection errors are non-finite")
        return None
    pose_rms = float(np.sqrt(np.mean(pose_errors * pose_errors)))
    if not math.isfinite(pose_rms):
        warnings.append("pose not solved: pose reprojection RMS is non-finite")
        return None

    pose = {
        "convention": "opencv",
        "R": _matrix_list(rotation),
        "t": _vector_list(translation),
        "cameraPositionWorld": _vector_list(camera),
        "forwardWorld": _vector_list(forward),
        "upWorld": _vector_list(up),
    }
    return pose, camera, forward, pose_rms


def _clean_float(value: Any) -> float:
    number = float(value)
    if number == 0.0:
        return 0.0
    return number


def _vector_list(vector: np.ndarray) -> list[float]:
    return [_clean_float(item) for item in np.asarray(vector, dtype=float).reshape(-1)]


def _matrix_list(matrix: np.ndarray) -> list[list[float]]:
    array = np.asarray(matrix, dtype=float)
    return [[_clean_float(item) for item in row] for row in array]


def _planar_pose_impl(args: dict[str, Any]) -> dict[str, Any]:
    warnings: list[str] = []

    image_parsed = _parse_image_points(args)
    world_parsed = _parse_world_points(args)
    if len(image_parsed) != len(world_parsed):
        raise _CameraError(
            "image_points and world_points must have the same length (got %d and %d)"
            % (len(image_parsed), len(world_parsed))
        )
    if len(image_parsed) < MIN_POINTS:
        raise _CameraError(
            "at least %d point correspondences are required (got %d)"
            % (MIN_POINTS, len(image_parsed))
        )

    refine = args.get("refine", True)
    if refine is None:
        refine = True
    if not _is_bool(refine):
        raise _CameraError("refine must be a boolean (default true)")
    refine = bool(refine)

    image_width = _optional_number(args, "image_width", positive=True)
    image_height = _optional_number(args, "image_height", positive=True)
    principal_point: list[float] | None = None
    if args.get("principal_point") is not None:
        principal_point = _vector2(args["principal_point"], "principal_point")

    focal_px_in = _optional_number(args, "focal_px", positive=True)
    focal_length_mm_in = _optional_number(args, "focal_length_mm", positive=True)
    sensor_width_mm_in = _optional_number(args, "sensor_width_mm", positive=True)

    focal_px: float | None = None
    focal_length_mm_out: float | None = None
    sensor_width_mm_out: float | None = None
    if focal_px_in is not None:
        focal_px = focal_px_in
        if focal_length_mm_in is not None or sensor_width_mm_in is not None:
            warnings.append(
                "focal_px takes precedence over focal_length_mm/sensor_width_mm; the millimetre fields "
                "are ignored for intrinsics and omitted from suggestedPlanCamera"
            )
    elif focal_length_mm_in is not None or sensor_width_mm_in is not None:
        missing: list[str] = []
        if focal_length_mm_in is None:
            missing.append("focal_length_mm")
        if sensor_width_mm_in is None:
            missing.append("sensor_width_mm")
        if image_width is None:
            missing.append("image_width")
        if missing:
            raise _CameraError(
                "focal derivation via focal_length_mm + sensor_width_mm + image_width requires all three "
                "(missing: %s); provide them together or pass focal_px" % ", ".join(missing)
            )
        assert focal_length_mm_in is not None and sensor_width_mm_in is not None and image_width is not None
        focal_px = focal_length_mm_in * image_width / sensor_width_mm_in
        if not math.isfinite(focal_px) or focal_px <= 0.0:
            raise _CameraError(
                "derived focal_px is not a positive finite number; check focal_length_mm, "
                "sensor_width_mm and image_width"
            )
        focal_length_mm_out = focal_length_mm_in
        sensor_width_mm_out = sensor_width_mm_in

    cx: float | None = None
    cy: float | None = None
    if principal_point is not None:
        cx, cy = principal_point[0], principal_point[1]
    elif image_width is not None and image_height is not None:
        cx, cy = image_width / 2.0, image_height / 2.0

    intrinsics: dict[str, Any] | None = None
    if focal_px is not None and cx is not None and cy is not None:
        intrinsics = {"focalPx": float(focal_px), "cx": float(cx), "cy": float(cy)}
        if image_width is not None:
            intrinsics["imageWidth"] = _image_dimension_value(image_width)
        if image_height is not None:
            intrinsics["imageHeight"] = _image_dimension_value(image_height)

    world_xy = np.asarray(world_parsed, dtype=float)
    image_uv = np.asarray(image_parsed, dtype=float)

    # --- Normalised DLT ---------------------------------------------------
    h_raw, h_norm, wn, inn, transform_w, transform_i = _estimate_dlt(world_xy, image_uv, warnings)
    h_dlt, _, _, errors_dlt = _validate_homography(
        h_raw, world_xy, image_uv, warnings, "DLT"
    )
    dlt_rms = float(np.sqrt(np.mean(errors_dlt * errors_dlt)))

    # --- Optional bounded LM refinement -----------------------------------
    method = "normalized_dlt"
    refined = False
    iterations = 0
    homography = h_dlt
    errors = errors_dlt

    if refine:
        h_norm_ref, iterations, status = _refine_homography_normalized(h_norm, wn, inn)
        if status == "invalid":
            warnings.append(
                "nonlinear refinement could not start from the DLT homography (invalid denominators); "
                "kept normalized DLT"
            )
        else:
            h_ref_px = _invert_normalization(transform_i) @ h_norm_ref @ transform_w
            try:
                h_ref, _, _, errors_ref = _validate_homography(
                    h_ref_px, world_xy, image_uv, [], "refined"
                )
            except _CameraError as exc:
                warnings.append(
                    "nonlinear refinement produced an invalid homography (%s); kept normalized DLT" % exc
                )
            else:
                refined_rms = float(np.sqrt(np.mean(errors_ref * errors_ref)))
                if refined_rms < dlt_rms - MIN_REFINE_IMPROVEMENT_PX:
                    homography = h_ref
                    errors = errors_ref
                    method = "refined_dlt"
                    refined = True
                elif refined_rms > dlt_rms + 1e-6:
                    warnings.append(
                        "nonlinear refinement increased the pixel reprojection RMS from %.6g to %.6g; "
                        "kept normalized DLT" % (dlt_rms, refined_rms)
                    )
                elif status == "failed":
                    warnings.append("nonlinear refinement failed numerically; kept normalized DLT")

    rms = float(np.sqrt(np.mean(errors * errors)))
    max_error = float(np.max(errors))
    if not (math.isfinite(rms) and math.isfinite(max_error)):
        raise _CameraError("reprojection error is non-finite; homography not reportable", warnings)

    # --- Pose and suggested plan camera -----------------------------------
    pose: dict[str, Any] | None = None
    suggested_camera: dict[str, Any] | None = None
    if intrinsics is not None:
        solved = _solve_pose(homography, intrinsics, world_xy, image_uv, warnings)
        if solved is not None:
            pose, camera_position, forward, pose_rms = solved
            # pose.reprojectionRmsPx mirrors the overall solve RMS (the schema's
            # shared field); poseReprojectionRmsPx reports K[R|t]'s own error.
            pose["reprojectionRmsPx"] = _clean_float(rms)
            pose["poseReprojectionRmsPx"] = _clean_float(pose_rms)
            if pose_rms > max(2.0, 5.0 * rms):
                warnings.append(
                    "pose reprojection RMS (%.3g px) is much larger than the homography RMS (%.3g px); "
                    "check that focal_px/principal_point match the image" % (pose_rms, rms)
                )
            centroid = np.array(
                [float(world_xy[:, 0].mean()), float(world_xy[:, 1].mean()), 0.0], dtype=float
            )
            mean_depth = float((centroid - camera_position) @ forward)
            if not math.isfinite(mean_depth) or mean_depth <= 0.0:
                mean_depth = float(np.linalg.norm(centroid - camera_position))
            if not math.isfinite(mean_depth) or mean_depth <= 0.0:
                mean_depth = 1.0
            look_at = camera_position + forward * mean_depth
            suggested_camera = {
                "position_m": _vector_list(camera_position),
                "look_at_m": _vector_list(look_at),
            }
            if focal_length_mm_out is not None and sensor_width_mm_out is not None:
                suggested_camera["focal_length_mm"] = float(focal_length_mm_out)
                suggested_camera["sensor_width_mm"] = float(sensor_width_mm_out)
            suggested_camera.update(
                {
                    "confidence": "estimated",
                    "source": "planar_pose",
                    "notes": SUGGESTED_CAMERA_NOTES,
                }
            )
    else:
        missing_parts: list[str] = []
        if focal_px is None:
            missing_parts.append("focal_px or focal_length_mm + sensor_width_mm + image_width")
        if cx is None or cy is None:
            missing_parts.append("principal_point or image_width + image_height")
        warnings.append(
            "pose requires focal/intrinsics: provide %s; returning homography only"
            % "; and ".join(missing_parts)
        )

    residuals = [
        {"index": int(index), "errorPx": _clean_float(errors[index])}
        for index in range(len(errors))
    ]

    return {
        "ok": True,
        "method": method,
        "refined": bool(refined),
        "iterations": int(iterations),
        "homography": _matrix_list(homography),
        "pointCount": int(len(world_xy)),
        "reprojectionRmsPx": _clean_float(rms),
        "reprojectionMaxPx": _clean_float(max_error),
        "residuals": residuals,
        "intrinsics": intrinsics,
        "pose": pose,
        "suggestedPlanCamera": suggested_camera,
        "warnings": [str(item) for item in warnings],
        "note": NOTE,
    }


def planar_pose(args: dict[str, Any]) -> dict[str, Any]:
    """Estimate a planar homography and (when intrinsics allow) an OpenCV pose.

    Args:
        args: JSON-serialisable dict with image_points, world_points and optional
            focal_px / focal_length_mm / sensor_width_mm / image_width /
            image_height / principal_point / refine. See the module docstring
            for the full contract.

    Returns:
        A strictly JSON-serialisable result dict. Failures return
        {"ok": False, "error": str, "warnings": [str]} with no NaN/Infinity.
    """
    try:
        if not isinstance(args, dict):
            raise _CameraError("args must be a JSON object (dict), got %s" % type(args).__name__)
        result = _planar_pose_impl(args)
    except _CameraError as exc:
        result = _fail(str(exc), exc.warnings)
    except Exception as exc:  # defensive: never leak non-finite or non-serialisable output
        result = _fail("planar_pose failed: %s: %s" % (type(exc).__name__, exc))
    try:
        json.dumps(result, allow_nan=False)
    except (TypeError, ValueError) as exc:
        result = _fail("planar_pose produced a non-JSON-safe result: %s" % exc)
    return result


def call(op: str, args: dict[str, Any]) -> dict[str, Any]:
    """Dispatch one camera op. Only "planar_pose" is supported.

    Unknown or non-string ops raise a ValueError naming the op and the supported
    list. For "planar_pose", errors are returned as ok=False dicts.
    """
    if not isinstance(op, str) or op not in SUPPORTED_OPS:
        raise ValueError(
            "ba_camera.call: unsupported op %r; supported ops: %s"
            % (op, ", ".join(repr(item) for item in SUPPORTED_OPS))
        )
    return planar_pose(args)
