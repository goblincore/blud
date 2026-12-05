# Egg walker frame: the black scrap the egg sits in, and the roots crawling up it (common.py says the look). All on
# `pelvis`, which rides rigid (eggwalker.blob), so the frame, the egg and the guns never move against each other.
#   yoke    the hip axle through both hip drums, a keel under the cradle front to back, a block under the belly
#   claws   ribs of scrap rising from the yoke up both flanks of the egg, ending in claws that dig into the shell,
#           tied by a rail along each side: the concept's "black frame gripping the egg"
#   tangle  roots and sinew crawling up over the egg's lower half from the cradle
import bpy, math, random
from mathutils import Vector

try:
    PARTS
except NameError:
    PARTS = {'yoke', 'claws', 'tangle'}

X = Vector((1, 0, 0)); UP = Vector((0, 0, 1)); FWD = Vector((0, -1, 0))
SCRAP = dict(material='iron', noise=0.003, noise_scale=0.05)
RIB_ZF = (-0.70, -0.30, 0.10, 0.48)     # where the ribs cross the egg, rear to nose
RIB_TOP = (58, 50, 50, 62)              # how far up each rib climbs (deg from the top; the side is 90)

# ---------------------------------------------------------------- yoke
if 'yoke' in PARTS:
    drop(['pelvis|yoke']); clear_work()
    tube('axle', [bv(-0.31, 1.43, 0).lerp(bv(0.31, 1.43, 0), i / 20) for i in range(21)], [0.050] * 21, segs=20)
    for sx in (-1, 1):
        ring(f'collar{sx}', bv(sx * 0.17, 1.43, 0), X, 0.058, 0.009)
    keel = [bv(0, 1.37 - 0.05 * math.sin(math.pi * i / 30), -0.44 + 0.88 * i / 30) for i in range(31)]
    tube('keel', keel, [0.040 + 0.012 * math.sin(math.pi * i / 30) for i in range(31)], segs=16)
    ball('block', bv(0, 1.38, 0.02), 1.0, 0.15, 0.13, 0.075)
    teeth_ring('bolt', bv(0, 1.38, 0.02) + UP * 0.07, UP, 0.09, 8, 0.011)
    for i in range(5):                                            # ribs welded under the keel
        z = -0.32 + 0.16 * i
        ring(f'kring{i}', bv(0, 1.37 - 0.05 * math.sin(math.pi * (z + 0.44) / 0.88), z), FWD, 0.048, 0.007)
    for sx in (-1, 1):                                            # the rib roots: a spar out from the axle each side
        sp = [bv(sx * 0.20, 1.44, -0.52).lerp(bv(sx * 0.20, 1.44, 0.36), i / 24) for i in range(25)]
        tube(f'side{sx}', sp, [0.032] * 25, segs=14)
    finish('yoke', 'pelvis|yoke', 6000, mirror=False, voxel=0.0045, **SCRAP)

# ---------------------------------------------------------------- claws
if 'claws' in PARTS:
    drop(['pelvis|claws']); clear_work()
    for sx in (-1, 1):
        for i, (zf, top) in enumerate(zip(RIB_ZF, RIB_TOP)):
            z = EGG_C[2] + EGG_R[2] * zf
            angs = [math.radians(168 - (168 - top) * k / 28) for k in range(29)]
            pts = [egg_at(zf, sx * a, 1.05) for a in angs]
            base = bv(sx * 0.20, 1.44, max(-0.52, min(0.36, z)))
            lead = [base.lerp(pts[0], k / 6) for k in range(6)]
            path = lead + pts
            rad = [0.032 - 0.018 * k / (len(path) - 1) for k in range(len(path))]
            tube(f'rib{sx}{i}', path, rad, segs=12)
            ball(f'knuckle{sx}{i}', base, 0.040)
            ball(f'knuckle2{sx}{i}', pts[0], 0.030)
            d0 = (pts[-1] - pts[-2]).normalized()
            horn(f'claw{sx}{i}', pts[-1], d0, Vector((0, -sx, 0)), 0.11, 0.016, curl=1.5)
            for k in (9, 18):                                     # barbs off the rib's back
                p = pts[k]; out = (p - bv(*EGG_C)).normalized()
                horn(f'barb{sx}{i}{k}', p + out * 0.01, out + UP * 0.3, Vector((0, -sx, 0)), 0.045, 0.009, curl=-0.6)
        rail = [egg_at(-0.80 + 1.40 * k / 40, sx * math.radians(118), 1.06) for k in range(41)]
        tube(f'rail{sx}', rail, [0.016 + 0.006 * math.sin(math.pi * k / 40) for k in range(41)], segs=10)
    finish('claws', 'pelvis|claws', 9000, mirror=False, voxel=0.005, **SCRAP)

# ---------------------------------------------------------------- tangle
if 'tangle' in PARTS:
    drop(['pelvis|tangle']); clear_work()
    rnd = random.Random(7)
    for k in range(14):
        sx = 1 if k % 2 else -1
        zf0 = rnd.uniform(-0.75, 0.62); zf1 = max(-0.85, min(0.80, zf0 + rnd.uniform(-0.25, 0.25)))
        a0 = math.radians(rnd.uniform(160, 176)); a1 = math.radians(rnd.uniform(70, 125))
        n = 40; ph = rnd.uniform(0, 6.28)
        pts = []
        for j in range(n + 1):
            u = j / n
            zf = zf0 + (zf1 - zf0) * u + 0.05 * math.sin(7 * u + ph)
            a = a0 + (a1 - a0) * u + 0.06 * math.sin(9 * u + 2 * ph)
            pts.append(egg_at(zf, sx * a, 1.022))
        tube(f'root{k}', pts, [0.010 - 0.006 * j / n + 0.002 * math.sin(13 * j / n + ph) for j in range(n + 1)], segs=8)
        if k % 3 == 0:                                             # a few fork
            m = n // 2
            fork = [pts[m]] + [egg_at(zf1 - 0.12 * u, sx * (a1 + math.radians(25) * u), 1.022) for u in (0.25, 0.5, 0.75, 1.0)]
            tube(f'fork{k}', fork, [0.006, 0.005, 0.004, 0.003, 0.002], segs=6)
    o = fuse('tangle', voxel=0.0028, smooth=(0.5, 3), noise=0.0015, noise_scale=0.02)
    decimate(o, 5000)
    plain_part(o, 'hose', 'pelvis|tangle', mirror=False)
