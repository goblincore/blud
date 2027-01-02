# Kiln: every hard part but the hands (make_hands.py), the teeth (../imp-kit/make_head.py:teeth) and the foot claws
# (../imp-kit/make_feet.py:claws with FOOT_SIZE).
#   horns   skull|horns        ox horns: straight OUT from the temples, then up. The imp's hook forward over his brow; these
#                              are the widest thing on the head and the read at 8 m (tips 2.04 m up, under a 2.4 m ceiling)
#   tusks   skull|tusks        two lower tusks outside the teeth
#   grate   spine|grate        the belly's furnace door: bone fangs from both lips of the split, meshed across the fire
#   fire    spine|fire         the fire behind them (forgeglow)
#   spines  spine|spines       a broken ridge down the hump
#   spikes  clavicle.l|spikes  three stubs on each shoulder
# Everything sits on the probed skin (skin.json: npx tsx scripts/imp-skin.ts kiln).
import bpy, math, random
from mathutils import Vector, Matrix

try:
    PARTS
except NameError:
    PARTS = {'horns', 'tusks', 'grate', 'fire', 'spines', 'spikes'}

R = random.Random(5)
UP = Vector((0, 0, 1)); BACK = Vector((0, 1, 0)); FWD = -BACK
HS = 1.25                                    # imp-kit/make_head.py: the skull is the imp's, at his size
SK0, SK1 = BONE['skull']; SKC = SK0.lerp(SK1, 0.30)


def ramp(roots, reach, a, b, power=1.0):
    return lambda co: (lambda u: tuple(x + (y - x) * u for x, y in zip(a, b)))(
        min(1.0, min((co - r).length for r in roots) / reach) ** power)


if 'horns' in PARTS:
    drop(['skull|horns']); clear_work(); roots = []
    for sx in (1, -1):
        base = SKC + bv(sx * 0.050, 0.070, 0.000) * HS
        out = Vector((sx, 0, 0)); d = (out * 1.0 + UP * 0.02 + BACK * 0.16).normalized()
        pts, rad = [], []; p = base.copy(); n = 34; L = 0.345; r0 = 0.037
        for i in range(n + 1):
            u = i / n; pts.append(p.copy()); rad.append(r0 * (1 - u ** 1.5) ** 0.9 * (1 - 0.25 * u) + 0.001)
            # Out for the first third, then round and up, leaning forward at the tip.
            turn = 0.0 if u < 0.25 else 0.105
            d = (d + (UP * 1.0 + FWD * 0.22) * turn).normalized(); p = p + d * (L / n)
        tube(f'horn{sx}', pts, rad, segs=16)
        for k in range(8):
            i = 2 + k * 2; t = (pts[i + 1] - pts[i]).normalized()
            ring(f'hr{sx}{k}', pts[i], t, rad[i] * 0.96, rad[i] * 0.085 + 0.0010)
        roots.append(base)
        print('HORN TIP', pts[-1])
    o = fuse('horns', voxel=0.0019, smooth=(0.5, 3), noise=0.0018, noise_scale=0.025)
    decimate(o, 3600)
    bake_ao(o, 'horn', gain=1.0, gamma=1.2, tint=(1, 1, 1))
    tint_ao(o, ramp(roots, 0.30, (0.045, 0.036, 0.030), (0.46, 0.37, 0.26), 1.7))
    install(o, 'skull|horns'); clear_work()

if 'tusks' in PARTS:
    drop(['skull|tusks']); clear_work(); roots = []
    for sx in (1, -1):
        p, n = skin('front', 'flesh', sx * 0.044, SKC.z - 0.050)
        d0 = (n * 0.75 + UP * 0.55 + Vector((sx * 0.55, 0, 0))).normalized()
        horn(f'tusk{sx}', p - n * 0.010, d0, d0.cross(UP).normalized(), 0.085, 0.0125, curl=1.1)
        roots.append(p)
    o = fuse('tusks', voxel=0.0011, smooth=(0.5, 2), noise=0.0004, noise_scale=0.012)
    decimate(o, 900)
    bake_ao(o, 'tooth', gain=1.0, gamma=1.0, tint=(1, 1, 1), ao_dist=0.02)
    tint_ao(o, ramp(roots, 0.05, (0.34, 0.22, 0.11), (0.84, 0.72, 0.42)))
    install(o, 'skull|tusks'); clear_work()

# The split: kiln.blob's dark slot (spine 0.34, half height 0.117, half width 0.040), its lips out to 0.075.
Y0, Y1, LIP = 1.070, 1.290, 0.058
FIRE_C = skin('front', 'torso', 0.0, 1.178)[0] + BACK * 0.006
LIGHT = [(FIRE_C + UP * z, 0.018, 0.9) for z in (-0.07, -0.02, 0.03, 0.08)]

