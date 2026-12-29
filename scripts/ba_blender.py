#!/usr/bin/env python3
"""Blender-side helper for the dsh-blender-anything pipeline.

Run from Blender, passing the action after the "--" separator::

    blender -b --factory-startup -P scripts/ba_blender.py -- build --script <build.py> --scene <scene.blend> [--project-dir <dir>]
    blender -b <scene.blend> -P scripts/ba_blender.py -- inspect [--out <report.json>]
    blender -b <scene.blend> -P scripts/ba_blender.py -- render --outdir <dir> [--views ...] [--size 800] [--engine workbench|eevee] [--prefix '']
    blender -b <scene.blend> -P scripts/ba_blender.py -- export --outdir <dir> --basename <slug>

Every action prints exactly one "BA_RESULT <json>" line on stdout and exits 0
on success. Handled failures print a BA_RESULT {"ok": false, ...} line and
exit 1; unexpected exceptions also write their traceback to stderr.

The script must stay self-contained: it only uses Blender's bundled Python and
stdlib modules, never Node, PIL or OpenCV.
"""

from __future__ import annotations

import argparse
import json
import math
import os
import runpy
import sys
import time
import traceback

import bmesh
import bpy
from mathutils import Vector

sys.dont_write_bytecode = True


BA_RESULT_PREFIX = "BA_RESULT "

VALID_VIEWS = ("front", "right", "back", "left", "top", "iso", "iso_back", "refcam")

# Direction from the scene center towards the camera for each QA view. The
# camera looks back along the negated vector.
VIEW_OFFSETS = {
    "front": (0.0, -1.0, 0.0),
    "right": (1.0, 0.0, 0.0),
    "back": (0.0, 1.0, 0.0),
    "left": (-1.0, 0.0, 0.0),
    "top": (0.0, 0.0, 1.0),
    "iso": (1.0, -1.0, 0.7),
    "iso_back": (-1.0, 1.0, 0.7),
}

# Principled BSDF's stock Base Color (Blender 4.x / 5.x). A Base Color this
# close to default grey is not applied over mat.diffuse_color for previews.
_DEFAULT_BASE_COLOR = (0.8, 0.8, 0.8)


# Read-only Mesh QA thresholds. Tiny but non-zero faces from bevels stay above
# the area threshold; duplicate/zero-area faces are reported.
MESH_AUDIT_AREA_EPSILON = 1e-10
MESH_AUDIT_VOLUME_EPSILON = 1e-12

# Conservative scene-quality hints shown in build/inspect stats. They are
# advisory warnings only: never a score, never blocking, never a geometry edit.
QUALITY_AUDIT_TRIANGLE_HIGH = 2_000_000
QUALITY_AUDIT_BOUNDS_MIN_EXTENT_M = 0.001
QUALITY_AUDIT_BOUNDS_MAX_EXTENT_M = 1000.0
QUALITY_AUDIT_BOUNDS_EPSILON = 1e-6

EXPORT_OPTIONS = {
    "export_format": "GLB",
    "export_apply": True,
    "export_yup": True,
    "export_cameras": False,
    "export_lights": False,
}


class CliError(Exception):
    """Handled usage/validation error, reported without a traceback."""


class _ArgumentParser(argparse.ArgumentParser):
    def error(self, message):
        raise CliError(message)


# ---------------------------------------------------------------------------
# Small shared helpers
# ---------------------------------------------------------------------------


def _build_parser():
    parser = _ArgumentParser(
        prog="ba_blender.py",
        description="Blender-side helper for dsh-blender-anything.",
    )
    sub = parser.add_subparsers(dest="action", required=True, metavar="{build,inspect,render,export}")

    build = sub.add_parser("build", help="Run a build script and save its scene")
    build.add_argument("--script", required=True, help="Path to the user build script")
    build.add_argument("--scene", required=True, help="Destination .blend path")
    build.add_argument("--project-dir", default=None, help="Directory prepended to sys.path")

    inspect_parser = sub.add_parser("inspect", help="Write a JSON scene report")
    inspect_parser.add_argument("--out", default=None, help="Report JSON path")

    render = sub.add_parser("render", help="Render orthographic QA views with Workbench or EEVEE")
    render.add_argument("--outdir", required=True, help="Output directory")
    render.add_argument("--views", default="front,right,back,iso", help="Comma-separated view names")
    render.add_argument("--size", type=int, default=800, help="Square output size in pixels")
    render.add_argument("--engine", default="workbench", help="Render engine: workbench (default) or eevee")
    render.add_argument("--lookdev", action="store_true", help="Use the temporary studio lookdev rig (implies EEVEE; scene lights/world are bypassed for this render)")
    render.add_argument("--refcam-json", default=None, help="Optional JSON camera block for the refcam perspective view (position_m, look_at_m, focal_length_mm, sensor_width_mm?)")
    render.add_argument("--qa-style", default=None, choices=("clay", "wire"), help="Opt-in QA shading pass: clay (neutral matte single colour) or wire (clear topology wireframe); forces Workbench, cannot be combined with lookdev, and writes style-prefixed files such as clay-iso.png")
    render.add_argument("--lookdev-hdri", default=None, help="Local equirectangular HDRI image used as the lookdev world environment (implies --lookdev; never downloaded)")
    render.add_argument("--prefix", default="", help="Filename prefix for rendered views")

    export = sub.add_parser("export", help="Export the scene as a self-contained GLB")
    export.add_argument("--outdir", required=True, help="Output directory")
    export.add_argument("--basename", required=True, help="GLB file name without path separators")
    return parser


def _abs_path(value):
    return os.path.abspath(os.path.expanduser(os.path.normpath(str(value))))


def _elapsed_ms(started):
    return int(round((time.perf_counter() - started) * 1000))


def _round_list(values, digits=6):
    # DSH lossless JSON rejects -0.0; adding 0.0 turns a rounded negative zero into 0.0.
    return [round(float(value), digits) + 0.0 for value in values]


def _emit(payload):
    """Print the single machine-readable result line (ASCII-safe JSON)."""
    sys.stdout.write(BA_RESULT_PREFIX + json.dumps(payload, ensure_ascii=True, separators=(",", ":")) + "\n")
    sys.stdout.flush()


def _write_json(path, payload):
    parent = os.path.dirname(path)
    if parent:
        os.makedirs(parent, exist_ok=True)
    with open(path, "w", encoding="utf-8", newline="\n") as handle:
        handle.write(json.dumps(payload, indent=2, ensure_ascii=False))
        handle.write("\n")


def _extract_tail(argv):
    """Return the arguments that follow the "--" separator."""
    if "--" in argv:
        return list(argv[argv.index("--") + 1 :])
    return list(argv)


def _try_set(owner, attr, value, warnings, label):
    try:
        setattr(owner, attr, value)
        return True
    except Exception as exc:  # defensive: Blender properties vary by version
        warnings.append("Could not set %s: %s" % (label, exc))
        return False


# ---------------------------------------------------------------------------
# Scene inspection
# ---------------------------------------------------------------------------


def _object_is_hidden(obj):
    """True when the object is hidden from viewport or render."""
    try:
        if bool(obj.hide_render):
            return True
    except Exception:
        pass
    try:
        if bool(obj.hide_get()):
            return True
    except Exception:
        pass
    try:
        if not bool(obj.visible_get()):
            return True
    except Exception:
        pass
    return False


def _object_material_names(obj):
    names = []
    try:
        for slot in obj.material_slots:
            material = slot.material
            if material is not None:
                names.append(material.name)
    except Exception:
        pass
    return names


def _principled_base_socket(material):
    """Return the Principled BSDF 'Base Color' input socket, or None."""
    try:
        node_tree = material.node_tree
    except Exception:
        return None
    if node_tree is None:
        return None
    try:
        nodes = list(node_tree.nodes)
    except Exception:
        return None
    for node in nodes:
        try:
            is_principled = (
                getattr(node, "bl_idname", "") == "ShaderNodeBsdfPrincipled"
                or getattr(node, "type", "") == "BSDF_PRINCIPLED"
            )
            if not is_principled:
                continue
            socket = node.inputs.get("Base Color")
            if socket is not None:
                return socket
        except Exception:
            continue
    return None


def _material_base_color(material):
    """Read the Principled Base Color as an RGBA list, or None."""
    socket = _principled_base_socket(material)
    if socket is None:
        return None
    try:
        return _round_list(socket.default_value)
    except Exception:
        return None


def _evaluated_triangle_count(obj, depsgraph, warnings):
    """Count loop triangles of the evaluated (modifier-applied) mesh."""
    eval_obj = None
    try:
        eval_obj = obj.evaluated_get(depsgraph)
        mesh = eval_obj.to_mesh()
    except Exception as exc:
        warnings.append("Could not evaluate triangles for %s: %s" % (obj.name, exc))
        return 0
    if mesh is None:
        return 0
    try:
        mesh.calc_loop_triangles()
        return len(mesh.loop_triangles)
    except Exception as exc:
        warnings.append("Could not count triangles for %s: %s" % (obj.name, exc))
        return 0
    finally:
        try:
            eval_obj.to_mesh_clear()
        except Exception:
            pass


