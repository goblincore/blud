# Egg walker weapons and their MOUNTS (owner, 2026-12-05: "i would add additional more mechanical mesh elements for
# the weapon mounts"). All on `pelvis` (rigid). common.py says the look.
#   cannon  the concept's ribbed cannon under the egg's nose, pointing forward and a little down: a ribbed barrel,
#           a flared muzzle, a breech drum
#   mount   the cannon's cradle: cheek plates and a trunnion axle round the breech, two struts back to the yoke,
#           an elevation ram under the barrel, cables from the cradle into the breech
#   arm     the launcher's articulated arm: a clamp on the keel's tail, three struts and three toothed joints round
#           the egg's rear and up over it, a ram on the upper strut, cables sagging between the joints
#   pod     the launcher: a lumpy pod of wet flesh held in an iron band, a 3 x 3 grid of launch tubes in its face
# The cannon's muzzle is MotionProfile EGGWALKER_PROFILE.spit (motion-profile.ts): re-read it if the barrel moves.
import bpy, math, random
from mathutils import Vector

try:
    PARTS
except NameError:
    PARTS = {'cannon', 'mount', 'arm', 'pod'}

X = Vector((1, 0, 0)); Y = Vector((0, 1, 0)); UP = Vector((0, 0, 1))
SCRAP = dict(material='iron', noise=0.002, noise_scale=0.05)
BREECH, MUZZLE = bv(0, 1.57, 0.46), bv(0, 1.47, 0.98)
BAX = (MUZZLE - BREECH).normalized()
# The launcher arm's joints (blob coords): a clamp under the egg's rear, round behind it and up over it to the pod.
A0, SH, EL, WR = bv(0.14, 1.50, -0.58), bv(0.20, 1.64, -0.92), bv(0.24, 2.30, -0.90), bv(0.18, 2.50, -0.64)
POD = bv(0.16, 2.45, -0.40)


def barrel_at(u):
    return BREECH.lerp(MUZZLE, u)


# ---------------------------------------------------------------- cannon
if 'cannon' in PARTS:
    drop(['pelvis|cannon', 'pelvis|bore']); clear_work()
    n = 30
    tube('barrel', [barrel_at(0.05 + 0.95 * i / n) for i in range(n + 1)], [0.066 - 0.010 * i / n for i in range(n + 1)], segs=24)
    for k in range(10):                                           # the ribbing
        u = 0.22 + 0.068 * k
        ring(f'rib{k}', barrel_at(u), BAX, 0.068 - 0.010 * u, 0.0095)
    ring('bell', MUZZLE, BAX, 0.066, 0.017)
    ring('bell2', MUZZLE - BAX * 0.03, BAX, 0.064, 0.010)
    ball('breech', BREECH, 1.0, 0.095, 0.11, 0.095)
    ring('bring', BREECH + BAX * 0.06, BAX, 0.082, 0.012)
    teeth_ring('bstud', BREECH - BAX * 0.07, BAX, 0.055, 8, 0.012)
    finish('cannon', 'pelvis|cannon', 5000, mirror=False, voxel=0.0035, **SCRAP)
    bore = ball('bore', MUZZLE + BAX * 0.004, 1.0, 0.046, 0.046, 0.046)
    bore.scale = (1, 1, 1)
    plain_part(bore, 'void', 'pelvis|bore', mirror=False)

# ---------------------------------------------------------------- mount
if 'mount' in PARTS:
    drop(['pelvis|mount', 'pelvis|ramrod', 'pelvis|mountcables']); clear_work()
    tube('axle', [bv(-0.125, 1.56, 0.47).lerp(bv(0.125, 1.56, 0.47), i / 10) for i in range(11)], [0.024] * 11, segs=14)
    for sx in (-1, 1):
        ball(f'cheek{sx}', bv(sx * 0.105, 1.55, 0.47), 1.0, 0.022, 0.10, 0.085)
        ball(f'hub{sx}', bv(sx * 0.13, 1.56, 0.47), 1.0, 0.018, 0.045, 0.045)
        teeth_ring(f'nut{sx}', bv(sx * 0.13, 1.56, 0.47), X, 0.032, 6, 0.008)
        st = [bv(sx * 0.19, 1.44, 0.20).lerp(bv(sx * 0.11, 1.53, 0.44), i / 14) for i in range(15)]
        tube(f'strut{sx}', st, [0.026] * 15, segs=12)
        ball(f'foot{sx}', st[0], 0.036)
        ring(f'sband{sx}', st[7], (st[-1] - st[0]).normalized(), 0.030, 0.006)
    ram0, ram1, rod1 = bv(0, 1.37, 0.30), bv(0, 1.42, 0.60), bv(0, 1.455, 0.72)
    rax = (ram1 - ram0).normalized()
    tube('ram', [ram0.lerp(ram1, i / 14) for i in range(15)], [0.027 * (1 - 0.12 * i / 14) for i in range(15)], segs=14)
    for k in range(3):
        ring(f'rring{k}', ram0.lerp(ram1, 0.2 + 0.25 * k), rax, 0.028, 0.005)
    ball('rmount', ram0, 0.034)
    ball('rclevis', rod1, 1.0, 0.03, 0.03, 0.022)
    finish('mount', 'pelvis|mount', 4500, mirror=False, voxel=0.003, **SCRAP)
    rod = tube('rod', [ram1.lerp(rod1, i / 6) for i in range(7)], [0.011] * 7, segs=10)
    plain_part(rod, 'chrome', 'pelvis|ramrod', mirror=False)
    clear_work()
    rnd = random.Random(3)
    for k in range(3):                                            # cables from the cradle's front lip into the breech
        a = bv((k - 1) * 0.07, 1.60, 0.34); b = BREECH + X * ((k - 1) * 0.04) - BAX * 0.06
        tube(f'c{k}', wobble_path(a, b, 16, 0.02, k, lift=lambda u: UP * (-0.05 * math.sin(math.pi * u))), [0.010] * 17, segs=8)
    o = fuse('mcables', voxel=0.0025, smooth=(0.5, 2), noise=0.001, noise_scale=0.02)
    decimate(o, 1500)
    plain_part(o, 'hose', 'pelvis|mountcables', mirror=False)

