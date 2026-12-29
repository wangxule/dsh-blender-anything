#!/usr/bin/env python3
"""Local read-only scene measurements that complement the vendored runtime."""
from __future__ import annotations

import math
import sys

sys.dont_write_bytecode = True


def _euler_xyz_matrix(rotation_deg):
    """Blender XYZ Euler degrees -> 3x3 world-from-part rotation (Rz @ Ry @ Rx)."""
    import numpy as np

    rx, ry, rz = [math.radians(float(value)) for value in rotation_deg]
    cx, sx = math.cos(rx), math.sin(rx)
    cy, sy = math.cos(ry), math.sin(ry)
    cz, sz = math.cos(rz), math.sin(rz)
    mx = np.array([[1.0, 0.0, 0.0], [0.0, cx, -sx], [0.0, sx, cx]], dtype=np.float64)
    my = np.array([[cy, 0.0, sy], [0.0, 1.0, 0.0], [-sy, 0.0, cy]], dtype=np.float64)
    mz = np.array([[cz, -sz, 0.0], [sz, cz, 0.0], [0.0, 0.0, 1.0]], dtype=np.float64)
    return mz @ my @ mx


def _normalize_parts(raw_parts):
    if not isinstance(raw_parts, list) or not raw_parts:
        raise ValueError("parts must be a non-empty array of {id, objects, rotation_deg?}")
    if len(raw_parts) > 256:
        raise ValueError("parts supports at most 256 entries")
    normalized = []
    seen = set()
    for index, raw in enumerate(raw_parts):
        if not isinstance(raw, dict):
            raise ValueError("parts[%d] must be an object" % index)
        part_id = raw.get("id")
        if not isinstance(part_id, str) or not part_id.strip():
            raise ValueError("parts[%d].id must be a non-empty string" % index)
        if part_id in seen:
            raise ValueError("parts[%d].id is duplicated: %s" % (index, part_id))
        seen.add(part_id)
        objects = raw.get("objects")
        if not isinstance(objects, list) or not objects or any(not isinstance(name, str) or not name.strip() for name in objects):
            objects = [part_id]
        rotation = raw.get("rotation_deg", [0.0, 0.0, 0.0])
        if not isinstance(rotation, list) or len(rotation) != 3 or any(isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(float(v)) for v in rotation):
            raise ValueError("parts[%d].rotation_deg must be three finite numbers" % index)
        normalized.append({"id": part_id, "objects": objects, "rotation_deg": [float(v) for v in rotation]})
    return normalized


def oriented_extents(args=None):
    """Measure evaluated vertices in each plan part's declared frame (read-only)."""
    import bpy
    import numpy as np

    args = args or {}
    parts = _normalize_parts(args.get("parts"))
    scene = bpy.context.scene
    m_per_unit = float(getattr(scene.unit_settings, "scale_length", 1.0) or 1.0)
    mm_per_unit = m_per_unit * 1000.0
    depsgraph = bpy.context.evaluated_depsgraph_get()
    results = []
    missing_total = []
    for part in parts:
        rotation = _euler_xyz_matrix(part["rotation_deg"])
        inverse = rotation.T
        lower = np.array([np.inf, np.inf, np.inf], dtype=np.float64)
        upper = np.array([-np.inf, -np.inf, -np.inf], dtype=np.float64)
        vertex_count = 0
        object_details = []
        missing = []
        for name in part["objects"]:
            obj = bpy.data.objects.get(name)
            if obj is None or getattr(obj, "type", None) != "MESH":
                missing.append(name)
                continue
            evaluated = None
            try:
                evaluated = obj.evaluated_get(depsgraph)
                mesh = evaluated.to_mesh()
                if mesh is None or len(mesh.vertices) == 0:
                    missing.append(name)
                    continue
                coords = np.empty(len(mesh.vertices) * 3, dtype=np.float64)
                mesh.vertices.foreach_get("co", coords)
                coords = coords.reshape(-1, 3)
                world = np.array(evaluated.matrix_world, dtype=np.float64)
                world_points = coords @ world[:3, :3].T + world[:3, 3]
                local_points = world_points @ inverse.T
                lower = np.minimum(lower, local_points.min(axis=0))
                upper = np.maximum(upper, local_points.max(axis=0))
                vertex_count += int(len(local_points))
                object_details.append({"name": name, "vertices": int(len(local_points))})
            except Exception as error:
                missing.append(name)
                object_details.append({"name": name, "error": "%s: %s" % (type(error).__name__, str(error)[:200])})
            finally:
                if evaluated is not None:
                    try:
                        evaluated.to_mesh_clear()
                    except Exception:
                        pass
        missing_total.extend(missing)
        if vertex_count > 0:
            size = upper - lower
            center = (upper + lower) / 2.0
            results.append({
                "id": part["id"],
                "objects": part["objects"],
                "rotationDeg": part["rotation_deg"],
                "frame": "part",
                "convention": "blender-euler-xyz",
                "vertexCount": vertex_count,
                "objectDetails": object_details,
                "missing": missing,
                "min": [round(float(v), 6) for v in lower],
                "max": [round(float(v), 6) for v in upper],
                "size": [round(float(v), 6) for v in size],
                "size_mm": [round(float(v * mm_per_unit), 4) for v in size],
                "center": [round(float(v), 6) for v in center],
            })
        else:
            results.append({"id": part["id"], "objects": part["objects"], "rotationDeg": part["rotation_deg"], "frame": "part", "missing": missing, "objectDetails": object_details})
    return {
        "ok": any("size" in item for item in results),
        "method": "part-frame-obb",
        "units": {"m_per_unit": round(m_per_unit, 6), "mm_per_unit": round(mm_per_unit, 6)},
        "rotationConvention": "blender-euler-xyz",
        "parts": results,
        "missing": missing_total,
        "note": "Extents are computed from evaluated mesh vertices in each plan part's declared frame. This is a part-frame box, not a minimum-volume OBB.",
    }


def call(op, args=None):
    if op == "oriented_extents":
        return oriented_extents(args or {})
    raise ValueError("Unknown local metrics operation: %s" % op)