def _collect_bounds(mesh_objects, depsgraph, warnings):
    """World-space bounds over visible mesh objects (evaluated bound boxes)."""
    lo = [float("inf"), float("inf"), float("inf")]
    hi = [float("-inf"), float("-inf"), float("-inf")]
    found = False
    for obj in mesh_objects:
        if _object_is_hidden(obj):
            continue
        try:
            if len(obj.data.vertices) == 0:
                continue
        except Exception:
            continue
        try:
            eval_obj = obj.evaluated_get(depsgraph)
            matrix = eval_obj.matrix_world
            for corner in eval_obj.bound_box:
                point = matrix @ Vector(corner)
                for axis in range(3):
                    value = float(point[axis])
                    if value < lo[axis]:
                        lo[axis] = value
                    if value > hi[axis]:
                        hi[axis] = value
            found = True
        except Exception as exc:
            warnings.append("Could not read evaluated bounds for %s: %s" % (obj.name, exc))
    if not found or not all(math.isfinite(value) for value in lo + hi):
        return None
    return {
        "min": _round_list(lo),
        "max": _round_list(hi),
        "size": [round(hi[axis] - lo[axis], 6) for axis in range(3)],
    }


def _collect_missing_images():
    """Absolute paths of image-texture node files that do not exist on disk."""
    missing = set()
    node_trees = []
    for collection_name in ("materials", "worlds", "node_groups"):
        try:
            collection = getattr(bpy.data, collection_name)
            for item in collection:
                tree = item if collection_name == "node_groups" else getattr(item, "node_tree", None)
                if tree is not None:
                    node_trees.append(tree)
        except Exception:
            continue
    for node_tree in node_trees:
        try:
            nodes = list(node_tree.nodes)
        except Exception:
            continue
        for node in nodes:
            try:
                is_image = (
                    getattr(node, "bl_idname", "") == "ShaderNodeTexImage"
                    or getattr(node, "type", "") == "TEX_IMAGE"
                )
                if not is_image:
                    continue
                image = getattr(node, "image", None)
                if image is None:
                    continue
                if getattr(image, "source", "FILE") in ("GENERATED", "VIEWER"):
                    continue
                if getattr(image, "packed_file", None) is not None:
                    continue
                filepath = getattr(image, "filepath", "") or ""
                if not filepath:
                    continue
                absolute = _abs_path(bpy.path.abspath(filepath))
                if not os.path.isfile(absolute):
                    missing.add(absolute)
            except Exception:
                continue
    return sorted(missing)


def _mesh_audit_single(obj, depsgraph, warnings):
    """Read-only bmesh audit of one evaluated mesh object."""
    entry = {
        "name": obj.name,
        "vertices": 0,
        "edges": 0,
        "faces": 0,
        "boundaryEdges": 0,
        "nonManifoldEdges": 0,
        "degenerateFaces": 0,
        "looseVertices": 0,
        "nonFiniteVertices": 0,
        "closed": False,
        "negativeVolume": False,
        "negativeScale": False,
        "materialSlots": 0,
        "emptyMaterialSlots": 0,
    }
    issues = []
    try:
        scales = [float(value) for value in obj.scale]
        entry["negativeScale"] = any(value < -1e-9 for value in scales)
        if entry["negativeScale"]:
            issues.append("Mesh QA: %s has negative scale %s; apply the transform or fix the sign before export." % (obj.name, _round_list(scales)))
    except Exception:
        pass
    try:
        slots = list(obj.material_slots)
        entry["materialSlots"] = len(slots)
        entry["emptyMaterialSlots"] = sum(1 for slot in slots if getattr(slot, "material", None) is None)
        if entry["materialSlots"] == 0:
            issues.append("Mesh QA: %s has no material slots." % obj.name)
        elif entry["emptyMaterialSlots"] > 0:
            issues.append("Mesh QA: %s has %d empty material slot(s)." % (obj.name, entry["emptyMaterialSlots"]))
    except Exception as exc:
        warnings.append("Could not inspect material slots for %s: %s" % (obj.name, exc))

    eval_obj = None
    bm = None
    try:
        eval_obj = obj.evaluated_get(depsgraph)
        mesh = eval_obj.to_mesh()
        if mesh is None:
            raise RuntimeError("evaluated mesh is None")
        bm = bmesh.new()
        bm.from_mesh(mesh)
        try:
            bm.normal_update()
        except Exception:
            pass
        entry["vertices"] = len(bm.verts)
        entry["edges"] = len(bm.edges)
        entry["faces"] = len(bm.faces)
        entry["boundaryEdges"] = sum(1 for edge in bm.edges if edge.is_boundary)
        entry["nonManifoldEdges"] = sum(
            1 for edge in bm.edges if not edge.is_manifold and not edge.is_boundary
        )
        entry["looseVertices"] = sum(1 for vert in bm.verts if len(vert.link_edges) == 0)
        entry["nonFiniteVertices"] = sum(
            1
            for vert in bm.verts
            if not all(math.isfinite(float(vert.co[axis])) for axis in range(3))
        )
        degenerate = 0
        for face in bm.faces:
            try:
                area = float(face.calc_area())
            except Exception:
                continue
            if math.isfinite(area) and area < MESH_AUDIT_AREA_EPSILON:
                degenerate += 1
        entry["degenerateFaces"] = degenerate
        entry["closed"] = bool(
            entry["faces"] > 0 and entry["boundaryEdges"] == 0 and entry["nonManifoldEdges"] == 0
        )
        if entry["closed"]:
            try:
                volume = float(bm.calc_volume(signed=True))
                if math.isfinite(volume):
                    entry["signedVolumeM3"] = _round_list([volume])[0]
                    entry["negativeVolume"] = volume < -MESH_AUDIT_VOLUME_EPSILON
            except Exception:
                pass
    except Exception as exc:
        warnings.append("Could not audit mesh for %s: %s" % (obj.name, exc))
        issues.append("Mesh QA could not inspect %s: %s" % (obj.name, exc))
        return entry, issues
    finally:
        try:
            if bm is not None:
                bm.free()
        except Exception:
            pass
        try:
            if eval_obj is not None:
                eval_obj.to_mesh_clear()
        except Exception:
            pass

    if entry["nonManifoldEdges"] > 0:
        issues.append(
            "Mesh QA: %s has %d non-manifold edge(s) (shared by more than two faces or wire edges)."
            % (obj.name, entry["nonManifoldEdges"])
        )
    if entry["degenerateFaces"] > 0:
        issues.append(
            "Mesh QA: %s has %d degenerate face(s) (area below %.0e m²); remove duplicate or collapsed faces."
            % (obj.name, entry["degenerateFaces"], MESH_AUDIT_AREA_EPSILON)
        )
    if entry["looseVertices"] > 0:
        issues.append("Mesh QA: %s has %d loose vertex/vertices." % (obj.name, entry["looseVertices"]))
    if entry["nonFiniteVertices"] > 0:
        issues.append("Mesh QA: %s has %d vertex coordinate(s) that are not finite." % (obj.name, entry["nonFiniteVertices"]))
    if entry["negativeVolume"]:
        issues.append("Mesh QA: %s is closed but its signed volume is negative (normals likely point inward)." % obj.name)
    return entry, issues


def _collect_mesh_audit(mesh_objects, depsgraph, missing_images, warnings):
    """Summarise read-only mesh checks for the build/inspect report."""
    entries = []
    issues = []
    for obj in mesh_objects:
        entry, entry_issues = _mesh_audit_single(obj, depsgraph, warnings)
        entries.append(entry)
        issues.extend(entry_issues)
    counts = {
        "boundaryEdges": sum(entry["boundaryEdges"] for entry in entries),
        "nonManifoldEdges": sum(entry["nonManifoldEdges"] for entry in entries),
        "degenerateFaces": sum(entry["degenerateFaces"] for entry in entries),
        "looseVertices": sum(entry["looseVertices"] for entry in entries),
        "nonFiniteVertices": sum(entry["nonFiniteVertices"] for entry in entries),
        "negativeScaleObjects": sum(1 for entry in entries if entry["negativeScale"]),
        "negativeVolumeObjects": sum(1 for entry in entries if entry["negativeVolume"]),
        "objectsWithoutMaterial": sum(1 for entry in entries if entry["materialSlots"] == 0),
        "emptyMaterialSlots": sum(entry["emptyMaterialSlots"] for entry in entries),
        "openSurfaceObjects": sum(1 for entry in entries if entry["boundaryEdges"] > 0),
        "missingImageTextures": len(missing_images),
    }
    return {
        "ok": not issues and not missing_images,
        "topologyOk": not issues,
        "checkedMeshObjects": len(entries),
        "counts": counts,
        "objects": entries,
        "warnings": issues,
        "note": (
            "Read-only bmesh audit over evaluated meshes. boundaryEdges are reported for open surfaces "
            "and do not fail the audit. negativeVolume is judged only for closed manifold meshes via "
            "signed volume; per-face winding is not asserted. Warnings are advisory QA, not a geometry rewrite."
        ),
    }


