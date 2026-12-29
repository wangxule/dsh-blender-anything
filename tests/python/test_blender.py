"""Real-Blender integration tests for scripts/ba_blender.py.

Run from the repository root::

    python -m unittest discover -s tests/python -p "test_blender.py" -v

The tests are skipped when no Blender executable is found (BLENDER_PATH env
var, then D:/tool/Blender 5.3 and 5.2 installs, then PATH). All build
scripts and outputs live in a temporary directory; project files are never
modified.
"""

import json
import math
import os
import shutil
import struct
import subprocess
import tempfile
import unittest
import zlib
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[2]
SCRIPT_PATH = PROJECT_ROOT / "scripts" / "ba_blender.py"
DEFAULT_BLENDERS = [Path("D:/tool/Blender 5.3/blender.exe"), Path("D:/tool/Blender 5.2/blender.exe")]

VALID_VIEWS = ("front", "right", "back", "left", "top", "iso", "iso_back")


def find_blender():
    """Locate a Blender executable, preferring BLENDER_PATH."""
    candidates = []
    env_value = os.environ.get("BLENDER_PATH")
    if env_value:
        candidates.append(Path(env_value))
    candidates.extend(DEFAULT_BLENDERS)
    for candidate in candidates:
        if candidate.is_file():
            return str(candidate)
    return shutil.which("blender")


BLENDER = find_blender()


def norm_path(value):
    return os.path.normcase(os.path.normpath(os.path.abspath(str(value))))


def run_blender(argv, cwd=None, timeout=420):
    return subprocess.run(
        [BLENDER, *argv],
        cwd=str(cwd) if cwd is not None else None,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=timeout,
    )


def contains_negative_zero(value):
    """True when a parsed JSON value contains -0.0 (invalid in DSH lossless JSON)."""
    if isinstance(value, bool):
        return False
    if isinstance(value, float):
        return value == 0.0 and math.copysign(1.0, value) < 0.0
    if isinstance(value, dict):
        return any(contains_negative_zero(item) for item in value.values())
    if isinstance(value, (list, tuple)):
        return any(contains_negative_zero(item) for item in value)
    return False


def result_lines(stdout):
    return [line.strip() for line in stdout.splitlines() if line.strip().startswith("BA_RESULT ")]


def parse_ba_result(stdout):
    lines = result_lines(stdout)
    if not lines:
        return None
    return json.loads(lines[-1][len("BA_RESULT "):])


def diagnose(proc):
    return "\n--- stdout (tail) ---\n%s\n--- stderr (tail) ---\n%s" % (
        proc.stdout[-4000:],
        proc.stderr[-4000:],
    )


# ---------------------------------------------------------------------------
# Minimal PNG reader (stdlib only: zlib + struct) used to check the renders.
# ---------------------------------------------------------------------------


def _paeth(a, b, c):
    p = a + b - c
    pa = abs(p - a)
    pb = abs(p - b)
    pc = abs(p - c)
    if pa <= pb and pa <= pc:
        return a
    if pb <= pc:
        return b
    return c


def decode_png(path):
    """Return (width, height, channels, rows) for an 8-bit PNG.

    Supports color type 2 (RGB) and 6 (RGBA), no interlacing; that is what
    Blender's PNG writer emits for the QA renders.
    """
    data = Path(path).read_bytes()
    if data[:8] != b"\x89PNG\r\n\x1a\n":
        raise ValueError("not a PNG file: %s" % path)

    pos = 8
    width = height = bit_depth = color_type = interlace = None
    idat = []
    while pos < len(data):
        length = struct.unpack_from(">I", data, pos)[0]
        chunk_type = data[pos + 4:pos + 8]
        chunk_data = data[pos + 8:pos + 8 + length]
        pos += 12 + length
        if chunk_type == b"IHDR":
            width, height, bit_depth, color_type, _comp, _filt, interlace = struct.unpack(
                ">IIBBBBB", chunk_data
            )
        elif chunk_type == b"IDAT":
            idat.append(chunk_data)
        elif chunk_type == b"IEND":
            break

    if width is None or height is None:
        raise ValueError("PNG has no IHDR chunk")
    if bit_depth != 8 or interlace != 0:
        raise ValueError("unsupported PNG bit depth/interlace: %r/%r" % (bit_depth, interlace))
    channels = {0: 1, 2: 3, 4: 2, 6: 4}.get(color_type)
    if channels is None:
        raise ValueError("unsupported PNG color type: %r" % color_type)

    raw = zlib.decompress(b"".join(idat))
    stride = width * channels
    rows = []
    previous = bytearray(stride)
    offset = 0
    for _y in range(height):
        filter_type = raw[offset]
        offset += 1
        row = bytearray(raw[offset:offset + stride])
        offset += stride
        recon = bytearray(stride)
        for i in range(stride):
            value = row[i]
            left = recon[i - channels] if i >= channels else 0
            up = previous[i]
            up_left = previous[i - channels] if i >= channels else 0
            if filter_type == 0:
                recon[i] = value
            elif filter_type == 1:
                recon[i] = (value + left) & 0xFF
            elif filter_type == 2:
                recon[i] = (value + up) & 0xFF
            elif filter_type == 3:
                recon[i] = (value + ((left + up) >> 1)) & 0xFF
            elif filter_type == 4:
                recon[i] = (value + _paeth(left, up, up_left)) & 0xFF
            else:
                raise ValueError("unsupported PNG filter type %r" % filter_type)
        rows.append(bytes(recon))
        previous = recon
    return width, height, channels, rows


def analyze_png(path, background_tolerance=6):
    """Summarize a render: size, colours, foreground bbox and background."""
    width, height, channels, rows = decode_png(path)
    pixel = lambda x, y: rows[y][x * channels:x * channels + 3]
    background = tuple(pixel(0, 0))
    colors = set()
    saturated = 0
    foreground = 0
    min_x, min_y, max_x, max_y = width, height, -1, -1
    for y in range(height):
        row = rows[y]
        for x in range(width):
            r, g, b = row[x * channels], row[x * channels + 1], row[x * channels + 2]
            colors.add((r, g, b))
            if max(r, g, b) - min(r, g, b) >= 25:
                saturated += 1
            if (
                abs(r - background[0]) > background_tolerance
                or abs(g - background[1]) > background_tolerance
                or abs(b - background[2]) > background_tolerance
            ):
                foreground += 1
                if x < min_x:
                    min_x = x
                if x > max_x:
                    max_x = x
                if y < min_y:
                    min_y = y
                if y > max_y:
                    max_y = y
    return {
        "width": width,
        "height": height,
        "channels": channels,
        "background": background,
        "distinct_colors": len(colors),
        "saturated_pixels": saturated,
        "foreground_pixels": foreground,
        "foreground_bbox": (min_x, min_y, max_x, max_y),
    }


def write_test_png(path, width, height, pixel):
    """Write a minimal 8-bit RGB PNG; pixel(x, y) -> (r, g, b)."""
    raw = bytearray()
    for y in range(height):
        raw.append(0)
        for x in range(width):
            raw.extend(pixel(x, y))

    def chunk(tag, data):
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    header = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    payload = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) + chunk(b"IDAT", zlib.compress(bytes(raw))) + chunk(b"IEND", b"")
    Path(path).write_bytes(payload)


def count_dark_pixels(path, threshold=100):
    """Count pixels whose brightest channel is below threshold (wire QA lines)."""
    width, height, channels, rows = decode_png(path)
    count = 0
    for row in rows:
        for x in range(width):
            r, g, b = row[x * channels:x * channels + 3]
            if max(r, g, b) < threshold:
                count += 1
    return count


QUALITY_AUDIT_CHECK_IDS = {
    "empty-scene", "no-mesh", "no-materials", "triangles-high", "triangles-zero",
    "bounds-zero-size", "bounds-scale", "unlinked-objects",
}


# ---------------------------------------------------------------------------
# Fixture build script: a beveled cube + an arrayed cylinder, two Principled
# materials, a camera, a light and one image-texture node with a missing file.
# ---------------------------------------------------------------------------

FIXTURE_BUILD_SCRIPT = '''import json
import os
import sys

import bpy

from ba_fixture_helper import HELPER_VALUE

marker = {
    "name": __name__,
    "file": os.path.abspath(__file__),
    "initial_object_count": len(bpy.context.scene.objects),
    "ba_project_dir": os.environ.get("BA_PROJECT_DIR"),
    "ba_scene_path": os.environ.get("BA_SCENE_PATH"),
    "helper": HELPER_VALUE,
}

scene = bpy.context.scene

bpy.ops.mesh.primitive_cube_add(size=1.0, location=(-0.75, 0.0, 0.5))
cube = bpy.context.object
cube.name = "FixtureCube"
bevel = cube.modifiers.new("Bevel", "BEVEL")
bevel.width = 0.05
bevel.segments = 2

cube_mat = bpy.data.materials.new("CubeMat")
cube_mat.use_nodes = True
cube_mat.diffuse_color = (0.85, 0.18, 0.12, 1.0)
cube_bsdf = cube_mat.node_tree.nodes.get("Principled BSDF")
cube_bsdf.inputs["Base Color"].default_value = (0.85, 0.18, 0.12, 1.0)
cube.data.materials.append(cube_mat)

missing_image = bpy.data.images.new("MissingTex", 4, 4)
missing_image.source = "FILE"
missing_image.filepath = "//textures/does-not-exist.png"
texture_node = cube_mat.node_tree.nodes.new("ShaderNodeTexImage")
texture_node.image = missing_image

bpy.ops.mesh.primitive_cylinder_add(vertices=24, radius=0.3, depth=1.2, location=(0.9, 0.15, 0.6))
cylinder = bpy.context.object
cylinder.name = "FixtureCylinder"
array = cylinder.modifiers.new("Array", "ARRAY")
array.count = 2
array.relative_offset_displace = (1.5, 0.0, 0.0)

cylinder_mat = bpy.data.materials.new("CylMat")
cylinder_mat.use_nodes = True
cylinder_mat.diffuse_color = (0.15, 0.45, 0.85, 1.0)
cylinder_bsdf = cylinder_mat.node_tree.nodes.get("Principled BSDF")
cylinder_bsdf.inputs["Base Color"].default_value = (0.15, 0.45, 0.85, 1.0)
cylinder.data.materials.append(cylinder_mat)

camera_data = bpy.data.cameras.new("FixtureCam")
camera = bpy.data.objects.new("FixtureCam", camera_data)
scene.collection.objects.link(camera)
camera.location = (7.0, -7.0, 5.0)
camera.rotation_euler = (1.1, 0.0, 0.8)
scene.camera = camera

light_data = bpy.data.lights.new("FixtureLight", type="POINT")
light = bpy.data.objects.new("FixtureLight", light_data)
scene.collection.objects.link(light)
light.location = (2.0, -2.0, 3.0)
light_data.energy = 100.0

marker["final_object_count"] = len(scene.objects)
with open(os.environ["BA_SCENE_PATH"] + ".marker.json", "w", encoding="utf-8") as handle:
    json.dump(marker, handle, indent=2)

sys.exit(0)
'''


