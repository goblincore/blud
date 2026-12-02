# docs/dev-notes/2026-11-28-flesh-reference-still/build_still.py
#
# THE OFFLINE HALF OF THE FLESH REFERENCE STILL. Reads what capture.mjs dumped from a frozen game frame (depth,
# shading normal, wound masks, base colour, camera), rebuilds the visible surface as a mesh in Blender and path-traces
# it in Cycles from the game's camera with a layered flesh material:
#
#   skin     scattering, pores, mottling, a bruise ring round each wound
#   fat      the yellow lobed band under the lip of a crater
#   muscle   wet dark red with a fibre grain, on the crater floor
#   blood    a liquid layer: pools on the floors, runs from the lower lips, beads at the end of a run, spatter
#
# The surface is a RELIEF: one vertex a hit texel, pushed back along its ray into a closed slab so the scattering has
# a volume. There is no back of the body, so nothing can be lit from behind, and the mesh organs and bones the game
# draws as polygons are not in it. Good for "what could this frame's flesh look like"; not a whole character.
#
#   blender --background --python docs/dev-notes/2026-11-28-flesh-reference-still/build_still.py -- \
#     .lab-tmp/neural/still .lab-tmp/neural/still/reference.png [scale=2] [samples=256]
import json
import math
import sys

import bpy
import numpy as np
from mathutils import Matrix

argv = sys.argv[sys.argv.index('--') + 1:]
SRC, OUT = argv[0], argv[1]
SCALE = int(argv[2]) if len(argv) > 2 else 2
SAMPLES = int(argv[3]) if len(argv) > 3 else 256
SLAB = 0.05        # metres the relief is pushed back along the ray
MAX_DIST = 2.2     # texels farther than this are other bodies in the room
QUAD_JUMP = 0.035  # a quad whose corners span more depth than this is a silhouette, not a surface
rng = np.random.default_rng(7)

# ---------------------------------------------------------------- the game's buffers
meta = json.load(open(f'{SRC}/meta.json'))
W, H = meta['sizes']['base']['w'], meta['sizes']['base']['h']
P = np.array(meta['projection'], dtype=np.float64).reshape(4, 4).T
C = np.array(meta['camera'], dtype=np.float64).reshape(4, 4).T


def load(name):
    return np.fromfile(f'{SRC}/{name}.f32', dtype=np.float32).reshape(H, W, 4).astype(np.float64)


base = load('base')
nrm = load('normal')[..., :3]
masks = load('masks')[..., :3] - nrm          # (wm, wmRim + wmCav, cm)
depth = base[..., 3]
viewz = -P[2, 3] / (depth + P[2, 2])           # WebGPU clip depth (0..1) back to view z (negative ahead)
hit = (depth < 1.0) & (-viewz < MAX_DIST)
wm = np.clip(masks[..., 0], 0, 1) * hit
rim = np.clip(masks[..., 1], 0, 2) * hit

xs = ((np.arange(W) + 0.5) / W * 2 - 1)[None, :]
ys = (1 - (np.arange(H) + 0.5) / H * 2)[:, None]
pv = np.stack([xs / P[0, 0] * -viewz, ys / P[1, 1] * -viewz, viewz], -1)
pw = pv @ C[:3, :3].T + C[:3, 3]
eye = C[:3, 3]
ray = pw - eye
ray /= np.linalg.norm(ray, axis=-1, keepdims=True)


def to_blender(v):  # game: y up, -z ahead. Blender: z up.
    return np.stack([v[..., 0], -v[..., 2], v[..., 1]], -1)


# ---------------------------------------------------------------- image-space helpers
def blur(a, sigma):
    r = max(1, int(sigma * 3))
    k = np.exp(-0.5 * (np.arange(-r, r + 1) / sigma) ** 2)
    k /= k.sum()
    out = np.zeros_like(a)
    pad = np.pad(a, ((r, r), (0, 0)), mode='edge')
    for i, w in enumerate(k):
        out += w * pad[i:i + a.shape[0]]
    pad = np.pad(out, ((0, 0), (r, r)), mode='edge')
    out = np.zeros_like(a)
    for i, w in enumerate(k):
        out += w * pad[:, i:i + a.shape[1]]
    return out