def _collect_quality_audit(scene, all_objects, mesh_objects, bounds, triangle_count, material_count, mesh_audit):
    """Conservative, advisory scene-quality checks for the build/inspect report.

    Findings are warnings only: this never blocks a build, never edits geometry,
    and never calculates a score. Checks that depend on scene semantics (for
    example floating or intersecting parts) are intentionally omitted because
    they cannot be judged without the plan.
    """
    checks = []
    warnings = []
    object_count = len(all_objects)
    mesh_count = len(mesh_objects)
    counts = mesh_audit.get("counts") if isinstance(mesh_audit, dict) else None
    counts = counts if isinstance(counts, dict) else {}
    objects_without_material = int(counts.get("objectsWithoutMaterial") or 0)

    def record(check_id, ok, detail, warning=None):
        checks.append({"id": check_id, "ok": bool(ok), "detail": detail})
        if not ok and warning:
            warnings.append("Quality audit: " + warning)

    record(
        "empty-scene",
        object_count > 0,
        f"{object_count} object(s) in the active scene." if object_count > 0 else "The active scene has 0 objects.",
        None if object_count > 0 else "the active scene is empty (0 objects); the build script did not create anything.",
    )

    record(
        "no-mesh",
        mesh_count > 0,
        f"{mesh_count} mesh object(s) in the active scene." if mesh_count > 0 else f"{object_count} object(s) in the active scene, none of them a mesh.",
        None if mesh_count > 0 else "no mesh objects are in the active scene; there is nothing to render or export.",
    )

    has_materials = material_count > 0 and objects_without_material < mesh_count
    if mesh_count == 0:
        material_warning = None
    elif material_count == 0:
        material_warning = f"no materials are defined for {mesh_count} mesh object(s); add Principled BSDF materials for preview colour and export."
    elif objects_without_material >= mesh_count:
        material_warning = f"all {mesh_count} mesh object(s) lack a material slot; assign Principled BSDF materials."
    else:
        material_warning = None
    record(
        "no-materials",
        mesh_count == 0 or has_materials,
        f"{material_count} material(s) for {mesh_count} mesh object(s); {objects_without_material} mesh object(s) without a material.",
        material_warning,
    )

    record(
        "triangles-high",
        triangle_count <= QUALITY_AUDIT_TRIANGLE_HIGH,
        f"{triangle_count} evaluated triangle(s) (high-count threshold {QUALITY_AUDIT_TRIANGLE_HIGH}).",
        None if triangle_count <= QUALITY_AUDIT_TRIANGLE_HIGH else f"evaluated triangle count {triangle_count} exceeds {QUALITY_AUDIT_TRIANGLE_HIGH}; check subdivision/array counts or decimate before export.",
    )

    record(
        "triangles-zero",
        mesh_count == 0 or triangle_count > 0,
        f"{triangle_count} evaluated triangle(s) from {mesh_count} mesh object(s).",
        "mesh objects exist but the evaluated triangle count is 0 (empty meshes or edge-only geometry)."
        if mesh_count > 0 and triangle_count == 0
        else None,
    )

    flat_axes = []
    if bounds is not None:
        flat_axes = [axis for axis in ("X", "Y", "Z") if float(bounds["size"]["XYZ".index(axis)]) <= QUALITY_AUDIT_BOUNDS_EPSILON]
    bounds_detail = f"bounds size {bounds['size']}." if bounds is not None else "bounds unavailable (no visible mesh)."
    record(
        "bounds-zero-size",
        not flat_axes,
        bounds_detail,
        f"scene bounds have zero or near-zero extent along {', '.join(flat_axes)} (size {bounds['size']}); check for a collapsed or flat dimension." if flat_axes else None,
    )

    if bounds is not None and not flat_axes:
        extent = max(float(value) for value in bounds["size"])
        if extent < QUALITY_AUDIT_BOUNDS_MIN_EXTENT_M:
            scale_ok = False
            scale_detail = f"longest bounds extent {extent:.3g} m is below {QUALITY_AUDIT_BOUNDS_MIN_EXTENT_M:.3g} m."
            scale_warning = f"scene bounds span only {extent:.3g} m on the longest axis; this is unusually small for a metre-scale model - check the unit scale."
        elif extent > QUALITY_AUDIT_BOUNDS_MAX_EXTENT_M:
            scale_ok = False
            scale_detail = f"longest bounds extent {extent:.3g} m is above {QUALITY_AUDIT_BOUNDS_MAX_EXTENT_M:.3g} m."
            scale_warning = f"scene bounds span {extent:.3g} m on the longest axis; this is unusually large for a metre-scale model - check the unit scale."
        else:
            scale_ok = True
            scale_detail = f"longest bounds extent {extent:.3g} m is inside the expected metre range."
            scale_warning = None
        record("bounds-scale", scale_ok, scale_detail, scale_warning)
    else:
        record("bounds-scale", True, "skipped: no usable bounds to scale-check.")

    scene_names = set()
    try:
        scene_names = {obj.name for obj in scene.objects}
    except Exception:
        pass
    unlinked = []
    try:
        unlinked = sorted(obj.name for obj in bpy.data.objects if obj.name not in scene_names)
    except Exception:
        pass
    record(
        "unlinked-objects",
        not unlinked,
        f"all {object_count} object(s) are linked to the active scene." if not unlinked else f"{len(unlinked)} object(s) in the file are not linked to the active scene: {', '.join(unlinked[:8])}",
        None if not unlinked else f"{len(unlinked)} object(s) exist in the file but are not linked to the active scene ({', '.join(unlinked[:8])}); they will not render or export.",
    )

    return {
        "ok": not warnings,
        "warnings": warnings,
        "checks": checks,
        "thresholds": {
            "triangleCountHigh": QUALITY_AUDIT_TRIANGLE_HIGH,
            "boundsMinExtentM": QUALITY_AUDIT_BOUNDS_MIN_EXTENT_M,
            "boundsMaxExtentM": QUALITY_AUDIT_BOUNDS_MAX_EXTENT_M,
            "boundsEpsilon": QUALITY_AUDIT_BOUNDS_EPSILON,
        },
        "note": (
            "Advisory scene-quality hints only: warnings, never a score and never a geometry edit. "
            "Floating or intersecting parts are deliberately not guessed here; judge those from renders "
            "and planReconciliation."
        ),
    }


def _collect_cameras(scene, objects):
    cameras = []
    for obj in objects:
        if obj.type != "CAMERA":
            continue
        try:
            camera = obj.data
            cameras.append(
                {
                    "name": obj.name,
                    "type": getattr(camera, "type", ""),
                    "lens": round(float(camera.lens), 6),
                    "orthoScale": round(float(camera.ortho_scale), 6),
                    "location": _round_list(obj.location),
                    "rotationEuler": _round_list(obj.rotation_euler),
                    "isActive": scene.camera == obj,
                }
            )
        except Exception:
            continue
    return cameras


def _collect_lights(objects):
    lights = []
    for obj in objects:
        if obj.type != "LIGHT":
            continue
        try:
            light = obj.data
            lights.append(
                {
                    "name": obj.name,
                    "type": getattr(light, "type", ""),
                    "energy": round(float(light.energy), 6),
                    "color": _round_list(light.color),
                    "location": _round_list(obj.location),
                    "rotationEuler": _round_list(obj.rotation_euler),
                }
            )
        except Exception:
            continue
    return lights


def _collect_collections(scene):
    entries = []

    def visit(collection, parent_path):
        path = collection.name if not parent_path else parent_path + "/" + collection.name
        entries.append(
            {
                "name": collection.name,
                "path": path,
                "objectCount": len(collection.objects),
                "objects": sorted(obj.name for obj in collection.objects),
                "children": [child.name for child in collection.children],
            }
        )
        for child in collection.children:
            visit(child, path)

    try:
        visit(scene.collection, "")
    except Exception:
        pass
    return entries


def collect_scene_report():
    """Build the inspect report for the scene currently loaded in Blender."""
    scene = bpy.context.scene
    depsgraph = bpy.context.evaluated_depsgraph_get()
    warnings = []

    all_objects = sorted(scene.objects, key=lambda item: item.name)
    object_infos = []
    mesh_objects = []
    vertex_total = 0
    polygon_total = 0
    triangle_total = 0

    for obj in all_objects:
        hidden = _object_is_hidden(obj)
        entry = {
            "name": obj.name,
            "type": obj.type,
            "vertices": 0,
            "polygons": 0,
            "triangles": 0,
            "location": _round_list(obj.location),
            "dimensions": _round_list(obj.dimensions),
            "materials": _object_material_names(obj),
            "hidden": hidden,
        }
        if obj.type == "MESH":
            mesh_objects.append(obj)
            try:
                entry["vertices"] = len(obj.data.vertices)
                entry["polygons"] = len(obj.data.polygons)
            except Exception:
                pass
            vertex_total += entry["vertices"]
            polygon_total += entry["polygons"]
            triangles = _evaluated_triangle_count(obj, depsgraph, warnings)
            entry["triangles"] = triangles
            triangle_total += triangles
        object_infos.append(entry)

    bounds = _collect_bounds(mesh_objects, depsgraph, warnings)
    if bounds is None:
        if not mesh_objects:
            warnings.append("Scene contains no mesh objects; bounds are null.")
        else:
            warnings.append("No visible mesh objects; bounds are null.")

    material_infos = []
    for material in bpy.data.materials:
        info = {
            "name": material.name,
            "viewportColor": _round_list(material.diffuse_color),
            "useNodes": getattr(material, "node_tree", None) is not None,
        }
        base_color = _material_base_color(material)
        if base_color is not None:
            info["baseColor"] = base_color
        material_infos.append(info)

    missing_images = _collect_missing_images()
    for missing in missing_images:
        warnings.append("Missing image texture: %s" % missing)

    mesh_audit = _collect_mesh_audit(mesh_objects, depsgraph, missing_images, warnings)
    warnings.extend(mesh_audit["warnings"])

    quality_audit = _collect_quality_audit(
        scene, all_objects, mesh_objects, bounds, triangle_total, len(material_infos), mesh_audit
    )
    warnings.extend(quality_audit["warnings"])

    report = {
        "ok": True,
        "blenderVersion": bpy.app.version_string,
        "blendFile": _abs_path(bpy.data.filepath) if bpy.data.filepath else None,
        "objectCount": len(all_objects),
        "meshCount": len(mesh_objects),
        "vertexCount": vertex_total,
        "polygonCount": polygon_total,
        "triangleCount": triangle_total,
        "materialCount": len(material_infos),
        "materials": material_infos,
        "objects": object_infos,
        "bounds": bounds,
        "cameras": _collect_cameras(scene, all_objects),
        "lights": _collect_lights(all_objects),
        "collections": _collect_collections(scene),
        "missingImages": missing_images,
        "meshAudit": mesh_audit,
        "qualityAudit": quality_audit,
        "warnings": warnings,
    }
    return report


