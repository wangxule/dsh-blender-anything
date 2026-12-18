#!/usr/bin/env python3
"""NOOK 01 dome desk lamp - procedural truth scene builder for Blender 5.x.

Everything in this scene is generated from code.  No external meshes,
textures, HDRIs or photographs are used.

Run from the repository root or anywhere:

    blender -b --factory-startup --python examples/desk-lamp/truth/build_desk_lamp.py

Outputs (next to this script):
    nook01_truth.blend   complete truth scene: geometry, materials, studio, lights, cameras
    views.json           the still views + orbit video settings consumed by the render scripts
    measurements.json    body bounding box, object list, triangle counts
"""
import bpy
import bmesh
import json
import math
import os

HERE = os.path.dirname(os.path.abspath(__file__))
PROJECT_DIR = os.path.dirname(HERE)

BLEND_PATH = os.path.join(HERE, "nook01_truth.blend")
VIEWS_PATH = os.path.join(HERE, "views.json")
MEAS_PATH = os.path.join(HERE, "measurements.json")

MM = 0.001
DEG = math.pi / 180.0

# --------------------------------------------------------------------------
# Colours (sRGB hex -> linear)
# --------------------------------------------------------------------------

def srgb_to_linear(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def hexcol(h):
    h = h.lstrip("#")
    return tuple(srgb_to_linear(int(h[i:i + 2], 16) / 255.0) for i in (0, 2, 4)) + (1.0,)


# --------------------------------------------------------------------------
# Scene / collection helpers
# --------------------------------------------------------------------------

def get_collection(name):
    coll = bpy.data.collections.get(name)
    if coll is None:
        coll = bpy.data.collections.new(name)
        bpy.context.scene.collection.children.link(coll)
    return coll


def link_to(ob, coll):
    for c in list(ob.users_collection):
        c.objects.unlink(ob)
    coll.objects.link(ob)


def linspace(a, b, n):
    return [a + (b - a) * i / (n - 1) for i in range(n)]


def arc(cx, cz, radius, a0, a1, n=8):
    """2D arc points (r,z), angles in degrees, endpoints included."""
    return [(cx + radius * math.cos((a0 + (a1 - a0) * i / n) * DEG),
             cz + radius * math.sin((a0 + (a1 - a0) * i / n) * DEG)) for i in range(n + 1)]


# --------------------------------------------------------------------------
# Materials
# --------------------------------------------------------------------------

def make_material(name, base_hex, roughness=0.5, metallic=0.0, coat=0.0,
                  coat_roughness=0.03, anisotropic=0.0, ior=1.45,
                  emission_hex=None, emission_strength=0.0,
                  sheen=0.0, noise_bump=None, noise_roughness=None):
    """Principled BSDF material.  noise_bump / noise_roughness are (scale, strength)."""
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = hexcol(base_hex)
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["IOR"].default_value = ior
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = coat
        bsdf.inputs["Coat Roughness"].default_value = coat_roughness
    if "Anisotropic" in bsdf.inputs:
        bsdf.inputs["Anisotropic"].default_value = anisotropic
    if "Sheen Weight" in bsdf.inputs:
        bsdf.inputs["Sheen Weight"].default_value = sheen
    if emission_hex is not None:
        bsdf.inputs["Emission Color"].default_value = hexcol(emission_hex)
        bsdf.inputs["Emission Strength"].default_value = emission_strength
    mat.diffuse_color = hexcol(base_hex)

    if noise_bump is not None:
        scale, strength = noise_bump
        tex = nt.nodes.new("ShaderNodeTexNoise")
        tex.name = "MicroNoise"
        tex.inputs["Scale"].default_value = scale
        tex.inputs["Detail"].default_value = 3.0
        tex.inputs["Roughness"].default_value = 0.55
        bump = nt.nodes.new("ShaderNodeBump")
        bump.inputs["Strength"].default_value = strength
        bump.inputs["Distance"].default_value = 0.0012
        nt.links.new(tex.outputs["Fac"], bump.inputs["Height"])
        nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])

    if noise_roughness is not None:
        scale, lo, hi = noise_roughness
        tex = nt.nodes.new("ShaderNodeTexNoise")
        tex.name = "RoughnessNoise"
        tex.inputs["Scale"].default_value = scale
        tex.inputs["Detail"].default_value = 2.0
        ramp = nt.nodes.new("ShaderNodeMapRange")
        ramp.inputs["From Min"].default_value = 0.35
        ramp.inputs["From Max"].default_value = 0.65
        ramp.inputs["To Min"].default_value = lo
        ramp.inputs["To Max"].default_value = hi
        nt.links.new(tex.outputs["Fac"], ramp.inputs["Value"])
        nt.links.new(ramp.outputs["Result"], bsdf.inputs["Roughness"])

    return mat