if 'grate' in PARTS:
    drop(['spine|grate']); clear_work(); roots = []
    N_ = 8
    for k in range(N_):
        v = (k + 0.5) / N_; sx = 1 if k % 2 else -1
        y = Y0 + (Y1 - Y0) * v
        open_ = math.sin(math.pi * min(1, max(0, v))) ** 0.6     # the split narrows to a point at each end
        x0, x1 = LIP * (0.45 + 0.55 * open_) + 0.010, -0.016 * open_
        rise = R.uniform(-0.010, 0.010); pts, rad = [], []
        for i in range(21):
            u = i / 20; x = x0 + (x1 - x0) * u
            p, n = skin('front', 'torso', sx * x, y + rise * u)
            # Rooted under the lip, arched out over the fire, its point turned back in.
            e = min(1.0, u / 0.35); off = -0.014 + 0.030 * e * e * (3 - 2 * e) - 0.012 * max(0, u - 0.6) / 0.4
            pts.append(p + n * off); rad.append((0.0125 if k % 3 else 0.0150) * (0.6 + 0.4 * open_) * (1 - u ** 1.6) ** 0.8 + 0.0010)
        tube(f'fang{k}', pts, rad, segs=12); roots.append(pts[0])
    o = fuse('grate', voxel=0.0013, smooth=(0.5, 3), noise=0.0010, noise_scale=0.018)
    decimate(o, 3200)
    bake_ao(o, 'impclaw', gain=1.0, gamma=1.2, tint=(1, 1, 1))
    tint_ao(o, ramp(roots, 0.055, (0.10, 0.018, 0.015), (0.40, 0.30, 0.19)))
    glow_bake(o, LIGHT, 0.050, 2.0, 0.25)
    install(o, 'spine|grate'); clear_work()

if 'fire' in PARTS:
    drop(['spine|fire']); clear_work()
    o = ball('fire', Vector(), 1.0)
    for v in o.data.vertices:
        c = v.co.copy(); w = 0.044 * (1 - 0.35 * abs(c.z))
        y = 1.178 + c.z * 0.104
        v.co = skin('front', 'torso', 0.0, y)[0] + Vector((c.x * w, c.y * 0.010 + 0.004, 0))
    plain_part(o, 'forgeglow', 'spine|fire', mirror=False)

if 'spines' in PARTS:
    drop(['spine|spines']); clear_work(); roots = []
    ROWS = [(0, 1.10, 0.05, 0.016), (0, 1.17, 0.065, 0.018), (0, 1.245, 0.085, 0.021), (0, 1.325, 0.115, 0.026),
            (0, 1.41, 0.135, 0.029), (0, 1.495, 0.115, 0.026), (0, 1.57, 0.075, 0.020)]
    ROWS += [(s * x, y, L, r) for s in (1, -1) for x, y, L, r in ((0.085, 1.37, 0.07, 0.019), (0.10, 1.46, 0.08, 0.020), (0.095, 1.54, 0.055, 0.016))]
    for k, (x, y, L, r0) in enumerate(ROWS):
        p, n = skin('back', 'torso', x, y)
        d0 = (n + UP * 0.95 + Vector((x * 2.0, 0, 0))).normalized()
        horn(f'sp{k}', p - n * 0.012, d0, Vector((-1, 0, 0)), L * R.uniform(0.9, 1.1) + 0.012, r0, curl=0.55)
        ring(f'spc{k}', p - n * 0.001, n, r0 * 1.02, r0 * 0.28, segs=24)
        roots.append(p)
    o = fuse('spines', voxel=0.0021, smooth=(0.5, 3), noise=0.0016, noise_scale=0.02)
    decimate(o, 3600)
    bake_ao(o, 'horn', gain=1.0, gamma=1.2, tint=(1, 1, 1))
    tint_ao(o, ramp(roots, 0.10, (0.06, 0.045, 0.038), (0.46, 0.37, 0.26), 1.3))
    install(o, 'spine|spines'); clear_work()

if 'spikes' in PARTS:
    drop(['clavicle.l|spikes', 'clavicle.r|spikes']); clear_work(); roots = []
    C0 = BONE['clavicle.l'][1]                 # the deltoid's middle (r 0.118 x 1.05 x 1.08)
    for k, (d, L, r0) in enumerate((((0.55, 0.20, 0.95), 0.095, 0.024), ((0.95, 0.30, 0.60), 0.075, 0.021), ((0.30, 0.75, 0.85), 0.075, 0.021))):
        d = Vector(d).normalized(); p = C0 + d * 0.116
        horn(f'spk{k}', p - d * 0.014, d, d.cross(BACK + UP * 0.3).normalized(), L + 0.014, r0, curl=0.45)
        ring(f'spkc{k}', p - d * 0.002, d, r0 * 1.0, r0 * 0.28, segs=24)
        roots.append(p)
    o = fuse('spikes', voxel=0.0018, smooth=(0.5, 3), noise=0.0014, noise_scale=0.02)
    decimate(o, 1300)
    bake_ao(o, 'horn', gain=1.0, gamma=1.2, tint=(1, 1, 1))
    tint_ao(o, ramp(roots, 0.085, (0.06, 0.045, 0.038), (0.46, 0.37, 0.26), 1.3))
    install(o, 'clavicle.l|spikes'); mirror_to_r(o, 'clavicle.r|spikes'); clear_work()