# ---------------------------------------------------------------------------
# Actions
# ---------------------------------------------------------------------------


def action_build(args, started):
    script_path = _abs_path(args.script)
    scene_path = _abs_path(args.scene)
    project_dir = _abs_path(args.project_dir) if args.project_dir else None

    if not os.path.isfile(script_path):
        raise CliError("Build script not found: %s" % script_path)
    if os.path.isdir(scene_path):
        raise CliError("Scene path is a directory: %s" % scene_path)

    # Build scripts always start from an empty factory scene (no cube/camera/light).
    bpy.ops.wm.read_factory_settings(use_empty=True)

    runtime_warning = None
    precision_runtime = None
    try:
        script_dir = os.path.dirname(os.path.abspath(__file__))
        if script_dir not in sys.path:
            sys.path.insert(0, script_dir)
        import ba_precision
        kit = ba_precision.boot()
        precision_runtime = {"kernelVersion": getattr(kit, "__version__", None)}
    except Exception as exc:
        runtime_warning = "Bundled precision runtime failed to initialize: %s: %s" % (type(exc).__name__, str(exc)[:300])

    if project_dir:
        if project_dir not in sys.path:
            sys.path.insert(0, project_dir)
    os.environ["BA_PROJECT_DIR"] = project_dir if project_dir else os.getcwd()
    os.environ["BA_SCENE_PATH"] = scene_path

    existed_before = os.path.exists(scene_path)
    try:
        try:
            runpy.run_path(script_path, run_name="__main__")
        except SystemExit as exc:
            code = exc.code
            if code not in (None, 0):
                raise RuntimeError("Build script exited with status %r" % (code,)) from None

        os.makedirs(os.path.dirname(scene_path) or ".", exist_ok=True)
        try:
            bpy.context.view_layer.update()
        except Exception:
            pass
        # Do not leave scene.blend1 backups behind when rebuilding a scene.
        try:
            bpy.context.preferences.filepaths.save_version = 0
        except Exception:
            pass
        result = bpy.ops.wm.save_as_mainfile(filepath=scene_path, check_existing=False)
        if "FINISHED" not in result:
            raise RuntimeError("Saving the scene failed: %r" % (result,))
    except BaseException:
        # A failed build must not leave a partially written scene behind.
        if not existed_before and os.path.exists(scene_path):
            try:
                os.remove(scene_path)
            except OSError:
                pass
        raise

    stats = collect_scene_report()
    warnings = list(stats.get("warnings") or [])
    if runtime_warning:
        warnings.insert(0, runtime_warning)
    return {
        "scenePath": scene_path,
        "scriptPath": script_path,
        "projectDir": project_dir,
        "stats": stats,
        "precisionRuntime": precision_runtime,
        "durationMs": _elapsed_ms(started),
        "warnings": warnings,
    }


def action_inspect(args, started):
    report = collect_scene_report()
    report_path = _abs_path(args.out) if args.out else None
    if report_path:
        _write_json(report_path, report)
    return {
        "reportPath": report_path,
        "report": report,
        "durationMs": _elapsed_ms(started),
    }


# ---------------------------------------------------------------------------
# Render action
# ---------------------------------------------------------------------------


def _parse_views(raw):
    names = [part.strip().lower() for part in str(raw or "").split(",") if part.strip()]
    if not names:
        raise CliError("No views requested. Valid views: %s" % ", ".join(VALID_VIEWS))
    invalid = [name for name in names if name not in VALID_VIEWS]
    if invalid:
        raise CliError(
            "Unknown view(s): %s. Valid views: %s" % (", ".join(invalid), ", ".join(VALID_VIEWS))
        )
    ordered = []
    for name in names:
        if name not in ordered:
            ordered.append(name)
    return ordered


def _parse_refcam(raw):
    """Parse and validate the plan.camera JSON passed for the refcam view."""
    if not raw:
        return None
    try:
        data = json.loads(raw)
    except Exception as exc:
        raise CliError("--refcam-json is not valid JSON: %s" % exc) from None
    if not isinstance(data, dict):
        raise CliError("--refcam-json must be a JSON object")

    def _vec3(name):
        value = data.get(name)
        if not isinstance(value, list) or len(value) != 3:
            raise CliError("--refcam-json %s must be [x, y, z]" % name)
        numbers = []
        for item in value:
            if isinstance(item, bool) or not isinstance(item, (int, float)) or not math.isfinite(float(item)):
                raise CliError("--refcam-json %s must be three finite numbers" % name)
            numbers.append(float(item))
        return numbers

    position = _vec3("position_m")
    look_at = _vec3("look_at_m")
    try:
        focal = float(data.get("focal_length_mm"))
    except Exception:
        raise CliError("--refcam-json focal_length_mm must be a number") from None
    if not math.isfinite(focal) or focal < 8.0 or focal > 300.0:
        raise CliError("--refcam-json focal_length_mm must be between 8 and 300")
    sensor = 36.0
    if data.get("sensor_width_mm") is not None:
        try:
            sensor = float(data.get("sensor_width_mm"))
        except Exception:
            raise CliError("--refcam-json sensor_width_mm must be a number") from None
        if not math.isfinite(sensor) or sensor < 4.0 or sensor > 100.0:
            raise CliError("--refcam-json sensor_width_mm must be between 4 and 100")
    if math.dist(position, look_at) < 1e-9:
        raise CliError("--refcam-json position_m and look_at_m must differ")
    camera = {
        "position_m": position,
        "look_at_m": look_at,
        "focal_length_mm": focal,
        "sensor_width_mm": sensor,
    }
    for key in ("source", "confidence", "notes"):
        if isinstance(data.get(key), str):
            camera[key] = data[key]
    return camera


def _apply_preview_colors(warnings):
    """Copy clearly non-default Principled Base Color into mat.diffuse_color.

    Workbench's MATERIAL color mode reads mat.diffuse_color. This is an
    in-memory preview tweak only; the .blend is never saved from render.
    """
    for material in bpy.data.materials:
        try:
            socket = _principled_base_socket(material)
            if socket is None:
                continue
            if getattr(socket, "is_linked", False):
                continue
            value = socket.default_value
            rgba = [float(value[0]), float(value[1]), float(value[2]), float(value[3])]
            if all(abs(rgba[i] - _DEFAULT_BASE_COLOR[i]) <= 0.02 for i in range(3)) and abs(rgba[3] - 1.0) <= 0.02:
                continue
            material.diffuse_color = (rgba[0], rgba[1], rgba[2], rgba[3])
        except Exception as exc:
            warnings.append("Could not apply preview colour for material %s: %s" % (getattr(material, "name", "?"), exc))


def _configure_workbench(scene, size, warnings):
    render = scene.render
    render.engine = "BLENDER_WORKBENCH"
    render.resolution_x = size
    render.resolution_y = size
    render.resolution_percentage = 100
    render.image_settings.file_format = "PNG"
    _try_set(render.image_settings, "color_mode", "RGB", warnings, "image color_mode")
    _try_set(render.image_settings, "color_depth", "8", warnings, "image color_depth")
    render.film_transparent = False
    _try_set(render, "use_compositing", False, warnings, "render.use_compositing")
    _try_set(render, "use_sequencer", False, warnings, "render.use_sequencer")

    shading = scene.display.shading
    for attr, value in (
        ("light", "STUDIO"),
        ("color_type", "MATERIAL"),
        ("show_shadows", True),
        ("show_cavity", True),
        ("cavity_type", "BOTH"),
        ("show_specular_highlight", True),
    ):
        _try_set(shading, attr, value, warnings, "display.shading.%s" % attr)

    # Blender 5.2 supports a per-scene viewport background for Workbench renders.
    if _try_set(shading, "background_type", "VIEWPORT", warnings, "display.shading.background_type"):
        _try_set(shading, "background_color", (0.82, 0.82, 0.82), warnings, "display.shading.background_color")

    _try_set(scene.view_settings, "view_transform", "Standard", warnings, "view_settings.view_transform")
    _try_set(scene.view_settings, "look", "None", warnings, "view_settings.look")
    # Source scenes may carry a film exposure/gamma for a different render; the QA preview uses neutral values.
    _try_set(scene.view_settings, "exposure", 0.0, warnings, "view_settings.exposure")
    _try_set(scene.view_settings, "gamma", 1.0, warnings, "view_settings.gamma")


# ---------------------------------------------------------------------------
# Opt-in QA shading passes (clay / wire; temporary, never saved)
# ---------------------------------------------------------------------------