def build_materials():
    m = {}
    m["enamel"] = make_material(
        "MAT_Shade_DeepTeal_Enamel", "#1E4B43", roughness=0.30, coat=0.55,
        coat_roughness=0.06, noise_roughness=(22.0, 0.26, 0.34))
    m["brass"] = make_material(
        "MAT_Brass_Brushed", "#C79A58", roughness=0.26, metallic=1.0,
        anisotropic=0.35, noise_bump=(120.0, 0.10),
        noise_roughness=(35.0, 0.20, 0.36))
    m["base"] = make_material(
        "MAT_Base_WarmIvory_Ceramic", "#E7DECD", roughness=0.36, coat=0.25,
        coat_roughness=0.10, noise_bump=(90.0, 0.035),
        noise_roughness=(18.0, 0.32, 0.42))
    m["lining"] = make_material(
        "MAT_Shade_Inner_WarmWhite", "#EADFCB", roughness=0.72)
    m["diffuser"] = make_material(
        "MAT_Diffuser_Opal_Warm", "#F7E8D2", roughness=0.42,
        emission_hex="#FFC27F", emission_strength=12.0)
    m["cable"] = make_material(
        "MAT_Cable_Charcoal_Braided", "#242322", roughness=0.62, sheen=0.35,
        noise_bump=(240.0, 0.22))
    m["backdrop"] = make_material(
        "MAT_Studio_WarmGrey", "#CFC9BF", roughness=0.92,
        emission_hex="#CFC9BF", emission_strength=0.18)
    return m


# --------------------------------------------------------------------------
# Geometry helpers
# --------------------------------------------------------------------------

def lathe(profile, segments=96, closed=False):
    """Revolve a (r, z) profile (in metres) around Z.  Returns (verts, faces).

    Profiles are ordered bottom -> top; r == 0 marks a pole vertex.  With
    closed=True the last profile point connects back to the first (torus).
    """
    verts = []
    rings = []
    for (r, z) in profile:
        if r < 1e-9:
            rings.append([len(verts)])
            verts.append((0.0, 0.0, z))
        else:
            ring = []
            for j in range(segments):
                a = 2.0 * math.pi * j / segments
                ring.append(len(verts))
                verts.append((r * math.cos(a), r * math.sin(a), z))
            rings.append(ring)

    faces = []
    n = len(profile)
    last = n if closed else n - 1
    for i in range(last):
        A = rings[i]
        B = rings[(i + 1) % n]
        if len(A) == 1 and len(B) == 1:
            continue
        if len(A) == 1:
            for j in range(segments):
                faces.append((A[0], B[j], B[(j + 1) % segments]))
        elif len(B) == 1:
            for j in range(segments):
                faces.append((A[j], A[(j + 1) % segments], B[0]))
        else:
            for j in range(segments):
                j2 = (j + 1) % segments
                faces.append((A[j], A[j2], B[j2], B[j]))
    return verts, faces


def mesh_object(name, verts, faces, mat, coll, sharp_angle=None, smooth=True):
    me = bpy.data.meshes.new(name)
    me.from_pydata(verts, [], faces)
    me.update()
    if smooth:
        for p in me.polygons:
            p.use_smooth = True
    if sharp_angle is not None:
        bm = bmesh.new()
        bm.from_mesh(me)
        for e in bm.edges:
            if len(e.link_faces) == 2:
                try:
                    ang = e.calc_face_angle()
                except ValueError:
                    continue
                if ang > sharp_angle * DEG:
                    e.smooth = False
        bm.to_mesh(me)
        bm.free()
    if mat is not None:
        me.materials.append(mat)
    ob = bpy.data.objects.new(name, me)
    coll.objects.link(ob)
    return ob


def lathe_object(name, profile_mm, mat, coll, segments=128, closed=False,
                 sharp_angle=None, location=(0.0, 0.0, 0.0), rotation=None):
    prof = [(r * MM, z * MM) for r, z in profile_mm]
    verts, faces = lathe(prof, segments=segments, closed=closed)
    ob = mesh_object(name, verts, faces, mat, coll, sharp_angle=sharp_angle)
    ob.location = location
    if rotation is not None:
        ob.rotation_euler = rotation
    return ob


