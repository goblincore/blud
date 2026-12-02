# docs/dev-notes/2026-11-28-flesh-reference-still/render_teacher.py
#
# THE TEACHER: every frame make_pairs.py prepared (<set>/w*/c*/ch.npz), path-traced in Cycles from the game's eye to
# <frame>/target.png, at the game's own 800x600. The surface is the frame's depth as a relief slab (build_still.py
# has the reasons and the limits); the material is read straight from ch.npz, a vertex a texel: albedo, roughness,
# coat, scattering, and the two bumped normals. The lights ride the camera (a torch a hand to the right of the eye,
# a red light from the left, a dim cool one from the right), so what a texel looks like depends only on what the
# network is also given.
#
#   blender --background --python docs/dev-notes/2026-11-28-flesh-reference-still/render_teacher.py -- .lab-tmp/neural/set [samples=96]
import glob
import math
import os
import sys

import bpy
import numpy as np
from mathutils import Matrix, Vector

argv = sys.argv[sys.argv.index('--') + 1:]
ROOT = argv[0]
SAMPLES = int(argv[1]) if len(argv) > 1 else 96
SLAB, QUAD_JUMP = 0.05, 0.035
T = Matrix(((1, 0, 0, 0), (0, 0, -1, 0), (0, 1, 0, 0), (0, 0, 0, 1)))


def to_blender(v):
    return np.stack([v[..., 0], -v[..., 2], v[..., 1]], -1)


for o in list(bpy.data.objects):
    bpy.data.objects.remove(o, do_unlink=True)
scene = bpy.context.scene
cam_data = bpy.data.cameras.new('cam'); cam_data.sensor_fit = 'VERTICAL'; cam_data.clip_start, cam_data.clip_end = 0.05, 50
cam = bpy.data.objects.new('cam', cam_data); scene.collection.objects.link(cam); scene.camera = cam


def light(name, kind, energy, colour, **kw):
    ld = bpy.data.lights.new(name, kind); ld.energy, ld.color = energy, colour
    for k, v in kw.items():
        setattr(ld, k, v)
    lo = bpy.data.objects.new(name, ld); scene.collection.objects.link(lo)
    return lo


torch = light('torch', 'SPOT', 62, (1.0, 0.96, 0.9), spot_size=math.radians(46), spot_blend=0.35, shadow_soft_size=0.025)
red = light('red', 'AREA', 22, (1.0, 0.16, 0.12), size=0.9)
cool = light('cool', 'AREA', 10, (0.55, 0.7, 1.0), size=1.6)
world = bpy.data.worlds.new('w'); scene.world = world; world.use_nodes = True
world.node_tree.nodes['Background'].inputs[0].default_value = (0.006, 0.006, 0.008, 1)
bpy.ops.mesh.primitive_plane_add(size=10)
wall = bpy.context.active_object
wmat = bpy.data.materials.new('wall'); wmat.use_nodes = True
wmat.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (0.05, 0.047, 0.045, 1)
wmat.node_tree.nodes['Principled BSDF'].inputs['Roughness'].default_value = 0.85
wall.data.materials.append(wmat)

mat = bpy.data.materials.new('flesh'); mat.use_nodes = True
nt = mat.node_tree
bsdf = nt.nodes['Principled BSDF']


def attr(name, out):
    n = nt.nodes.new('ShaderNodeAttribute'); n.attribute_name = name
    return n.outputs[out]


par = nt.nodes.new('ShaderNodeSeparateXYZ'); nt.links.new(attr('params', 'Vector'), par.inputs[0])
nt.links.new(attr('albedo', 'Color'), bsdf.inputs['Base Color'])
nt.links.new(par.outputs['X'], bsdf.inputs['Roughness'])
nt.links.new(par.outputs['Y'], bsdf.inputs['Coat Weight'])
nt.links.new(par.outputs['Z'], bsdf.inputs['Subsurface Weight'])
nt.links.new(attr('ssss', 'Fac'), bsdf.inputs['Subsurface Scale'])
nt.links.new(attr('nb', 'Vector'), bsdf.inputs['Normal'])
nt.links.new(attr('nc', 'Vector'), bsdf.inputs['Coat Normal'])
bsdf.inputs['IOR'].default_value = 1.4
bsdf.inputs['Subsurface Radius'].default_value = (1.0, 0.32, 0.18)
bsdf.inputs['Coat Roughness'].default_value = 0.035
bsdf.inputs['Coat IOR'].default_value = 1.36

scene.render.engine = 'CYCLES'
prefs = bpy.context.preferences.addons['cycles'].preferences
try:
    prefs.compute_device_type = 'METAL'; prefs.get_devices()
    for dv in prefs.devices:
        dv.use = True
    scene.cycles.device = 'GPU'
except Exception as ex:
    print('no GPU:', ex)
scene.cycles.samples = SAMPLES
scene.cycles.use_denoising = True
scene.cycles.max_bounces = 8
scene.render.use_persistent_data = True
scene.view_settings.view_transform = 'AgX'
try:
    scene.view_settings.look = 'AgX - Medium High Contrast'
