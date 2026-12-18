"""Starting template for a dsh-blender-anything build.py.

Copy this into the project directory as build.py, then replace the dimensions and
objects with those from plan.json. It intentionally uses only bpy, math and bmesh.
"""
import math
import os

import bpy
from mathutils import Vector


# ---------------------------------------------------------------------------
# Parameters from plan.json (metres). Update these from the actual plan.
# ---------------------------------------------------------------------------
TITLE = "Example object"
# Replace these with values measured or estimated from the references.
BODY = (0.20, 0.14, 0.24)       # x, y, z
LID = (0.21, 0.15, 0.03)
FOOT_RADIUS = 0.075


def clear_default_scene():
    """The runner starts empty; this is safe to call when testing the script by hand."""
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.object.delete(use_global=False)
    for datablock in list(bpy.data.meshes):
        if datablock.users == 0:
            bpy.data.meshes.remove(datablock)


def make_material(name, rgb, metallic=0.0, roughness=0.55):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get('Principled BSDF')
    if bsdf is not None:
        bsdf.inputs['Base Color'].default_value = (*rgb, 1.0)
        bsdf.inputs['Metallic'].default_value = metallic
        bsdf.inputs['Roughness'].default_value = roughness
    mat.diffuse_color = (*rgb, 1.0)
    return mat


def add_box(name, size, location, material, bevel_width=0.003):
    bpy.ops.mesh.primitive_cube_add(size=1, location=location)
    obj = bpy.context.object
    obj.name = name
    obj.dimensions = size
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    if material is not None:
        obj.data.materials.append(material)
    if bevel_width > 0:
        mod = obj.modifiers.new('Soft edges', 'BEVEL')
        mod.width = bevel_width
        mod.segments = 3
        mod.limit_method = 'ANGLE'
    return obj


def add_cylinder(name, radius, depth, location, material, vertices=48):
    bpy.ops.mesh.primitive_cylinder_add(vertices=vertices, radius=radius, depth=depth, location=location)
    obj = bpy.context.object
    obj.name = name
    if material is not None:
        obj.data.materials.append(material)
    for polygon in obj.data.polygons:
        polygon.use_smooth = True
    return obj


def main():
    scene = bpy.context.scene
    scene.unit_settings.system = 'METRIC'
    scene.unit_settings.scale_length = 1.0

    body_mat = make_material('Body · green enamel', (0.12, 0.25, 0.16), metallic=0.15, roughness=0.4)
    trim_mat = make_material('Trim · brass', (0.55, 0.38, 0.12), metallic=0.8, roughness=0.3)
    foot_mat = make_material('Foot · dark rubber', (0.03, 0.03, 0.03), roughness=0.8)

    # Foot on the floor, body above it. +Z is up; front faces -Y.
    add_cylinder('Foot', FOOT_RADIUS, 0.016, (0, 0, 0.008), foot_mat)
    add_box('Body', BODY, (0, 0, 0.016 + BODY[2] / 2), body_mat)
    add_box('Lid', LID, (0, 0, 0.016 + BODY[2] + LID[2] / 2), trim_mat, bevel_width=0.005)

    # A small front-facing knob: change or remove when it is not in the evidence.
    bpy.ops.mesh.primitive_uv_sphere_add(segments=24, ring_count=12, radius=0.012, location=(0, -BODY[1] / 2 - 0.006, 0.016 + BODY[2] * 0.65))
    knob = bpy.context.object
    knob.name = 'Front knob'
    knob.data.materials.append(trim_mat)
    for polygon in knob.data.polygons:
        polygon.use_smooth = True

    print(f"BA_BUILD: built {len(bpy.data.objects)} objects for {TITLE}")


if __name__ == '__main__':
    main()