def sphere_mesh(radius, center, segments=64, rings=32):
    """UV sphere as lathe profile (bottom pole -> top pole)."""
    prof = []
    for i in range(rings + 1):
        t = math.pi * i / rings
        prof.append((radius * math.sin(t), -radius * math.cos(t)))
    verts, faces = lathe(prof, segments=segments)
    cx, cy, cz = center
    verts = [(x + cx, y + cy, z + cz) for (x, y, z) in verts]
    return verts, faces


def box_object(name, size, mat, coll, location=(0, 0, 0), rot_z=0.0):
    sx, sy, sz = size
    hx, hy, hz = sx / 2.0, sy / 2.0, sz / 2.0
    v = [(-hx, -hy, -hz), (hx, -hy, -hz), (hx, hy, -hz), (-hx, hy, -hz),
         (-hx, -hy, hz), (hx, -hy, hz), (hx, hy, hz), (-hx, hy, hz)]
    f = [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]
    ob = mesh_object(name, v, f, mat, coll, smooth=False)
    ob.location = location
    ob.rotation_euler = (0.0, 0.0, rot_z)
    return ob


def cable_curve(name, points_mm, radius_mm, mat, coll):
    cu = bpy.data.curves.new(name, "CURVE")
    cu.dimensions = "3D"
    cu.resolution_u = 24
    cu.bevel_depth = radius_mm * MM
    cu.bevel_resolution = 6
    cu.use_fill_caps = True
    sp = cu.splines.new("BEZIER")
    sp.bezier_points.add(len(points_mm) - 1)
    for bp, (x, y, z) in zip(sp.bezier_points, points_mm):
        bp.co = (x * MM, y * MM, z * MM)
        bp.handle_left_type = "AUTO"
        bp.handle_right_type = "AUTO"
    ob = bpy.data.objects.new(name, cu)
    coll.objects.link(ob)
    cu.materials.append(mat)
    return ob


def empty(name, coll, location=(0, 0, 0), rotation=(0, 0, 0), display_size=0.06):
    ob = bpy.data.objects.new(name, None)
    ob.empty_display_type = "PLAIN_AXES"
    ob.empty_display_size = display_size
    ob.location = location
    ob.rotation_euler = rotation
    coll.objects.link(ob)
    return ob


# --------------------------------------------------------------------------
# Design constants (millimetres) - single source of truth for BRIEF.md
# --------------------------------------------------------------------------

DESIGN = {
    "name": "NOOK 01 dome desk lamp",
    "units": "mm",
    "axis": "+Z up, front = -Y, origin = centre of base on the table (z=0)",
    "overall_height_mm": 315.6,
    "base_diameter_mm": 176.0,
    "base_height_mm": 22.0,
    "shade_diameter_mm": 220.0,
    "shade_dome_height_mm": 80.0,
    "shade_tilt_deg": 12.0,
    "shade_pivot_height_mm": 230.0,
    "shade_rim_height_front_mm": 256.5,
    "shade_rim_height_back_mm": 203.5,
    "diffuser_diameter_mm": 210.0,
    "top_button_diameter_mm": 40.0,
    "stem_diameter_nominal_mm": 24.0,
    "stem_min_diameter_mm": 22.0,
    "ball_joint_diameter_mm": 40.0,
    "ball_joint_center_height_mm": 230.0,
    "knob_diameter_mm": 30.0,
    "knob_top_height_mm": 31.5,
    "knob_center_xy_mm": [30.0, -47.5],
    "cable_diameter_mm": 7.6,
    "cable_exit_xyz_mm": [0.0, 88.0, 11.0],
    "cable_end_xyz_mm": [620.0, 560.0, 4.2],
}

# --------------------------------------------------------------------------
# Lamp construction
# --------------------------------------------------------------------------