except Exception:
    pass
scene.render.image_settings.file_format = 'PNG'
obj = None
frames = sorted(glob.glob(f'{ROOT}/w*/c*/ch.npz'))
for k, path in enumerate(frames):
    out = os.path.join(os.path.dirname(path), 'target.png')
    if os.path.exists(out) and '--redo' not in argv:
        continue
    z = np.load(path)
    hit, pw, C, P = z['hit'], z['pw'].astype(np.float64), z['C'], z['P']
    H, W = hit.shape
    eye = C[:3, 3]
    ray = pw - eye; dist = np.linalg.norm(ray, axis=-1); ray /= np.maximum(dist, 1e-9)[..., None]
    idx = -np.ones((H, W), dtype=np.int64); idx[hit] = np.arange(int(hit.sum())); nv = int(hit.sum())
    a, b, c, d = idx[:-1, :-1], idx[:-1, 1:], idx[1:, 1:], idx[1:, :-1]
    dq = np.stack([dist[:-1, :-1], dist[:-1, 1:], dist[1:, 1:], dist[1:, :-1]], -1)
    ok = (a >= 0) & (b >= 0) & (c >= 0) & (d >= 0) & ((dq.max(-1) - dq.min(-1)) < QUAD_JUMP)
    fq = np.stack([a[ok], d[ok], c[ok], b[ok]], -1)
    e = np.concatenate([fq[:, [0, 1]], fq[:, [1, 2]], fq[:, [2, 3]], fq[:, [3, 0]]])
    key = np.sort(e, 1)
    _, first, counts = np.unique(key[:, 0] * (nv + 1) + key[:, 1], return_index=True, return_counts=True)
    be = e[first[counts == 1]]
    faces = np.concatenate([fq, fq[:, ::-1] + nv, np.stack([be[:, 1], be[:, 0], be[:, 0] + nv, be[:, 1] + nv], -1)])
    verts = np.concatenate([to_blender(pw[hit]), to_blender((pw + ray * SLAB)[hit])])
    mesh = bpy.data.meshes.new('flesh')
    mesh.vertices.add(len(verts)); mesh.vertices.foreach_set('co', verts.astype(np.float32).ravel())
    mesh.loops.add(faces.size); mesh.loops.foreach_set('vertex_index', faces.astype(np.int32).ravel())
    mesh.polygons.add(len(faces))
    mesh.polygons.foreach_set('loop_start', np.arange(0, faces.size, 4, dtype=np.int32))
    mesh.polygons.foreach_set('loop_total', np.full(len(faces), 4, dtype=np.int32))
    mesh.update(); mesh.validate()
    mesh.polygons.foreach_set('use_smooth', np.ones(len(mesh.polygons), dtype=bool))

    def put(name, kind, values):
        at = mesh.attributes.new(name, kind, 'POINT')
        field = {'FLOAT_VECTOR': 'vector', 'FLOAT_COLOR': 'color', 'FLOAT': 'value'}[kind]
        at.data.foreach_set(field, np.concatenate([values, values]).astype(np.float32).ravel())

    put('albedo', 'FLOAT_COLOR', np.concatenate([z['albedo'][hit], np.ones((nv, 1), np.float32)], -1))
    put('params', 'FLOAT_VECTOR', z['params'][hit][:, :3])
    put('ssss', 'FLOAT', z['params'][hit][:, 3])
    put('nb', 'FLOAT_VECTOR', to_blender(z['nb'][hit]))
    put('nc', 'FLOAT_VECTOR', to_blender(z['nc'][hit]))
    mesh.materials.append(mat)
    old = obj
    obj = bpy.data.objects.new('flesh', mesh); scene.collection.objects.link(obj)
    if old is not None:
        om = old.data; bpy.data.objects.remove(old, do_unlink=True); bpy.data.meshes.remove(om)

    cm = T @ Matrix(C.tolist())
    cam.matrix_world = cm
    cam_data.angle_y = 2 * math.atan(1 / P[1, 1])
    right, up, fwd, at = cm.col[0].xyz, cm.col[1].xyz, -cm.col[2].xyz, cm.translation
    target = at + fwd * 1.0

    def aim(lo, loc):
        lo.location = loc
        lo.rotation_euler = (target - Vector(loc)).to_track_quat('-Z', 'Y').to_euler()

    aim(torch, at + right * 0.22 + up * 0.16)
    aim(red, target - right * 1.5 + up * 0.25 - fwd * 0.5)
    aim(cool, target + right * 1.3 + up * 0.9 - fwd * 0.9)
    wall.matrix_world = cm @ Matrix.Translation((0, 0, -2.7))
    scene.render.resolution_x, scene.render.resolution_y, scene.render.resolution_percentage = W, H, 100
    scene.render.filepath = out
    bpy.ops.render.render(write_still=True)
    print(f'TEACHER {k + 1}/{len(frames)} {out}', flush=True)
print('TEACHER done')
