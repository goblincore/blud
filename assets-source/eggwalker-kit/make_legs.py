# Egg walker legs: heavy reverse-jointed struts of blackened scrap, overgrown with roots (common.py says the look).
# Run inside Blender after kit_sculpt.py, butcher_common.py and common.py; set PARTS first to rebuild a subset.
# The zigzag is the .blob's rest pose (eggwalker.blob, THE LEG): femur forward to the knee, tibia raked back to the
# hock, a long metatarsal down to the toes. The concept (milky55-s7) has thick dark legs and toes that splay like
# roots; the r8 pick had gear-like knee hubs, so every joint is a toothed drum.
import bpy, math
from mathutils import Vector

try:
    PARTS
except NameError:
    PARTS = {'thigh', 'shin', 'meta', 'hubs', 'toes', 'pistons', 'roots'}

HIP, KNEE, HOCK, TOE = JV['hip'], JV['knee'], JV['hock'], JV['toe']
X = Vector((1, 0, 0)); UP = Vector((0, 0, 1))
SCRAP = dict(material='iron', voxel=0.004, noise=0.003, noise_scale=0.05)


def strut(F, t0, t1, r0, r1, name='core', n=30):
    pts = [F.h + F.u * (F.L * (t0 + (t1 - t0) * i / n)) for i in range(n + 1)]
    tube(name, pts, [r0 + (r1 - r0) * i / n for i in range(n + 1)], segs=16)


def plate(F, name, t0, t1, ph0, ph1, r, thick=0.012):
    """A scrap plate wrapped part way round a bone, its edges rolled."""
    _, P, N = bone_shell(name, F, t0, t1, ph0, ph1, r, r, thick, nu=30, nv=30)
    edge_lips(P, N, 0.0055, n=40)
    return P, N


def bolts(P, N, name, us, vs, size=0.0085):
    for i, u in enumerate(us):
        for j, v in enumerate(vs):
            ball(f'{name}{i}_{j}', P(u, v) + N(u, v) * 0.002, size)


# ---------------------------------------------------------------- thigh: the femur strut, a front plate, a side plate
if 'thigh' in PARTS:
    drop(['thigh.l|strut', 'thigh.r|strut']); clear_work()
    F = BoneFrame(HIP, KNEE)
    strut(F, 0.10, 1.0, 0.070, 0.058)
    P, N = plate(F, 'plate', 0.16, 0.88, D(-80), D(80), lambda t: 0.080 - 0.012 * t)
    bolts(P, N, 'bolt', (0.06, 0.94), (0.1, 0.5, 0.9))
    P2, N2 = plate(F, 'plate2', 0.28, 0.72, D(70), D(160), lambda t: 0.094 - 0.012 * t, 0.010)
    bolts(P2, N2, 'bolt2', (0.08, 0.92), (0.2, 0.8))
    for t in (0.12, 0.93):
        ring(f'band{t}', F.h + F.u * (F.L * t), F.u, 0.073 - 0.012 * t, 0.0075)
    finish('thigh', 'thigh.l|strut', 6000, **SCRAP)

# ---------------------------------------------------------------- shin: the tibia raked back, a calf plate and rebar spurs
if 'shin' in PARTS:
    drop(['shin.l|strut', 'shin.r|strut']); clear_work()
    F = BoneFrame(KNEE, HOCK)
    strut(F, 0.08, 0.96, 0.060, 0.050)
    P, N = plate(F, 'plate', 0.14, 0.86, D(110), D(250), lambda t: 0.070 - 0.010 * t)
    bolts(P, N, 'bolt', (0.06, 0.94), (0.15, 0.5, 0.85))
    for t in (0.10, 0.50, 0.93):
        ring(f'band{t}', F.h + F.u * (F.L * t), F.u, 0.063 - 0.010 * t, 0.0065)
    for i, t in enumerate((0.28, 0.48, 0.68)):                   # broken rebar raking down the back of the calf
        horn(f'sp{i}', F.at(t, D(180), 0.068, 0.068), -F.f + F.u * 1.2, F.s, 0.05 + 0.015 * i, 0.010, curl=-0.4)
    finish('shin', 'shin.l|strut', 5500, **SCRAP)

# ---------------------------------------------------------------- metatarsal: a long strut, plated in front
if 'meta' in PARTS:
    drop(['foot.l|strut', 'foot.r|strut']); clear_work()
    F = BoneFrame(HOCK, TOE)
    strut(F, 0.08, 0.90, 0.048, 0.040)
    P, N = plate(F, 'plate', 0.14, 0.80, D(-70), D(70), lambda t: 0.057 - 0.008 * t, 0.010)
    bolts(P, N, 'bolt', (0.06, 0.94), (0.2, 0.8))
    for t in (0.12, 0.84):
        ring(f'band{t}', F.h + F.u * (F.L * t), F.u, 0.050 - 0.008 * t, 0.006)
    finish('meta', 'foot.l|strut', 4000, **SCRAP)