def build_lamp(mats):
    lamp = get_collection("LAMP")
    head = empty("HEAD_PIVOT", lamp, location=(0.0, 0.0, 230.0 * MM),
                 rotation=(-12.0 * DEG, 0.0, 0.0), display_size=0.08)
    head["note"] = "Everything in the shade assembly is parented here; head is tilted 12 deg."

    # ---- base (warm ivory ceramic puck) --------------------------------
    base_profile = ([(0.0, 0.0)]
                    + arc(83.0, 5.0, 5.0, -90.0, 0.0, 8)
                    + [(88.0, 17.0)]
                    + arc(83.0, 17.0, 5.0, 0.0, 90.0, 8)
                    + [(0.0, 22.0)])
    lathe_object("base", base_profile, mats["base"], lamp, segments=128,
                 sharp_angle=54.0)

    # ---- brass stem: base boss -> tapered tube -> collar -> socket cup ---
    stem_profile = [
        (0.0, 22.0), (27.0, 22.0), (28.6, 22.6), (29.0, 24.2), (28.5, 26.2),
        (26.8, 28.6), (24.0, 30.8), (20.4, 33.4), (17.0, 36.8), (14.8, 41.0),
        (13.6, 46.0), (13.0, 58.0), (12.6, 80.0), (12.2, 110.0), (11.8, 145.0),
        (11.4, 175.0), (11.0, 194.0), (11.6, 197.5), (13.0, 199.8),
        (13.5, 202.5), (12.4, 205.0), (12.0, 208.0), (13.5, 212.0),
        (15.8, 216.0), (17.0, 219.0), (17.2, 220.0), (0.0, 220.0),
    ]
    lathe_object("stem", stem_profile, mats["brass"], lamp, segments=96,
                 sharp_angle=50.0)

    # ---- ball joint -----------------------------------------------------
    sv, sf = sphere_mesh(20.0 * MM, (0.0, 0.0, 230.0 * MM), segments=64, rings=32)
    ball = mesh_object("stem_ball_joint", sv, sf, mats["brass"], lamp,
                       sharp_angle=60.0)

    # ---- dimmer knob on the base top ------------------------------------
    kx, ky = 30.0 * MM, -47.5 * MM
    knob_profile = [
        (0.0, 22.0), (15.0, 22.0), (15.0, 27.0), (14.8, 28.8),
        (13.8, 30.3), (12.2, 31.3), (10.5, 31.5), (0.0, 31.5),
    ]
    knob = lathe_object("knob", knob_profile, mats["brass"], lamp, segments=96,
                        sharp_angle=54.0, location=(kx, ky, 0.0))

    bezel_profile = [(16.8 + 0.8 * math.cos(t), 0.8 * math.sin(t))
                     for t in linspace(0.0, 2.0 * math.pi, 33)[:-1]]
    lathe_object("knob_bezel", bezel_profile, mats["brass"], lamp, segments=96,
                 closed=True, location=(kx, ky, 22.6 * MM))

    phi = math.atan2(kx, -ky)
    d_x, d_y = math.sin(phi), -math.cos(phi)
    box_object("knob_pointer", (1.3 * MM, 6.4 * MM, 0.45 * MM), mats["base"], lamp,
               location=(kx + d_x * 7.1 * MM, ky + d_y * 7.1 * MM, 31.56 * MM),
               rot_z=phi)

    # ---- shade head (local coordinates around the pivot at z=230 mm) ----
    # dome outer shell: ellipsoid of revolution, rim radius 110, height 80
    dome_profile = [(110.0 * math.cos(t), 80.0 * math.sin(t))
                    for t in linspace(0.0, math.pi / 2.0, 25)]
    shell = lathe_object("shade_shell", dome_profile, mats["enamel"], lamp,
                         segments=160)
    shell.parent = head
    shell["note"] = "Ellipsoid dome revolved around local Z, rim radius 110 mm."

    lining_profile = [(106.0 * math.cos(t), 77.0 * math.sin(t))
                      for t in linspace(0.0, math.pi / 2.0, 21)]
    lining = lathe_object("shade_lining", lining_profile, mats["lining"], lamp,
                          segments=128)
    lining.parent = head

    rim_profile = [(107.5 + 4.2 * math.cos(t), 4.2 * math.sin(t))
                   for t in linspace(0.0, 2.0 * math.pi, 49)[:-1]]
    rim = lathe_object("shade_rim", rim_profile, mats["brass"], lamp,
                       segments=160, closed=True)
    rim.parent = head

    diffuser_profile = [(105.0 * i / 28.0, -3.0 + 6.0 * (i / 28.0) ** 2)
                        for i in range(29)]
    diffuser = lathe_object("shade_diffuser", diffuser_profile, mats["diffuser"],
                            lamp, segments=128)
    diffuser.parent = head

    button_profile = ([(0.0, 78.5), (20.0, 78.5), (20.0, 81.0)]
                      + [(20.0 * math.cos(t), 81.0 + 5.0 * math.sin(t))
                         for t in linspace(0.0, math.pi / 2.0, 9)][1:])
    button = lathe_object("shade_top_button", button_profile, mats["brass"],
                          lamp, segments=96, sharp_angle=50.0)
    button.parent = head

    # ---- braided power cable (floor-hugging Bezier curve) ----------------
    cable_points = [
        (0.0, 72.0, 11.0), (0.0, 98.0, 8.0), (6.0, 126.0, 4.2),
        (28.0, 154.0, 4.2), (68.0, 176.0, 4.2), (118.0, 190.0, 4.2),
        (170.0, 196.0, 4.2), (222.0, 186.0, 4.2), (270.0, 168.0, 4.2),
        (316.0, 162.0, 4.2), (360.0, 172.0, 4.2), (400.0, 197.0, 4.2),
        (437.0, 236.0, 4.2), (468.0, 285.0, 4.2), (494.0, 344.0, 4.2),
        (515.0, 410.0, 4.2), (564.0, 482.0, 4.2), (620.0, 560.0, 4.2),
    ]
    cable = cable_curve("power_cable", cable_points, 3.8, mats["cable"], lamp)

    # cable grommet: small brass torus at the back of the base, axis along Y
    grommet_profile = [(7.6 + 2.3 * math.cos(t), 2.3 * math.sin(t))
                       for t in linspace(0.0, 2.0 * math.pi, 33)[:-1]]
    grommet = lathe_object("cable_grommet", grommet_profile, mats["brass"], lamp,
                           segments=72, closed=True,
                           location=(0.0, 87.2 * MM, 11.0 * MM),
                           rotation=(math.pi / 2.0, 0.0, 0.0))

    return [ob for ob in lamp.objects]