AUDIT_DEFECT_BUILD_SCRIPT = '''import bpy

def make_mat():
    mat = bpy.data.materials.new('AuditMat')
    mat.diffuse_color = (0.5, 0.2, 0.1, 1.0)
    return mat

def add_mesh(name, verts, faces, material=None, empty_slot=False, scale=None):
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts, [], faces)
    mesh.update()
    if material is not None:
        mesh.materials.append(material)
    if empty_slot:
        mesh.materials.append(None)
    ob = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(ob)
    if scale is not None:
        ob.scale = scale
    return ob

mat = make_mat()
verts = [(0,0,0),(1,0,0),(0,1,0),(0,0,1),(1,1,1),(5,5,5),(0,2,0),(1,2,0),(2,2,0)]
faces = [(0,1,2),(0,1,3),(1,0,4),(6,7,8)]
add_mesh('AuditDefect', verts, faces)

h = 0.5
cv = [(-h,-h,-h),(h,-h,-h),(h,h,-h),(-h,h,-h),(-h,-h,h),(h,-h,h),(h,h,h),(-h,h,h)]
cf = [(0,3,2,1),(4,5,6,7),(0,1,5,4),(1,2,6,5),(2,3,7,6),(3,0,4,7)]
cf_inv = [tuple(reversed(f)) for f in cf]
add_mesh('AuditInverted', cv, cf_inv, mat)
add_mesh('AuditNegScale', cv, cf, mat, scale=(-1.0, 1.0, 1.0))
add_mesh('AuditEmptySlot', cv, cf, empty_slot=True)
'''