def up(a, s):
    if s == 1:
        return a.copy()
    b = np.repeat(np.repeat(a, s, 0), s, 1)
    return blur(b, s * 0.6)


def smooth(x, lo, hi):
    t = np.clip((x - lo) / (hi - lo), 0, 1)
    return t * t * (3 - 2 * t)


def value_noise(shape, cell):
    gh, gw = shape[0] // cell + 3, shape[1] // cell + 3
    g = rng.random((gh, gw))
    yy = np.arange(shape[0]) / cell
    xx = np.arange(shape[1]) / cell
    y0, x0 = yy.astype(int), xx.astype(int)
    fy, fx = (yy - y0)[:, None], (xx - x0)[None, :]
    fy, fx = fy * fy * (3 - 2 * fy), fx * fx * (3 - 2 * fx)
    a = g[y0][:, x0]; b = g[y0][:, x0 + 1]; c = g[y0 + 1][:, x0]; d = g[y0 + 1][:, x0 + 1]
    return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy


# ---------------------------------------------------------------- how deep under the skin a texel lies
# The wound mask says WHETHER a texel is wounded; which layer it shows wants a depth. The march has one (the field
# before the wounds) but hands it out at no stop, so it is estimated here from the picture: a smooth surface through
# the body's distance from the eye that ignores whatever lies behind it (a robust low-pass), and the distance past it.
dist0 = -viewz
wgt = hit.astype(np.float64)
ref = dist0.copy()
for _ in range(6):
    den = blur(wgt, 20.0)
    ref = np.where(den > 1e-4, blur(dist0 * wgt, 20.0) / np.maximum(den, 1e-4), dist0)
    wgt = hit * np.exp(-np.clip(dist0 - ref, 0, None) / 0.004)
deep = np.clip((dist0 - ref) / 0.03, 0, 1) * hit * smooth(wm, 0.04, 0.15)     # 1 = 3 cm under the skin

# ---------------------------------------------------------------- masks at render resolution
S = SCALE
HH, WW = H * S, W * S
hit2 = up(hit.astype(np.float64), S) > 0.5
wm2 = up(wm, S)
deep2 = up(deep, S)
n2 = np.stack([up(nrm[..., i] * hit, S) for i in range(3)], -1)
n2 /= np.linalg.norm(n2, axis=-1, keepdims=True) + 1e-9
halo = np.clip(blur(wm2, 9.0 * S) * 1.6 - wm2 * 0.2, 0, 1) * hit2     # the skin round a wound
halo_wide = np.clip(blur(wm2, 22.0 * S) * 2.2, 0, 1) * hit2

# Where blood would run: gravity along the surface, projected to the screen (one step = one pixel).
g = np.array([0.0, -1.0, 0.0])
flow = g[None, None, :] - (n2 @ g)[..., None] * n2
fv = flow @ C[:3, :3]                       # world to view (rows of R^T)
fx, fy = fv[..., 0] * P[0, 0], -fv[..., 1] * P[1, 1]
fl = np.hypot(fx, fy) + 1e-9
fx, fy = fx / fl, fy / fl

# Pools: the floor of a crater, where its wall faces up.
pool = smooth(deep2, 0.3, 0.7) * smooth(n2[..., 1], 0.0, 0.45)
pool *= 0.55 + 0.45 * value_noise((HH, WW), 9 * S)

thick = np.zeros((HH, WW))


def stamp(cx, cy, r, t):
    x0, x1 = int(max(0, cx - 3 * r)), int(min(WW, cx + 3 * r + 1))
    y0, y1 = int(max(0, cy - 3 * r)), int(min(HH, cy + 3 * r + 1))
    if x0 >= x1 or y0 >= y1:
        return
    yy, xx = np.mgrid[y0:y1, x0:x1]
    d2 = ((xx - cx) ** 2 + (yy - cy) ** 2) / (r * r)
    # A flat-topped drop with a steep edge: liquid held by surface tension, not a soft smudge.
    prof = t * np.clip(1.25 - d2, 0, 1) ** 0.6
    np.maximum(thick[y0:y1, x0:x1], prof, out=thick[y0:y1, x0:x1])