# --------------------------------------------------------------------------
# Studio, lights, cameras
# --------------------------------------------------------------------------

def build_studio(mats):
    studio = get_collection("STUDIO")
    cyc_profile = ([(0.0, 0.0), (2.0, 0.0)]
                   + [(2.0 + 0.9 * math.sin(a), 0.9 - 0.9 * math.cos(a))
                      for a in linspace(0.0, math.pi / 2.0, 25)][1:]
                   + [(2.9, 3.2)])
    cyc = lathe_object("studio_cyclorama", [((r) / MM, (z) / MM) for r, z in cyc_profile],
                       mats["backdrop"], studio, segments=160)
    # Lathe winding faces outward; flip so normals face the room (inside of the cove).
    bm = bmesh.new()
    bm.from_mesh(cyc.data)
    bmesh.ops.reverse_faces(bm, faces=bm.faces[:])
    bm.to_mesh(cyc.data)
    bm.free()
    cyc.data.update()
    cyc["note"] = "Seamless warm-grey cove; floor r=2.0 m, wall r=2.9 m. Normals face inward."
    return cyc


def build_lights():
    lights = get_collection("LIGHTS")
    rig = empty("LIGHT_RIG", lights, location=(0.0, 0.0, 0.0), display_size=0.15)
    target = empty("LIGHT_TARGET", lights, location=(0.0, 0.0, 0.165), display_size=0.05)

    def area(name, loc, power, size, color, shape="DISK"):
        data = bpy.data.lights.new(name, "AREA")
        data.shape = shape
        data.size = size
        data.energy = power
        data.color = color
        ob = bpy.data.objects.new(name, data)
        lights.objects.link(ob)
        ob.parent = rig
        ob.location = loc
        con = ob.constraints.new("TRACK_TO")
        con.target = target
        con.track_axis = "TRACK_NEGATIVE_Z"
        con.up_axis = "UP_Y"
        try:
            ob.visible_camera = False
        except Exception:
            pass
        return ob

    area("LIGHT_Key", (-0.80, -1.05, 1.30), 240.0, 1.10, (1.0, 0.925, 0.82), "DISK")
    area("LIGHT_Fill", (1.15, -0.95, 0.78), 55.0, 1.30, (0.86, 0.925, 1.0), "DISK")
    area("LIGHT_Rim", (0.45, 1.15, 1.30), 140.0, 0.80, (1.0, 0.95, 0.87), "DISK")

    # Backdrop wash: attached to the same rig so the sweep stays seamless during the orbit.
    back_tgt = empty("BACKDROP_TARGET", lights, location=(0.0, 2.9, 0.55), display_size=0.05)
    back_tgt.parent = rig
    back_tgt.location = (0.0, 2.9, 0.55)
    wash = area("LIGHT_Backdrop", (0.0, -1.4, 1.2), 350.0, 2.5, (1.0, 0.95, 0.88), "DISK")
    wash.constraints[0].target = back_tgt
    return rig