@unittest.skipUnless(
    BLENDER is not None and SCRIPT_PATH.is_file(),
    "Blender executable (BLENDER_PATH / %s) or scripts/ba_blender.py is not available"
    % DEFAULT_BLENDERS,
)
class BlenderPipelineTests(unittest.TestCase):
    maxDiff = None

    @classmethod
    def setUpClass(cls):
        cls._tmpdir = tempfile.TemporaryDirectory(prefix="ba-blender-test-")
        cls.tmp = Path(cls._tmpdir.name).resolve()
        cls.scene_path = cls.tmp / "fixture.blend"
        cls.build_script = cls.tmp / "build_fixture.py"
        cls.helper_module = cls.tmp / "ba_fixture_helper.py"
        cls.helper_module.write_text('HELPER_VALUE = "project-dir-import-ok"\n', encoding="utf-8")
        cls.build_script.write_text(FIXTURE_BUILD_SCRIPT, encoding="utf-8")

        cls.build_proc = run_blender(
            [
                "-b",
                "--factory-startup",
                "-P",
                str(SCRIPT_PATH),
                "--",
                "build",
                "--script",
                str(cls.build_script),
                "--scene",
                str(cls.scene_path),
                "--project-dir",
                str(cls.tmp),
            ],
            cwd=cls.tmp,
        )
        cls.build_result = parse_ba_result(cls.build_proc.stdout)
        if cls.scene_path.is_file():
            stat = cls.scene_path.stat()
            cls.scene_signature = (stat.st_size, stat.st_mtime_ns)
        else:
            cls.scene_signature = None

    @classmethod
    def tearDownClass(cls):
        cls._tmpdir.cleanup()

    # -- helpers --------------------------------------------------------

    def _expect_ok(self, proc, label):
        self.assertEqual(proc.returncode, 0, msg="%s failed.%s" % (label, diagnose(proc)))
        result = parse_ba_result(proc.stdout)
        self.assertIsNotNone(result, msg="%s printed no BA_RESULT line.%s" % (label, diagnose(proc)))
        self.assertTrue(result.get("ok"), msg="%s returned an error: %r" % (label, result))
        return result

    def _expect_error(self, proc, label):
        self.assertEqual(proc.returncode, 1, msg="%s should exit 1.%s" % (label, diagnose(proc)))
        result = parse_ba_result(proc.stdout)
        self.assertIsNotNone(result, msg="%s printed no BA_RESULT line.%s" % (label, diagnose(proc)))
        self.assertFalse(result.get("ok"), msg="%s should report ok=false: %r" % (label, result))
        self.assertIsInstance(result.get("error"), str)
        self.assertTrue(result["error"], msg="error message should not be empty")
        return result

    def _assert_scene_untouched(self):
        self.assertIsNotNone(self.scene_signature, "fixture scene was not built")
        stat = self.scene_path.stat()
        self.assertEqual(
            (stat.st_size, stat.st_mtime_ns),
            self.scene_signature,
            "an action modified the input .blend file",
        )

    # -- tests ----------------------------------------------------------

    def test_01_build_creates_scene_and_stats(self):
        proc = self.build_proc
        result = self._expect_ok(proc, "build")
        self.assertEqual(len(result_lines(proc.stdout)), 1, msg=diagnose(proc))

        self.assertTrue(self.scene_path.is_file(), msg=diagnose(proc))
        self.assertGreater(self.scene_path.stat().st_size, 1000)
        self.assertEqual(norm_path(result["scenePath"]), norm_path(self.scene_path))
        self.assertEqual(norm_path(result["scriptPath"]), norm_path(self.build_script))
        self.assertEqual(norm_path(result["projectDir"]), norm_path(self.tmp))
        self.assertIsInstance(result["durationMs"], (int, float))
        self.assertGreaterEqual(result["durationMs"], 0)

        stats = result["stats"]
        self.assertTrue(stats.get("ok", True))
        self.assertEqual(stats["objectCount"], 4)
        self.assertEqual(stats["meshCount"], 2)
        self.assertEqual(stats["vertexCount"], 56)  # cube 8 + cylinder 48 (raw data)
        self.assertEqual(stats["polygonCount"], 32)  # cube 6 + cylinder 26
        self.assertEqual(stats["materialCount"], 2)
        self.assertEqual(
            stats["triangleCount"],
            sum(item["triangles"] for item in stats["objects"] if item["type"] == "MESH"),
        )
        self.assertGreater(stats["triangleCount"], 100)

        audit = stats["meshAudit"]
        self.assertEqual(audit["checkedMeshObjects"], 2)
        self.assertTrue(audit["topologyOk"])
        self.assertFalse(audit["ok"], "the fixture's missing image should fail the overall audit")
        self.assertEqual(audit["counts"]["missingImageTextures"], 1)
        for key in ("boundaryEdges", "nonManifoldEdges", "degenerateFaces", "looseVertices", "nonFiniteVertices", "negativeScaleObjects", "negativeVolumeObjects", "objectsWithoutMaterial", "emptyMaterialSlots", "openSurfaceObjects"):
            self.assertEqual(audit["counts"][key], 0, msg=key)
        self.assertEqual(audit["warnings"], [])
        self.assertEqual(audit["checkedMeshObjects"], 2)

        names = {item["name"] for item in stats["objects"]}
        self.assertEqual(names, {"FixtureCube", "FixtureCylinder", "FixtureCam", "FixtureLight"})
        # The empty factory scene must not contribute a default cube/camera/light.
        self.assertNotIn("Cube", names)
        self.assertNotIn("Camera", names)
        self.assertNotIn("Light", names)

        bounds = stats["bounds"]
        self.assertIsNotNone(bounds)
        for got, want in zip(bounds["min"], (-1.25, -0.5, 0.0)):
            self.assertAlmostEqual(got, want, places=4)
        for got, want in zip(bounds["max"], (2.1, 0.5, 1.2)):
            self.assertAlmostEqual(got, want, places=4)

        marker_path = Path(str(self.scene_path) + ".marker.json")
        self.assertTrue(marker_path.is_file(), msg="fixture marker file missing")
        marker = json.loads(marker_path.read_text(encoding="utf-8"))
        self.assertEqual(marker["name"], "__main__")
        self.assertEqual(norm_path(marker["file"]), norm_path(self.build_script))
        self.assertEqual(marker["initial_object_count"], 0)
        self.assertEqual(marker["final_object_count"], 4)
        self.assertEqual(norm_path(marker["ba_project_dir"]), norm_path(self.tmp))
        self.assertEqual(norm_path(marker["ba_scene_path"]), norm_path(self.scene_path))
        self.assertEqual(marker["helper"], "project-dir-import-ok")

    def test_01b_mesh_audit_detects_defects_without_touching_geometry(self):
        defect_dir = self.tmp / "audit-defects"
        defect_dir.mkdir()
        script = defect_dir / "defect_build.py"
        script.write_text(AUDIT_DEFECT_BUILD_SCRIPT, encoding="utf-8")
        scene = defect_dir / "defect.blend"
        proc = run_blender(
            [
                "-b", "--factory-startup", "-P", str(SCRIPT_PATH), "--", "build",
                "--script", str(script), "--scene", str(scene), "--project-dir", str(defect_dir),
            ],
            cwd=defect_dir,
        )
        result = self._expect_ok(proc, "defect audit build")
        audit = result["stats"]["meshAudit"]
        self.assertFalse(audit["ok"])
        self.assertFalse(audit["topologyOk"])
        self.assertEqual(audit["checkedMeshObjects"], 4)
        counts = audit["counts"]
        self.assertEqual(counts["nonManifoldEdges"], 1)
        self.assertEqual(counts["degenerateFaces"], 1)
        self.assertEqual(counts["looseVertices"], 1)
        self.assertEqual(counts["negativeScaleObjects"], 1)
        self.assertEqual(counts["negativeVolumeObjects"], 1)
        self.assertEqual(counts["objectsWithoutMaterial"], 1)
        self.assertEqual(counts["emptyMaterialSlots"], 1)
        self.assertEqual(counts["openSurfaceObjects"], 1)
        self.assertGreater(counts["boundaryEdges"], 0)
        joined = "\n".join(audit["warnings"])
        for needle in ("non-manifold edge", "degenerate face", "loose vertex", "negative scale", "signed volume is negative", "no material slots", "empty material slot"):
            self.assertIn(needle, joined)
        self.assertIn("Mesh QA", "\n".join(result["warnings"]))
        by_name = {item["name"]: item for item in audit["objects"]}
        self.assertEqual(by_name["AuditDefect"]["nonManifoldEdges"], 1)
        self.assertEqual(by_name["AuditDefect"]["degenerateFaces"], 1)
        self.assertEqual(by_name["AuditDefect"]["looseVertices"], 1)
        self.assertEqual(by_name["AuditNegScale"]["negativeScale"], True)
        self.assertEqual(by_name["AuditInverted"]["negativeVolume"], True)
        self.assertEqual(by_name["AuditEmptySlot"]["emptyMaterialSlots"], 1)
        # The audit is read-only: inspect the saved scene again and get identical stats.
        inspect_proc = run_blender(["-b", str(scene), "-P", str(SCRIPT_PATH), "--", "inspect"])
        inspected = self._expect_ok(inspect_proc, "defect audit inspect")
        self.assertEqual(inspected["report"]["meshAudit"], audit)

    def test_02_inspect_writes_report(self):
        out = self.tmp / "inspect.json"
        proc = run_blender(
            ["-b", str(self.scene_path), "-P", str(SCRIPT_PATH), "--", "inspect", "--out", str(out)]
        )
        result = self._expect_ok(proc, "inspect --out")
        self.assertEqual(len(result_lines(proc.stdout)), 1, msg=diagnose(proc))
        self.assertEqual(norm_path(result["reportPath"]), norm_path(out))
        self.assertTrue(out.is_file())

        raw = out.read_text(encoding="utf-8")
        report = json.loads(raw)
        self.assertEqual(result["report"], report)
        self.assertTrue(raw.endswith("\n"))
        self.assertEqual(raw, json.dumps(report, indent=2, ensure_ascii=False) + "\n")

        self.assertTrue(report["ok"])
        for key in ("objectCount", "meshCount", "vertexCount", "polygonCount", "triangleCount", "materialCount"):
            self.assertIsInstance(report[key], int, msg=key)
        self.assertEqual(report["objectCount"], 4)
        self.assertEqual(report["meshCount"], 2)
        self.assertEqual(report["vertexCount"], 56)
        self.assertEqual(report["polygonCount"], 32)
        self.assertEqual(report["materialCount"], 2)
        self.assertEqual(report["triangleCount"], self.build_result["stats"]["triangleCount"])
        self.assertEqual(report["bounds"], self.build_result["stats"]["bounds"])
        self.assertEqual(report["meshAudit"], self.build_result["stats"]["meshAudit"])
        self.assertTrue(report["meshAudit"]["topologyOk"])
        self.assertAlmostEqual(report["bounds"]["size"][0], 3.35, places=4)

        objects = {item["name"]: item for item in report["objects"]}
        self.assertEqual(len(objects), 4)
        cube = objects["FixtureCube"]
        self.assertEqual(cube["type"], "MESH")
        self.assertEqual(cube["vertices"], 8)
        self.assertEqual(cube["polygons"], 6)
        self.assertEqual(cube["materials"], ["CubeMat"])
        self.assertFalse(cube["hidden"])
        for got, want in zip(cube["location"], (-0.75, 0.0, 0.5)):
            self.assertAlmostEqual(got, want, places=4)
        for got, want in zip(cube["dimensions"], (1.0, 1.0, 1.0)):
            self.assertAlmostEqual(got, want, places=4)
        # The bevel modifier is reflected in the evaluated triangle count.
        self.assertGreater(cube["triangles"], 12)
        cylinder = objects["FixtureCylinder"]
        self.assertEqual(cylinder["vertices"], 48)
        self.assertEqual(cylinder["polygons"], 26)
        self.assertEqual(cylinder["materials"], ["CylMat"])
        self.assertGreater(cylinder["triangles"], 26)  # array modifier applied

        materials = {item["name"]: item for item in report["materials"]}
        self.assertEqual(set(materials), {"CubeMat", "CylMat"})
        for name, rgb in (("CubeMat", (0.85, 0.18, 0.12)), ("CylMat", (0.15, 0.45, 0.85))):
            material = materials[name]
            self.assertEqual(len(material["viewportColor"]), 4)
            self.assertEqual(len(material["baseColor"]), 4)
            for got, want in zip(material["viewportColor"][:3], rgb):
                self.assertAlmostEqual(got, want, places=3)
            for got, want in zip(material["baseColor"][:3], rgb):
                self.assertAlmostEqual(got, want, places=3)

        cameras = report["cameras"]
        self.assertEqual([item["name"] for item in cameras], ["FixtureCam"])
        self.assertTrue(cameras[0]["isActive"])
        self.assertEqual(cameras[0]["type"], "PERSP")
        lights = report["lights"]
        self.assertEqual([item["name"] for item in lights], ["FixtureLight"])
        self.assertEqual(lights[0]["type"], "POINT")
        self.assertAlmostEqual(lights[0]["energy"], 100.0, places=3)

        collections = report["collections"]
        self.assertTrue(any(item["name"] == "Scene Collection" for item in collections))
        for item in collections:
            self.assertIn("objectCount", item)
            self.assertIn("objects", item)

        expected_missing = self.tmp / "textures" / "does-not-exist.png"
        self.assertEqual([norm_path(p) for p in report["missingImages"]], [norm_path(expected_missing)])
        self.assertTrue(any("does-not-exist" in warning for warning in report["warnings"]))
        self.assertIsInstance(report["warnings"], list)

        self._assert_scene_untouched()

    def test_03_inspect_without_out_returns_report_only(self):
        proc = run_blender(["-b", str(self.scene_path), "-P", str(SCRIPT_PATH), "--", "inspect"])
        result = self._expect_ok(proc, "inspect")
        self.assertEqual(len(result_lines(proc.stdout)), 1, msg=diagnose(proc))
        self.assertIsNone(result["reportPath"])
        report = result["report"]
        self.assertEqual(report["meshCount"], 2)
        self.assertEqual(report["objectCount"], 4)
        self.assertIn("bounds", report)
        self._assert_scene_untouched()

        # A relative --out path resolves against the current working directory
        # (the Node caller sets cwd=projectDir).
        relative_proc = run_blender(
            ["-b", str(self.scene_path), "-P", str(SCRIPT_PATH), "--", "inspect", "--out", "relative-inspect.json"],
            cwd=self.tmp,
        )
        relative_result = self._expect_ok(relative_proc, "inspect with relative --out")
        expected = self.tmp / "relative-inspect.json"
        self.assertEqual(norm_path(relative_result["reportPath"]), norm_path(expected))
        self.assertTrue(expected.is_file())
        self.assertTrue(Path(relative_result["reportPath"]).is_absolute())
        self.assertEqual(json.loads(expected.read_text(encoding="utf-8"))["meshCount"], 2)

    def test_04_render_front_and_iso(self):
        outdir = self.tmp / "renders"
        proc = run_blender(
            [
                "-b",
                str(self.scene_path),
                "-P",
                str(SCRIPT_PATH),
                "--",
                "render",
                "--outdir",
                str(outdir),
                "--views",
                "front,iso",
                "--size",
                "320",
            ]
        )
        result = self._expect_ok(proc, "render front,iso")
        self.assertEqual(len(result_lines(proc.stdout)), 1, msg=diagnose(proc))
        self.assertEqual(norm_path(result["outdir"]), norm_path(outdir))
        report_path = outdir / "report.json"
        self.assertEqual(norm_path(result["reportPath"]), norm_path(report_path))
        self.assertTrue(report_path.is_file())

        views = result["views"]
        self.assertEqual([view["name"] for view in views], ["front", "iso"])
        report = json.loads(report_path.read_text(encoding="utf-8"))
        self.assertTrue(report["ok"])
        self.assertFalse(contains_negative_zero(result), "BA_RESULT must not contain -0.0 for DSH lossless JSON")
        self.assertFalse(contains_negative_zero(report), "render report must not contain -0.0")
        self.assertEqual(report["views"], views)
        self.assertEqual(report["stats"], result["stats"])
        self.assertEqual(report["engine"], "BLENDER_WORKBENCH")
        self.assertEqual(report["engineRequested"], "workbench")
        self.assertIn("durationMs", report)
        self.assertIsInstance(report["warnings"], list)
        self.assertEqual(report["stats"]["meshCount"], 2)
        self.assertEqual(report["stats"]["objectCount"], 4)  # temp camera not counted

        bounds = report["stats"]["bounds"]
        center = [(bounds["min"][i] + bounds["max"][i]) / 2.0 for i in range(3)]
        for view in views:
            self.assertEqual(view["width"], 320)
            self.assertEqual(view["height"], 320)
            expected_path = outdir / (view["name"] + ".png")
            self.assertEqual(norm_path(view["path"]), norm_path(expected_path))
            self.assertTrue(expected_path.is_file())
            self.assertGreater(expected_path.stat().st_size, 1000)

            camera = view["camera"]
            self.assertEqual(len(camera["location"]), 3)
            self.assertEqual(len(camera["rotationEuler"]), 3)
            self.assertGreater(camera["orthoScale"], 0)
            self.assertTrue(all(isinstance(v, (int, float)) for v in camera["location"]))

            image = analyze_png(expected_path)
            self.assertEqual((image["width"], image["height"]), (320, 320))
            self.assertEqual(image["channels"], 3)
            self.assertGreater(image["distinct_colors"], 30)
            self.assertGreater(image["saturated_pixels"], 200)  # material colours applied
            self.assertGreater(image["foreground_pixels"], 1000)
            left, top, right, bottom = image["foreground_bbox"]
            self.assertGreater(left, 0, msg="%s is clipped at the left edge" % view["name"])
            self.assertGreater(top, 0, msg="%s is clipped at the top edge" % view["name"])
            self.assertLess(right, 319, msg="%s is clipped at the right edge" % view["name"])
            self.assertLess(bottom, 319, msg="%s is clipped at the bottom edge" % view["name"])
            self.assertGreaterEqual(min(image["background"]), 200)
            self.assertLessEqual(max(image["background"]) - min(image["background"]), 4)

        front_camera = views[0]["camera"]
        self.assertLess(front_camera["location"][1], bounds["min"][1])
        self.assertAlmostEqual(front_camera["location"][0], center[0], places=2)
        self.assertAlmostEqual(front_camera["location"][2], center[2], places=2)

        iso_camera = views[1]["camera"]
        self.assertGreater(iso_camera["location"][0], bounds["max"][0])
        self.assertLess(iso_camera["location"][1], bounds["min"][1])
        self.assertGreater(iso_camera["location"][2], bounds["max"][2])

        self._assert_scene_untouched()

        # The temporary camera must be cleaned up and the scene left as it was.
        inspect_proc = run_blender(["-b", str(self.scene_path), "-P", str(SCRIPT_PATH), "--", "inspect"])
        inspect_result = self._expect_ok(inspect_proc, "inspect after render")
        inspect_report = inspect_result["report"]
        self.assertEqual(inspect_report["objectCount"], 4)
        self.assertEqual([item["name"] for item in inspect_report["cameras"]], ["FixtureCam"])

    def test_04b_render_eevee_preserves_scene_light_and_adds_temp_world(self):
        outdir = self.tmp / "renders-eevee"
        proc = run_blender(
            [
                "-b",
                str(self.scene_path),
                "-P",
                str(SCRIPT_PATH),
                "--",
                "render",
                "--outdir",
                str(outdir),
                "--views",
                "front,iso",
                "--size",
                "200",
                "--engine",
                "eevee",
            ],
            timeout=420,
        )
        result = self._expect_ok(proc, "render eevee front,iso")
        self.assertEqual(len(result_lines(proc.stdout)), 1, msg=diagnose(proc))
        self.assertEqual(result["engine"], "BLENDER_EEVEE")
        report = json.loads((outdir / "report.json").read_text(encoding="utf-8"))
        self.assertTrue(report["ok"])
        self.assertEqual(report["engine"], "BLENDER_EEVEE")
        self.assertEqual(report["engineRequested"], "eevee")
        self.assertEqual(report["views"], result["views"])
        self.assertEqual([view["name"] for view in report["views"]], ["front", "iso"])

        lighting = report["lighting"]
        self.assertEqual(lighting["sceneLightCount"], 1)
        self.assertFalse(lighting["sceneWorld"])
        self.assertTrue(lighting["temporaryWorld"])
        self.assertEqual(lighting["temporaryLights"], [])

        for view in report["views"]:
            expected_path = outdir / (view["name"] + ".png")
            self.assertEqual(norm_path(view["path"]), norm_path(expected_path))
            self.assertTrue(expected_path.is_file())
            self.assertEqual((view["width"], view["height"]), (200, 200))
            self.assertGreater(expected_path.stat().st_size, 1000)
            image = analyze_png(expected_path)
            self.assertEqual((image["width"], image["height"]), (200, 200))
            self.assertEqual(image["channels"], 3)
            self.assertGreater(image["distinct_colors"], 30)
            self.assertGreater(image["foreground_pixels"], 1000)
            left, top, right, bottom = image["foreground_bbox"]
            self.assertGreater(left, 0, msg="%s is clipped at the left edge" % view["name"])
            self.assertGreater(top, 0, msg="%s is clipped at the top edge" % view["name"])
            self.assertLess(right, 199, msg="%s is clipped at the right edge" % view["name"])
            self.assertLess(bottom, 199, msg="%s is clipped at the bottom edge" % view["name"])
            self.assertGreater(max(image["background"]), 20)
            self.assertGreater(max(image["background"]) - min(image["background"]), 5)

        self._assert_scene_untouched()

    def test_04c_render_eevee_adds_temporary_world_and_lights(self):
        script = self.tmp / "build_eevee_dark.py"
        script.write_text(
            "import bpy\n"
            "bpy.ops.mesh.primitive_uv_sphere_add(segments=32, ring_count=16, radius=0.7, location=(0.0, 0.0, 0.7))\n"
            "obj = bpy.context.object\n"
            "obj.name = 'EeveeSphere'\n"
            "mat = bpy.data.materials.new('EeveeMat')\n"
            "mat.use_nodes = True\n"
            "bsdf = mat.node_tree.nodes.get('Principled BSDF')\n"
            "bsdf.inputs['Base Color'].default_value = (0.75, 0.3, 0.12, 1.0)\n"
            "bsdf.inputs['Roughness'].default_value = 0.45\n"
            "obj.data.materials.append(mat)\n",
            encoding="utf-8",
        )
        dark_scene = self.tmp / "eevee-dark.blend"
        build_proc = run_blender(
            [
                "-b",
                "--factory-startup",
                "-P",
                str(SCRIPT_PATH),
                "--",
                "build",
                "--script",
                str(script),
                "--scene",
                str(dark_scene),
            ],
            cwd=self.tmp,
        )
        self._expect_ok(build_proc, "eevee dark build")
        before = (dark_scene.stat().st_size, dark_scene.stat().st_mtime_ns)
        outdir = self.tmp / "renders-eevee-dark"
        proc = run_blender(
            [
                "-b",
                str(dark_scene),
                "-P",
                str(SCRIPT_PATH),
                "--",
                "render",
                "--outdir",
                str(outdir),
                "--views",
                "iso",
                "--size",
                "200",
                "--engine",
                "eevee",
            ],
            timeout=420,
        )
        result = self._expect_ok(proc, "render eevee without scene lights or world")
        report = json.loads((outdir / "report.json").read_text(encoding="utf-8"))
        self.assertEqual(report["engine"], "BLENDER_EEVEE")
        self.assertEqual(report["engineRequested"], "eevee")
        self.assertEqual(report["stats"]["lights"], [])
        lighting = report["lighting"]
        self.assertFalse(lighting["sceneWorld"])
        self.assertTrue(lighting["temporaryWorld"])
        self.assertEqual(lighting["sceneLightCount"], 0)
        self.assertEqual(lighting["temporaryLights"], ["_BA_QA_KeySun", "_BA_QA_FillSun", "_BA_QA_RimSun"])
        self.assertEqual(len(result["views"]), 1)
        image_path = Path(result["views"][0]["path"])
        self.assertTrue(image_path.is_file())
        self.assertGreater(image_path.stat().st_size, 1000)
        image = analyze_png(image_path)
        self.assertEqual((image["width"], image["height"]), (200, 200))
        self.assertGreater(image["distinct_colors"], 30)
        self.assertGreater(image["foreground_pixels"], 1000)
        self.assertGreater(max(image["background"]), 20)
        after = (dark_scene.stat().st_size, dark_scene.stat().st_mtime_ns)
        self.assertEqual(after, before, "EEVEE render modified the input .blend file")

    def test_04d_lookdev_rig_bypasses_scene_lighting_and_restores_it(self):
        outdir = self.tmp / "renders-lookdev"
        proc = run_blender(
            [
                "-b", str(self.scene_path), "-P", str(SCRIPT_PATH), "--", "render",
                "--outdir", str(outdir), "--views", "iso", "--size", "200",
                "--engine", "workbench", "--lookdev",
            ],
            timeout=420,
        )
        result = self._expect_ok(proc, "render lookdev")
        self.assertEqual(len(result_lines(proc.stdout)), 1, msg=diagnose(proc))
        self.assertEqual(result["engine"], "BLENDER_EEVEE")
        self.assertTrue(result["lookdev"])
        report = json.loads((outdir / "report.json").read_text(encoding="utf-8"))
        self.assertTrue(report["ok"])
        self.assertEqual(report["engine"], "BLENDER_EEVEE")
        self.assertEqual(report["engineRequested"], "eevee")
        self.assertTrue(report["lookdev"])
        lighting = report["lighting"]
        self.assertEqual(lighting["sceneLightCount"], 1)
        self.assertFalse(lighting["sceneWorld"])
        self.assertTrue(lighting["temporaryWorld"])
        self.assertEqual(lighting["temporaryLights"], ["_BA_Lookdev_Key", "_BA_Lookdev_Fill", "_BA_Lookdev_Rim"])
        lookdev = lighting["lookdev"]
        self.assertTrue(lookdev["enabled"])
        self.assertTrue(lookdev["backdrop"])
        self.assertEqual(lookdev["bypassedSceneLightCount"], 1)
        self.assertFalse(lookdev["bypassedSceneWorld"])
        self.assertEqual(len(lookdev["lights"]), 3)
        for light in lookdev["lights"]:
            self.assertGreater(light["energy"], 0)
            self.assertGreater(light["size"], 0)
        self.assertEqual(len(result["views"]), 1)
        image_path = Path(result["views"][0]["path"])
        self.assertTrue(image_path.is_file())
        self.assertGreater(image_path.stat().st_size, 1000)
        image = analyze_png(image_path)
        self.assertEqual((image["width"], image["height"]), (200, 200))
        self.assertEqual(image["channels"], 3)
        self.assertGreater(image["distinct_colors"], 30)
        self.assertFalse(contains_negative_zero(result), "lookdev result must not contain -0.0")
        self._assert_scene_untouched()
        # The source scene keeps its own light/world state after the temporary rig.
        inspect_proc = run_blender(["-b", str(self.scene_path), "-P", str(SCRIPT_PATH), "--", "inspect"])
        inspect_result = self._expect_ok(inspect_proc, "inspect after lookdev render")
        self.assertEqual(inspect_result["report"]["objectCount"], 4)
        self.assertEqual([item["name"] for item in inspect_result["report"]["lights"]], ["FixtureLight"])
        self.assertTrue(all(not item["name"].startswith("_BA_") for item in inspect_result["report"]["objects"]))

    def test_04e_render_refcam_uses_plan_camera(self):
        outdir = self.tmp / "renders-refcam"
        camera = {
            "position_m": [2.4, -3.0, 1.7],
            "look_at_m": [-0.1, 0.0, 0.5],
            "focal_length_mm": 55,
            "sensor_width_mm": 36,
            "confidence": "estimated",
            "source": "unit test camera",
        }
        proc = run_blender(
            [
                "-b", str(self.scene_path), "-P", str(SCRIPT_PATH), "--", "render",
                "--outdir", str(outdir), "--views", "refcam", "--size", "200",
                "--engine", "workbench", "--refcam-json", json.dumps(camera),
            ]
        )
        result = self._expect_ok(proc, "render refcam")
        self.assertEqual(len(result["views"]), 1)
        view = result["views"][0]
        self.assertEqual(view["name"], "refcam")
        view_camera = view["camera"]
        self.assertEqual(view_camera["type"], "PERSP")
        self.assertAlmostEqual(view_camera["lens"], 55.0, places=3)
        self.assertAlmostEqual(view_camera["sensorWidth"], 36.0, places=3)
        for got, want in zip(view_camera["location"], camera["position_m"]):
            self.assertAlmostEqual(got, want, places=4)
        for got, want in zip(view_camera["lookAt"], camera["look_at_m"]):
            self.assertAlmostEqual(got, want, places=4)
        self.assertEqual(view_camera["source"], "unit test camera")
        self.assertEqual(view_camera["confidence"], "estimated")
        self.assertNotIn("orthoScale", view_camera)
        self.assertEqual(result["refcam"]["focal_length_mm"], 55.0)
        report = json.loads((outdir / "report.json").read_text(encoding="utf-8"))
        self.assertEqual(report["refcam"]["source"], "unit test camera")
        image_path = Path(view["path"])
        self.assertTrue(image_path.is_file())
        self.assertGreater(image_path.stat().st_size, 1000)
        image = analyze_png(image_path)
        self.assertEqual((image["width"], image["height"]), (200, 200))
        self.assertGreater(image["distinct_colors"], 20)
        self._assert_scene_untouched()

    def test_04f_refcam_without_camera_json_fails_clearly(self):
        outdir = self.tmp / "renders-refcam-missing"
        proc = run_blender(
            [
                "-b", str(self.scene_path), "-P", str(SCRIPT_PATH), "--", "render",
                "--outdir", str(outdir), "--views", "refcam", "--size", "160",
            ]
        )
        result = self._expect_error(proc, "refcam without camera")
        self.assertIn("refcam", result["error"])
        self.assertIn("plan.camera", result["error"])

    def test_05_render_remaining_views_with_prefix(self):
        outdir = self.tmp / "renders-remaining"
        remaining = ["right", "back", "left", "top", "iso_back"]
        proc = run_blender(
            [
                "-b",
                str(self.scene_path),
                "-P",
                str(SCRIPT_PATH),
                "--",
                "render",
                "--outdir",
                str(outdir),
                "--views",
                ",".join(remaining),
                "--size",
                "160",
                "--engine",
                "workbench",
                "--prefix",
                "qa_",
            ]
        )
        result = self._expect_ok(proc, "render remaining views")
        views = result["views"]
        self.assertEqual([view["name"] for view in views], remaining)
        for view in views:
            expected_path = outdir / ("qa_" + view["name"] + ".png")
            self.assertEqual(norm_path(view["path"]), norm_path(expected_path))
            self.assertTrue(expected_path.is_file())
            image = analyze_png(expected_path)
            self.assertEqual((image["width"], image["height"]), (160, 160))
            self.assertGreater(image["foreground_pixels"], 100)
            left, top, right, bottom = image["foreground_bbox"]
            self.assertGreater(left, 0)
            self.assertGreater(top, 0)
            self.assertLess(right, 159)
            self.assertLess(bottom, 159)

        report = json.loads(Path(result["reportPath"]).read_text(encoding="utf-8"))
        self.assertTrue(report["ok"])
        self.assertEqual([view["name"] for view in report["views"]], remaining)

        stats_bounds = result["stats"]["bounds"]
        top_camera = views[remaining.index("top")]["camera"]
        self.assertGreater(top_camera["location"][2], stats_bounds["max"][2])
        self.assertAlmostEqual(top_camera["rotationEuler"][0], 0.0, places=3)
        self.assertAlmostEqual(top_camera["rotationEuler"][1], 0.0, places=3)

        # Together with test_04, every documented view name was rendered.
        self.assertEqual(set(remaining) | {"front", "iso"}, set(VALID_VIEWS))
        self._assert_scene_untouched()

    def test_06_export_glb(self):
        outdir = self.tmp / "export"
        proc = run_blender(
            [
                "-b",
                str(self.scene_path),
                "-P",
                str(SCRIPT_PATH),
                "--",
                "export",
                "--outdir",
                str(outdir),
                "--basename",
                "fixture-scene",
            ]
        )
        result = self._expect_ok(proc, "export")
        self.assertEqual(len(result_lines(proc.stdout)), 1, msg=diagnose(proc))
        glb_path = outdir / "fixture-scene.glb"
        self.assertEqual(norm_path(result["glbPath"]), norm_path(glb_path))
        self.assertTrue(glb_path.is_file())
        data = glb_path.read_bytes()
        self.assertGreater(len(data), 100)
        self.assertEqual(result["bytes"], len(data))
        self.assertEqual(data[:4], b"glTF")

        report_path = outdir / "export-report.json"
        self.assertEqual(norm_path(result["reportPath"]), norm_path(report_path))
        self.assertTrue(report_path.is_file())
        report = json.loads(report_path.read_text(encoding="utf-8"))
        self.assertEqual(norm_path(report["glbPath"]), norm_path(glb_path))
        self.assertEqual(report["bytes"], len(data))
        self.assertEqual(report["stats"], result["stats"])
        self.assertEqual(report["stats"]["meshCount"], 2)
        self.assertEqual(report["stats"]["objectCount"], 4)

        # GLB container: 12-byte header then a JSON chunk.
        magic, version, total_length = struct.unpack_from("<4sII", data, 0)
        self.assertEqual((magic, version, total_length), (b"glTF", 2, len(data)))
        chunk_length, chunk_type = struct.unpack_from("<I4s", data, 12)
        self.assertEqual(chunk_type, b"JSON")
        document = json.loads(data[20:20 + chunk_length].decode("utf-8"))

        self.assertEqual(document["asset"]["version"], "2.0")
        self.assertEqual(len(document["meshes"]), 2)
        node_names = {node.get("name") for node in document.get("nodes", [])}
        self.assertIn("FixtureCube", node_names)
        self.assertIn("FixtureCylinder", node_names)
        self.assertNotIn("cameras", document)
        self.assertNotIn("KHR_lights_punctual", document.get("extensionsUsed", []))
        material_names = {material.get("name") for material in document.get("materials", [])}
        self.assertEqual(material_names, {"CubeMat", "CylMat"})

        # export_apply=True: modifier output is baked, so the exported vertex
        # count is far bigger than the raw vertexCount in stats.
        accessors = document["accessors"]
        exported_positions = 0
        for mesh in document["meshes"]:
            for primitive in mesh["primitives"]:
                exported_positions += accessors[primitive["attributes"]["POSITION"]]["count"]
        self.assertGreater(exported_positions, result["stats"]["vertexCount"] * 2)

        self._assert_scene_untouched()

    def test_07_unknown_view_fails_with_valid_view_list(self):
        outdir = self.tmp / "bad-render"
        proc = run_blender(
            [
                "-b",
                str(self.scene_path),
                "-P",
                str(SCRIPT_PATH),
                "--",
                "render",
                "--outdir",
                str(outdir),
                "--views",
                "front,bogus",
                "--size",
                "64",
            ]
        )
        result = self._expect_error(proc, "render unknown view")
        self.assertEqual(len(result_lines(proc.stdout)), 1, msg=diagnose(proc))
        error = result["error"]
        self.assertIn("bogus", error)
        for view in VALID_VIEWS:
            self.assertIn(view, error, msg="error should list the valid view %r: %r" % (view, error))
        self.assertFalse(outdir.exists(), "no output should be written for an invalid view list")
        self._assert_scene_untouched()

    def test_07b_unknown_engine_fails_with_supported_list(self):
        outdir = self.tmp / "bad-engine"
        proc = run_blender(
            [
                "-b",
                str(self.scene_path),
                "-P",
                str(SCRIPT_PATH),
                "--",
                "render",
                "--outdir",
                str(outdir),
                "--views",
                "front",
                "--size",
                "64",
                "--engine",
                "cycles",
            ]
        )
        result = self._expect_error(proc, "render unknown engine")
        self.assertEqual(len(result_lines(proc.stdout)), 1, msg=diagnose(proc))
        error = result["error"]
        self.assertIn("cycles", error)
        self.assertIn("workbench", error)
        self.assertIn("eevee", error)
        self.assertFalse(outdir.exists(), "no output should be written for an invalid engine")
        self._assert_scene_untouched()

    def test_08_build_failure_reports_error_and_leaves_no_scene(self):
        fail_script = self.tmp / "build_fail.py"
        fail_script.write_text(
            'import bpy\nbpy.ops.mesh.primitive_cube_add()\nraise RuntimeError("fixture build exploded")\n',
            encoding="utf-8",
        )
        fail_scene = self.tmp / "failed.blend"
        proc = run_blender(
            [
                "-b",
                "--factory-startup",
                "-P",
                str(SCRIPT_PATH),
                "--",
                "build",
                "--script",
                str(fail_script),
                "--scene",
                str(fail_scene),
            ],
            cwd=self.tmp,
        )
        result = self._expect_error(proc, "failing build")
        self.assertEqual(len(result_lines(proc.stdout)), 1, msg=diagnose(proc))
        self.assertIn("fixture build exploded", result["error"])
        self.assertIn("RuntimeError", result["error"])
        self.assertIn("Traceback", proc.stderr)
        self.assertIn("RuntimeError: fixture build exploded", proc.stderr)
        self.assertFalse(fail_scene.exists(), "a failed build must not leave a scene file behind")

    def test_09_empty_scene_inspect_warns_and_bounds_null(self):
        empty_script = self.tmp / "build_empty.py"
        empty_script.write_text("import bpy\n", encoding="utf-8")
        empty_scene = self.tmp / "empty.blend"
        build_proc = run_blender(
            [
                "-b",
                "--factory-startup",
                "-P",
                str(SCRIPT_PATH),
                "--",
                "build",
                "--script",
                str(empty_script),
                "--scene",
                str(empty_scene),
            ],
            cwd=self.tmp,
        )
        build_result = self._expect_ok(build_proc, "empty build")
        self.assertEqual(build_result["stats"]["objectCount"], 0)
        self.assertIsNone(build_result["stats"]["bounds"])
        self.assertTrue(build_result["stats"]["warnings"])
        self.assertTrue(empty_scene.is_file())

        out = self.tmp / "empty-inspect.json"
        proc = run_blender(
            ["-b", str(empty_scene), "-P", str(SCRIPT_PATH), "--", "inspect", "--out", str(out)]
        )
        result = self._expect_ok(proc, "empty inspect")
        report = json.loads(out.read_text(encoding="utf-8"))
        self.assertTrue(report["ok"])
        self.assertEqual(report["objectCount"], 0)
        self.assertEqual(report["meshCount"], 0)
        self.assertEqual(report["triangleCount"], 0)
        self.assertIsNone(report["bounds"])
        self.assertTrue(report["warnings"])
        self.assertTrue(any("mesh" in warning.lower() for warning in report["warnings"]))
        self.assertEqual(report["missingImages"], [])

    def test_09b_hidden_meshes_are_excluded_from_bounds(self):
        script = self.tmp / "build_hidden.py"
        script.write_text(
            "import bpy\n"
            "bpy.ops.mesh.primitive_cube_add(size=2.0, location=(0.0, 0.0, 1.0))\n"
            "bpy.context.object.name = 'VisibleCube'\n"
            "bpy.ops.mesh.primitive_cube_add(size=10.0, location=(50.0, 0.0, 5.0))\n"
            "far = bpy.context.object\n"
            "far.name = 'HiddenCube'\n"
            "far.hide_render = True\n",
            encoding="utf-8",
        )
        hidden_scene = self.tmp / "hidden.blend"
        build_proc = run_blender(
            [
                "-b",
                "--factory-startup",
                "-P",
                str(SCRIPT_PATH),
                "--",
                "build",
                "--script",
                str(script),
                "--scene",
                str(hidden_scene),
            ],
            cwd=self.tmp,
        )
        result = self._expect_ok(build_proc, "hidden-object build")
        stats = result["stats"]
        self.assertEqual(stats["objectCount"], 2)
        self.assertEqual(stats["meshCount"], 2)
        bounds = stats["bounds"]
        self.assertIsNotNone(bounds)
        for got, want in zip(bounds["min"], (-1.0, -1.0, 0.0)):
            self.assertAlmostEqual(got, want, places=4)
        for got, want in zip(bounds["max"], (1.0, 1.0, 2.0)):
            self.assertAlmostEqual(got, want, places=4)
        objects = {item["name"]: item for item in stats["objects"]}
        self.assertTrue(objects["HiddenCube"]["hidden"])
        self.assertFalse(objects["VisibleCube"]["hidden"])

    def test_01c_quality_audit_is_advisory_and_clean_for_fixture(self):
        proc = run_blender(["-b", str(self.scene_path), "-P", str(SCRIPT_PATH), "--", "inspect"])
        result = self._expect_ok(proc, "inspect for quality audit")
        audit = result["report"]["qualityAudit"]
        self.assertTrue(audit["ok"])
        self.assertEqual(audit["warnings"], [])
        self.assertEqual({check["id"] for check in audit["checks"]}, QUALITY_AUDIT_CHECK_IDS)
        self.assertTrue(all(check["ok"] for check in audit["checks"]))
        self.assertTrue(all(isinstance(check["detail"], str) and check["detail"] for check in audit["checks"]))
        self.assertEqual(audit["thresholds"]["triangleCountHigh"], 2000000)
        self.assertEqual(audit["thresholds"]["boundsMinExtentM"], 0.001)
        self.assertEqual(audit["thresholds"]["boundsMaxExtentM"], 1000.0)
        self.assertIn("warnings, never a score", audit["note"])
        self.assertEqual(self.build_result["stats"]["qualityAudit"], audit)
        self.assertFalse(any("Quality audit:" in warning for warning in result["report"]["warnings"]))

    def test_01d_quality_audit_flags_empty_no_material_flat_and_unlinked_objects(self):
        empty_script = self.tmp / "quality_empty.py"
        empty_script.write_text("import bpy\n", encoding="utf-8")
        empty_scene = self.tmp / "quality_empty.blend"
        empty_proc = run_blender([
            "-b", "--factory-startup", "-P", str(SCRIPT_PATH), "--", "build",
            "--script", str(empty_script), "--scene", str(empty_scene),
        ], cwd=self.tmp)
        empty_result = self._expect_ok(empty_proc, "empty quality build")
        empty_audit = empty_result["stats"]["qualityAudit"]
        self.assertFalse(empty_audit["ok"])
        failed = {check["id"] for check in empty_audit["checks"] if not check["ok"]}
        self.assertEqual(failed, {"empty-scene", "no-mesh"})
        self.assertTrue(any("Quality audit:" in warning and "empty" in warning for warning in empty_result["warnings"]))

        defect_script = self.tmp / "quality_defects.py"
        defect_script.write_text(
            "import bpy\n"
            "mesh = bpy.data.meshes.new('FlatQuad')\n"
            "mesh.from_pydata([(0,0,0),(1,0,0),(1,1,0),(0,1,0)], [], [(0,1,2,3)])\n"
            "mesh.update()\n"
            "obj = bpy.data.objects.new('FlatQuad', mesh)\n"
            "bpy.context.scene.collection.objects.link(obj)\n"
            "loose = bpy.data.meshes.new('UnlinkedTri')\n"
            "loose.from_pydata([(0,0,0),(1,0,0),(0,1,0)], [], [(0,1,2)])\n"
            "loose.update()\n"
            "bpy.data.objects.new('UnlinkedTri', loose)\n",
            encoding="utf-8",
        )
        defect_scene = self.tmp / "quality_defects.blend"
        defect_proc = run_blender([
            "-b", "--factory-startup", "-P", str(SCRIPT_PATH), "--", "build",
            "--script", str(defect_script), "--scene", str(defect_scene),
        ], cwd=self.tmp)
        defect_result = self._expect_ok(defect_proc, "quality defect build")
        stats = defect_result["stats"]
        self.assertEqual(stats["objectCount"], 1)
        self.assertEqual(stats["meshCount"], 1)
        self.assertEqual(stats["materialCount"], 0)
        audit = stats["qualityAudit"]
        self.assertFalse(audit["ok"])
        checks = {check["id"]: check for check in audit["checks"]}
        self.assertEqual(set(checks), QUALITY_AUDIT_CHECK_IDS)
        self.assertTrue(checks["empty-scene"]["ok"])
        self.assertTrue(checks["no-mesh"]["ok"])
        self.assertFalse(checks["no-materials"]["ok"])
        self.assertFalse(checks["bounds-zero-size"]["ok"])
        self.assertFalse(checks["unlinked-objects"]["ok"])
        self.assertTrue(checks["triangles-high"]["ok"])
        self.assertTrue(checks["triangles-zero"]["ok"])
        joined = " ".join(audit["warnings"])
        self.assertIn("no materials are defined", joined)
        self.assertIn("zero or near-zero extent", joined)
        self.assertIn("UnlinkedTri", joined)
        self.assertIn("not linked to the active scene", joined)
        self.assertTrue(all(warning.startswith("Quality audit: ") for warning in audit["warnings"]))
        self.assertTrue(any("Quality audit:" in warning for warning in defect_result["warnings"]))
        names = {item["name"] for item in stats["objects"]}
        self.assertEqual(names, {"FlatQuad"})
        self.assertFalse(any(name.startswith("UnlinkedTri") for name in names))

        # Orphan objects are not written to scene.blend, so a reloaded inspect sees
        # unlinked-objects pass again; the other findings persist and stay read-only.
        inspect_proc = run_blender(["-b", str(defect_scene), "-P", str(SCRIPT_PATH), "--", "inspect"])
        inspected = self._expect_ok(inspect_proc, "quality defect inspect")
        inspected_checks = {check["id"]: check for check in inspected["report"]["qualityAudit"]["checks"]}
        self.assertTrue(inspected_checks["unlinked-objects"]["ok"])
        self.assertFalse(inspected_checks["no-materials"]["ok"])
        self.assertFalse(inspected_checks["bounds-zero-size"]["ok"])

    def test_01e_quality_audit_thresholds_are_configurable_constants_in_the_probe(self):
        probe = self.tmp / "quality_threshold_probe.py"
        probe.write_text(
            "import importlib.util\n"
            "import json\n"
            "import bpy\n"
            f"spec = importlib.util.spec_from_file_location('ba_quality_probe', {str(SCRIPT_PATH)!r})\n"
            "mod = importlib.util.module_from_spec(spec)\n"
            "spec.loader.exec_module(mod)\n"
            "scene = bpy.context.scene\n"
            "fake = [object()]\n"
            "counts = {'counts': {'objectsWithoutMaterial': 0}}\n"
            "unit = {'min': [0.0, 0.0, 0.0], 'max': [1.0, 1.0, 1.0], 'size': [1.0, 1.0, 1.0]}\n"
            "def sample(triangles, bounds):\n"
            "    report = mod._collect_quality_audit(scene, fake, fake, bounds, triangles, 1, counts)\n"
            "    return {check['id']: check for check in report['checks']}, report['warnings']\n"
            "out = {\n"
            "    'high': sample(2000001, unit),\n"
            "    'limit': sample(2000000, unit),\n"
            "    'small': sample(100, {'min': [0,0,0], 'max': [0.0001,0.0001,0.0001], 'size': [0.0001,0.0001,0.0001]}),\n"
            "    'large': sample(100, {'min': [0,0,0], 'max': [2000.0,1.0,1.0], 'size': [2000.0,1.0,1.0]}),\n"
            "}\n"
            "print('BA_QA_PROBE ' + json.dumps(out))\n",
            encoding="utf-8",
        )
        proc = run_blender(["-b", "--factory-startup", "-P", str(probe)], cwd=self.tmp)
        self.assertEqual(proc.returncode, 0, msg=diagnose(proc))
        lines = [line[len("BA_QA_PROBE "):] for line in proc.stdout.splitlines() if line.startswith("BA_QA_PROBE ")]
        self.assertEqual(len(lines), 1, msg=diagnose(proc))
        probe_result = json.loads(lines[0])
        high_checks, high_warnings = probe_result["high"]
        self.assertFalse(high_checks["triangles-high"]["ok"])
        self.assertTrue(any("exceeds 2000000" in warning for warning in high_warnings))
        limit_checks, _limit_warnings = probe_result["limit"]
        self.assertTrue(limit_checks["triangles-high"]["ok"])
        small_checks, small_warnings = probe_result["small"]
        self.assertFalse(small_checks["bounds-scale"]["ok"])
        self.assertTrue(any("unusually small" in warning for warning in small_warnings))
        large_checks, large_warnings = probe_result["large"]
        self.assertFalse(large_checks["bounds-scale"]["ok"])
        self.assertTrue(any("unusually large" in warning for warning in large_warnings))

    def test_04g_qa_style_clay_render_uses_style_prefixed_views(self):
        outdir = self.tmp / "renders-clay"
        proc = run_blender([
            "-b", str(self.scene_path), "-P", str(SCRIPT_PATH), "--", "render",
            "--outdir", str(outdir), "--views", "front,iso", "--size", "200", "--qa-style", "clay",
        ])
        result = self._expect_ok(proc, "clay QA render")
        self.assertEqual(len(result_lines(proc.stdout)), 1, msg=diagnose(proc))
        self.assertEqual(result["qaStyle"], "clay")
        self.assertEqual(result["engine"], "BLENDER_WORKBENCH")
        self.assertEqual(result["qa"]["style"], "clay")
        self.assertEqual(result["qa"]["viewNames"], ["clay-front", "clay-iso"])
        views = result["views"]
        self.assertEqual([view["name"] for view in views], ["clay-front", "clay-iso"])
        report = json.loads((outdir / "report.json").read_text(encoding="utf-8"))
        self.assertEqual(report["qaStyle"], "clay")
        self.assertEqual(report["qa"]["style"], "clay")
        self.assertEqual(report["qa"]["viewNames"], ["clay-front", "clay-iso"])
        self.assertEqual(report["qa"]["singleColor"], [0.62, 0.62, 0.62])
        self.assertEqual(report["engineRequested"], "workbench")
        self.assertFalse(report["lookdev"])
        self.assertIsNone(report["lookdevHdri"])
        self.assertEqual(report["views"], views)
        for index, view in enumerate(views):
            base = "front" if index == 0 else "iso"
            self.assertEqual(view["baseView"], base)
            self.assertEqual(view["style"], "clay")
            expected_path = outdir / ("clay-" + base + ".png")
            self.assertEqual(norm_path(view["path"]), norm_path(expected_path))
            self.assertTrue(expected_path.is_file())
            self.assertFalse((outdir / (base + ".png")).exists(), "the QA pass must not write default view names")
            image = analyze_png(expected_path)
            self.assertEqual((image["width"], image["height"]), (200, 200))
            self.assertGreater(image["distinct_colors"], 10)
            self.assertGreater(image["foreground_pixels"], 1000)
            self.assertLess(image["saturated_pixels"], 30, "clay shading should be neutral, not material-coloured")
            left, top, right, bottom = image["foreground_bbox"]
            self.assertGreater(left, 0)
            self.assertGreater(top, 0)
            self.assertLess(right, 199)
            self.assertLess(bottom, 199)
        self._assert_scene_untouched()

    def test_04h_qa_style_wire_render_shows_topology_and_restores_scene(self):
        outdir = self.tmp / "renders-wire"
        proc = run_blender([
            "-b", str(self.scene_path), "-P", str(SCRIPT_PATH), "--", "render",
            "--outdir", str(outdir), "--views", "iso,front", "--size", "240", "--qa-style", "wire",
        ])
        result = self._expect_ok(proc, "wire QA render")
        self.assertEqual(result["qaStyle"], "wire")
        self.assertEqual(result["engine"], "BLENDER_WORKBENCH")
        views = result["views"]
        self.assertEqual([view["name"] for view in views], ["wire-iso", "wire-front"])
        report = json.loads((outdir / "report.json").read_text(encoding="utf-8"))
        self.assertEqual(report["qaStyle"], "wire")
        self.assertEqual(report["qa"]["style"], "wire")
        self.assertEqual(report["qa"]["wireObjects"], 2)
        self.assertGreater(report["qa"]["wireThickness"], 0)
        self.assertEqual(report["views"], views)
        for view in views:
            expected_path = outdir / (view["name"] + ".png")
            self.assertEqual(norm_path(view["path"]), norm_path(expected_path))
            self.assertEqual(view["style"], "wire")
            self.assertTrue(expected_path.is_file())
            self.assertFalse((outdir / (view["baseView"] + ".png")).exists())
            image = analyze_png(expected_path)
            self.assertEqual((image["width"], image["height"]), (240, 240))
            self.assertGreater(image["foreground_pixels"], 500)
            self.assertGreater(count_dark_pixels(expected_path), 100, "wire lines should be visibly dark")
            self.assertLess(image["saturated_pixels"], 30, "wire QA should be neutral, not material-coloured")
            self.assertGreater(min(image["background"]), 200)
        self._assert_scene_untouched()
        inspect_proc = run_blender(["-b", str(self.scene_path), "-P", str(SCRIPT_PATH), "--", "inspect"])
        inspected = self._expect_ok(inspect_proc, "inspect after wire QA render")
        self.assertEqual(inspected["report"]["objectCount"], 4)
        self.assertEqual(inspected["report"]["meshCount"], 2)
        self.assertEqual(inspected["report"]["vertexCount"], 56)
        self.assertEqual([item["name"] for item in inspected["report"]["cameras"]], ["FixtureCam"])
        self.assertFalse(any(item["name"].startswith("_BA_QA_Wire") for item in inspected["report"]["objects"]))

    def test_04i_qa_style_does_not_overwrite_normal_view_files(self):
        outdir = self.tmp / "renders-qa-mix"
        normal_proc = run_blender([
            "-b", str(self.scene_path), "-P", str(SCRIPT_PATH), "--", "render",
            "--outdir", str(outdir), "--views", "iso", "--size", "160",
        ])
        self._expect_ok(normal_proc, "normal render before QA pass")
        normal_path = outdir / "iso.png"
        before = normal_path.read_bytes()
        proc = run_blender([
            "-b", str(self.scene_path), "-P", str(SCRIPT_PATH), "--", "render",
            "--outdir", str(outdir), "--views", "iso", "--size", "160", "--qa-style", "clay",
        ])
        result = self._expect_ok(proc, "clay QA render beside normal view")
        self.assertEqual(result["qaStyle"], "clay")
        self.assertEqual(result["views"][0]["name"], "clay-iso")
        self.assertEqual(normal_path.read_bytes(), before, "the QA pass must not overwrite iso.png")
        self.assertTrue((outdir / "clay-iso.png").is_file())
        report = json.loads((outdir / "report.json").read_text(encoding="utf-8"))
        self.assertEqual([view["name"] for view in report["views"]], ["clay-iso"])

    def test_04j_qa_style_rejects_lookdev_and_overrides_the_engine_to_workbench(self):
        outdir = self.tmp / "renders-qa-conflict"
        conflict = run_blender([
            "-b", str(self.scene_path), "-P", str(SCRIPT_PATH), "--", "render",
            "--outdir", str(outdir), "--views", "iso", "--size", "96", "--qa-style", "clay", "--lookdev",
        ])
        result = self._expect_error(conflict, "qaStyle with lookdev")
        self.assertIn("cannot be combined", result["error"])
        self.assertIn("--lookdev", result["error"])
        self.assertFalse(outdir.exists(), "no output directory should be created for a rejected combination")

        outdir2 = self.tmp / "renders-qa-engine"
        proc = run_blender([
            "-b", str(self.scene_path), "-P", str(SCRIPT_PATH), "--", "render",
            "--outdir", str(outdir2), "--views", "iso", "--size", "96", "--engine", "eevee", "--qa-style", "clay",
        ])
        result = self._expect_ok(proc, "qaStyle overrides engine")
        self.assertEqual(result["engine"], "BLENDER_WORKBENCH")
        self.assertEqual(result["qaStyle"], "clay")
        report = json.loads((outdir2 / "report.json").read_text(encoding="utf-8"))
        self.assertEqual(report["engineRequested"], "workbench")

        bad = run_blender([
            "-b", str(self.scene_path), "-P", str(SCRIPT_PATH), "--", "render",
            "--outdir", str(self.tmp / "renders-qa-bad"), "--views", "iso", "--size", "96", "--qa-style", "hologram",
        ])
        error = self._expect_error(bad, "unknown qa style")
        self.assertIn("hologram", error["error"])
        self.assertIn("clay", error["error"])
        self.assertIn("wire", error["error"])

    def test_04k_lookdev_hdri_uses_local_environment_and_reports_it(self):
        hdri = self.tmp / "hdri-studio.png"
        write_test_png(hdri, 64, 32, lambda x, y: (235, 225, 200) if y < 16 else (35, 30, 25))
        outdir = self.tmp / "renders-lookdev-hdri"
        proc = run_blender([
            "-b", str(self.scene_path), "-P", str(SCRIPT_PATH), "--", "render",
            "--outdir", str(outdir), "--views", "iso", "--size", "160",
            "--lookdev", "--lookdev-hdri", str(hdri),
        ], timeout=420)
        result = self._expect_ok(proc, "lookdev with local HDRI")
        self.assertEqual(norm_path(result["lookdevHdri"]), norm_path(hdri))
        self.assertTrue(result["lookdev"])
        report = json.loads((outdir / "report.json").read_text(encoding="utf-8"))
        self.assertTrue(report["lookdev"])
        self.assertEqual(norm_path(report["lookdevHdri"]), norm_path(hdri))
        self.assertEqual(report["engine"], "BLENDER_EEVEE")
        hdri_report = report["lighting"]["lookdev"]["hdri"]
        self.assertTrue(hdri_report["used"])
        self.assertEqual(hdri_report["source"], "local-file")
        self.assertEqual(hdri_report["strength"], 1.0)
        self.assertEqual(hdri_report["width"], 64)
        self.assertEqual(hdri_report["height"], 32)
        self.assertEqual(norm_path(hdri_report["path"]), norm_path(hdri))
        self.assertEqual(len(report["lighting"]["lookdev"]["lights"]), 3)
        self.assertTrue(report["lighting"]["lookdev"]["backdrop"])
        hdri_image = Path(result["views"][0]["path"])
        self.assertTrue(hdri_image.is_file())
        self.assertGreater(hdri_image.stat().st_size, 1000)
        self._assert_scene_untouched()

        # The HDRI changes the rendered pixels compared with the neutral lookdev world.
        neutral_dir = self.tmp / "renders-lookdev-hdri-neutral"
        neutral_proc = run_blender([
            "-b", str(self.scene_path), "-P", str(SCRIPT_PATH), "--", "render",
            "--outdir", str(neutral_dir), "--views", "iso", "--size", "160", "--lookdev",
        ], timeout=420)
        neutral_result = self._expect_ok(neutral_proc, "neutral lookdev for HDRI comparison")
        self.assertIsNone(neutral_result["lookdevHdri"])
        neutral_report = json.loads((neutral_dir / "report.json").read_text(encoding="utf-8"))
        self.assertIsNone(neutral_report["lookdevHdri"])
        self.assertIsNone(neutral_report["lighting"]["lookdev"]["hdri"])
        self.assertNotEqual(hdri_image.read_bytes(), (neutral_dir / "iso.png").read_bytes())

    def test_04l_lookdev_hdri_temp_state_is_removed_in_process(self):
        hdri = self.tmp / "hdri-cleanup.png"
        write_test_png(hdri, 32, 16, lambda x, y: (220, 220, 220) if y < 8 else (20, 20, 20))
        outdir = self.tmp / "renders-lookdev-hdri-cleanup"
        wrapper = self.tmp / "hdri_cleanup_probe.py"
        wrapper.write_text(
            "import importlib.util\n"
            "import json\n"
            "import sys\n"
            "import bpy\n"
            f"spec = importlib.util.spec_from_file_location('ba_blender_live', {str(SCRIPT_PATH)!r})\n"
            "mod = importlib.util.module_from_spec(spec)\n"
            "spec.loader.exec_module(mod)\n"
            "def snap():\n"
            "    return {\n"
            "        'images': sorted(i.name for i in bpy.data.images),\n"
            "        'worlds': sorted(w.name for w in bpy.data.worlds),\n"
            "        'objects': sorted(o.name for o in bpy.data.objects),\n"
            "        'cameras': sorted(c.name for c in bpy.data.cameras),\n"
            "    }\n"
            "before = snap()\n"
            f"sys.argv = ['blender', '--', 'render', '--outdir', {str(outdir)!r}, '--views', 'iso', '--size', '64', '--lookdev', '--lookdev-hdri', {str(hdri)!r}]\n"
            "code = 0\n"
            "try:\n"
            "    code = mod.entry()\n"
            "except SystemExit as exc:\n"
            "    code = exc.code\n"
            "after = snap()\n"
            "print('BA_QA_CLEANUP ' + json.dumps({'code': code, 'before': before, 'after': after}))\n",
            encoding="utf-8",
        )
        proc = run_blender(["-b", str(self.scene_path), "-P", str(wrapper)], timeout=420)
        self.assertEqual(proc.returncode, 0, msg=diagnose(proc))
        lines = [line[len("BA_QA_CLEANUP "):] for line in proc.stdout.splitlines() if line.startswith("BA_QA_CLEANUP ")]
        self.assertEqual(len(lines), 1, msg=diagnose(proc))
        cleanup = json.loads(lines[0])
        self.assertEqual(cleanup["code"], 0)
        before = cleanup["before"]
        after = cleanup["after"]
        self.assertEqual(after["worlds"], before["worlds"])
        self.assertEqual(after["objects"], before["objects"])
        self.assertEqual(after["cameras"], before["cameras"])
        extra_images = sorted(set(after["images"]) - set(before["images"]))
        self.assertEqual(extra_images, ["Render Result"], "the temporary HDRI image must be removed after the render")
        self.assertNotIn("hdri-cleanup.png", after["images"])
        self.assertTrue((outdir / "report.json").is_file())

    def test_04m_lookdev_hdri_validation_and_qa_conflict_are_clear(self):
        hdri = self.tmp / "valid-hdri.png"
        write_test_png(hdri, 8, 4, lambda x, y: (200, 200, 200))
        missing = self.tmp / "missing-hdri.hdr"
        outdir = self.tmp / "renders-hdri-bad"
        missing_proc = run_blender([
            "-b", str(self.scene_path), "-P", str(SCRIPT_PATH), "--", "render",
            "--outdir", str(outdir), "--views", "iso", "--size", "64", "--lookdev-hdri", str(missing),
        ])
        missing_result = self._expect_error(missing_proc, "missing HDRI")
        self.assertIn("--lookdev-hdri file not found", missing_result["error"])
        self.assertFalse(outdir.exists())

        bad_ext = self.tmp / "hdri.txt"
        bad_ext.write_text("not an image", encoding="utf-8")
        ext_proc = run_blender([
            "-b", str(self.scene_path), "-P", str(SCRIPT_PATH), "--", "render",
            "--outdir", str(outdir), "--views", "iso", "--size", "64", "--lookdev-hdri", str(bad_ext),
        ])
        ext_result = self._expect_error(ext_proc, "HDRI with wrong extension")
        self.assertIn("--lookdev-hdri must be a local equirectangular image", ext_result["error"])
        self.assertFalse(outdir.exists())

        conflict_proc = run_blender([
            "-b", str(self.scene_path), "-P", str(SCRIPT_PATH), "--", "render",
            "--outdir", str(outdir), "--views", "iso", "--size", "64",
            "--qa-style", "wire", "--lookdev", "--lookdev-hdri", str(hdri),
        ])
        conflict = self._expect_error(conflict_proc, "qaStyle with lookdevHdri")
        self.assertIn("cannot be combined", conflict["error"])
        self.assertFalse(outdir.exists())

    def test_04n_lookdev_hdri_corrupt_file_falls_back_with_warning(self):
        corrupt = self.tmp / "corrupt-hdri.png"
        corrupt.write_text("this is not a PNG at all", encoding="ascii")
        outdir = self.tmp / "renders-lookdev-hdri-corrupt"
        proc = run_blender([
            "-b", str(self.scene_path), "-P", str(SCRIPT_PATH), "--", "render",
            "--outdir", str(outdir), "--views", "iso", "--size", "64",
            "--lookdev", "--lookdev-hdri", str(corrupt),
        ], timeout=420)
        result = self._expect_ok(proc, "corrupt HDRI soft fallback")
        self.assertEqual(norm_path(result["lookdevHdri"]), norm_path(corrupt))
        report = json.loads((outdir / "report.json").read_text(encoding="utf-8"))
        hdri = report["lighting"]["lookdev"]["hdri"]
        self.assertFalse(hdri["used"])
        self.assertIn("error", hdri)
        self.assertNotIn("width", hdri)
        self.assertTrue(any("Could not decode lookdev HDRI" in warning and "falling back" in warning for warning in report["warnings"]))
        self.assertTrue(report["lookdev"])
        self.assertTrue(Path(result["views"][0]["path"]).is_file())
        self._assert_scene_untouched()

    def test_10_missing_arguments_are_reported_as_ba_result(self):
        proc = run_blender(
            ["-b", "--factory-startup", "-P", str(SCRIPT_PATH), "--", "build"],
            cwd=self.tmp,
        )
        result = self._expect_error(proc, "build with missing arguments")
        self.assertIn("--script", result["error"])
        self.assertEqual(len(result_lines(proc.stdout)), 1, msg=diagnose(proc))


if __name__ == "__main__":
    unittest.main(verbosity=2)
