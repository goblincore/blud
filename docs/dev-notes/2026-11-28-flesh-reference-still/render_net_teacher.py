# docs/dev-notes/2026-11-28-flesh-reference-still/render_net_teacher.py
#
# THE FLESH NET'S TEACHER. For every frame make_net_pairs.py prepared, path-trace the game's own surface with the
# layered flesh-and-blood material, and keep EACH LIGHT'S share of the picture apart (Cycles light groups): four white
# point lights at places drawn afresh for every frame, and an even white surround. So one render gives five lessons,
# each "this surface under this one light", in linear light. That is what lets the game's own lights drive the network.
#
# Writes <frame>/target.npz: lights (4, H, W, 3), amb (H, W, 3), pos (4, 3; game world), power (4; watts), and once
# <root>/calib.json: the radiance a white surface facing a 1 W point light 1 m away reads (the trainer divides by it).
#
#   blender --background --python docs/dev-notes/2026-11-28-flesh-reference-still/render_net_teacher.py -- .lab-tmp/neural/netset [samples=192] [--redo] [--only w0/c0]
#
# NIGHTMARE TEACHERS (2026-11-30): --look wax (net_looks.py) wears another material over the same stored frames and
# writes target-<look>.npz beside target.npz; --stride 2 renders every second texel each way (a quarter of the work,
# and still far more lessons than the trainer draws); --preview <png> also saves the first frame under its rig.
import glob
import json
import math
import os
import sys

import bpy
import numpy as np
from mathutils import Matrix, Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from exr_read import read_exr  # noqa: E402

argv = sys.argv[sys.argv.index('--') + 1:]
ROOT = argv[0]
SAMPLES = int(argv[1]) if len(argv) > 1 and not argv[1].startswith('--') else 192
ONLY = argv[argv.index('--only') + 1] if '--only' in argv else None
LOOK = argv[argv.index('--look') + 1] if '--look' in argv else None
STRIDE = int(argv[argv.index('--stride') + 1]) if '--stride' in argv else 1
PREVIEW = argv[argv.index('--preview') + 1] if '--preview' in argv else None
TARGET = f'target-{LOOK}.npz' if LOOK else 'target.npz'
look_fn = None
if LOOK:
    from net_looks import LOOKS  # noqa: E402
    look_fn = LOOKS[LOOK]
SLAB, QUAD_JUMP, NL = 0.05, 0.035, 4
T = Matrix(((1, 0, 0, 0), (0, 0, -1, 0), (0, 1, 0, 0), (0, 0, 0, 1)))


def to_blender(v):
    return np.stack([v[..., 0], -v[..., 2], v[..., 1]], -1)


for o in list(bpy.data.objects):
    bpy.data.objects.remove(o, do_unlink=True)
scene = bpy.context.scene
layer = scene.view_layers[0]
cam_data = bpy.data.cameras.new('cam'); cam_data.sensor_fit = 'VERTICAL'; cam_data.clip_start, cam_data.clip_end = 0.05, 50
cam = bpy.data.objects.new('cam', cam_data); scene.collection.objects.link(cam); scene.camera = cam

groups = [f'l{i}' for i in range(NL)] + ['amb']
for g in groups:
    layer.lightgroups.add(name=g) if hasattr(layer.lightgroups, 'add') else layer.lightgroups.new(name=g)
lights = []
for i in range(NL):
    ld = bpy.data.lights.new(f'l{i}', 'POINT'); ld.color = (1, 1, 1); ld.shadow_soft_size = 0.06
    lo = bpy.data.objects.new(f'l{i}', ld); scene.collection.objects.link(lo); lo.lightgroup = f'l{i}'
    lights.append(lo)
world = bpy.data.worlds.new('w'); scene.world = world; world.use_nodes = True
world.node_tree.nodes['Background'].inputs[0].default_value = (1, 1, 1, 1)
world.node_tree.nodes['Background'].inputs[1].default_value = 1.0
world.lightgroup = 'amb'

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
bsdf.inputs['Coat Roughness'].default_value = 0.06
bsdf.inputs['Coat IOR'].default_value = 1.36
if LOOK:
    # A look's own channels (net_looks.py extra): metallic, an oil film's thickness, the coat's roughness.
    ex = nt.nodes.new('ShaderNodeSeparateXYZ'); nt.links.new(attr('extra', 'Vector'), ex.inputs[0])
    nt.links.new(ex.outputs['X'], bsdf.inputs['Metallic'])
    nt.links.new(ex.outputs['Y'], bsdf.inputs['Thin Film Thickness'])
    nt.links.new(ex.outputs['Z'], bsdf.inputs['Coat Roughness'])
    bsdf.inputs['Thin Film IOR'].default_value = 1.45