def look_at(ob, target):
    from mathutils import Vector
    direction = Vector(target) - ob.location
    ob.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()


CAM_TARGET = (0.0, 0.0, 0.155)


def add_camera(name, coll, az_deg, el_deg, dist, lens, target=CAM_TARGET):
    cam_data = bpy.data.cameras.new(name)
    cam_data.lens = lens
    cam_data.sensor_width = 36.0
    cam_data.sensor_fit = "AUTO"
    ob = bpy.data.objects.new(name, cam_data)
    coll.objects.link(ob)
    az, el = az_deg * DEG, el_deg * DEG
    ob.location = (
        target[0] + dist * math.sin(az) * math.cos(el),
        target[1] - dist * math.cos(az) * math.cos(el),
        target[2] + dist * math.sin(el),
    )
    look_at(ob, target)
    return ob


VIEWS = {
    "stills": [
        {"id": "01_hero_three_quarter", "camera": "CAM_01_Hero",
         "file": "reference/nook01_01_hero_three_quarter.png",
         "width": 1600, "height": 1200, "az": -32.0, "el": 9.0, "dist": 1.02, "lens": 55.0},
        {"id": "02_front", "camera": "CAM_02_Front",
         "file": "reference/nook01_02_front.png",
         "width": 1600, "height": 1600, "az": 0.0, "el": 5.0, "dist": 0.90, "lens": 60.0},
        {"id": "03_left_profile", "camera": "CAM_03_LeftProfile",
         "file": "reference/nook01_03_left_profile.png",
         "width": 1600, "height": 1600, "az": -90.0, "el": 5.0, "dist": 0.95, "lens": 60.0},
        {"id": "04_rear_three_quarter", "camera": "CAM_04_RearThreeQuarter",
         "file": "reference/nook01_04_rear_three_quarter.png",
         "width": 1600, "height": 1200, "az": 145.0, "el": 16.0, "dist": 1.05, "lens": 55.0},
    ],
    "orbit": {
        "camera": "CAM_Orbit",
        "frames_dir": "work/orbit_frames",
        "out": "video/nook01_orbit.mp4",
        "poster": "video/nook01_orbit_poster.jpg",
        "width": 1280, "height": 720, "fps": 24, "frames": 96,
        "engine": "eevee", "eevee_samples": 16, "cycles_samples": 16, "raytracing": False,
        "az_start": 0.0, "az_end": 360.0, "el": 9.0, "dist": 1.06, "lens": 50.0,
        "target": list(CAM_TARGET),
    },
}


def build_cameras():
    cams = get_collection("CAMERAS")
    for v in VIEWS["stills"]:
        add_camera(v["camera"], cams, v["az"], v["el"], v["dist"], v["lens"])
    orb = VIEWS["orbit"]
    add_camera(orb["camera"], cams, orb["az_start"], orb["el"], orb["dist"], orb["lens"],
               target=tuple(orb["target"]))
    cam = bpy.data.objects.get("CAM_01_Hero")
    bpy.context.scene.camera = cam


def configure_scene():
    scene = bpy.context.scene
    scene.name = "NOOK01_Studio"
    scene.unit_settings.system = "METRIC"
    scene.unit_settings.length_unit = "MILLIMETERS"
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 64
    scene.cycles.use_adaptive_sampling = True
    scene.cycles.adaptive_threshold = 0.045
    scene.cycles.adaptive_min_samples = 8
    scene.cycles.use_denoising = True
    scene.cycles.denoiser = "OPENIMAGEDENOISE"
    scene.cycles.max_bounces = 5
    scene.cycles.diffuse_bounces = 3
    scene.cycles.glossy_bounces = 3
    scene.cycles.transmission_bounces = 1
    scene.cycles.transparent_max_bounces = 4
    scene.cycles.sample_clamp_indirect = 10.0
    scene.render.use_persistent_data = True
    scene.render.film_transparent = False
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGB"
    scene.render.image_settings.color_depth = "8"
    scene.render.image_settings.compression = 25
    scene.render.resolution_x = 1600
    scene.render.resolution_y = 1200
    scene.render.resolution_percentage = 100
    scene.view_settings.view_transform = "AgX"
    scene.view_settings.look = "AgX - Medium High Contrast"
    scene.view_settings.exposure = -0.95
    scene.view_settings.gamma = 1.0

    world = bpy.data.worlds.new("WORLD_Studio")
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    bg.inputs["Color"].default_value = hexcol("#8F8A82")
    bg.inputs["Strength"].default_value = 0.40
    scene.world = world