QA_STYLES = ("clay", "wire")
QA_CLAY_COLOR = (0.62, 0.62, 0.62)
QA_CLAY_BACKGROUND = (0.82, 0.82, 0.82)
QA_WIRE_COLOR = (0.045, 0.045, 0.045)
QA_WIRE_BACKGROUND = (0.93, 0.93, 0.93)
QA_WIRE_THICKNESS_FACTOR = 0.008
QA_WIRE_MIN_THICKNESS = 0.0005

QA_STYLE_DESCRIPTIONS = {
    "clay": "Neutral matte single-colour Workbench studio pass; material colours, textures and scene lights are ignored.",
    "wire": "Workbench topology wireframe pass; visible meshes are drawn as dark edges (wireframe modifier on temporary copies) on a light background.",
}


def _configure_qa_shading(scene, style, size, warnings):
    """Configure Workbench shading for an opt-in clay or wire QA pass (in memory only)."""
    _configure_workbench(scene, size, warnings)
    shading = scene.display.shading
    if style == "clay":
        for attr, value in (
            ("light", "STUDIO"),
            ("color_type", "SINGLE"),
            ("single_color", QA_CLAY_COLOR),
            ("show_shadows", True),
            ("show_cavity", True),
            ("cavity_type", "BOTH"),
            ("show_specular_highlight", False),
            ("show_object_outline", False),
            ("show_xray", False),
        ):
            _try_set(shading, attr, value, warnings, "display.shading.%s" % attr)
        _try_set(shading, "background_type", "VIEWPORT", warnings, "display.shading.background_type")
        _try_set(shading, "background_color", QA_CLAY_BACKGROUND, warnings, "display.shading.background_color")
    elif style == "wire":
        for attr, value in (
            ("light", "FLAT"),
            ("color_type", "SINGLE"),
            ("single_color", QA_WIRE_COLOR),
            ("show_shadows", False),
            ("show_cavity", False),
            ("show_specular_highlight", False),
            ("show_object_outline", False),
            ("show_xray", False),
        ):
            _try_set(shading, attr, value, warnings, "display.shading.%s" % attr)
        _try_set(shading, "background_type", "VIEWPORT", warnings, "display.shading.background_type")
        _try_set(shading, "background_color", QA_WIRE_BACKGROUND, warnings, "display.shading.background_color")


def _prepare_wireframe_rig(scene, mesh_objects, half_diag, warnings):
    """Temporarily draw visible meshes as wireframe copies for a QA wire pass.

    Each visible mesh gets a temporary copy (data copied, modifiers copied) with
    a WIREFRAME modifier appended; the original object is hidden for the render
    only. Returns a rig dict that must be passed to _remove_wireframe_rig.
    """
    thickness = max(QA_WIRE_MIN_THICKNESS, float(half_diag) * QA_WIRE_THICKNESS_FACTOR)
    rig = {"wires": [], "hidden": [], "thickness": round(float(thickness), 6)}
    for obj in mesh_objects:
        wire_obj = None
        try:
            if _object_is_hidden(obj):
                continue
            if len(obj.data.polygons) == 0:
                continue
            wire_obj = obj.copy()
            wire_obj.data = obj.data.copy()
            wire_obj.name = "_BA_QA_Wire_" + obj.name
            scene.collection.objects.link(wire_obj)
            wire_obj.hide_render = False
            modifier = wire_obj.modifiers.new("_BA_QA_Wireframe", "WIREFRAME")
            modifier.thickness = thickness
            modifier.use_replace = True
            modifier.use_even_offset = True
            modifier.use_relative_offset = False
            modifier.use_boundary = True
            modifier.offset = 0.0
            previous_hide = bool(obj.hide_render)
            obj.hide_render = True
            rig["hidden"].append((obj, previous_hide))
            rig["wires"].append(wire_obj)
        except Exception as exc:
            warnings.append("Could not build QA wireframe for %s: %s" % (getattr(obj, "name", "?"), exc))
            if wire_obj is not None:
                try:
                    wire_mesh = wire_obj.data
                    bpy.data.objects.remove(wire_obj, do_unlink=True)
                    if wire_mesh is not None:
                        bpy.data.meshes.remove(wire_mesh)
                except Exception:
                    pass
    if not rig["wires"]:
        warnings.append("QA wireframe pass found no visible mesh objects with faces to draw.")
    return rig


def _remove_wireframe_rig(rig):
    """Restore original hide_render flags and delete the temporary wire copies."""
    if not rig:
        return
    for obj, previous_hide in rig.get("hidden", []):
        try:
            obj.hide_render = previous_hide
        except Exception:
            pass
    for wire_obj in rig.get("wires", []):
        try:
            wire_mesh = wire_obj.data
            bpy.data.objects.remove(wire_obj, do_unlink=True)
            if wire_mesh is not None:
                bpy.data.meshes.remove(wire_mesh)
        except Exception:
            pass


EEVEE_TEMP_WORLD_COLOR = (0.05, 0.07, 0.12)
EEVEE_TEMP_WORLD_STRENGTH = 0.8
# (object name, sun energy W/m^2, colour, travel direction, angular diameter in degrees)
EEVEE_TEMP_LIGHTS = (
    ("_BA_QA_KeySun", 3.0, (1.0, 0.96, 0.9), (-1.0, 1.0, -1.25), 12.0),
    ("_BA_QA_FillSun", 1.1, (0.78, 0.88, 1.0), (1.0, 0.35, -0.55), 20.0),
    ("_BA_QA_RimSun", 2.0, (1.0, 0.9, 0.78), (-0.35, -1.2, -1.0), 15.0),
)


def _configure_eevee(scene, size, warnings):
    """Configure EEVEE colour management and 8-bit PNG output for a QA preview."""
    render = scene.render
    render.engine = "BLENDER_EEVEE"
    render.resolution_x = size
    render.resolution_y = size
    render.resolution_percentage = 100
    render.image_settings.file_format = "PNG"
    _try_set(render.image_settings, "color_mode", "RGB", warnings, "image color_mode")
    _try_set(render.image_settings, "color_depth", "8", warnings, "image color_depth")
    render.film_transparent = False
    _try_set(render, "use_compositing", False, warnings, "render.use_compositing")
    _try_set(render, "use_sequencer", False, warnings, "render.use_sequencer")
    _try_set(render, "fps", 24, warnings, "render.fps")
    _try_set(render, "fps_base", 1.0, warnings, "render.fps_base")

    eevee = getattr(scene, "eevee", None)
    if eevee is not None:
        _try_set(eevee, "taa_render_samples", 32, warnings, "eevee.taa_render_samples")

    view = scene.view_settings
    view_transform = "AgX"
    try:
        view.view_transform = view_transform
    except Exception as exc:
        warnings.append("Could not set view_settings.view_transform to AgX: %s" % exc)
        view_transform = "Standard"
        _try_set(view, "view_transform", view_transform, warnings, "view_settings.view_transform")
    looks = (
        ("AgX - Medium High Contrast", "Medium High Contrast", "None")
        if view_transform == "AgX"
        else ("Medium High Contrast", "None")
    )
    for look in looks:
        try:
            view.look = look
            break
        except Exception:
            continue
    else:
        warnings.append(
            "Could not set an EEVEE preview look; keeping the scene look %r" % (getattr(view, "look", ""),)
        )
    _try_set(view, "exposure", 0.0, warnings, "view_settings.exposure")
    _try_set(view, "gamma", 1.0, warnings, "view_settings.gamma")


def _find_shader_node(node_tree, bl_idname, node_type):
    """Find a shader node by its stable id/type, independent of the UI language."""
    for node in node_tree.nodes:
        if getattr(node, "bl_idname", "") == bl_idname or getattr(node, "type", "") == node_type:
            return node
    return None


def _configure_temporary_world(world, warnings):
    """Give a newly created temporary world a dark blue-grey Background shader."""
    try:
        node_tree = getattr(world, "node_tree", None)
        if node_tree is None:
            world.use_nodes = True
            node_tree = getattr(world, "node_tree", None)
        if node_tree is not None:
            background = _find_shader_node(node_tree, "ShaderNodeBackground", "BACKGROUND")
            if background is None:
                background = node_tree.nodes.new("ShaderNodeBackground")
                output = _find_shader_node(node_tree, "ShaderNodeOutputWorld", "OUTPUT_WORLD")
                if output is None:
                    output = node_tree.nodes.new("ShaderNodeOutputWorld")
                node_tree.links.new(background.outputs[0], output.inputs[0])
            background.inputs[0].default_value = EEVEE_TEMP_WORLD_COLOR + (1.0,)
            background.inputs[1].default_value = EEVEE_TEMP_WORLD_STRENGTH
            return
        world.color = EEVEE_TEMP_WORLD_COLOR
    except Exception as exc:
        warnings.append("Could not configure the temporary EEVEE world: %s" % exc)