# ---------------------------------------------------------------- arm
if 'arm' in PARTS:
    drop(['pelvis|arm', 'pelvis|armrod', 'pelvis|armcables']); clear_work()
    keelTail = bv(0, 1.36, -0.44)
    tube('base', [keelTail.lerp(A0, i / 8) for i in range(9)], [0.036] * 9, segs=14)
    ball('clamp', A0, 1.0, 0.06, 0.07, 0.05)
    teeth_ring('cbolt', A0, UP, 0.055, 6, 0.010)
    for a, b, r in ((A0, SH, 0.034), (SH, EL, 0.032), (EL, WR, 0.027)):
        n = 16
        tube(f'strut{a.z:.2f}', [a.lerp(b, i / n) for i in range(n + 1)], [r * (1 - 0.1 * i / n) for i in range(n + 1)], segs=14)
        mid = a.lerp(b, 0.5); ax = (b - a).normalized()
        ring(f'band{a.z:.2f}', mid, ax, r + 0.004, 0.006)
    for J0, r in ((SH, 0.058), (EL, 0.052), (WR, 0.045)):       # toothed joints, the legs' motif
        tube(f'drum{J0.z:.2f}', [(J0 - X * 0.05).lerp(J0 + X * 0.05, i / 4) for i in range(5)], [r] * 5, segs=20)
        teeth_ring(f'tooth{J0.z:.2f}', J0, X, r + 0.003, 10, 0.012)
        ball(f'cap{J0.z:.2f}', J0 + X * 0.055, 1.0, 0.018, r * 0.5, r * 0.5)
    # the ram behind the upper strut
    off = (SH - bv(0, 1.9, 0)).normalized() * 0.0
    r0, r1, r2 = SH.lerp(EL, 0.12) + Y * 0.07, SH.lerp(EL, 0.62) + Y * 0.07, SH.lerp(EL, 0.88) + Y * 0.035
    tube('ram', [r0.lerp(r1, i / 12) for i in range(13)], [0.022] * 13, segs=12)
    ball('rm0', r0, 0.028); ball('rm1', r1, 0.020)
    tube('rmlink', [SH.lerp(EL, 0.12).lerp(r0, i / 4) for i in range(5)], [0.016] * 5, segs=10)
    finish('arm', 'pelvis|arm', 6000, mirror=False, voxel=0.0035, **SCRAP)
    rod = tube('rod', [r1.lerp(r2, i / 6) for i in range(7)], [0.009] * 7, segs=10)
    plain_part(rod, 'chrome', 'pelvis|armrod', mirror=False)
    clear_work()
    for k, (a, b) in enumerate(((A0, SH), (SH, EL), (EL, WR), (SH, EL))):   # cables sagging between the joints
        side = X * (0.05 if k < 3 else -0.04)
        tube(f'c{k}', wobble_path(a + side, b + side, 20, 0.012, 10 + k, lift=lambda u: Y * (0.05 * math.sin(math.pi * u))),
             [0.009] * 21, segs=8)
    o = fuse('acables', voxel=0.0025, smooth=(0.5, 2), noise=0.001, noise_scale=0.02)
    decimate(o, 2000)
    plain_part(o, 'hose', 'pelvis|armcables', mirror=False)

# ---------------------------------------------------------------- pod
if 'pod' in PARTS:
    drop(['pelvis|pod', 'pelvis|tubes', 'pelvis|holes']); clear_work()
    ball('flesh', POD, 1.0, 0.17, 0.21, 0.13)
    rnd = random.Random(5)
    for k in range(11):                                           # swollen lumps
        a = rnd.uniform(0, 6.28); b = rnd.uniform(-1.2, 1.2)
        d = Vector((math.cos(a) * math.cos(b) * 0.17, math.sin(b) * 0.21 * 0.9 + 0.03, math.sin(a) * math.cos(b) * 0.13))
        ball(f'lump{k}', POD + d * 0.92, rnd.uniform(0.04, 0.07))
    finish('pod', 'pelvis|pod', 4000, mirror=False, material='gore', voxel=0.0035, noise=0.004, noise_scale=0.03)
    clear_work()
    ring('band', POD + Y * 0.09, Y, 0.150, 0.016)
    ring('band2', POD + Y * 0.12, Y, 0.135, 0.010)
    tube('hanger', [WR.lerp(POD + Y * 0.10 + UP * 0.08, i / 6) for i in range(7)], [0.024] * 7, segs=12)
    face = POD - Y * 0.19
    mouths = []
    for i in range(3):
        for j in range(3):
            m = face + X * ((j - 1) * 0.062) + UP * ((1 - i) * 0.052)
            mouths.append(m)
            tube(f'lt{i}{j}', [m + Y * 0.06 - Y * (0.075 * q / 4) for q in range(5)], [0.023] * 5, segs=14)
            ring(f'lr{i}{j}', m - Y * 0.012, Y, 0.023, 0.005)
    finish('tubes', 'pelvis|tubes', 4000, mirror=False, voxel=0.0025, **SCRAP)
    clear_work()
    for k, m in enumerate(mouths):
        ball(f'h{k}', m - Y * 0.016, 1.0, 0.017, 0.006, 0.017)
    o = fuse('holes', voxel=0.002, smooth=(0.3, 1), noise=0)
    plain_part(o, 'void', 'pelvis|holes', mirror=False)