# Runs: start on the lower lip of a crater, follow the flow, thin out, end in a bead.
lip = (wm2 > 0.3) & (np.roll(wm2, -5 * S, 0) < 0.18) & np.roll(hit2, -5 * S, 0)
cand = np.argwhere(lip)
runs = 0
if len(cand):
    picks = cand[rng.choice(len(cand), size=min(len(cand), 400), replace=False)]
    taken = []
    for (sy, sx) in picks:
        if any(abs(sx - tx) < 7 * S and abs(sy - ty) < 30 * S for tx, ty in taken):
            continue
        if runs >= 46:
            break
        taken.append((sx, sy)); runs += 1
        length = int(np.clip(rng.lognormal(math.log(55), 0.7), 14, 230) * S)
        w0 = rng.uniform(1.5, 3.2) * S
        x, y = float(sx), float(sy)
        left = False
        for i in range(length):
            xi, yi = int(round(x)), int(round(y))
            if not (0 <= xi < WW and 0 <= yi < HH) or not hit2[yi, xi]:
                break
            if wm2[yi, xi] < 0.15:
                left = True
            elif left and deep2[yi, xi] > 0.3:
                break                                   # ran into the next crater: it feeds that pool
            u = i / max(1, length - 1)
            width = w0 * (0.55 + 0.45 * (1 - u) ** 2)   # the trail narrows
            t = 0.75 - 0.25 * u
            if u > 0.86:                                # the bead at the end
                b = math.sin((u - 0.86) / 0.14 * math.pi)
                width = w0 * (0.55 + 0.85 * b); t = 0.8 + 0.2 * b
            stamp(x, y, width, t)
            x += fx[yi, xi] * 1.0 + rng.normal(0, 0.06)
            y += max(0.35, fy[yi, xi])
# Spatter: small drops thrown out round the wounds.
field = (halo_wide > 0.08) & hit2 & (wm2 < 0.25)
cand = np.argwhere(field)
if len(cand):
    for (sy, sx) in cand[rng.choice(len(cand), size=min(len(cand), 330), replace=False)]:
        stamp(sx, sy, rng.uniform(0.6, 2.4) * S * (1.6 if rng.random() < 0.08 else 1.0), rng.uniform(0.45, 0.9))
thick = np.maximum(thick, pool * 0.9) * hit2
thick = blur(thick, 0.7 * S)
# The stain: thin blood soaked into and smeared over the skin round the wet parts.
stain = np.clip(blur(thick, 5.0 * S) * 1.7 + halo * 0.55 * value_noise((HH, WW), 14 * S), 0, 1) * hit2
print(f'masks: {runs} runs, wounded {float((wm2 > 0.3).mean()):.3f} of the frame, blood {float((thick > 0.2).mean()):.3f}')