def _prepare_eevee_lighting(scene, warnings):
    """Add a temporary world and sun lights only where the scene has none.

    Returns (temporary_world, temporary_light_objects, lighting_report); the
    caller removes the temporaries after rendering. Scene worlds and lights are
    preserved; the .blend is never saved from a render.
    """
    scene_light_count = 0
    for obj in scene.objects:
        try:
            if obj.type == "LIGHT" and not bool(obj.hide_render):
                scene_light_count += 1
        except Exception:
            continue

    lighting = {
        "sceneWorld": scene.world is not None,
        "sceneLightCount": scene_light_count,
        "temporaryWorld": False,
        "temporaryLights": [],
    }

    temporary_world = None
    if scene.world is None:
        temporary_world = bpy.data.worlds.new("_BA_QA_World")
        _configure_temporary_world(temporary_world, warnings)
        scene.world = temporary_world
        lighting["temporaryWorld"] = True
        warnings.append("Scene has no world; using a temporary dark blue-grey world for this EEVEE preview.")

    temporary_lights = []
    if scene_light_count == 0:
        for name, energy, color, direction, angle in EEVEE_TEMP_LIGHTS:
            light_data = bpy.data.lights.new(name, type="SUN")
            light_data.energy = energy
            light_data.color = color
            _try_set(light_data, "angle", math.radians(angle), warnings, "%s.angle" % name)
            light_obj = bpy.data.objects.new(name, light_data)
            scene.collection.objects.link(light_obj)
            light_obj.rotation_euler = Vector(direction).to_track_quat("-Z", "Y").to_euler()
            temporary_lights.append(light_obj)
        lighting["temporaryLights"] = [obj.name for obj in temporary_lights]
        warnings.append(
            "Scene has no light objects; added temporary key, fill and rim sun lights for this EEVEE preview."
        )

    return temporary_world, temporary_lights, lighting




# ---------------------------------------------------------------------------
# Optional lookdev studio rig (temporary; never saved into the .blend)
# ---------------------------------------------------------------------------

LOOKDEV_REFERENCE_RADIUS = 0.23
LOOKDEV_WORLD_COLOR = (0.035, 0.042, 0.055)
LOOKDEV_WORLD_STRENGTH = 0.65
LOOKDEV_FLOOR_COLOR = (0.08, 0.085, 0.095, 1.0)
LOOKDEV_FLOOR_ROUGHNESS = 0.72
# name, right, up, back offsets (in half-diagonal units), base energy W at the
# reference radius, colour, light-size factor (also half-diagonal units).
LOOKDEV_LIGHTS = (
    ("_BA_Lookdev_Key", -1.5, 1.6, 2.4, 24.0, (1.0, 0.93, 0.84), 1.5),
    ("_BA_Lookdev_Fill", 1.9, 0.6, 2.2, 7.0, (0.80, 0.88, 1.0), 1.8),
    ("_BA_Lookdev_Rim", 0.9, 1.9, -2.2, 20.0, (1.0, 0.93, 0.84), 1.0),
)


def _lookdev_world_background(node_tree):
    """Return the world Background node, creating Background/Output if absent."""
    background = _find_shader_node(node_tree, "ShaderNodeBackground", "BACKGROUND")
    if background is not None:
        return background
    background = node_tree.nodes.new("ShaderNodeBackground")
    output = _find_shader_node(node_tree, "ShaderNodeOutputWorld", "OUTPUT_WORLD")
    if output is None:
        output = node_tree.nodes.new("ShaderNodeOutputWorld")
    node_tree.links.new(background.outputs[0], output.inputs[0])
    return background


def _configure_lookdev_world(world, warnings, hdri_image=None):
    """Neutral studio world, or a local equirectangular HDRI environment map."""
    try:
        world.use_nodes = True
        node_tree = getattr(world, "node_tree", None)
        if node_tree is not None:
            background = _lookdev_world_background(node_tree)
            if hdri_image is not None:
                environment = _find_shader_node(node_tree, "ShaderNodeTexEnvironment", "TEX_ENVIRONMENT")
                if environment is None:
                    environment = node_tree.nodes.new("ShaderNodeTexEnvironment")
                environment.image = hdri_image
                node_tree.links.new(environment.outputs[0], background.inputs[0])
                background.inputs[1].default_value = LOOKDEV_HDRI_STRENGTH
                return True
            background.inputs[0].default_value = LOOKDEV_WORLD_COLOR + (1.0,)
            background.inputs[1].default_value = LOOKDEV_WORLD_STRENGTH
            return True
    except Exception as exc:
        warnings.append("Could not configure the lookdev world: %s" % exc)
    if hdri_image is None:
        try:
            world.color = LOOKDEV_WORLD_COLOR
        except Exception:
            pass
    return False


def _create_lookdev_floor(scene, center, bounds, half_diag, warnings):
    """Large neutral ground plane that receives the studio lights and shadows."""
    try:
        min_z = float(bounds["min"][2]) if bounds else float(center.z - half_diag)
        z = min_z - max(0.0005, half_diag * 0.003)
        extent = max(1.0, half_diag * 18.0)
        mesh = bpy.data.meshes.new("_BA_Lookdev_FloorMesh")
        mesh.from_pydata(
            [
                (center.x - extent, center.y - extent, z),
                (center.x + extent, center.y - extent, z),
                (center.x + extent, center.y + extent, z),
                (center.x - extent, center.y + extent, z),
            ],
            [],
            [(0, 1, 2, 3)],
        )
        mesh.update()
        material = bpy.data.materials.new("_BA_Lookdev_FloorMat")
        material.use_nodes = True
        node_tree = getattr(material, "node_tree", None)
        if node_tree is not None:
            principled = _find_shader_node(node_tree, "ShaderNodeBsdfPrincipled", "BSDF_PRINCIPLED")
            if principled is not None:
                base = principled.inputs.get("Base Color")
                if base is not None:
                    base.default_value = LOOKDEV_FLOOR_COLOR
                roughness = principled.inputs.get("Roughness")
                if roughness is not None:
                    roughness.default_value = LOOKDEV_FLOOR_ROUGHNESS
        mesh.materials.append(material)
        obj = bpy.data.objects.new("_BA_Lookdev_Floor", mesh)
        scene.collection.objects.link(obj)
        return obj, mesh, material
    except Exception as exc:
        warnings.append("Could not create the lookdev floor: %s" % exc)
        return None, None, None


def _prepare_lookdev_rig(scene, center, half_diag, bounds, warnings, hdri_path=None):
    """Temporarily replace scene lighting with a neutral three-light studio rig.

    When hdri_path is given, the temporary world uses that local equirectangular
    image as an environment texture at LOOKDEV_HDRI_STRENGTH and the neutral
    world colour is not used. Lighting, world and loaded image are temporary;
    the caller restores hidden scene lights and removes every temporary datablock
    after rendering. The scene and its .blend are never saved from a render.
    """
    scene_light_count = 0
    hidden_lights = []
    for obj in scene.objects:
        try:
            if obj.type == "LIGHT" and not bool(obj.hide_render):
                scene_light_count += 1
                obj.hide_render = True
                hidden_lights.append(obj)
        except Exception:
            continue
    had_scene_world = scene.world is not None
    hdri_image = None
    hdri_report = None
    if hdri_path:
        hdri_report = {
            "path": hdri_path,
            "strength": LOOKDEV_HDRI_STRENGTH,
            "used": False,
            "source": "local-file",
        }
        try:
            hdri_image = bpy.data.images.load(hdri_path, check_existing=False)
        except Exception as exc:
            warnings.append(
                "Could not load lookdev HDRI %s: %s; falling back to the neutral studio world."
                % (hdri_path, exc)
            )
            hdri_report["error"] = "%s: %s" % (type(exc).__name__, exc)
        if hdri_image is not None:
            hdri_width = hdri_height = 0
            try:
                hdri_width = int(hdri_image.size[0])
                hdri_height = int(hdri_image.size[1])
            except Exception:
                pass
            if hdri_width <= 0 or hdri_height <= 0:
                # Blender can return an empty image datablock for an undecodable file.
                warnings.append(
                    "Could not decode lookdev HDRI %s (image size is %sx%s); falling back to the neutral studio world."
                    % (hdri_path, hdri_width, hdri_height)
                )
                hdri_report["error"] = "image could not be decoded (size %dx%d)" % (hdri_width, hdri_height)
                try:
                    bpy.data.images.remove(hdri_image)
                except Exception:
                    pass
                hdri_image = None
            else:
                hdri_report["width"] = hdri_width
                hdri_report["height"] = hdri_height
    world = bpy.data.worlds.new("_BA_Lookdev_World")
    world_configured = _configure_lookdev_world(world, warnings, hdri_image if hdri_image is not None else None)
    if hdri_report is not None:
        hdri_report["used"] = bool(hdri_image is not None and world_configured)
    scene.world = world

    scale = max(0.05, float(half_diag) / LOOKDEV_REFERENCE_RADIUS)
    lights = []
    light_report = []
    for name, dx, dy, dz, base_energy, colour, size_factor in LOOKDEV_LIGHTS:
        try:
            light_data = bpy.data.lights.new(name, type="AREA")
            light_data.energy = base_energy * (scale ** 2)
            light_data.color = colour
            light_data.size = max(0.02, float(half_diag) * size_factor)
            try:
                light_data.shape = "DISK"
            except Exception:
                pass
            try:
                light_data.use_shadow = True
            except Exception:
                pass
            light_obj = bpy.data.objects.new(name, light_data)
            scene.collection.objects.link(light_obj)
            lights.append(light_obj)
            light_report.append(
                {
                    "name": name,
                    "energy": round(float(light_data.energy), 4),
                    "size": round(float(light_data.size), 4),
                    "color": list(colour),
                }
            )
        except Exception as exc:
            warnings.append("Could not create lookdev light %s: %s" % (name, exc))

    floor_obj, floor_mesh, floor_material = _create_lookdev_floor(scene, center, bounds, half_diag, warnings)
    lighting = {
        "sceneWorld": had_scene_world,
        "sceneLightCount": scene_light_count,
        "temporaryWorld": True,
        "temporaryLights": [obj.name for obj in lights],
        "lookdev": {
            "enabled": True,
            "bypassedSceneWorld": had_scene_world,
            "bypassedSceneLightCount": scene_light_count,
            "worldColor": list(LOOKDEV_WORLD_COLOR),
            "worldStrength": LOOKDEV_WORLD_STRENGTH,
            "hdri": hdri_report,
            "backdrop": floor_obj is not None,
            "lights": light_report,
        },
    }
    return {
        "world": world,
        "lights": lights,
        "hiddenLights": hidden_lights,
        "floor": (floor_obj, floor_mesh, floor_material),
        "hdriImage": hdri_image,
        "lighting": lighting,
    }