scene.render.engine = 'CYCLES'
prefs = bpy.context.preferences.addons['cycles'].preferences
try:
    prefs.compute_device_type = 'METAL'; prefs.get_devices()
    for dv in prefs.devices:
        dv.use = True
    scene.cycles.device = 'GPU'
except Exception as ex:
    print('no GPU:', ex)
scene.cycles.use_denoising = False
scene.cycles.max_bounces = 8
scene.render.use_persistent_data = True
st = scene.render.image_settings
try:
    st.media_type = 'MULTI_LAYER_IMAGE'
except Exception:
    pass
st.file_format = 'OPEN_EXR_MULTILAYER'
st.exr_codec = 'NONE'
st.color_depth = '16'


def render(path, w, h, samples):
    scene.cycles.samples = samples
    scene.render.resolution_x, scene.render.resolution_y, scene.render.resolution_percentage = w, h, 100
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)
    ch = read_exr(path)
    os.remove(path)

    def group(g):
        names = [n for n in ch if f'Combined_{g}.' in n]
        assert len(names) >= 3, (g, sorted(ch))
        return np.stack([ch[next(n for n in names if n.endswith('.' + c))] for c in 'RGB'], -1)

    return {g: group(g) for g in groups}


# ---- once: what a white surface facing a 1 W light at 1 m reads, and what it reads under the surround
calib_path = f'{ROOT}/calib.json'
if not os.path.exists(calib_path):
    bpy.ops.mesh.primitive_plane_add(size=4)
    plane = bpy.context.active_object
    pm = bpy.data.materials.new('white'); pm.use_nodes = True
    pb = pm.node_tree.nodes['Principled BSDF']
    pb.inputs['Base Color'].default_value = (1, 1, 1, 1); pb.inputs['Roughness'].default_value = 1.0
    pb.inputs['Specular IOR Level'].default_value = 0.0
    plane.data.materials.append(pm)
    cam.matrix_world = Matrix.Translation((0, 0, 1.0)); cam_data.angle_y = math.radians(20)
    lights[0].location = (0, 0, 1.0); lights[0].data.energy = 100.0
    for lo in lights[1:]:
        lo.location = (0, 0, 5); lo.data.energy = 0.0
    px = render(f'{ROOT}/calib.exr', 64, 64, 256)
    c = float(px['l0'][28:36, 28:36].mean()) / 100.0
    a = float(px['amb'][28:36, 28:36].mean())
    json.dump(dict(white_per_watt_at_1m=c, white_under_surround=a), open(calib_path, 'w'))
    print('CALIB', c, 'vs 1/(4 pi^2) =', 1 / (4 * math.pi ** 2), 'surround', a, flush=True)
    bpy.data.objects.remove(plane, do_unlink=True)
calib = json.load(open(calib_path))

obj = None
frames = sorted(glob.glob(f'{ROOT}/w*/c*/ch.npz'))
if ONLY:
    frames = [p for p in frames if f'/{ONLY}/' in p]