# ---------------------------------------------------------------- the relief mesh
idx = -np.ones((H, W), dtype=np.int64)
idx[hit] = np.arange(int(hit.sum()))
nv = int(hit.sum())
front = to_blender(pw[hit])
back = to_blender((pw + ray * SLAB)[hit])
dist = -viewz
a, b, c, d = idx[:-1, :-1], idx[:-1, 1:], idx[1:, 1:], idx[1:, :-1]
dq = np.stack([dist[:-1, :-1], dist[:-1, 1:], dist[1:, 1:], dist[1:, :-1]], -1)
ok = (a >= 0) & (b >= 0) & (c >= 0) & (d >= 0) & ((dq.max(-1) - dq.min(-1)) < QUAD_JUMP)
fq = np.stack([a[ok], d[ok], c[ok], b[ok]], -1)             # counter-clockwise seen from the eye
bq = fq[:, ::-1] + nv
# The slab's wall: every edge that only one front quad uses.
e = np.concatenate([fq[:, [0, 1]], fq[:, [1, 2]], fq[:, [2, 3]], fq[:, [3, 0]]])
key = np.sort(e, 1)
_, first, counts = np.unique(key[:, 0] * (nv + 1) + key[:, 1], return_index=True, return_counts=True)
be = e[first[counts == 1]]
wall = np.stack([be[:, 1], be[:, 0], be[:, 0] + nv, be[:, 1] + nv], -1)
verts = np.concatenate([front, back])
faces = np.concatenate([fq, bq, wall])
mesh = bpy.data.meshes.new('flesh')
mesh.vertices.add(len(verts)); mesh.vertices.foreach_set('co', verts.astype(np.float32).ravel())
mesh.loops.add(faces.size); mesh.loops.foreach_set('vertex_index', faces.astype(np.int32).ravel())
mesh.polygons.add(len(faces))
mesh.polygons.foreach_set('loop_start', np.arange(0, faces.size, 4, dtype=np.int32))
mesh.polygons.foreach_set('loop_total', np.full(len(faces), 4, dtype=np.int32))
mesh.update(); mesh.validate()
mesh.polygons.foreach_set('use_smooth', np.ones(len(mesh.polygons), dtype=bool))


def point_attr(name, kind, values):
    at = mesh.attributes.new(name, kind, 'POINT')
    at.data.foreach_set('vector' if kind == 'FLOAT_VECTOR' else 'color', np.concatenate([values, values]).astype(np.float32).ravel())


px = np.argwhere(hit)                                         # (row, col), the order idx was numbered in
uv = np.stack([(px[:, 1] + 0.5) / W, 1 - (px[:, 0] + 0.5) / H, np.zeros(nv)], -1)
point_attr('screen', 'FLOAT_VECTOR', uv)
point_attr('gnormal', 'FLOAT_VECTOR', to_blender(nrm[hit]))
point_attr('gbase', 'FLOAT_COLOR', np.concatenate([base[..., :3][hit], np.ones((nv, 1))], -1))
obj = bpy.data.objects.new('flesh', mesh)
print(f'mesh: {nv} texels, {len(fq)} quads, {len(be)} wall edges')


def image(name, chans):
    img = bpy.data.images.new(name, WW, HH, alpha=True, float_buffer=True, is_data=True)
    px4 = np.ones((HH, WW, 4), dtype=np.float32)
    for i, ch in enumerate(chans):
        px4[..., i] = ch
    img.pixels.foreach_set(px4[::-1].ravel())
    img.pack()
    return img


img_wound = image('wound', [wm2, halo, deep2])
img_blood = image('blood', [thick, stain, halo_wide])
np.save(f'{SRC}/masks-debug.npy', np.stack([wm2, deep2, thick, stain]).astype(np.float32))

# ---------------------------------------------------------------- scene
for o in list(bpy.data.objects):
    if o is not obj:
        bpy.data.objects.remove(o, do_unlink=True)
scene = bpy.context.scene
scene.collection.objects.link(obj)
T = Matrix(((1, 0, 0, 0), (0, 0, -1, 0), (0, 1, 0, 0), (0, 0, 0, 1)))
cam_data = bpy.data.cameras.new('cam')
cam_data.sensor_fit = 'VERTICAL'
cam_data.angle_y = 2 * math.atan(1 / P[1, 1])
cam_data.clip_start, cam_data.clip_end = 0.05, 50
cam = bpy.data.objects.new('cam', cam_data)
cam.matrix_world = T @ Matrix(C.tolist())
scene.collection.objects.link(cam)
scene.camera = cam


def light(name, kind, energy, colour, matrix=None, loc=None, aim=None, **kw):
    ld = bpy.data.lights.new(name, kind)
    ld.energy, ld.color = energy, colour
    for k, v in kw.items():
        setattr(ld, k, v)
    lo = bpy.data.objects.new(name, ld)
    if matrix is not None:
        lo.matrix_world = matrix
    else:
        lo.location = loc
        direction = (Matrix.Translation(aim).to_translation() - lo.location)
        lo.rotation_euler = direction.to_track_quat('-Z', 'Y').to_euler()
    scene.collection.objects.link(lo)
    return lo