def _place_lookdev_lights(lights, center, right, up, back, half_diag):
    """Aim the three area lights relative to the current view's camera basis."""
    for light_obj, spec in zip(lights, LOOKDEV_LIGHTS):
        _, dx, dy, dz, _energy, _colour, _size = spec
        position = center + right * (dx * half_diag) + up * (dy * half_diag) + back * (dz * half_diag)
        try:
            light_obj.location = position
            light_obj.rotation_euler = (center - position).to_track_quat("-Z", "Y").to_euler()
        except Exception:
            pass


def _remove_lookdev_rig(rig, scene, previous_world):
    """Restore scene lights/world and remove the temporary lookdev rig."""
    if not rig:
        return
    try:
        for obj in rig.get("hiddenLights", []):
            try:
                obj.hide_render = False
            except Exception:
                pass
    except Exception:
        pass
    try:
        scene.world = previous_world
    except Exception:
        pass
    floor_obj, floor_mesh, floor_material = rig.get("floor", (None, None, None))
    if floor_obj is not None:
        try:
            bpy.data.objects.remove(floor_obj, do_unlink=True)
        except Exception:
            pass
    if floor_mesh is not None:
        try:
            bpy.data.meshes.remove(floor_mesh)
        except Exception:
            pass
    if floor_material is not None:
        try:
            bpy.data.materials.remove(floor_material)
        except Exception:
            pass
    try:
        bpy.data.worlds.remove(rig["world"])
    except Exception:
        pass
    hdri_image = rig.get("hdriImage")
    if hdri_image is not None:
        try:
            bpy.data.images.remove(hdri_image)
        except Exception:
            pass


def _png_dimensions(path):
    """Read (width, height) from a PNG IHDR chunk without decoding pixels."""
    try:
        with open(path, "rb") as handle:
            head = handle.read(24)
    except OSError:
        return None
    if len(head) < 24 or head[:8] != b"\x89PNG\r\n\x1a\n":
        return None
    width = int.from_bytes(head[16:20], "big")
    height = int.from_bytes(head[20:24], "big")
    return width, height


LOOKDEV_HDRI_EXTENSIONS = (".hdr", ".exr", ".jpg", ".jpeg", ".png", ".webp", ".tif", ".tiff")
LOOKDEV_HDRI_STRENGTH = 1.0


def _validate_lookdev_hdri(raw):
    """Resolve and validate a local equirectangular HDRI path (never downloaded)."""
    path = _abs_path(raw)
    if not os.path.isfile(path):
        raise CliError("--lookdev-hdri file not found: %s" % path)
    extension = os.path.splitext(path)[1].lower()
    if extension not in LOOKDEV_HDRI_EXTENSIONS:
        raise CliError(
            "--lookdev-hdri must be a local equirectangular image (%s); got %r"
            % (", ".join(LOOKDEV_HDRI_EXTENSIONS), extension or "no extension")
        )
    return path


def action_render(args, started):
    outdir = _abs_path(args.outdir)
    size = int(args.size)
    if size < 16 or size > 8192:
        raise CliError("--size must be between 16 and 8192 pixels (got %s)" % size)

    engine_arg = (args.engine or "workbench").strip().lower()
    if engine_arg in ("workbench", "blender_workbench"):
        engine_id = "BLENDER_WORKBENCH"
    elif engine_arg in ("eevee", "blender_eevee"):
        engine_id = "BLENDER_EEVEE"
    else:
        raise CliError("Unsupported --engine %r. Supported: workbench, eevee" % args.engine)
    qa_style = getattr(args, "qa_style", None)
    if qa_style is not None and qa_style not in QA_STYLES:
        raise CliError("Unsupported --qa-style %r. Supported: %s" % (qa_style, ", ".join(QA_STYLES)))
    lookdev_hdri = getattr(args, "lookdev_hdri", None)
    hdri_path = _validate_lookdev_hdri(lookdev_hdri) if lookdev_hdri else None
    lookdev_enabled = bool(getattr(args, "lookdev", False)) or hdri_path is not None
    if qa_style and lookdev_enabled:
        raise CliError(
            "--qa-style %s cannot be combined with --lookdev or --lookdev-hdri: a QA pass uses "
            "Workbench shading and ignores scene lighting; run it in a separate call." % qa_style
        )
    if qa_style:
        engine_arg = "workbench"
        engine_id = "BLENDER_WORKBENCH"
    elif lookdev_enabled:
        engine_arg = "eevee"
        engine_id = "BLENDER_EEVEE"

    requested_views = _parse_views(args.views)
    refcam = _parse_refcam(getattr(args, "refcam_json", None))
    if "refcam" in requested_views and refcam is None:
        raise CliError("views includes 'refcam' but no plan.camera was supplied; add plan.camera and save the plan first")
    prefix = args.prefix or ""
    os.makedirs(outdir, exist_ok=True)

    scene = bpy.context.scene
    stats = collect_scene_report()
    warnings = list(stats.get("warnings") or [])

    bounds = stats.get("bounds")
    if bounds is None:
        center = Vector((0.0, 0.0, 0.0))
        size_vec = Vector((2.0, 2.0, 2.0))
        warnings.append("No visible mesh bounds; using a default 2 x 2 x 2 frame.")
    else:
        center = (Vector(bounds["min"]) + Vector(bounds["max"])) * 0.5
        size_vec = Vector(bounds["size"])

    half_diag = float(size_vec.length) * 0.5
    if not math.isfinite(half_diag) or half_diag <= 0.0:
        half_diag = 1.0

    corners = []
    for sx in (-0.5, 0.5):
        for sy in (-0.5, 0.5):
            for sz in (-0.5, 0.5):
                corners.append(
                    center + Vector((size_vec.x * sx, size_vec.y * sy, size_vec.z * sz))
                )

    previous_camera = scene.camera
    previous_world = scene.world
    temporary_world = None
    temporary_lights = []
    lighting = None
    lookdev_rig = None
    wire_rig = None
    camera_data = None
    camera_obj = None
    views = []
    try:
        if qa_style:
            _configure_qa_shading(scene, qa_style, size, warnings)
            if qa_style == "wire":
                wire_meshes = [obj for obj in scene.objects if obj.type == "MESH"]
                wire_rig = _prepare_wireframe_rig(scene, wire_meshes, half_diag, warnings)
        elif engine_id == "BLENDER_WORKBENCH":
            _configure_workbench(scene, size, warnings)
            _apply_preview_colors(warnings)
        else:
            _configure_eevee(scene, size, warnings)
            if lookdev_enabled:
                lookdev_rig = _prepare_lookdev_rig(scene, center, half_diag, bounds, warnings, hdri_path)
                temporary_world = lookdev_rig["world"]
                temporary_lights = lookdev_rig["lights"]
                lighting = lookdev_rig["lighting"]
            else:
                temporary_world, temporary_lights, lighting = _prepare_eevee_lighting(scene, warnings)

        camera_data = bpy.data.cameras.new("_BA_QA_Camera")
        camera_obj = bpy.data.objects.new("_BA_QA_Camera", camera_data)
        scene.collection.objects.link(camera_obj)
        camera_data.type = "ORTHO"
        camera_data.clip_start = 0.001
        camera_data.clip_end = max(100.0, half_diag * 10.0 + 50.0)

        distance = half_diag * 4.0 + 5.0
        for view in requested_views:
            if view == "refcam":
                camera_data.type = "PERSP"
                position = Vector(refcam["position_m"])
                look_at = Vector(refcam["look_at_m"])
                direction = look_at - position
                rotation = direction.to_track_quat("-Z", "Y").to_euler()
                camera_obj.location = position
                camera_obj.rotation_euler = rotation
                camera_data.lens = float(refcam["focal_length_mm"])
                camera_data.sensor_width = float(refcam["sensor_width_mm"])
                camera_data.clip_start = max(0.001, direction.length * 0.005)
                camera_data.clip_end = max(100.0, direction.length + half_diag * 20.0 + 50.0)
                basis = rotation.to_matrix()
                if lookdev_rig is not None:
                    _place_lookdev_lights(lookdev_rig["lights"], center, basis.col[0], basis.col[1], basis.col[2], half_diag)
                scene.camera = camera_obj
                view_camera = {
                    "type": "PERSP",
                    "location": _round_list(camera_obj.location),
                    "rotationEuler": _round_list(camera_obj.rotation_euler),
                    "lens": round(float(camera_data.lens), 4),
                    "sensorWidth": round(float(camera_data.sensor_width), 4),
                    "lookAt": _round_list(look_at),
                    "source": refcam.get("source"),
                    "confidence": refcam.get("confidence"),
                }
            else:
                camera_data.type = "ORTHO"
                camera_data.clip_start = 0.001
                camera_data.clip_end = max(100.0, half_diag * 10.0 + 50.0)
                offset = Vector(VIEW_OFFSETS[view]).normalized()
                rotation = (-offset).to_track_quat("-Z", "Y").to_euler()
                basis = rotation.to_matrix()
                right = basis.col[0]
                up = basis.col[1]
                back = basis.col[2]

                if lookdev_rig is not None:
                    _place_lookdev_lights(lookdev_rig["lights"], center, right, up, back, half_diag)

                us = [(corner - center).dot(right) for corner in corners]
                vs = [(corner - center).dot(up) for corner in corners]
                width = max(us) - min(us)
                height = max(vs) - min(vs)
                ortho_scale = max(width, height) * 1.12
                if ortho_scale < 1e-4:
                    ortho_scale = 1.0

                camera_obj.location = center + back * distance
                camera_obj.rotation_euler = rotation
                camera_data.ortho_scale = ortho_scale
                scene.camera = camera_obj
                view_camera = {
                    "type": "ORTHO",
                    "location": _round_list(camera_obj.location),
                    "orthoScale": round(float(ortho_scale), 6),
                    "rotationEuler": _round_list(camera_obj.rotation_euler),
                }

            view_name = (qa_style + "-" + view) if qa_style else view
            view_path = os.path.join(outdir, prefix + view_name + ".png")
            view_parent = os.path.dirname(view_path)
            if view_parent:
                os.makedirs(view_parent, exist_ok=True)
            scene.render.filepath = view_path

            bpy.ops.render.render(write_still=True)

            if not os.path.isfile(view_path):
                raise RuntimeError("Blender did not write the rendered view: %s" % view_path)
            dims = _png_dimensions(view_path)
            if dims is None:
                raise RuntimeError("Rendered file is not a valid PNG: %s" % view_path)
            width_px, height_px = dims
            if (width_px, height_px) != (size, size):
                warnings.append(
                    "View %s rendered at %sx%s instead of %sx%s"
                    % (view_name, width_px, height_px, size, size)
                )

            view_entry = {
                "name": view_name,
                "path": view_path,
                "width": width_px,
                "height": height_px,
                "camera": view_camera,
            }
            if qa_style:
                view_entry["baseView"] = view
                view_entry["style"] = qa_style
            views.append(view_entry)
    finally:
        try:
            scene.camera = previous_camera
        except Exception:
            pass
        if camera_obj is not None:
            try:
                bpy.data.objects.remove(camera_obj, do_unlink=True)
            except Exception:
                pass
        if camera_data is not None:
            try:
                bpy.data.cameras.remove(camera_data)
            except Exception:
                pass
        if lookdev_rig is not None:
            for obj in lookdev_rig.get("hiddenLights", []):
                try:
                    obj.hide_render = False
                except Exception:
                    pass
            floor_obj, floor_mesh, floor_material = lookdev_rig.get("floor", (None, None, None))
            if floor_obj is not None:
                try:
                    bpy.data.objects.remove(floor_obj, do_unlink=True)
                except Exception:
                    pass
            if floor_mesh is not None:
                try:
                    bpy.data.meshes.remove(floor_mesh)
                except Exception:
                    pass
            if floor_material is not None:
                try:
                    bpy.data.materials.remove(floor_material)
                except Exception:
                    pass
            hdri_image = lookdev_rig.get("hdriImage")
            if hdri_image is not None:
                try:
                    bpy.data.images.remove(hdri_image)
                except Exception:
                    pass
        if wire_rig is not None:
            _remove_wireframe_rig(wire_rig)
        for light_obj in temporary_lights:
            try:
                light_data = light_obj.data
                bpy.data.objects.remove(light_obj, do_unlink=True)
                if light_data is not None:
                    try:
                        bpy.data.lights.remove(light_data)
                    except Exception:
                        pass
            except Exception:
                pass
        if temporary_world is not None:
            try:
                scene.world = previous_world
                bpy.data.worlds.remove(temporary_world)
            except Exception:
                pass

    duration_ms = _elapsed_ms(started)
    qa_report = None
    if qa_style:
        qa_report = {
            "style": qa_style,
            "description": QA_STYLE_DESCRIPTIONS[qa_style],
            "viewNames": [item["name"] for item in views],
        }
        if qa_style == "clay":
            qa_report["singleColor"] = list(QA_CLAY_COLOR)
        elif wire_rig is not None:
            qa_report["wireObjects"] = len(wire_rig["wires"])
            qa_report["wireThickness"] = wire_rig["thickness"]
    report = {
        "ok": True,
        "views": views,
        "stats": stats,
        "engine": engine_id,
        "engineRequested": engine_arg,
        "size": size,
        "outdir": outdir,
        "prefix": prefix,
        "lookdev": lookdev_enabled,
        "lookdevHdri": hdri_path,
        "qaStyle": qa_style,
        "durationMs": duration_ms,
        "warnings": warnings,
    }
    if qa_report is not None:
        report["qa"] = qa_report
    if lighting is not None:
        report["lighting"] = lighting
    if refcam is not None:
        report["refcam"] = refcam
    report_path = os.path.join(outdir, "report.json")
    _write_json(report_path, report)

    return {
        "outdir": outdir,
        "reportPath": report_path,
        "views": views,
        "stats": stats,
        "engine": engine_id,
        "lookdev": lookdev_enabled,
        "lookdevHdri": hdri_path,
        "qaStyle": qa_style,
        "qa": qa_report,
        "refcam": refcam,
        "durationMs": duration_ms,
        "warnings": warnings,
    }