for k, path in enumerate(frames):
    d = os.path.dirname(path)
    out = os.path.join(d, TARGET)
    if os.path.exists(out) and '--redo' not in argv:
        continue
    z = np.load(path)
    C, P = z['C'], z['P']
    z = {n: z[n][::STRIDE, ::STRIDE] for n in ('hit', 'pw', 'feat', 'nb', 'nc', 'albedo', 'params')}
    if look_fn:
        la, lp, lx, lc = look_fn(z['feat'].astype(np.float32))
        z['albedo'], z['params'], z['extra'] = la, lp, lx
        bsdf.inputs['Subsurface Radius'].default_value = lc['radius']
    hit, pw = z['hit'], z['pw'].astype(np.float64)
    H, W = hit.shape
    eye = C[:3, 3]
    ray = pw - eye; dist = np.linalg.norm(ray, axis=-1); ray /= np.maximum(dist, 1e-9)[..., None]
    idx = -np.ones((H, W), dtype=np.int64); idx[hit] = np.arange(int(hit.sum())); nv = int(hit.sum())
    a, b, c, e4 = idx[:-1, :-1], idx[:-1, 1:], idx[1:, 1:], idx[1:, :-1]
    dq = np.stack([dist[:-1, :-1], dist[:-1, 1:], dist[1:, 1:], dist[1:, :-1]], -1)
    ok = (a >= 0) & (b >= 0) & (c >= 0) & (e4 >= 0) & ((dq.max(-1) - dq.min(-1)) < QUAD_JUMP)
    fq = np.stack([a[ok], e4[ok], c[ok], b[ok]], -1)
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
    if look_fn:
        put('extra', 'FLOAT_VECTOR', z['extra'][hit])
    mesh.materials.append(mat)
    old = obj
    obj = bpy.data.objects.new('flesh', mesh); scene.collection.objects.link(obj)
    if old is not None:
        om = old.data; bpy.data.objects.remove(old, do_unlink=True); bpy.data.meshes.remove(om)

    cam.matrix_world = T @ Matrix(C.tolist())
    cam_data.angle_y = 2 * math.atan(1 / P[1, 1])
    # Where the lights hang, in the game's world: one near the eye (the player's torch), three anywhere over the
    # front and sides of the body.
    wset, wcam = int(os.path.basename(os.path.dirname(d))[1:]), int(os.path.basename(d)[1:])
    rng = np.random.default_rng(7000 + wset * 100 + wcam)
    body = np.median(pw[hit], 0)
    right, up, back = C[:3, 0], C[:3, 1], C[:3, 2]
    pos = [eye + right * rng.uniform(-0.35, 0.35) + up * rng.uniform(-0.1, 0.35) + back * rng.uniform(-0.1, 0.2)]
    toeye = eye - body; toeye[1] = 0; toeye /= np.linalg.norm(toeye)
    for _ in range(NL - 1):
        az, el, r = math.radians(rng.uniform(-95, 95)), math.radians(rng.uniform(-25, 70)), rng.uniform(0.7, 2.0)
        flat = np.array([toeye[0] * math.cos(az) + toeye[2] * math.sin(az), 0.0, -toeye[0] * math.sin(az) + toeye[2] * math.cos(az)])
        pos.append(body + (flat * math.cos(el) + np.array([0.0, math.sin(el), 0.0])) * r)
    pos = np.array(pos)
    # Strong enough that a white surface at the body would read about 1 under each.
    power = ((pos - body) ** 2).sum(-1) / calib['white_per_watt_at_1m']
    for lo, pp, pwr in zip(lights, pos, power):
        lo.location = Vector(to_blender(pp).tolist()); lo.data.energy = float(pwr)
    px = render(os.path.join(d, 'target.exr'), W, H, SAMPLES)
    np.savez_compressed(out, lights=np.stack([px[f'l{i}'] for i in range(NL)]).astype(np.float16), amb=px['amb'].astype(np.float16),
                        pos=pos, power=power, stride=STRIDE)
    if PREVIEW and k == 0:
        # The frame under a rig: the light by the eye in warm white, a second in red, a little surround. Display-encoded.
        d2 = ((pos[:, None, None, :] - pw[None]) ** 2).sum(-1)
        white = calib['white_per_watt_at_1m'] * power[:, None, None] / np.maximum(d2, 1e-6)
        unit_l = [px[f'l{i}'] / white[i][..., None] for i in range(NL)]
        img = unit_l[0] * np.array([1.0, 0.96, 0.9]) * 0.9 + unit_l[1] * np.array([1.0, 0.2, 0.15]) * 0.6 \
            + px['amb'] / calib['white_under_surround'] * np.array([0.05, 0.05, 0.06])
        img = (np.clip(img * hit[..., None], 0, 1) ** (1 / 2.2) * 255).astype(np.uint8)
        pim = bpy.data.images.new('preview', W, H)
        pim.pixels.foreach_set(np.concatenate([img[::-1] / 255.0, np.ones((H, W, 1))], -1).astype(np.float32).ravel())
        pim.filepath_raw, pim.file_format = PREVIEW, 'PNG'
        scene.view_settings.view_transform = 'Standard'
        pim.save()
    print(f'TEACHER {k + 1}/{len(frames)} {out}', flush=True)
print('TEACHER done')