body_c = to_blender(pw[hit].mean(0)[None])[0]
cam_m = T @ Matrix(C.tolist())
right, upv = cam_m.col[0].xyz, cam_m.col[1].xyz
# The game's flashlight sits at the eye. Here it is held a hand to the right and above, so the surface has shadows
# and the wet parts have highlights to show; a red light from the body's right stands in for the room's.
light('torch', 'SPOT', 62, (1.0, 0.96, 0.9), loc=cam_m.translation + right * 0.22 + upv * 0.16, aim=body_c,
      spot_size=math.radians(42), spot_blend=0.35, shadow_soft_size=0.025)
light('red', 'AREA', 22, (1.0, 0.16, 0.12), loc=body_c - right * 1.5 + upv * 0.25 + cam_m.col[2].xyz * 0.5, aim=body_c, size=0.9)
light('cool', 'AREA', 10, (0.55, 0.7, 1.0), loc=body_c + right * 1.3 + upv * 0.9 + cam_m.col[2].xyz * 0.9, aim=body_c, size=1.6)
world = bpy.data.worlds.new('w'); scene.world = world
world.use_nodes = True
world.node_tree.nodes['Background'].inputs[0].default_value = (0.006, 0.006, 0.008, 1)
# A wall behind, for the torch to land on as it does in the room.
bpy.ops.mesh.primitive_plane_add(size=8, location=body_c - cam_m.col[2].xyz * 1.7)
wall_o = bpy.context.active_object
wall_o.rotation_euler = cam.rotation_euler
wm_ = bpy.data.materials.new('wall'); wm_.use_nodes = True
wb = wm_.node_tree.nodes['Principled BSDF']
wb.inputs['Base Color'].default_value = (0.05, 0.047, 0.045, 1); wb.inputs['Roughness'].default_value = 0.85
wall_o.data.materials.append(wm_)

# ---------------------------------------------------------------- the flesh material
mat = bpy.data.materials.new('flesh'); mat.use_nodes = True
nt = mat.node_tree
N, Lk = nt.nodes, nt.links
bsdf = N['Principled BSDF']


def node(kind, **props):
    n = N.new(kind)
    for k, v in props.items():
        setattr(n, k, v)
    return n


def put(sock, v):
    if hasattr(v, 'is_linked') or isinstance(v, bpy.types.NodeSocket):
        Lk.new(v, sock)
    elif isinstance(v, (tuple, list)):
        sock.default_value = tuple(v) if len(sock.default_value) == len(v) else tuple(v) + (1,)
    else:
        sock.default_value = v


def math_(op, a, b=None, clamp=False):
    n = node('ShaderNodeMath', operation=op, use_clamp=clamp)
    put(n.inputs[0], a)
    if b is not None:
        put(n.inputs[1], b)
    return n.outputs[0]


def step(x, lo, hi):
    n = node('ShaderNodeMapRange', interpolation_type='SMOOTHSTEP')
    put(n.inputs['Value'], x); n.inputs['From Min'].default_value = lo; n.inputs['From Max'].default_value = hi
    return n.outputs['Result']


def mixc(a, b, f):
    n = node('ShaderNodeMix', data_type='RGBA')
    put(n.inputs['Factor'], f); put(n.inputs['A'], a); put(n.inputs['B'], b)
    return n.outputs['Result']


def mixf(a, b, f):
    n = node('ShaderNodeMix', data_type='FLOAT')
    put(n.inputs['Factor'], f); put(n.inputs['A'], a); put(n.inputs['B'], b)
    return n.outputs['Result']


def attr(name, out='Vector'):
    n = node('ShaderNodeAttribute', attribute_name=name)
    return n.outputs[out]


def tex(img, vec):
    n = node('ShaderNodeTexImage', image=img, interpolation='Cubic', extension='EXTEND')
    Lk.new(vec, n.inputs['Vector'])
    s = node('ShaderNodeSeparateColor')
    Lk.new(n.outputs['Color'], s.inputs[0])
    return s.outputs