# ---------------------------------------------------------------------------
# Export action
# ---------------------------------------------------------------------------


def _export_glb(glb_path, warnings):
    """Call Blender's glTF exporter, tolerating option differences between versions."""
    kwargs = {"filepath": glb_path}
    try:
        supported = set(bpy.ops.export_scene.gltf.get_rna_type().properties.keys())
    except Exception:
        supported = None

    for key, value in EXPORT_OPTIONS.items():
        if supported is None or key in supported:
            kwargs[key] = value
        else:
            warnings.append("glTF exporter does not expose option %s; skipped" % key)

    try:
        result = bpy.ops.export_scene.gltf(**kwargs)
    except TypeError as exc:
        warnings.append("glTF exporter rejected keyword options (%s); retrying with minimal arguments" % exc)
        try:
            if os.path.exists(glb_path):
                os.remove(glb_path)
        except OSError:
            pass
        result = bpy.ops.export_scene.gltf(filepath=glb_path, export_format="GLB")
    if "FINISHED" not in result:
        raise RuntimeError("glTF export did not finish: %r" % (result,))


def action_export(args, started):
    outdir = _abs_path(args.outdir)
    basename = str(args.basename or "").strip()
    if (
        not basename
        or basename in (".", "..")
        or any(ch in basename for ch in ("/", "\\", ":", "\0"))
    ):
        raise CliError("--basename must be a plain file name without path separators: %r" % args.basename)
    filename = basename if basename.lower().endswith(".glb") else basename + ".glb"
    os.makedirs(outdir, exist_ok=True)
    glb_path = os.path.join(outdir, filename)

    warnings = []
    stats = collect_scene_report()
    warnings.extend(stats.get("warnings") or [])

    _export_glb(glb_path, warnings)

    if not os.path.isfile(glb_path):
        raise RuntimeError("glTF exporter did not create the GLB file: %s" % glb_path)
    size_bytes = os.path.getsize(glb_path)
    if size_bytes <= 0:
        try:
            os.remove(glb_path)
        except OSError:
            pass
        raise RuntimeError("glTF exporter wrote an empty GLB file: %s" % glb_path)
    try:
        with open(glb_path, "rb") as handle:
            magic = handle.read(4)
        if magic != b"glTF":
            warnings.append("Exported file does not start with the glTF binary magic: %r" % (magic,))
    except OSError:
        pass

    duration_ms = _elapsed_ms(started)
    report = {
        "ok": True,
        "glbPath": glb_path,
        "bytes": size_bytes,
        "stats": stats,
        "warnings": warnings,
        "durationMs": duration_ms,
    }
    report_path = os.path.join(outdir, "export-report.json")
    _write_json(report_path, report)

    return {
        "glbPath": glb_path,
        "bytes": size_bytes,
        "reportPath": report_path,
        "stats": stats,
        "warnings": warnings,
        "durationMs": duration_ms,
    }


# ---------------------------------------------------------------------------
# Entry point
# ---------------------------------------------------------------------------


_HANDLERS = {
    "build": action_build,
    "inspect": action_inspect,
    "render": action_render,
    "export": action_export,
}


def entry(argv=None):
    started = time.perf_counter()
    argv = list(sys.argv[1:] if argv is None else argv)
    tail = _extract_tail(argv)
    try:
        parser = _build_parser()
        args = parser.parse_args(tail)
        payload = _HANDLERS[args.action](args, started)
        if not isinstance(payload, dict):
            raise RuntimeError("Action %s returned a non-object result" % args.action)
        result = {"ok": True}
        result.update(payload)
        _emit(result)
        return 0
    except CliError as exc:
        sys.stderr.write("ba_blender.py: %s\n" % exc)
        sys.stderr.flush()
        _emit({"ok": False, "error": str(exc)})
        raise SystemExit(1)
    except Exception as exc:
        traceback.print_exc(file=sys.stderr)
        try:
            sys.stderr.flush()
        except Exception:
            pass
        _emit({"ok": False, "error": "%s: %s" % (type(exc).__name__, exc)})
        raise SystemExit(1)


if __name__ == "__main__":
    entry()