def setup_view_layer():
    layer = bpy.context.view_layer
    layer.name = "Main"
    for lc in layer.layer_collection.children:
        lc.exclude = False


# --------------------------------------------------------------------------
# Measurements
# --------------------------------------------------------------------------

def _world_points(ob, dg):
    """World-space vertices of the evaluated object (meshes and bevelled curves)."""
    ev = ob.evaluated_get(dg)
    me = ev.to_mesh()
    pts = [ev.matrix_world @ v.co for v in me.vertices]
    ev.to_mesh_clear()
    return pts


def compute_measurements():
    bpy.context.view_layer.update()
    dg = bpy.context.evaluated_depsgraph_get()
    lamp = get_collection("LAMP")
    meshes = [o for o in lamp.objects if o.type == "MESH"]
    curves = [o for o in lamp.objects if o.type == "CURVE"]
    all_pts = []
    for ob in meshes + curves:
        all_pts.extend(_world_points(ob, dg))
    xs = [p.x for p in all_pts]; ys = [p.y for p in all_pts]; zs = [p.z for p in all_pts]
    # lamp body only: exclude cable curve + grommet
    body = [o for o in meshes if o.name not in ("cable_grommet",)]
    bpts = []
    for ob in body:
        bpts.extend(_world_points(ob, dg))
    bxs = [p.x for p in bpts]; bys = [p.y for p in bpts]; bzs = [p.z for p in bpts]
    polys = sum(len(o.data.polygons) for o in meshes)
    verts = sum(len(o.data.vertices) for o in meshes)
    me = {
        "design": DESIGN,
        "scene_bbox_incl_cable_mm": {
            "min": [round(min(xs) / MM, 1), round(min(ys) / MM, 1), round(min(zs) / MM, 1)],
            "max": [round(max(xs) / MM, 1), round(max(ys) / MM, 1), round(max(zs) / MM, 1)],
            "size": [round((max(xs) - min(xs)) / MM, 1), round((max(ys) - min(ys)) / MM, 1), round((max(zs) - min(zs)) / MM, 1)],
        },
        "scene_bbox_lamp_body_mm": {
            "min": [round(min(bxs) / MM, 1), round(min(bys) / MM, 1), round(min(bzs) / MM, 1)],
            "max": [round(max(bxs) / MM, 1), round(max(bys) / MM, 1), round(max(bzs) / MM, 1)],
            "size": [round((max(bxs) - min(bxs)) / MM, 1), round((max(bys) - min(bys)) / MM, 1), round((max(bzs) - min(bzs)) / MM, 1)],
        },
        "mesh_object_count": len(meshes),
        "mesh_vertices": verts,
        "mesh_faces": polys,
        "materials": sorted(m.name for m in bpy.data.materials if m.users > 0),
    }
    with open(MEAS_PATH, "w", encoding="utf-8") as fh:
        json.dump(me, fh, indent=2)
        fh.write("\n")
    return me


# --------------------------------------------------------------------------
# Main
# --------------------------------------------------------------------------

def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    configure_scene()
    mats = build_materials()
    build_lamp(mats)
    build_studio(mats)
    build_lights()
    build_cameras()
    setup_view_layer()

    with open(VIEWS_PATH, "w", encoding="utf-8") as fh:
        json.dump(VIEWS, fh, indent=2)
        fh.write("\n")

    me = compute_measurements()
    bpy.ops.wm.save_as_mainfile(filepath=BLEND_PATH)
    print("BUILD_OK", BLEND_PATH)
    print("BBOX", json.dumps(me["scene_bbox_incl_cable_mm"]))
    print("BODY", json.dumps(me["scene_bbox_lamp_body_mm"]))
    print("MESHES", me["mesh_object_count"], "verts", me["mesh_vertices"], "faces", me["mesh_faces"])


if __name__ == "__main__":
    main()