def noise(vec, scale, detail=4.0, rough=0.55, out='Fac'):
    n = node('ShaderNodeTexNoise')
    Lk.new(vec, n.inputs['Vector'])
    n.inputs['Scale'].default_value = scale; n.inputs['Detail'].default_value = detail; n.inputs['Roughness'].default_value = rough
    return n.outputs[0 if out == 'Fac' else 1]


def bump(height, strength, distance, normal=None):
    n = node('ShaderNodeBump')
    put(n.inputs['Height'], height); n.inputs['Strength'].default_value = strength; n.inputs['Distance'].default_value = distance
    if normal is not None:
        Lk.new(normal, n.inputs['Normal'])
    return n.outputs['Normal']


screen = attr('screen')
pos = node('ShaderNodeNewGeometry').outputs['Position']
wr, hr, dr = tex(img_wound, screen)[:3]
br, sr, hwr = tex(img_blood, screen)[:3]
# Ragged layer edges: the wound mask pushed about by a fine noise before it is cut into bands.
wmn = math_('ADD', wr, math_('MULTIPLY', math_('SUBTRACT', noise(pos, 260.0, 3.0), 0.5), 0.16))
drn = math_('ADD', dr, math_('MULTIPLY', math_('SUBTRACT', noise(pos, 140.0, 3.0), 0.5), 0.14))
muscle_m = step(drn, 0.16, 0.32)                                  # from about 5 to 10 mm down
fat_m = step(drn, 0.03, 0.1)                                     # the band from about 1 mm down to the muscle
raw_m = step(wmn, 0.14, 0.32)                                    # skinned: the wet red under-skin between and round the craters
blood_m = step(br, 0.12, 0.3)

# skin
gbase = attr('gbase', 'Color')
skin = mixc(gbase, (0.60, 0.50, 0.42, 1), 0.55)
skin = mixc(skin, (0.42, 0.30, 0.36, 1), math_('MULTIPLY', step(noise(pos, 9.0, 3.0), 0.45, 0.8), 0.45))      # mottling
skin = mixc(skin, (0.50, 0.16, 0.20, 1), math_('MULTIPLY', hwr, 0.35))                                         # flushed round the wounds
skin = mixc(skin, (0.16, 0.04, 0.09, 1), math_('MULTIPLY', step(hr, 0.25, 0.95), 0.8))                         # the bruise at the lip
# fat
vadd = node('ShaderNodeVectorMath', operation='ADD'); Lk.new(pos, vadd.inputs[0])
vscl = node('ShaderNodeVectorMath', operation='SCALE'); Lk.new(noise(pos, 70.0, 3.0, 0.6, out='Color'), vscl.inputs[0]); vscl.inputs['Scale'].default_value = 0.006
Lk.new(vscl.outputs[0], vadd.inputs[1])
vor = node('ShaderNodeTexVoronoi', feature='DISTANCE_TO_EDGE'); Lk.new(vadd.outputs[0], vor.inputs['Vector']); vor.inputs['Scale'].default_value = 190.0; vor.inputs['Randomness'].default_value = 1.0
lob = step(vor.outputs['Distance'], 0.0, 0.3)
fat = mixc((0.66, 0.30, 0.12, 1), mixc((0.80, 0.52, 0.18, 1), (0.88, 0.70, 0.38, 1), noise(pos, 60.0)), lob)
raw = mixc((0.50, 0.10, 0.10, 1), (0.30, 0.03, 0.04, 1), step(noise(pos, 45.0, 4.0), 0.35, 0.75))
# muscle: a grain running down the body, wavering
sep = node('ShaderNodeSeparateXYZ'); Lk.new(pos, sep.inputs[0])
warp = math_('MULTIPLY', math_('SUBTRACT', noise(pos, 28.0, 2.0), 0.5), 0.02)
gx = math_('ADD', sep.outputs['X'], warp)
comb = node('ShaderNodeCombineXYZ'); put(comb.inputs[0], math_('MULTIPLY', gx, 900.0)); put(comb.inputs[1], math_('MULTIPLY', sep.outputs['Y'], 900.0)); put(comb.inputs[2], math_('MULTIPLY', sep.outputs['Z'], 22.0))
grain = noise(comb.outputs[0], 1.0, 2.0, 0.5)
muscle = mixc((0.20, 0.008, 0.012, 1), (0.52, 0.045, 0.04, 1), step(grain, 0.3, 0.75))
muscle = mixc(muscle, (0.06, 0.0, 0.004, 1), math_('MULTIPLY', step(dr, 0.55, 1.0), 0.75))                      # darker in the depth
# blood
blood = mixc((0.17, 0.003, 0.003, 1), (0.018, 0.0, 0.0, 1), step(br, 0.25, 0.8))