# ---------------------------------------------------------------- hubs: a toothed drum at every joint
if 'hubs' in PARTS:
    for bone, J0, r, w, nt in (('thigh', HIP, 0.105, 0.15, 14), ('shin', KNEE, 0.088, 0.14, 12), ('foot', HOCK, 0.072, 0.12, 10)):
        drop([f'{bone}.l|hub', f'{bone}.r|hub']); clear_work()
        a = J0 - X * (w / 2); b = J0 + X * (w / 2)
        tube('drum', [a.lerp(b, i / 6) for i in range(7)], [r] * 7, segs=28)
        ring('rimo', b, X, r * 0.90, 0.010); ring('rimi', a, X, r * 0.90, 0.010)
        teeth_ring('tooth', J0, X, r + 0.004, nt, 0.019)
        ball('cap', b + X * 0.012, 1.0, 0.030, r * 0.55, r * 0.55)
        ball('nut', b + X * 0.040, 0.020)
        teeth_ring('stud', b + X * 0.030, X, r * 0.38, 6, 0.008)
        finish(bone + 'hub', f'{bone}.l|hub', 3500, material='iron', voxel=0.0035, noise=0.002, noise_scale=0.05)

# ---------------------------------------------------------------- toes: claws and roots splayed on the ground
if 'toes' in PARTS:
    drop(['foot.l|toes', 'foot.r|toes']); clear_work()
    base = TOE + UP * 0.022
    ball('palm', base + Vector((0, -0.01, 0.0)), 1.0, 0.060, 0.060, 0.034)
    for i, sx in enumerate((-1, 0, 1)):                           # three forward claws, curling down into the floor
        d = Vector((sx * 0.45, -1, 0.05)).normalized()
        horn(f'claw{i}', base + d * 0.035, d, X if sx == 0 else Vector((math.cos(sx * 0.4), sx * math.sin(0.4), 0)), 0.22 if sx == 0 else 0.18, 0.030, curl=0.75)
    horn('heel', base + Vector((0, 0.035, 0)), Vector((0, 1, 0.05)), X, 0.14, 0.026, curl=-0.7)
    for k in range(6):                                            # thin roots splaying from the palm, the concept's
        a = math.radians(-150 + k * 60 + (11 if k % 2 else -7))   # root-like feet
        d = Vector((math.sin(a), -math.cos(a), 0.15))
        horn(f'root{k}', base + d.normalized() * 0.04, d, Vector((d.y, -d.x, 0)).normalized(), 0.12 + 0.05 * (k % 3), 0.011, curl=-0.6)
    finish('toes', 'foot.l|toes', 4500, flatten=0.0, **SCRAP)

# ---------------------------------------------------------------- pistons: a ram down the front of the thigh, one behind the shin
if 'pistons' in PARTS:
    drop(['thigh.l|piston', 'thigh.r|piston', 'thigh.l|rod', 'thigh.r|rod', 'shin.l|piston', 'shin.r|piston', 'shin.l|rod', 'shin.r|rod'])
    for bone, F, ph, t0, t1, t2, r, off in (('thigh', BoneFrame(HIP, KNEE), D(-20), 0.10, 0.58, 0.86, 0.024, 0.105),
                                            ('shin', BoneFrame(KNEE, HOCK), D(160), 0.12, 0.58, 0.86, 0.021, 0.090)):
        clear_work()
        top = F.at(t0, ph, off, off); bot = F.at(t1, ph, off * 0.9, off * 0.9); rodend = F.at(t2, ph, off * 0.75, off * 0.75)
        n = 20; ax = (bot - top).normalized()
        tube('body', [top.lerp(bot, i / n) for i in range(n + 1)], [r * (1.0 - 0.15 * (i / n)) for i in range(n + 1)], segs=14)
        for k in range(3):
            ring(f'rib{k}', top.lerp(bot, 0.2 + 0.25 * k), ax, r * (1.02 - 0.03 * k), 0.005)
        ball('mount', top - ax * 0.010, r * 1.3)
        ball('gland', bot, r * 0.8)
        finish(bone + 'piston', f'{bone}.l|piston', 1400, material='iron', voxel=0.003, noise=0.0015)
        rod = tube('rod', [bot.lerp(rodend, i / 8) for i in range(9)], [r * 0.42] * 9, segs=10)
        plain_part(rod, 'chrome', f'{bone}.l|rod')

# ---------------------------------------------------------------- roots: sinew wound round every segment, the flesh taking the machine
if 'roots' in PARTS:
    drop(['thigh.l|roots', 'thigh.r|roots', 'shin.l|roots', 'shin.r|roots', 'foot.l|roots', 'foot.r|roots'])
    for bone, F, rr, k in (('thigh', BoneFrame(HIP, KNEE), lambda t: 0.090 - 0.012 * t, 3),
                           ('shin', BoneFrame(KNEE, HOCK), lambda t: 0.076 - 0.010 * t, 3),
                           ('foot', BoneFrame(HOCK, TOE), lambda t: 0.062 - 0.008 * t, 2)):
        clear_work()
        for j in range(k):
            turns = 0.6 + 0.35 * j
            pts = helix(F, 0.08 + 0.05 * j, 0.90 - 0.04 * j, turns, rr, rr, 0.002 + 0.004 * j, n=90, phase=D(70 + 130 * j))
            # a slow wobble off the helix so they read as grown, not wound by a machine
            pts = [p + (p - (F.h + F.u * F.u.dot(p - F.h))).normalized() * 0.006 * math.sin(9.0 * i / 90 + j) for i, p in enumerate(pts)]
            tube(f'root{j}', pts, [0.010 - 0.003 * j + 0.003 * math.sin(math.pi * i / 90) for i in range(91)], segs=8)
        o = fuse('roots', voxel=0.0028, smooth=(0.5, 3), noise=0.0015, noise_scale=0.02)
        decimate(o, 2500)
        plain_part(o, 'hose', f'{bone}.l|roots')
