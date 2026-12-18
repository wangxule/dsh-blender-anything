"""Starting template for a dsh-blender-anything build.py.

Copy this into the project directory as build.py, then replace the dimensions and
objects with those from plan.json. It intentionally uses only bpy, math and bmesh.
Values in references/pbr-values.md are starting points for materials; a palette
sample from blender_anything_review action=palette is evidence guidance, not a
measurement. Principled Base Color is scene-linear: convert sRGB hex values with
hex_to_linear() instead of pasting the 8-bit code into default_value.
"""
import math
import os

import bpy
from mathutils import Vector


def srgb_to_linear(channel):
    """Convert one sRGB 0-1 channel to scene-linear (Principled Base Color expects linear)."""
    if channel <= 0.04045:
        return channel / 12.92
    return ((channel + 0.055) / 1.055) ** 2.4


def hex_to_linear(value):
    """Convert an sRGB hex colour such as '#3C5A46' to a scene-linear RGB tuple."""
    text = str(value).strip().lstrip('#')
    if len(text) != 6:
        raise ValueError('hex_to_linear expects #RRGGBB, got %r' % (value,))
    try:
        channels = [int(text[i:i + 2], 16) / 255.0 for i in (0, 2, 4)]
    except ValueError:
        raise ValueError('hex_to_linear expects hex digits, got %r' % (value,)) from None
    return tuple(srgb_to_linear(channel) for channel in channels)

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


def make_material(name, rgb, metallic=0.0, roughness=0.55, transmission=0.0,
                  emission=None, emission_strength=0.0):
    """Create a Principled material. rgb and emission are scene-linear RGB tuples.

    Use hex_to_linear('#RRGGBB') for an sRGB colour from a picker or palette report.
    Roughness/metallic starting points: references/pbr-values.md. Metallic is 0 for
    dielectrics (paint, plastic, rubber, wood) and 1 for bare metal.
    """
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get('Principled BSDF')
    if bsdf is not None:
        bsdf.inputs['Base Color'].default_value = (*rgb, 1.0)
        bsdf.inputs['Metallic'].default_value = metallic
        bsdf.inputs['Roughness'].default_value = roughness
        for socket_name, value in (('Transmission Weight', transmission),):
            socket = bsdf.inputs.get(socket_name)
            if socket is not None:
                socket.default_value = value
        if emission is not None:
            emission_color = bsdf.inputs.get('Emission Color') or bsdf.inputs.get('Emission')
            if emission_color is not None:
                emission_color.default_value = (*emission, 1.0)
            strength = bsdf.inputs.get('Emission Strength')
            if strength is not None:
                strength.default_value = emission_strength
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

    # sRGB hex values from a colour picker go through hex_to_linear(); linear RGB
    # values from references/pbr-values.md can also be passed directly.
    body_mat = make_material('Body · green enamel', hex_to_linear('#3C5A46'), metallic=0.0, roughness=0.45)
    trim_mat = make_material('Trim · brass', hex_to_linear('#F5E4AE'), metallic=1.0, roughness=0.30)
    foot_mat = make_material('Foot · dark rubber', hex_to_linear('#323232'), roughness=0.9)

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