col = mixc(skin, raw, raw_m)
col = mixc(col, fat, fat_m)
col = mixc(col, muscle, muscle_m)
col = mixc(col, (0.15, 0.006, 0.008, 1), math_('MULTIPLY', sr, 0.8))                                         # the stain
col = mixc(col, blood, blood_m)
rough = mixf(mixf(mixf(mixf(0.46, 0.3, raw_m), 0.24, fat_m), 0.2, muscle_m), 0.035, blood_m)
rough = mixf(rough, 0.2, math_('MULTIPLY', sr, 0.5))
coat = mixf(mixf(mixf(mixf(0.08, 0.5, raw_m), 0.6, fat_m), 0.9, muscle_m), 1.0, blood_m)
sss_w = mixf(mixf(1.0, 0.9, muscle_m), 0.1, blood_m)
sss_s = mixf(mixf(mixf(0.011, 0.014, fat_m), 0.005, muscle_m), 0.002, blood_m)

gn = attr('gnormal')
nrm_n = bump(noise(pos, 700.0, 2.0), 0.25, 0.0004, gn)                                                         # pores
nrm_n = bump(math_('MULTIPLY', lob, fat_m), 0.5, 0.0012, nrm_n)                                                # fat lobes
nrm_n = bump(math_('MULTIPLY', grain, muscle_m), 0.6, 0.0009, nrm_n)                                           # fibres
nrm_n = bump(br, 1.0, 0.0022, nrm_n)                                                                           # the blood stands proud

put(bsdf.inputs['Base Color'], col)
put(bsdf.inputs['Roughness'], rough)
put(bsdf.inputs['Normal'], nrm_n)
bsdf.inputs['IOR'].default_value = 1.4
put(bsdf.inputs['Subsurface Weight'], sss_w)
bsdf.inputs['Subsurface Radius'].default_value = (1.0, 0.32, 0.18)
put(bsdf.inputs['Subsurface Scale'], sss_s)
put(bsdf.inputs['Coat Weight'], coat)
bsdf.inputs['Coat Roughness'].default_value = 0.035
bsdf.inputs['Coat IOR'].default_value = 1.36
put(bsdf.inputs['Coat Normal'], bump(br, 1.0, 0.0022, gn))
mesh.materials.append(mat)

# ---------------------------------------------------------------- render
scene.render.engine = 'CYCLES'
prefs = bpy.context.preferences.addons['cycles'].preferences
try:
    prefs.compute_device_type = 'METAL'; prefs.get_devices()
    for dv in prefs.devices:
        dv.use = True
    scene.cycles.device = 'GPU'
except Exception as ex:  # a machine with no GPU still renders
    print('no GPU:', ex)
scene.cycles.samples = SAMPLES
scene.cycles.use_denoising = True
scene.cycles.max_bounces = 8
scene.render.resolution_x, scene.render.resolution_y = WW, HH
scene.render.resolution_percentage = 100
scene.view_settings.view_transform = 'AgX'
try:
    scene.view_settings.look = 'AgX - Medium High Contrast'
except Exception:
    pass
scene.render.image_settings.file_format = 'PNG'
scene.render.filepath = OUT
bpy.ops.render.render(write_still=True)
if '--keep' in argv:
    bpy.ops.wm.save_as_mainfile(filepath=OUT.replace('.png', '.blend'))
print('rendered', OUT)
