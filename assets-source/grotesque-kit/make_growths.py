# The grotesque's shoulder growths (owner, 2026-12-06: "Blender shoulder growths"), after the two concepts he picked
# (docs/dev-notes/2026-12-03-trooper/, w1-graft-0 and w1-scrap-0):
#   antler (clavicle.l)  - graft: a dead branching root bursting up and out of the top of the WITHERED shoulder, a
#                          gnarled trunk forking three times into curling twig tips, its foot a swollen boss with roots
#                          spreading over the shoulder and sinking back into it;
#   twigs  (neck)        - scrap: thin black thorny sprigs bristling off the HUMP over the club shoulder;
#   twigs  (upperarm.r)  - the same off the club shoulder's outer flank, so they swing with the arm they grow from.
# Root flesh at the foot, drying to black at the tips (vertex colours over the AO). Fitted to the skin by skin.json.
import bpy, math, random
from mathutils import Vector, Matrix

try:
    PARTS
except NameError:
    PARTS = {'antler', 'twigs'}

# v1's 0.20/0.065/0.048 lit salmon pink under the arena key, paler than the flesh it grows from
ROOT_COLOUR = (0.085, 0.030, 0.022)


def material():
    m = bpy.data.materials.get('horn') or bpy.data.materials.new('horn')
    m.use_fake_user = True; m.diffuse_color = (*ROOT_COLOUR, 1.0); m.use_nodes = True
    b = m.node_tree.nodes.get('Principled BSDF')
    if b:
        b.inputs['Base Color'].default_value = (*ROOT_COLOUR, 1.0)
        b.inputs['Metallic'].default_value = 0.0; b.inputs['Roughness'].default_value = 0.45
    return m


def dv(x, y, z):
    """A blob-coord DIRECTION in blender coords."""
    return bv(x, y, z).normalized()


def perp(d, rng):
    a = Vector((rng.gauss(0, 1), rng.gauss(0, 1), rng.gauss(0, 1)))
    return (a - d * a.dot(d)).normalized()


def limb(p, d, L, r0, r1, n, rng, wob, bias, knots):
    """One gnarled, wandering, tapering stretch: points, radii and the direction it ends on."""
    pts, rad = [], []
    ph = rng.uniform(0, 6.3)
    for i in range(n + 1):
        u = i / n
        pts.append(p.copy())
        # a slow, uneven swell, not rings: v1's gaussian knots round the axis read as a turned table leg
        rad.append((r0 + (r1 - r0) * u ** 0.85) * (1 + 0.10 * math.sin(u * 9 + ph) * math.sin(u * 4.1 + 2 * ph)))
        d = (d + perp(d, rng) * wob * rng.uniform(0.3, 1.0) + bias).normalized()
        p = p + d * (L / n)
    # knots: lumps OFF the axis, so the bark is gnarled on one side at a time
    for k in range(knots):
        i = int(n * rng.uniform(0.15, 0.9)); t = (pts[min(i + 1, n)] - pts[max(i - 1, 0)]).normalized()
        ball(f'knot{len(bpy.data.objects)}', pts[i] + perp(t, rng) * rad[i] * 0.55, rad[i] * rng.uniform(0.55, 0.8),
             1.0, 1.0, 1.0)
    return pts, rad, d


def grow(tag, p, d, L, r, depth, rng, wob=0.10, bias=Vector(), knots=2, fork=(2, 3), spread=(0.45, 0.85),
         tip=0.0007, ends=None):
    """A branch and its children: each forks at its end into 2-3, turned 25-50 deg apart, 0.55-0.75 as long."""
    r_end = r * 0.62 if depth > 0 else tip
    pts, rad, de = limb(p, d, L, r, r_end, max(8, int(L / 0.006)), rng, wob, bias, knots)
    tube(f'{tag}', pts, rad, segs=10 if r > 0.006 else 8)
    if ends is not None and depth == 0: ends.append(pts[-1])
    if depth == 0: return
    k = rng.randint(*fork)
    a0 = rng.uniform(0, 2 * math.pi); ax0 = perp(de, rng); ax1 = de.cross(ax0)
    for j in range(k):
        a = a0 + 2 * math.pi * j / k
        side = (ax0 * math.cos(a) + ax1 * math.sin(a))
        nd = (de + side * math.tan(rng.uniform(*spread) * 0.9)).normalized()
        grow(f'{tag}{j}', pts[-1] - de * rad[-1] * 0.5, nd, L * rng.uniform(0.55, 0.75), rad[-1] * 0.95, depth - 1, rng,
             wob * 1.25, bias, max(1, knots - 1), fork, spread, tip, ends)
    # a side shoot off the stretch's middle, now and then
    if depth >= 2 and rng.random() < 0.7:
        i = int(len(pts) * rng.uniform(0.4, 0.7))
        nd = (de + perp(de, rng) * 1.1).normalized()
        grow(f'{tag}s', pts[i], nd, L * 0.45, rad[i] * 0.55, depth - 2, rng, wob * 1.4, bias, 1, fork, spread, tip, ends)


