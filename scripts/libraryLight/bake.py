"""Path traces the light in one gallery and its hall. See bakeLibraryLight.mjs."""
import json
import math
import sys

import bpy
import numpy as np

source, target, samples = sys.argv[sys.argv.index('--') + 1:]
with open(source) as file:
    scene = json.load(file)
size = scene['size']

ROOM, LEVEL = 9.64, 2.61
LAMP_X, LAMP_Y, GLOBE = 1.79, 1.88, .1
# Radiance of a globe that puts the brightness of the shader's own lamp on a
# page a metre away, and the most light a texel of the map can hold.
FLAME = 61.
FULL = 2.

bpy.ops.wm.read_factory_settings(use_empty=True)
world = bpy.data.worlds.new('dark')
world.color = (0, 0, 0)
bpy.context.scene.world = world


def matt():
    material = bpy.data.materials.new('matt')
    material.use_nodes = True
    nodes, links = material.node_tree.nodes, material.node_tree.links
    nodes.clear()
    colour = nodes.new('ShaderNodeVertexColor')
    colour.layer_name = 'colour'
    diffuse = nodes.new('ShaderNodeBsdfDiffuse')
    out = nodes.new('ShaderNodeOutputMaterial')
    links.new(colour.outputs['Color'], diffuse.inputs['Color'])
    links.new(diffuse.outputs['BSDF'], out.inputs['Surface'])
    return material


def solid(name, part, material):
    points = np.array(part['points'], np.float32).reshape(-1, 3)
    # Blender's vertical is Z.
    points = np.stack([points[:, 0], -points[:, 2], points[:, 1]], 1)
    faces = np.array(part['faces'], np.int32).reshape(-1, 3)
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(points.tolist(), [], faces.tolist())
    shade = np.array(part['colours'], np.float32).reshape(-1, 4).copy()
    shade[:, 3] = 1
    mesh.attributes.new('colour', 'FLOAT_COLOR', 'POINT').data.foreach_set('color', shade.ravel())
    uv = np.array(part['uvs'], np.float32).reshape(-1, 2)
    mesh.uv_layers.new(name='map').data.foreach_set('uv', uv[faces.ravel()].ravel())
    mesh.materials.append(material)
    body = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(body)
    return body


bright = matt()
lit = solid('lit', scene['lit'], bright)
shade = solid('shade', scene['shade'], matt())

bpy.ops.mesh.primitive_uv_sphere_add(radius=GLOBE, segments=24, ring_count=12)
globe = bpy.context.object
glow = bpy.data.materials.new('glow')
glow.use_nodes = True
glow.node_tree.nodes.clear()
light = glow.node_tree.nodes.new('ShaderNodeEmission')
light.inputs['Color'].default_value = (1, .80, .545, 1)
light.inputs['Strength'].default_value = FLAME
out = glow.node_tree.nodes.new('ShaderNodeOutputMaterial')
glow.node_tree.links.new(light.outputs[0], out.inputs['Surface'])
globe.data.materials.append(glow)


def copy(body, x, y, z):
    again = bpy.data.objects.new(body.name, body.data)
    again.location = (x, y, z)
    bpy.context.collection.objects.link(again)


# The room repeats in every direction. Light arrives from the storeys above
# and below through the well, and along the hall from the next gallery.
for level in range(-2, 3):
    for row in range(-1, 2):
        for side in (-1, 1):
            copy(globe, side * LAMP_X, row * ROOM, level * LEVEL + LAMP_Y)
        if level or row:
            copy(lit, 0, row * ROOM, level * LEVEL)
            copy(shade, 0, row * ROOM, level * LEVEL)
globe.location = (0, 0, 500)

setup = bpy.context.scene
setup.render.engine = 'CYCLES'
cycles = setup.cycles
devices = bpy.context.preferences.addons['cycles'].preferences
for kind in ('METAL', 'OPTIX', 'CUDA', 'HIP', 'ONEAPI'):
    try:
        devices.compute_device_type = kind
    except TypeError:
        continue
    devices.get_devices()
    for device in devices.devices:
        device.use = device.type == kind
    cycles.device = 'GPU'
    break
cycles.samples = int(samples)
cycles.use_adaptive_sampling = False
cycles.max_bounces = cycles.diffuse_bounces = 6
cycles.sample_clamp_indirect = 12

picture = bpy.data.images.new('map', size, size, float_buffer=True)
picture.colorspace_settings.name = 'Non-Color'
node = bright.node_tree.nodes.new('ShaderNodeTexImage')
node.image = picture
bright.node_tree.nodes.active = node
bpy.ops.object.select_all(action='DESELECT')
lit.select_set(True)
bpy.context.view_layer.objects.active = lit
bpy.ops.object.bake(type='DIFFUSE', pass_filter={'DIRECT', 'INDIRECT'}, margin=0, use_clear=True)

pixels = np.empty(size * size * 4, np.float32)
picture.pixels.foreach_get(pixels)
pixels = pixels.reshape(size, size, 4)

# Carry the edge of every face into the gap around it. Filtering and the
# compression of the picture then never mix a face with the black between them.
filled = np.zeros((size, size), bool)
for x, y, w, h in ((c['x'], c['y'], c['w'], c['h']) for c in scene['charts']):
    filled[y:y + h, x:x + w] = True
light = np.where(filled[..., None], pixels[..., :3], 0)

# Take the last grain of the path tracer off the large faces. Shadows on them
# are far wider than the two texels this mixes.
for c in scene['charts']:
    x, y, w, h = c['x'], c['y'], c['w'], c['h']
    if min(w, h) < 24:
        # A narrow rail has too few rays across it. Light changes slowly along
        # its length, so average there instead.
        axis = 0 if h > w else 1
        reach = min(6, max(w, h) // 4)
        if reach:
            strip = np.pad(light[y:y + h, x:x + w], [(reach, reach) if n == axis else (0, 0) for n in range(3)], 'edge')
            near = np.stack([np.take(strip, range(k, k + (h, w)[axis]), axis) for k in range(2 * reach + 1)])
            near = np.sort(near, 0)[reach // 2:2 * reach + 1 - reach // 2]
            light[y:y + h, x:x + w] = near.mean(0)
        continue
    face = np.pad(light[y:y + h, x:x + w], ((2, 2), (2, 2), (0, 0)), 'edge')
    near = np.stack([face[2 + j:2 + j + h, 2 + i:2 + i + w] for j in range(-2, 3) for i in range(-2, 3)])
    middle = np.median(near, 0)
    weight = np.exp(-((near - middle) / (.08 * middle + .004)) ** 2)
    light[y:y + h, x:x + w] = (near * weight).sum(0) / np.maximum(weight.sum(0), 1e-6)
for _ in range(6):
    total, count = np.zeros_like(light), np.zeros((size, size, 1), np.float32)
    for step in ((0, 1), (0, -1), (1, 0), (-1, 0)):
        total += np.roll(light * filled[..., None], step, (0, 1))
        count += np.roll(filled, step, (0, 1))[..., None]
    edge = ~filled & (count[..., 0] > 0)
    light[edge] = (total / np.maximum(count, 1))[edge]
    filled |= edge

# The map is read from its first row, and Blender writes a picture from its last.
pixels[..., :3] = np.sqrt(np.clip(light / FULL, 0, 1))[::-1]
pixels[..., 3] = 1
sheet = bpy.data.images.new('sheet', size, size)
sheet.colorspace_settings.name = 'Non-Color'
sheet.pixels.foreach_set(pixels.ravel())
sheet.filepath_raw = target
sheet.file_format = 'WEBP'
sheet.save(quality=95)