def roots(tag, region, th0, ph0, n, rng, length=(14, 26), r0=0.009, lift=0.006):
    """Roots spreading from (th0, ph0) over the skin, lifted off it at the foot and sinking back in at their ends."""
    for k in range(n):
        a = 2 * math.pi * (k + rng.uniform(-0.3, 0.3)) / n
        span = rng.uniform(*length)
        pts, rad = [], []
        wig = rng.uniform(-1, 1)
        for i in range(25):
            s = i / 24
            th = th0 + s * span * math.cos(a) + 3 * math.sin(s * 7 + wig)
            ph = ph0 + s * span * 1.6 * math.sin(a) + 4 * math.cos(s * 6 + wig)
            pts.append(skin_pt(region, th, ph, lift * (1 - s) - 0.006 * s ** 2))
            rad.append(r0 * (1 - 0.75 * s) * (1 + 0.25 * math.exp(-((s - 0.5) / 0.08) ** 2)))
        tube(f'{tag}{k}', pts, rad, segs=8)


def finish_part(name, kit, bases, tris, reach):
    """Fuse, decimate, AO, then colour: flesh at the foot drying to black-brown at the tips."""
    o = fuse(name, voxel=0.0016, smooth=(0.5, 3), noise=0.0012, noise_scale=0.02)
    # the twigs' hair-thin tips leave degenerate faces after the decimate (the glTF exporter warned 'not valid')
    decimate(o, tris); o.data.validate(); bake_ao(o, 'horn', gain=1.0, gamma=1.1, tint=(1, 1, 1))
    ca = o.data.color_attributes.active_color
    for v, c in zip(o.data.vertices, ca.data):
        s = min(1.0, min((v.co - b).length for b in bases) / reach) ** 1.4
        k = (1 - s) * 1.0 + s * 0.22
        tint = (k * (1 - 0.15 * s), k * (1 - 0.30 * s), k * (1 - 0.30 * s))
        c.color = (c.color[0] * tint[0], c.color[1] * tint[1], c.color[2] * tint[2], 1.0)
    install(o, kit); clear_work()
    return o


material()

# ---------------- antler: the graft concept's dead root off the withered shoulder ----------------
if 'antler' in PARTS:
    drop(['clavicle.l|antler']); clear_work()
    rng = random.Random(7)
    TH, PH = 22.0, 125.0                                   # the top of the shoulder, a little behind
    base = skin_pt('shoulderL', TH, PH, -0.014)
    n = skin_n('shoulderL', TH, PH)
    # its foot: a swollen boss half sunk in the shoulder
    ball('boss', base + n * 0.008, 0.042, 1.0, 1.0, 0.85)
    roots('root', 'shoulderL', TH, PH, 7, rng, length=(16, 30), r0=0.012, lift=0.008)
    up_out = dv(0.62, 0.78, -0.12)
    trunk = (up_out * 0.8 + n * 0.2).normalized()
    # away from the head, and up: keeps every fork clear of the skull
    # v1 (0.13 m, r 24 mm) was a sprig at 1.8 m: the concept's root is as tall as the head
    grow('ant', base, trunk, 0.17, 0.034, 3, rng, wob=0.09, bias=dv(0.5, 0.6, -0.1) * 0.025, knots=3)
    finish_part('antler', 'clavicle.l|antler', [base], 9000, 0.40)

# ---------------- twigs: the scrap concept's thorny sprigs over the hump and the club shoulder ----------------
if 'twigs' in PARTS:
    for bone, sites, seed in (
        # (th, ph) on the hump: its top, toward the ear, and its back
        ('neck', ((15, 235), (35, 200), (50, 250), (30, 160), (60, 215)), 11),
        # the club shoulder's outer flank and back (it swings with the arm)
        ('upperarm.r', ((70, 262), (95, 250), (82, 225), (110, 268), (100, 230)), 23),
    ):
        drop([f'{bone}|twigs']); clear_work()
        rng = random.Random(seed)
        for i, (th, ph) in enumerate(sites):
            n = skin_n('hump', th, ph); b = skin_pt('hump', th, ph, -0.006)
            ball(f'nub{i}', b + n * 0.003, 0.015)
            roots(f'tr{i}', 'hump', th, ph, 3, rng, length=(7, 13), r0=0.006, lift=0.004)
            d = (n * 0.75 + dv(0, 1, 0) * 0.25 + perp(n, rng) * 0.25).normalized()
            # v1's 7-10 cm, r 8.5 mm vanished against the hump at any distance
            grow(f'tw{i}', b, d, rng.uniform(0.10, 0.15), 0.012, 2, rng, wob=0.22, bias=Vector(), knots=1,
                 fork=(2, 2), spread=(0.55, 0.95))
        finish_part('twigs', f'{bone}|twigs', [skin_pt('hump', *st) for st in sites], 5000, 0.09)
