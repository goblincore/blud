# The Confinement's set pieces, modelled and painted from nothing in headless Blender. Generic parts: ../kit_lib.py.
#   blender --background --factory-startup --python-exit-code 1 --python assets-source/confinement-kit/build.py -- --place place.json --out level.art.glb
#   ... -- --render OUTDIR [--only held]           looks at the pieces ("held" stands in a mock of its cell and the black corridor)
#   ... -- --draft held [--half] --render OUTDIR   builds only that piece (--half: at half size) and caches nothing
#   ... -- --draft held --clay --render OUTDIR     the bare form of "held", unpainted: seconds, for working on the sculpt
#   ... -- --rebuild                               ignores the cached confinement-kit.blend
#   ... -- --bakes DIR                             keeps the bakes of unchanged geometry, for working on the paint
#
# place.json: [{"piece": "held", "pos": [x, y, z], "yaw": radians, "room": 5}, ...] in the GAME's frame (metres, y up,
# yaw 0 faces -z, pi/2 faces +x, pi faces +z). pos is the floor point under the piece.
# "held" is made for one place: pos [22.8, floor, 74.3], yaw pi. Its +y looks south, its +x is WEST.
#
# HELD is one skin: a radius for every (s, z), s being metres round the cell's three open sides (0 in the middle of the south
# side, + to the west) and z the height. So every form on it (spine, ribs, plates, folds, the press of the belts) is a height
# drawn in that sheet, and the paint finds its way back from a point in space to the sheet: sheet_at(). What is finer
# than the triangles goes into the normal map from the same height map, so mesh and map always agree.
# The other pieces are plain. They share one atlas ("hold"). Origin is the floor point under the middle, unless it says so:
#   box, bigbox   the two boxes it lay in, open, the long way along +y; the lid hangs on the +x side
#   harness       4 m along y, on its cradle, every strap let out to its last hole and cut
#   desk          who sits at it sits behind it (-y) and looks along +y: the screen glows towards -y
#   suits, pipes, marks   on a wall: the floor at the foot of the wall, +y out of it. Marks climb towards -x (its viewer's right);
#                 the last runs on to the ceiling, 2.74 over the origin. Pipes hang 3 m wide and join end to end.
#   strips        a curtain of plastic in an opening 2 m wide and 2.4 m high, seen from both sides
#   gutter        4 m, from the origin along +y, joined end to end
# It carries a float attribute per vertex, _BREATH (0..1): how far the engine's slow wave may push it along its normal.
# 0 on belts, bolts and collar, and on the skin where it touches them, the walls, the floor or the ceiling.
import os, sys
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, os.path.dirname(HERE)); sys.dont_write_bytecode = True
from kit_lib import *
import kit_lib

(SKIN, BELT, OLDBELT, BOLT, OLDBOLT, COLLAR, ENAMEL, STEEL, PAD, WEB, CLOTH, PVC, ICE, HOT, FLUID, SCREEN, INK, RUBBER, VISOR, SEAT) = range(20)
Parts.STUD = BOLT

# ---------------------------------------------------------------- 1. held: the sheet
CY, ZTOP, SMAX, RES, FOOT = -.30, 3.35, 6.95, .0125, .875      # middle of the plan, top, half length of the sheet, its grid, the hole in the collar against the plan
def plan(a):
    """Radius of the plain plan at angle a from the south: a rounded square that stops short of the shutters."""
    return (np.abs(np.sin(a) / 2.44) ** 3.4 + np.abs(np.maximum(np.cos(a), 0) / 2.52) ** 3.4) ** (-1 / 3.4)
def limit(a):
    """How far out the cell lets it: full width behind the corner posts, then only between them."""
    s, c = np.maximum(np.abs(np.sin(a)), 1e-6), np.cos(a)
    box = lambda hx, y: np.minimum(hx / s, np.where(c > 1e-6, (y - CY) / np.maximum(c, 1e-6), 1e9))
    return np.maximum(box(2.675, 1.675), box(1.775, 2.52))
_a = np.linspace(0, math.radians(152), 4000); _p = np.stack([np.sin(_a), np.cos(_a)], 1) * plan(_a)[:, None]; _s = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(_p, axis=0), axis=1))])
def s_of(a): return np.sign(a) * np.interp(np.abs(a), _a, _s)
def a_of(s): return np.sign(s) * np.interp(np.abs(s), _s, _a)

def curve(pts, step=.04):
    q = np.array([p[:] for p in spline([(x, y, 0) for x, y in pts], 24)])[:, :2]; d = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(q, axis=0), axis=1))]); n = max(2, int(d[-1] / step)); t = np.linspace(0, d[-1], n + 1)
    return np.stack([np.interp(t, d, q[:, 0]), np.interp(t, d, q[:, 1])], 1)
def near(S, Z, q):
    """Distance to the curve q, which side of it (+ on its left), and how far along it."""
    d = np.diff(q, axis=0); ln = np.linalg.norm(d, axis=1); cum = np.concatenate([[0], np.cumsum(ln)[:-1]]); best = np.full(S.shape, 1e9); side = np.zeros(S.shape); al = np.zeros(S.shape)
    for k in range(len(d)):
        x, y = S - q[k, 0], Z - q[k, 1]; t = np.clip((x * d[k, 0] + y * d[k, 1]) / ln[k] ** 2, 0, 1); ex, ey = x - t * d[k, 0], y - t * d[k, 1]; e = ex * ex + ey * ey; b = e < best
        best = np.where(b, e, best); side = np.where(b, d[k, 0] * y - d[k, 1] * x, side); al = np.where(b, cum[k] + t * ln[k], al)
    return np.sqrt(best), np.sign(side), al
def blur(a, n):
    for _ in range(n): a = np.pad(a, 1, mode='edge'); a = (a[:-2, 1:-1] + a[2:, 1:-1] + 2 * a[1:-1, 1:-1]) / 4; a = np.pad(a, 1, mode='edge'); a = (a[1:-1, :-2] + a[1:-1, 2:] + 2 * a[1:-1, 1:-1]) / 4
    return a
def noise2(S, Z, f, seed=0.0, fz=None): return pn(np.stack([S.ravel() * f + seed, Z.ravel() * (fz or f) + seed * 1.7, np.full(S.size, seed * .37)], 1)).reshape(S.shape)
def smin(a, b, k): h = np.clip(.5 + .5 * (b - a) / k, 0, 1); return b + (a - b) * h - k * h * (1 - h)

# One spine, folded: it comes up out of the floor on the south side, bends away over the top, and goes down again on the west;
# the length on the east side is the part before it.
SOUTH = [(-.42, -.15), (-.66, .50), (-.68, 1.10), (-.46, 1.72), (-.08, 2.30), (.26, 2.85), (.42, 3.40)]
WEST = [(2.75, 3.50), (3.15, 2.90), (3.85, 2.25), (4.60, 1.62), (5.15, .90), (5.35, .30), (5.38, -.15)]
EAST = [(-2.75, -.15), (-3.02, .75), (-3.62, 1.52), (-4.50, 2.12), (-5.55, 2.50), (-6.95, 2.62)]
# Creases, left to right; the skin ABOVE one hangs over it. (points, radius of the roll, depth)
FOLDS = [
    ([(1.95, .30), (1.2, .20), (.3, .22), (-.5, .16), (-1.2, .17), (-1.95, .26)], .18, .12),
    ([(1.95, .58), (1.3, .44), (.6, .46), (.0, .64)], .18, .12),
    ([(1.98, 1.02), (1.35, .78), (.7, .84), (.05, 1.06)], .19, .13),
    ([(-1.0, 1.06), (-1.4, .90), (-1.98, .98)], .17, .12),
    ([(1.95, 1.50), (1.45, 1.28), (.95, 1.30)], .13, .08),
    ([(6.6, .42), (5.6, .30), (4.6, .40), (3.6, .28), (2.3, .46)], .24, .15),
    ([(4.6, 1.02), (3.9, .78), (3.1, .84), (2.3, 1.10)], .20, .13),
    ([(4.1, 1.62), (3.5, 1.34), (2.9, 1.40), (2.35, 1.66)], .16, .10),
    ([(6.8, 1.30), (6.2, 1.02), (5.7, 1.06)], .17, .11),
    ([(-2.2, .34), (-3.3, .26), (-4.4, .40), (-5.5, .28), (-6.7, .42)], .24, .15),
    ([(-3.6, .88), (-4.4, .78), (-5.3, .94), (-6.7, .80)], .22, .14),
    ([(-4.5, 1.46), (-5.3, 1.32), (-6.7, 1.46)], .16, .10),
]
# Shoulder-blade plates: (s, z, turn in degrees, length, width, lift)
PLATES = [(.98, 2.20, -14, 1.02, .66, .15), (-1.10, 2.16, 26, 1.05, .66, .17), (4.75, 2.55, -46, 1.0, .6, .14), (-3.50, 2.45, 38, .95, .58, .14)]
# Belts: (points, width, how deep they sit, kind). The thin ones are older, and lie deeper.
BELTS = [
    ([(-6.95, 1.80), (-5.6, 1.86), (-4.2, 1.72), (-2.9, 1.95), (-1.9, 1.86), (-1.1, 1.66), (-.2, 1.40), (.9, 1.14), (2.0, 1.02), (3.4, .86), (4.4, .40), (4.8, -.1)], .085, .07, 'old'),
    ([(-5.95, -.1), (-5.5, .62), (-4.3, 1.14), (-2.8, 1.26), (-1.5, 1.22), (.1, 1.40), (1.5, 1.74), (2.8, 1.80), (4.2, 1.34), (5.5, 1.20), (6.95, 1.4)], .25, .07, 'new'),
    ([(-3.5, -.1), (-3.0, .50), (-2.1, .84), (-1.3, .66), (-.6, .36), (.1, .12), (.7, -.12)], .24, .07, 'new'),
    ([(1.18, 3.36), (1.52, 2.6), (1.62, 1.6), (1.52, .7), (1.60, -.1)], .20, .06, 'new'),
    ([(3.15, 3.36), (3.45, 2.3), (3.42, 1.2), (3.6, -.1)], .23, .07, 'new'),
    ([(-4.05, 3.36), (-4.22, 2.2), (-3.98, 1.1), (-4.1, -.1)], .23, .07, 'new'),
]
SH = {}
def roll(q, rho, depth):
    """Across a crease, q metres above it: a round lip that hangs over, and the next skin coming out from under it."""
    up = np.clip(q / rho, 0, 1); lip = np.sqrt(np.clip(1 - (1 - up) ** 2, 0, 1)); belly = .35 * np.exp(-((q - rho * 1.1) / (rho * .9)) ** 2)
    return depth * np.where(q >= 0, lip - 1 + belly, -np.exp(np.minimum(q, 0) / (rho * .75)))
def sculpt():
    ns, nz = int(2 * SMAX / RES) + 1, int(ZTOP / RES) + 1; s, z = np.linspace(-SMAX, SMAX, ns), np.linspace(0, ZTOP, nz); S, Z = np.meshgrid(s, z); A = a_of(S)
    wx, wz = .09 * noise2(S, Z, 1.3, 3) + .03 * noise2(S, Z, 4, 7), .07 * noise2(S, Z, 1.2, 13) + .03 * noise2(S, Z, 4.3, 17)
    lengths = [near(S + .5 * wx, Z + .5 * wz, curve(c)) for c in (SOUTH, WEST, EAST)]; D = np.stack([k[0] for k in lengths]); g = D.argmin(0); D0 = np.sort(D, 0); w = D0[0]
    sd = np.choose(g, [k[1] for k in lengths]); al = np.choose(g, [k[2] for k in lengths]) + np.choose(g, [0, 20.0, 40.0])
    d = plan(A) - .22 - .10 * ss(1.0, 2.3, np.abs(S)) * ss(3.4, 2.3, np.abs(S))
    d += .17 * np.exp(-((Z - 2.05) / .95) ** 2) + .03 * ss(.9, .35, Z) - .24 * np.clip((Z - 2.65) / .7, 0, 1) ** 2 - .55 * (1 - np.sqrt(np.clip(1 - np.clip((Z - 2.95) / .41, 0, 1) ** 3, 0, 1)))      # hunched: most at the height of its plates, over the top away
    d -= .15 * np.clip(w / 1.5, 0, 1.3) ** 2 - .05      # every length of it is a round loaf with the spine on top
    # where two lengths of the body lie against each other
    q = D0[1] - D0[0]; apart = ss(.25, .8, w); d -= .24 * np.exp(-q / .16) * apart
    # the spine: a ridge, hollows beside it, a long muscle outside each hollow, and a knuckle for every vertebra
    pitch = .285; k = al / pitch; kn = (k - np.floor(k) - .5) * pitch; idx = np.floor(k); vary = .75 + .5 * np.abs(np.sin(idx * 2.7 + 1)); shift = .020 * np.sin(idx * 1.9)
    wv = w * sd + shift; low = (1 + .40 * ss(1.7, 1.1, Z)) * (.25 + .75 * ss(.02, .50, Z)); tall = .135 * low * np.exp(-(np.abs(wv) / .115) ** 2.2 - (np.abs(kn) / .092) ** 2.2) * vary
    tall += .035 * np.exp(-((np.abs(wv) - .17) / .06) ** 2 - ((kn + .03) / .07) ** 2)      # the two small wings of each
    d += .15 * low * np.exp(-(w / .15) ** 2) - .095 * low * np.exp(-((w - .36) / .13) ** 2) + .05 * np.exp(-((w - .62) / .17) ** 2) + tall
    # ribs: out from the spine, falling away as they go, no two quite alike
    fall = np.where(g == 1, -1, 1); rp = .285; ph = (al + fall * (.42 * w + .16 * w * w) * 1.0 + .22 * wx + .10 * noise2(S, Z, .9, 31)) / rp; rk = np.floor(ph); rf = (ph - rk - .5) * rp
    ribs = np.exp(-(rf / .055) ** 2) * (.72 + .28 * np.sin(rk * 2.3)); rib_on = ss(.34, .58, w) * ss(2.3, 1.3, w) * (.55 + .45 * ss(-.4, .3, noise2(S, Z, .8, 41)))
    d += .105 * (ribs - .35) * rib_on
    # plates: a long three-cornered bone under the skin, its inner edge standing up
    plate = np.zeros_like(S)
    for ps, pz, deg, L, W, h in PLATES:
        c, n = math.cos(math.radians(deg)), math.sin(math.radians(deg)); x, y = (S - ps + .6 * wx) * c - (Z - pz + .6 * wz) * n, (S - ps + .6 * wx) * n + (Z - pz + .6 * wz) * c; t = np.clip(y / L + .5, 0, 1); inner = -1 if deg < 0 and ps > 0 or deg > 0 and ps < 0 else 1
        x = x * (1 if ps > 0 else -1); half = W * (.16 + .84 * t ** .8) / 2; u = (x + half * .2) / np.maximum(half, .02); out = np.maximum(np.abs(u) - 1, 0) * half; oy = np.maximum(np.abs(y) - L / 2, 0); e = np.hypot(out, oy)
        m = np.exp(-(e / .085) ** 2); edge = np.exp(-((u + .92) / .22) ** 2) * ss(-L * .58, -L * .3, y) * ss(L * .56, L * .36, y)
        top = np.exp(-((y - L * .33 - .10 * u) / .05) ** 2) * (np.abs(u) < 1.15)
        d += h * m * (.55 - .16 * u) + .038 * edge * m + .018 * top * m; plate = np.maximum(plate, m)
        d = d - .03 * np.exp(-((np.hypot(out, oy) - .14) / .07) ** 2)
    # folds
    crease = np.exp(-q / .07) * apart
    for pts, rho, depth in FOLDS:
        c = curve(pts); dist, side, t = near(S + .5 * wx, Z + .8 * wz, c if c[0, 0] < c[-1, 0] else c[::-1]); T = max(t.max(), .1); e = ss(0, .32, t) * ss(T, T - .32, t); e = np.where((t <= 0) | (t >= T - 1e-6), 0, e); v = 1 + .5 * noise2(S, Z, 1.6, 50 + rho * 9)
        d += e * v * roll(dist * side, rho, depth); crease = np.maximum(crease, e * np.exp(-np.where(side > 0, dist / .03, dist / .07)))
    d += .030 * noise2(S, Z, 2.1, 61) + .012 * noise2(S, Z, 6, 67)
    flat = .8 * ss(.75, .15, np.abs(np.abs(S) - 2.15)); d = d * (1 - flat) + blur(d, 160) * flat; d = blur(d, 4); soft = .48 * ss(1.15, 1.75, Z) * (.35 + .65 * ss(.14, .30, w)); d = d * (1 - soft) + blur(d, 34) * soft      # skin over bone; behind the corner posts there is no room for bones
    # belts
    tab = []; ontop = np.full_like(S, -1e9); under = np.zeros_like(S); press = np.zeros_like(S); pre = blur(d, 30)
    for i, (pts, W, sink, kind) in enumerate(BELTS):
        c = curve(pts, .05); rr = look(pre, c[:, 0], np.clip(c[:, 1], 0, ZTOP)); pad = 9; p = np.pad(rr, pad, mode='edge'); kern = np.hanning(2 * pad + 1); stiff = np.convolve(p, kern / kern.sum(), 'valid'); rb = .45 * stiff + .55 * rr - sink; rb = np.maximum(rb, look(ontop, c[:, 0], np.clip(c[:, 1], 0, ZTOP)) + .034) if kind == 'new' else rb; rb = np.convolve(np.pad(rb, 2, mode='edge'), [.1, .2, .4, .2, .1], 'valid')
        rb = np.minimum(rb, limit(a_of(c[:, 0])) - .05); dist, side, t = near(S, Z, c); R_ = np.interp(t, np.linspace(0, np.sum(np.linalg.norm(np.diff(c, axis=0), axis=1)), len(c)), rb)
        x = dist - W / 2 + .022 + .016 * noise2(S, Z, 5, 70 + i) + (.03 if kind == 'old' else 0) * (noise2(S, Z, 1.5, 90 + i) - .1); big = 1 if kind == 'new' else .5
        bulge = (1 - .75 * np.exp(-(w / .22) ** 2)) * (1 - .6 * flat) * big * (.060 + .035 * noise2(S, Z, 1.7, 80 + i)) * np.exp(-((x - .12 * big) / (.13 * big)) ** 2) * (1 + .22 * np.sin(t * 34 + 5 * noise2(S, Z, 2, 81 + i)) * np.exp(-np.maximum(x, 0) / .14))
        k_ = ss(-.005, .085 * big + .02, x); new = (R_ - .022) * (1 - k_) + (d + bulge) * k_; d = np.where(under > .02, np.minimum(new, d), new); ontop = np.where(x < .03, R_, ontop) if kind == 'new' else ontop; near_ = np.exp(-np.maximum(x, 0) / .12); press = np.maximum(press, near_); under = np.maximum(under, ss(-.035, -.05, x)); tab.append((c, rb, W, kind))
    # the collar and the cell
    d = d * 1.0; foot = ss(.17, .06, Z); d = d * (1 - foot) + (FOOT * plan(A) - .02) * foot
    d = smin(d, limit(A), .08)
    AO = np.clip(.5 + (d - blur(d, 260)) * 3.2, 0, 1)
    br = np.sin(math.pi * np.clip(Z / 3.2, 0, 1)) ** .8 * (1 - press) * ss(6.55, 5.6, np.abs(S)) * ss(.0, .09, limit(A) - d)
    SH.update(s=s, z=z, d=d, w=w, al=al, side=sd, rib=ribs * rib_on, bone=np.clip(ribs * rib_on + np.exp(-(w / .13) ** 2) + .8 * plate, 0, 1), crease=crease, press=press, under=under, high=AO, breath=np.clip(blur(br, 3), 0, 1), belts=tab, plate=plate, vert=tall)
def look(m, s, z):
    """Value of a map of the sheet at (s, z)."""
    u = np.clip((np.asarray(s) + SMAX) / (2 * SMAX) * (m.shape[1] - 1), 0, m.shape[1] - 1.001); v = np.clip(np.asarray(z) / ZTOP * (m.shape[0] - 1), 0, m.shape[0] - 1.001); i, j = u.astype(int), v.astype(int); f, g = u - i, v - j
    return (m[j, i] * (1 - f) + m[j, i + 1] * f) * (1 - g) + (m[j + 1, i] * (1 - f) + m[j + 1, i + 1] * f) * g
def sheet_at(P): return s_of(np.arctan2(P[:, 0], P[:, 1] - CY)), P[:, 2]      # from a point in space back to the sheet
def at(s, z, r):
    a = a_of(s); return np.stack([np.sin(a) * r, np.maximum(np.cos(a) * r + CY, -2.59), z * np.ones_like(a)], -1)

def skin_mesh(tris, step=1):
    d, s, z = SH['d'][::step, ::step], SH['s'][::step], SH['z'][::step]; S, Z = np.meshgrid(s, z); P = at(S.ravel(), Z.ravel(), d.ravel()); nz, ns = d.shape; i = np.arange(nz * ns).reshape(nz, ns); a, b, c, e = (k.ravel() for k in (i[:-1, :-1], i[:-1, 1:], i[1:, 1:], i[1:, :-1]))
    F = np.stack([b, a, e, c], 1); dead = (SH['under'][::step, ::step].ravel()[F] > .9).all(1) | (P[:, 1][F] < -2.585).all(1); F = F[~dead]; used = np.unique(F); re = np.full(len(P), -1); re[used] = np.arange(len(used)); P, F = P[used], re[F]
    me = bpy.data.meshes.new('skin'); me.from_pydata(P.tolist(), [], F.tolist()); o = bpy.data.objects.new('skin', me); bpy.context.scene.collection.objects.link(o)
    if tris: bpy.context.view_layer.objects.active = o; m = o.modifiers.new('d', 'DECIMATE'); m.ratio = tris / (2 * len(F)); m.use_collapse_triangulate = True; bpy.ops.object.modifier_apply(modifier='d')
    return o

def held():
    sculpt(); p = Parts(); rr = random.Random(5); o = skin_mesh(38000); me = o.data; P = verts(me); F = [tuple(q.vertices) for q in me.polygons]; bpy.data.objects.remove(o, do_unlink=True)
    # laid flat as three sheets, cut behind the corner posts; upwards it is measured along the skin, so that steep places get their share
    dz = np.gradient(SH['d'], RES, axis=0); ln = np.sqrt(1 + np.minimum(dz * dz, 9)); k = 81; ln = np.apply_along_axis(lambda q: np.convolve(np.pad(q, k // 2, mode='edge'), np.ones(k) / k, 'valid'), 1, ln); up = np.cumsum(ln, 0) * RES
    s, z = sheet_at(P); v = look(up, s, z); uv = []
    for f in F: m = sum(s[i] for i in f) / 3; uv.append((0 if m < -2.15 else 2 if m > 2.15 else 1, [(float(s[i]), float(v[i])) for i in f]))
    p.add([Vector(map(float, q)) for q in P], F, SKIN, uv=uv, var=.5, glow=[.55 * float(k) for k in ss(1.5, .0, z)])
    belts(p, rr); collar(p)
    for q in p.v: q.z = min(q.z, 3.38)
    return p

def frame_at(c, rb, i):
    """Point, run, width direction and outward direction of a belt at its i-th step."""
    P = at(c[:, 0], np.clip(c[:, 1], -.1, 3.4), rb); n = len(c); t = Vector(P[min(i + 1, n - 1)] - P[max(i - 1, 0)]).normalized(); a = float(a_of(c[i, 0])); out = V(math.sin(a), math.cos(a), 0)
    if abs(c[i, 0]) > 2.7: out = V(math.copysign(1, c[i, 0]), 0, 0) * .8 + out * .2
    out = (out - t * out.dot(t)).normalized(); return Vector(P[i]), t, out.cross(t).normalized(), out
def belts(p, rr):
    for i, (c, rb, W, kind) in enumerate(SH['belts']):
        keep = [k for k in range(len(c)) if -.06 < c[k, 1] < 3.38][:: 2 if kind == 'new' else 2]; tag, bolt = (BELT, BOLT) if kind == 'new' else (OLDBELT, OLDBOLT); G, B = [], []; th = .016 if kind == 'new' else .010; prof = ((-.5, -.012), (-.44, .006), (0, .004), (.44, .006), (.5, -.012)) if kind == 'new' else ((-.5, -.006), (0, .002), (.5, -.006))
        fr = [frame_at(c, rb, k) for k in keep]
        for q, t, b, o in fr: G.append([q + b * W * x + o * (th + y) for x, y in prof])
        face = (G[0][1] - G[0][0]).cross(G[1][0] - G[0][0]).dot(fr[0][3]); G = G if face > 0 else [g[::-1] for g in G]; p.sheet(G, tag, var=i / 16 + .03)
        run = 0; was = fr[0][0]; gap = .17 if kind == 'new' else .30
        for (q, t, b, o) in fr[1:-1]:     # bolts along both edges, or down the middle of the old ones
            run += (q - was).length; was = q
            if run < gap: continue
            run = 0
            for e in ((-.34, .34) if kind == 'new' else (0,)): p.stud(q + b * W * e + o * (th + .004), o, .017 if kind == 'new' else .011, .014 if kind == 'new' else .007, tag=bolt, seg=6, dome=kind != 'new')
        if kind == 'new':                 # where it was let out: a second plate over the joint, with bigger bolts
            m = Matrix()
            for j in [int(len(fr) * f) for f in ((.36, .62) if i < 6 else (.45,))]:
                q, t, b, o = fr[j]; m = Matrix((t, b, o)).transposed(); p.box(q + o * (th + .014), (.34, W * 1.16, .022), tag, m=m, bevel=.006, var=.9)
                for x in (-.12, 0, .12):
                    for y in (-.36, .36): p.stud(q + t * x + b * W * y + o * (th + .024), o, .024, .022, tag=bolt, seg=6, dome=False)
def collar(p):
    """A steel ring let into the floor, its lip turned up against the skin."""
    a = np.linspace(-math.radians(128), math.radians(128), 97); L = limit(a); inner = np.minimum(FOOT * plan(a), L - .03); G = []
    for r, z in ((0, .0), (.10, .035), (.62, .050), (.80, .115), (.97, .125), (1.0, .0)):
        rr = L + .0 - (L - inner + .0) * r if r < 1 else inner - .01; G.append([V(math.sin(x) * k, max(-2.59, math.cos(x) * k + CY), z) for x, k in zip(a, rr)])
    p.sheet([g[::-1] for g in G][::1], COLLAR, var=.5); n = (G[2][49] - G[2][48]).cross(G[1][48] - G[2][48])
    for k in range(1, 97, 3):
        q = G[1][k].lerp(G[2][k], .5)
        if (G[1][k] - G[2][k]).length > .10: p.stud(q, (0, 0, 1), .024, .020, tag=BOLT, dome=False)

# ---------------------------------------------------------------- 2. the boxes: one thing made twice, the second time in steel and too late
def crate(p, W, L, H, big):
    """W x L x H over all. Padded inside, with the plain curled dent of whatever lay in it."""
    shell, t = (STEEL, .035) if big else (ENAMEL, .025); lid = .045; x0, x1 = -W / 2, W / 2 - lid; cx, w = (x0 + x1) / 2, x1 - x0; z0 = .09 if big else .06; k = 2.0 if big else 1.0
    p.box((cx, 0, z0 + .02), (w, L, .04), shell, bevel=.006)
    for sx in (x0 + t / 2, x1 - t / 2): p.box((sx, 0, (z0 + H) / 2), (t, L, H - z0), shell, bevel=.006, var=.5)
    for y in (-L / 2 + t / 2, L / 2 - t / 2): p.box((cx, y, (z0 + H) / 2), (w - 2 * t, t, H - z0), shell, bevel=.006, var=.5)
    for sx in (x0 + .07 * k, x1 - .07 * k):
        for y in (-L / 2 + .12 * k, L / 2 - .12 * k): p.box((sx, y, z0 / 2), (.09 * k, .09 * k, z0), RUBBER if not big else STEEL)
    for sx, o in ((x0, -1),):             # ribs, corner plates and bolts on the long side away from the lid, and on the ends
        for y in ([-.9, -.3, .3, .9] if big else []): p.box((sx + .012, y * L / 2.4, (z0 + H) / 2), (.05, .07, H - z0 - .06), STEEL, bevel=.006, skip=(1, 0, 0))
    n = 5 if big else 3
    for y, o in ((-L / 2, -1), (L / 2, 1)):
        for sx in (x0 + .05 * k, x1 - .05 * k):
            p.box((sx, y - o * .004, (z0 + H) / 2), (.10 * k, .012, H - z0 - .03), STEEL, skip=(0, -o, 0))
            for q in range(n): p.stud((sx, y + o * .002, z0 + .06 + (H - z0 - .12) * q / (n - 1)), (0, o, 0), .010 * k ** .7, .008 * k ** .7)
        p.box((cx, y + o * .002, H * .60), (.26 * k ** .5, .006, .15 * k ** .5), PAD, var=.95, skip=(0, -o, 0))      # a card with its number rubbed off
    # the lid hangs open on its hinges, padding outward
    zc = H - (H - z0) * .42; p.box((x1 + .012, 0, zc), (.018, L * .97, (H - z0) * .80), shell, bevel=.004, var=.9); g = []
    for a in range(7): g.append([V(x1 + .021 + .020 * (1 - abs(a / 3 - 1) ** 4) * (1 - abs(b / 7 - 1) ** 6) ** .5, (b / 7 - 1) * L * .46, zc + (a / 3 - 1) * (H - z0) * .37) for b in range(15)])
    p.sheet([r[::1] for r in g], PAD, var=.5)
    for y in (-L * .3, L * .3): p.tube([(x1 + .004, y - .05 * k, H), (x1 + .004, y + .05 * k, H)], .012 * k ** .5, 7, STEEL)
    # the padding, and the dent in it: one plain curl, pressed deeper and wider in the second box
    nx, ny = (22, 36) if big else (20, 30); iw, il = w - 2 * t, L - 2 * t; top = H - (.05 if big else .05); deep = (.50 if big else .21); G = []
    q = curve([(-.09, .31), (.06, .25), (.12, .04), (.08, -.16), (-.07, -.27)], .02) * np.array([iw / .66, il / 1.10]) * (1.12 if big else .92)
    xs, ys = np.meshgrid(np.linspace(-iw / 2, iw / 2, nx + 1), np.linspace(-il / 2, il / 2, ny + 1)); d, _, t_ = near(xs, ys, q); T = t_.max(); rad = (.40 if big else .185) * (.80 + .20 * np.sin(math.pi * np.clip(t_ / T, 0, 1))); press = ss(1.30, .0, d / rad); edge_ = np.minimum(iw / 2 - np.abs(xs), il / 2 - np.abs(ys)); z = top - deep * press - .05 * ss(.07, .0, edge_) + (.035 if big else .022) * np.exp(-((d / rad - 1.35) / .22) ** 2); wrinkle = .010 * k * noise2(xs, ys, 9 / k, 5)
    for a in range(ny + 1): G.append([V(cx + xs[a, b], ys[a, b], z[a, b] + wrinkle[a, b]) for b in range(nx + 1)])
    p.sheet(G, PAD, var=.5)
    for y in ((-.55, .0, .55) if big else (-.5, .5)):      # straps, undone: one half lies in over the edge, the other hangs down outside
        y *= L / 2; ww = .055 * k ** .6; yy = y + .02
        a = [V(x0 + .16 * k, yy, top - .01), V(x0 + .07 * k, yy, top + .025), V(x0 + t / 2, yy, H + .008), V(x0 - .004, yy, H - .02), V(x0 - .006, yy + .01, H - (H - z0) * .55)]; p.strap(a, (0, 1, 0), ww, .007, WEB, var=.2); p.box(a[-1] + V(.0, 0, 0), (.010, ww * 1.4, ww * .9), STEEL, bevel=.003)
def box_(): p = Parts(); crate(p, .78, 1.24, .68, False); return p
def bigbox(): p = Parts(); crate(p, 1.56, 2.64, 1.33, True); return p

# ---------------------------------------------------------------- 3. the harness: four metres, empty
def harness():
    p = Parts(); rr = random.Random(3)
    for s in (-1, 1):
        p.box((s * .86, 0, .13), (.12, 3.9, .10), STEEL, bevel=.012); p.box((s * .86, 0, .33), (.03, 3.8, .30), STEEL, bevel=.006)
        for y in (-1.8, -.6, .6, 1.8): p.box((s * .86, y, .04), (.20, .20, .08), STEEL, bevel=.01)
        for i in range(13): p.stud((s * (.876), -1.68 + .28 * i, .42), (s, 0, 0), .018, .014, dome=False, tag=BOLT)
    for y in (-1.8, -.6, .6, 1.8): p.box((0, y, .13), (1.66, .10, .08), STEEL, bevel=.01)
    G = []                                # the sling it lay on: a long padded trough, worn and pressed flat
    for a in range(25): y = -1.86 + 3.72 * a / 24; G.append([V(x * .80, y, .20 + .24 * abs(x) ** 2.2 + .012 * n1(x * 5, a * .31) - .03 * math.exp(-(y / 1.3) ** 2)) for x in [b / 5 - 1 for b in range(11)]])
    p.sheet(G, PAD, thick=[[v - V(0, 0, .05) for v in r] for r in G], var=.5)
    Y = [-1.62, -1.12, -.60, -.06, .48, 1.02, 1.56]; spine = []
    for i, y in enumerate(Y):             # seven girths, still standing in the shape of what they went round; cut through at the top
        R_ = (.62, .76, .86, .90, .88, .78, .60)[i]; cut = (.10, .30, -.16, .22, -.28, .05, .20)[i]; h = .62 * (R_ / .9) ** .8
        for s in (-1, 1):
            end = math.pi / 2 - s * cut - (.05 + .10 * rr.random()); n = 11; a = [V(s * .875 * (1 - t) ** 3 + s * (R_ * math.cos(end * t)) * (1 - (1 - t) ** 3), y + .03 * math.sin(t * 3 + i), .36 + h * math.sin(end * t) * 1.06) for t in [k / (n - 1) for k in range(n)]]
            d = (a[-1] - a[-2]).normalized(); curl = rr.uniform(-.2, .9); a += [a[-1] + d * .07 + V(0, .01, .035 * curl), a[-1] + d * .12 + V(0, .03, .10 * curl)]
            for v in a: v.z = min(v.z, 1.08)
            p.strap(a, (0, 1, 0), .15, .014, WEB, var=.5); q = a[3]; t = (a[4] - a[2]).normalized(); o = t.cross(V(0, 1, 0)); o = o if o.x * s > 0 else -o; m = Matrix((t, V(0, 1, 0), t.cross(V(0, 1, 0)))).transposed(); c = q + o * .018      # the buckle, at the last hole
            for e in (-1, 1): p.box(c + V(0, e * .092, 0), (.11, .020, .022), STEEL, m=m, bevel=.004); p.box(c + t * e * .050, (.020, .20, .022), STEEL, m=m, bevel=.004)
            p.tube([c - t * .05, c + t * .05 + o * .004], .008, 5, STEEL)
            tail = [q - t * .02 + o * .03, q - t * .12 + o * .05, q - t * .24 + o * .045]; tail = [V(max(-.985, min(.985, v.x)), v.y + .01, v.z) for v in tail]; p.strap(tail, (0, 1, 0), .13, .010, WEB, var=.2)
    for s in (-1, 1):                     # two long straps tie the girths together
        a = [V(s * ((.62, .76, .86, .90, .88, .78, .60)[i] * .80 + .03), y, .36 + .62 * ((.62, .76, .86, .90, .88, .78, .60)[i] / .9) ** .8 * .66) for i, y in enumerate(Y)]; p.strap(spline(a, 2), [V(-s * .6, 0, .8)] * 13, .085, .012, WEB, var=.2)
    for s, y in ((-1, -.9), (1, .2), (-1, 1.3)):      # cut pieces on the floor
        a = [V(s * .5, y, .215), V(s * .62, y + .1, .26)]; p.strap([V(s * .30, y - .2, .25), V(s * .45, y - .1, .285), V(s * .60, y + .06, .345)], (.4, 1, 0), .13, .012, WEB, var=.5)
    return p

# ---------------------------------------------------------------- 4. the rooms' furniture
def desk():
    p = Parts(); p.box((0, .09, .735), (1.48, .60, .035), ENAMEL, bevel=.008, var=.5); p.box((0, .36, .40), (1.40, .018, .62), STEEL, var=.4)
    for s in (-1, 1): p.box((s * .70, .09, .36), (.035, .56, .72), STEEL, bevel=.006)
    p.box((.48, .09, .55), (.36, .52, .32), ENAMEL, bevel=.006, var=.5)
    for i in range(2): p.box((.48, -.175, .63 - .15 * i), (.33, .012, .13), ENAMEL, bevel=.003, var=.9); p.box((.48, -.19, .63 - .15 * i), (.10, .016, .014), STEEL)
    p.box((-.12, .20, .775), (.34, .26, .045), STEEL, bevel=.008, var=.4); p.box((-.12, .20, .975), (.52, .34, .36), ENAMEL, bevel=.03, var=.9); p.box((-.12, .375, .975), (.36, .04, .24), STEEL, bevel=.008, var=.3)
    G = [[V(-.12 + x * .205, .028 - .022 * (1 - x * x) * (1 - z * z) , .985 + z * .135) for x in [b / 3 - 1 for b in range(7)]] for z in [a / 3 - 1 for a in range(7)]]; p.sheet(G, SCREEN, glow=1.0, var=.5)
    for x, z, a, b in ((-.12, .985 + .148, .46, .026), (-.12, .985 - .148, .46, .026), (-.12 - .218, .985, .026, .322), (-.12 + .218, .985, .026, .322)): p.box((x, .022, z), (a, .03, b), RUBBER)
    p.box((-.12, -.10, .765), (.46, .15, .025), RUBBER, bevel=.006, var=.5); p.box((.34, -.08, .758), (.21, .29, .010), PAD, var=.95); p.lathe([(.034, .753), (.038, .84), (.033, .84), (.030, .78)], 10, ENAMEL, c=(.50, .18, 0)); p.disc(.031, 10, RUBBER, (.50, .18, .80))
    p.tube([(-.60, .26, .75), (-.60, .26, 1.02), (-.56, .18, 1.10), (-.50, .08, 1.11)], .010, 6, STEEL); p.lathe([(.07, .753), (.065, .77), (.0, .775)], 10, STEEL, c=(-.60, .26, 0)); p.lathe([(.055, -.05), (.022, .03), (.0, .035)], 10, ENAMEL, m=Matrix.Translation(V(-.49, .07, 1.10)) @ Matrix.Rotation(.3, 4, 'X'), var=.9)
    c = V(-.16, -.22, 0); p.lathe([(.022, .05), (.022, .44)], 8, STEEL, c=c)      # the chair, pushed in
    for i in range(5): a = TAU * i / 5 + .3; r = .165; p.box(c + V(r / 2 * math.sin(a), r / 2 * math.cos(a), .055), (.035, r, .025), STEEL, m=turn('Z', -math.degrees(a))); p.ball(c + V(r * math.sin(a), r * math.cos(a), .024), .024, RUBBER, seg=6)
    p.box(c + V(0, .02, .465), (.40, .36, .06), SEAT, bevel=.022, var=.5); p.box(c + V(0, -.145, .80), (.38, .045, .30), SEAT, bevel=.018, var=.5); p.box(c + V(0, -.155, .58), (.05, .012, .24), STEEL)
    return p
def suits():
    """Five white work suits on a rail of six hooks. All are empty: flat, creased, hung by the collar."""
    p = Parts(); p.box((0, .012, 1.90), (3.1, .024, .14), ENAMEL, bevel=.004, var=.5); p.box((0, .16, .13), (3.1, .30, .03), STEEL, bevel=.005)
    for x in (-1.5, 0, 1.5): p.box((x, .16, .06), (.03, .28, .12), STEEL)
    for i in range(6):
        x = -1.30 + .52 * i; p.tube([(x, .02, 1.91), (x, .09, 1.89), (x, .125, 1.91), (x, .13, 1.95)], .009, 6, STEEL); p.box((x, .028, 1.955), (.07, .008, .035), PAD, var=.95, skip=(0, -1, 0))
        if i == 3: continue               # the bare hook, and no boots under it
        rr = random.Random(i + 3); y0 = .125; sway = rr.uniform(-.03, .03); q = Parts()
        def limp(path, r, flat, seg=10):
            o = len(q.v); q.tube([(a, 0, c) for a, c in path], r, seg, CLOTH, var=i / 8 + .05)
            for v in q.v[o:]: f = 1 + .35 * n1(v.z * 9 + v.x * 6, i + v.x * 2); v.y = v.y * flat * f + .018 * n1(v.z * 5, i * 2.3 + 1)
        up = .20; sag = rr.uniform(.6, 1.1)      # hung by the loop of an open collar; flat, and the shoulders have dropped
        limp([(0, 1.655 + up), (0, 1.63 + up), (0, 1.58 + up), (0, 1.50 + up), (sway * .2, 1.38 + up), (sway * .5, 1.18 + up), (sway * .8, 1.02 + up), (sway, .92 + up), (sway, .87 + up)], [.085, .088, .13, .185, .205, .20, .195, .20, .17], .15, 14)
        q.tube([(.088 * math.cos(a), .022 * math.sin(a) - .002, 1.655 + up - .020 * math.sin(a)) for a in [TAU * b / 12 for b in range(13)]], .010, 5, RUBBER, caps=False); q.add([(.080 * math.cos(a), .020 * math.sin(a), 1.659 + up - .020 * math.sin(a)) for a in [TAU * b / 12 for b in range(12)]], [tuple(range(12))], VISOR, uv=[(0, [(.08 * math.cos(TAU * b / 12), .02 * math.sin(TAU * b / 12)) for b in range(12)])])
        for s in (-1, 1):
            b = rr.uniform(-.02, .03); limp([(s * .15, 1.535 + up), (s * .195, 1.45 + up - .03 * sag), (s * (.225 + b), 1.24 + up), (s * (.215 + b) + sway, 1.03 + up), (s * .205 + sway, .84 + up), (s * .20 + sway, .78 + up)], [.06, .072, .066, .062, .060, .056], .26)
            limp([(s * .09 + sway, .96 + up), (s * .100 + sway, .76 + up), (s * .098 + sway * 1.3, .54 + up), (s * .095 + sway * 1.5, .34 + up), (s * .092 + sway * 1.5, .27 + up)], [.095, .10, .092, .090, .088], .17)
            bx = x + s * .075 + rr.uniform(-.02, .02); p.box((bx, .17, .165), (.085, .25, .045), RUBBER, bevel=.012); p.tube([(bx, .11, .18), (bx, .105, .27), (bx + s * .006, .105, .35)], [.050, .046, .054], 9, RUBBER); p.disc(.046, 9, VISOR, (bx + s * .006, .105, .352))
        q.box((.0, .034, 1.24 + up), (.010, .006, .62), STEEL); q.box((.10, .034, 1.38 + up), (.08, .006, .05), PAD, var=.95)
        for v in q.v: v.x += x; v.y += y0
        p.join(q)
    return p
SEG = {'0': 'abcdef', '1': 'bc', '2': 'abged', '3': 'abgcd', '4': 'fgbc', '5': 'afgcd', '6': 'afgedc', '7': 'abc', '8': 'abcdefg', '9': 'abcdfg'}
def digits(p, text, x, z, h, y):
    """Numbers as a stencil would leave them, read from in front (so to the right is -x)."""
    w = h * .5; t = h * .15
    for ch in text:
        if ch == '.': p.box((x - t * .3, y, z - h / 2 + t / 2), (t, .003, t), INK, skip=(0, -1, 0)); x -= t * 2; continue
        for s in SEG[ch]:
            cx, cz, a, b = {'a': (.5, 1, 1, 0), 'g': (.5, .5, 1, 0), 'd': (.5, 0, 1, 0), 'f': (0, .75, 0, 1), 'b': (1, .75, 0, 1), 'e': (0, .25, 0, 1), 'c': (1, .25, 0, 1)}[s]; p.box((x - cx * w, y, z + (cz - .5) * (h - t)), (w - t * .3 if a else t, .003, h / 2 - t * .55 if b else t), INK, skip=(0, -1, 0))
        x -= w + t * 1.8
def marks():
    """How tall it was. Small neat marks at a knee's height, close together; then further and further apart; the last is on the ceiling."""
    p = Parts(); H = [.48, .53, .59, .66, .74, .84, .96, 1.10, 1.27, 1.47, 1.70, 1.97, 2.28, 2.62]; n = len(H)
    for i, h in enumerate(H):
        u = i / (n - 1); x = 4.35 - 8.35 * u ** .92; L = .34 + .50 * u; th = .010 + .012 * u; rr = random.Random(i); tilt = math.radians(rr.uniform(-1.4, 1.4) * (1 + u)); m = Matrix.Rotation(tilt, 3, 'Y')
        p.box((x, .003, h), (L, .006, th), INK, m=m, skip=(0, -1, 0)); k = .075 + .060 * u; w = k * 2.7; px = x - L / 2 - w / 2 - .03
        p.box((px, .004, h), (w, .008, k * 1.5), ENAMEL, bevel=.002, skip=(0, -1, 0), var=.5); digits(p, f'{h:.2f}', px + w / 2 - k * .32, h, k, .0095)
        for s in (-1, 1): p.stud((px + s * (w / 2 - .010), .008, h + k * .55), (0, 1, 0), .004, .003)
        p.box((x + L * .5, .003, h - .02 - .03 * u), (th * .8, .006, .05 + .07 * u), INK, skip=(0, -1, 0))
    x = -4.38; p.box((x, .003, 2.715), (.05, .006, .05), INK, skip=(0, -1, 0)); p.box((x, .36, 2.737), (.030, .72, .006), INK, skip=(0, 0, 1)); p.box((x, .74, 2.737), (.62, .030, .006), INK, skip=(0, 0, 1))      # over the corner, and out across the ceiling
    return p
def strips():
    p = Parts(); p.box((0, 0, 2.365), (2.0, .05, .05), STEEL, bevel=.006)
    for i in range(12):
        x = -.90 + 1.80 * i / 11; side = .014 if i % 2 else -.014; rr = random.Random(i); pull = {4: .10, 5: .16, 6: -.05}.get(i, 0); cut = .03 + .05 * rr.random(); G = []; w = .20
        for a in range(10):
            t = a / 9; z = 2.35 - (2.35 - cut) * t; tw = (.10 * n1(t * 2, i) + pull * 3.2 * t * t) ; c = V(x + .02 * n1(t * 2.5, i + 7) - pull * 1.2 * t * t, side + (.035 * n1(t * 2.2, i + 3) + pull * .7 * t) * t, z); G.append([c + V(math.cos(tw) * b * w / 2, math.sin(tw) * b * w / 2 + .010 * (1 - b * b) * (1 if i % 2 else -1), 0) for b in (-1, 0, 1)])
        p.sheet(G, PVC, thick=[[v + V(0, .005, 0) for v in r] for r in G], var=i / 12)
        p.stud((x, .026, 2.365), (0, 1, 0), .010, .006); p.stud((x, -.026, 2.365), (0, -1, 0), .010, .006)
    return p
def pipes():
    p = Parts(); W = 1.5; runs = ((2.10, .17, .105, ICE), (1.86, .13, .060, ICE), (1.70, .13, .042, HOT), (1.56, .12, .034, ICE), (1.44, .12, .034, ICE))
    for k, (z, y, r, tag) in enumerate(runs):
        n = 13 if tag == ICE else 9; p.tube([(-W + 2 * W * i / (n - 1), y, z) for i in range(n)], [r * (1 + (.10 * n1(i * .9 + .3, k) if tag == ICE and 0 < i < n - 1 else 0)) for i in range(n)], 12 if r > .08 else 8, tag, caps=False, var=k / 8)
        for x in (-.75, .75): p.tube([(x - .03, y, z), (x + .03, y, z)], r * 1.22 + .006, 12 if r > .08 else 8, STEEL)
    for x in (-.75, .75): p.box((x, .02, 1.78), (.06, .04, .96), STEEL, bevel=.006)
    for x in (-.75, .75):
        for z, y, r, _ in runs: p.box((x, y / 2, z - r * .6), (.035, y, .02), STEEL)
    c = V(.18, .13, 1.70); p.tube([c, c + V(0, .13, 0)], .018, 7, STEEL); p.ball(c, .062, STEEL, seg=9); w = [c + V(.085 * math.sin(TAU * i / 14), .13, .085 * math.cos(TAU * i / 14)) for i in range(15)]; p.tube(w, .010, 6, BOLT, caps=False)      # the valve of the warm one
    for i in range(3): a = TAU * i / 3; p.tube([c + V(0, .13, 0), c + V(.085 * math.sin(a), .13, .085 * math.cos(a))], .007, 5, BOLT, caps=False)
    p.lathe([(.045, 0), (.045, .03), (.0, .032)], 12, ENAMEL, m=Matrix.Translation(V(-.30, .175, 1.86)) @ Matrix.Rotation(-math.pi / 2, 4, 'X')); rr = random.Random(2)
    for i in range(15): z, y, r, t = runs[rr.choice((0, 0, 1, 3, 4))]; x = rr.uniform(-1.4, 1.4); L = rr.uniform(.05, .17); p.tube([(x, y, z - r * .9), (x, y, z - r - L * .5), (x, y, z - r - L)], [.016, .009, .002], 5, ICE, var=.9)
    return p
def gutter():
    p = Parts(); L = 4.0; prof = [(-.27, .0), (-.25, .055), (-.19, .075), (-.165, .070), (-.13, .030), (.0, .016), (.13, .030), (.165, .070), (.19, .075), (.25, .055), (.27, .0)]; n = 9
    p.sheet([[V(x, L * i / (n - 1), z) for x, z in prof] for i in range(n)], STEEL, var=.5)
    G = [[V(x * (.140 + .010 * n1(i * .8, x + 3)) * (1 if 0 < i < 16 else 1), L * i / 16, .046 + .004 * n1(i * .7, 2) * (0 < i < 16) + .004 * (1 - x * x)) for x in (-1, -.5, 0, .5, 1)] for i in range(17)]; p.sheet(G, FLUID, glow=.6, var=.5)
    for y in (.02, 1.34, 2.66, 3.98):
        for s in (-1, 1): p.box((s * .225, y, .060), (.07, .035, .025), STEEL, bevel=.004); p.stud((s * .225, y, .072), (0, 0, 1), .010, .007, dome=False, tag=BOLT)
    for y in (.67, 2.0, 3.33): p.box((0, y, .078), (.36, .030, .010), STEEL, bevel=.003)
    return p

PIECES = {'held': held, 'harness': harness, 'box': box_, 'bigbox': bigbox, 'suits': suits, 'desk': desk, 'strips': strips, 'pipes': pipes, 'gutter': gutter, 'marks': marks}
ID = {k: i for i, k in enumerate(PIECES)}

# ---------------------------------------------------------------- what the kit's library does not do: two more baked channels are not
# needed (the sheet gives them), but the breath must ride on the mesh and into the file.
def breath_of(P, skin):
    s, z = sheet_at(P); return np.where(skin, look(SH['breath'], s, z), 0).astype('f4')
_to_object, _place = kit_lib.to_object, kit_lib.place
def to_object(name, parts, x, pid=0):
    o = _to_object(name, parts, x, pid)
    if name == 'held':
        me = o.data; n = len(me.loops); t = np.empty(n * 4, 'f4'); me.attributes['tag'].data.foreach_get('color', t); vi = np.empty(n, 'i4'); me.loops.foreach_get('vertex_index', vi); tag = np.rint(t[::4] * 1024).astype(int) % 64; skin = np.ones(len(me.vertices), bool); skin[vi[tag != SKIN]] = False
        me.attributes.new('_BREATH', 'FLOAT', 'POINT').data.foreach_set('value', breath_of(verts(me), skin))
    return o
def place(kit, placements, path):
    """kit_lib's place(), with the _BREATH attribute kept and `sway: breath` on every piece that has one (it is never merged with others)."""
    class Ops:                            # the one export call, with attributes switched on
        def __getattr__(s, k): return getattr(bpy.ops, k)
        class export_scene:
            @staticmethod
            def gltf(**k):
                for o in bpy.context.selected_objects:
                    if '_BREATH' in o.data.attributes: o['sway'] = 'breath'
                return bpy.ops.export_scene.gltf(**{**k, 'export_attributes': True})
    class Bpy:
        ops = Ops()
        def __getattr__(s, k): return getattr(bpy, k)
    kit_lib.bpy = Bpy()
    try: _place(kit, placements, path)
    finally: kit_lib.bpy = bpy
kit_lib.to_object, kit_lib.place = to_object, place

# ---------------------------------------------------------------- paint
def vein_map():
    """Veins drawn in the sheet, 5 mm a cell: trees that climb out of the warm flesh, and finer ones coming down to meet them."""
    K = 200; ns, nz = int(2 * SMAX * K), int(ZTOP * K); m = np.zeros((nz, ns), 'f4'); rr = random.Random(23); yy, xx = np.mgrid[-7:8, -7:8]
    def grow(s, z, a, r, n, depth, seed):
        for i in range(n):
            a += .16 * n1(i * .13, seed) + .05 * n1(i * .6, seed + 5); s += .009 * math.cos(a); z += .009 * math.sin(a); q = max(.0035, r * (1 - .7 * i / n)); ci, cj = int((s + SMAX) * K), int(z * K)
            if not (8 < ci < ns - 9 and 8 < cj < nz - 9): return
            d = np.hypot((cj + yy + .5) / K - z, (ci + xx + .5) / K - SMAX - s); w = m[cj - 7:cj + 8, ci - 7:ci + 8]; np.maximum(w, np.clip(1 - d / q, 0, 1) * (1 - .45 * i / n), out=w)
            if depth and i > 8 and i % max(9, n // 7) == 0: grow(s, z, a + rr.choice((-1, 1)) * rr.uniform(.5, 1.1), q * .74, int(n * .55), depth - 1, rr.random() * 99)
    for k in range(34): grow(-6.6 + 13.2 * (k + rr.random()) / 34, rr.uniform(.2, 1.3), math.pi / 2 + rr.uniform(-.8, .8), rr.uniform(.011, .019), 200, 2, k * 3.3)
    for k in range(40): grow(-6.6 + 13.2 * (k + rr.random()) / 40, rr.uniform(2.3, 3.2), -math.pi / 2 + rr.uniform(-1.2, 1.2), rr.uniform(.007, .012), 150, 2, k * 5.1 + 40)
    return m ** .6
# The game lights these beside walls painted at .1-.18 and by a flashlight: at their real whiteness they burn out.
DIM = .68
def paint(B, size): return (paint_held if (fields(B).pid == 0).any() else paint_hold)(B, size)
def paint_held(B, size):
    """Albedo (sRGB), roughness, metal, height (metres) and emissive (linear) for every covered texel."""
    f = fields(B); P, N, tag, glow, var, n, edge, ao = f.P, f.N, f.tag, f.glow, f.var, f.n, f.edge, f.ao; z = P[:, 2]
    alb, rgh, met, hgt, emi = C3(n, .4, .4, .4), np.full(n, .5, 'f4'), np.zeros(n, 'f4'), np.zeros(n, 'f4'), np.zeros((n, 3), 'f4')
    big, mid, fine = fbm(P * 1.7, 4), fbm(P * 8 + 5, 4), fbm(P * 42 + 9, 3); down = P * np.array([1, 1, .05], 'f4'); streak = fbm(down * 12 + 3, 3); thin = pn(down * 48 + 1); warp = np.stack([pn(P * 6 + 11), pn(P * 6 + 23), pn(P * 6 + 37)], 1); upright = ss(.9, .4, np.abs(N[:, 2]))
    s, zz = sheet_at(P); g_ = lambda k: look(SH[k], s, zz).astype('f4'); heat = ss(1.45, .0, z + .34 * big + .05 * mid)
    # --- skin
    k = tag == SKIN; bone, rib, crease, press, w, high = (g_(q) for q in ('bone', 'rib', 'crease', 'press', 'w', 'high')); knob = ss(.03, .12, g_('vert')); gap_ = ss(.20, .08, w) * (1 - knob); ve = look(vein_map(), s, zz).astype('f4'); al = g_('al')
    net = (1 - ss(.0, .07, np.abs(pn(P * 9 + 1.3 * warp)))) * .5 + (1 - ss(.0, .08, np.abs(pn(P * 21 + 1.5 * warp + 40)))) * .35; net *= ss(-.3, .3, pn(P * 2.2 + 80)); deep = np.clip(np.maximum(crease, ss(.55, .12, ao)), 0, 1)
    cold = mix(C3(n, .83, .86, .88), (.66, .70, .765), ss(-.35, .45, big + .6 * mid)); cold = mix(cold, (.72, .66, .74), .55 * ss(.0, .5, fbm(P * 2.6 + 60, 3))); cold = mix(cold, (.90, .915, .90), .65 * bone * ss(.35, .7, high)); cold = mix(cold, (.30, .36, .56), .85 * np.maximum(ve, .55 * net))
    cold = mix(cold, (.34, .27, .40), .80 * deep)
    warm = mix(C3(n, .86, .64, .58), (.66, .32, .29), ss(-.35, .4, big + .6 * mid)); warm = mix(warm, (.93, .76, .66), .6 * bone * ss(.35, .7, high)); warm = mix(warm, (.42, .10, .13), .72 * np.maximum(ve, .5 * net)); warm = mix(warm, (.27, .045, .05), .85 * deep)
    sk = mix(cold, warm, ss(.05, .85, heat)); sk = mix(sk, mix(C3(n, .96, .955, .92), (.97, .84, .74), heat), .62 * knob); sk = mix(sk, mix(C3(n, .46, .42, .56), (.48, .15, .15), heat), .50 * gap_ + .30 * ss(.16, .0, np.abs(w - .33)) * (1 - ss(.3, .8, high))); sk = mix(sk, mix(C3(n, .52, .40, .55), (.50, .16, .16), heat), .55 * ss(.35, .95, press + .25 * mid)); sk = mix(sk, (.30, .17, .11), .45 * ss(.72, .98, press + .15 * mid) * ss(-.3, .2, streak)); sk *= (1 + .05 * fine + .05 * mid)[:, None]; sk *= (.60 + .40 * ss(.05, .8, .55 * ao + .45 * high))[:, None]
    f1, f2 = worley(P * np.array([26, 26, 34], 'f4') + .9 * warp); cell = ss(.0, .28, f2 - f1); wr = 1 - ss(.0, .22, np.abs(pn(np.stack([s * 5 + .5 * warp[:, 0], z * 26 + 1.4 * big * 6, al * 2], 1)))); melt = ss(.12, .5, thin * .7 + streak) * upright * ss(2.3, 1.5, z) * ss(.35, .9, z)
    ang = a_of(s); rad = np.hypot(P[:, 0], P[:, 1] - CY); lean = np.clip(np.abs(N[:, 0] * np.sin(ang) + N[:, 1] * np.cos(ang)), .25, 1); rest = np.clip((g_('d') - rad) * lean, -.025, .025) * (P[:, 1] > -2.57)
    alb[k] = sk[k]; rgh[k] = np.clip(.40 + .10 * mid + .08 * fine - .26 * deep - .20 * melt - .10 * heat + .12 * (ss(2.1, 2.9, z + .3 * big)), .12, .8)[k]; hgt[k] = (rest + .0042 * ve + .0016 * net * 2 + .0016 * cell * (1 - .6 * bone) - .0034 * wr * (1 - bone) * ss(-.2, .3, pn(P * 1.9 + 33)) + .0022 * mid + .0007 * fine)[k]
    # the light inside: it comes through where the skin is thin, and bones and veins stand in its way
    e = heat ** 1.9 * (1 - .78 * np.clip(bone, 0, 1)) * (1 - .62 * np.maximum(ve, .6 * net)) * (.55 + .45 * ss(-.4, .4, mid + .5 * big)) * (.35 + .65 * ss(.65, .25, high)); seam = heat * crease * .8
    hot = mix(mix(C3(n, .10, .004, .006), (.60, .040, .022), ss(.04, .55, e)), (.85, .12, .05), .75 * ss(.45, .95, e)); emi[k] = (hot * (.03 + .30 * e)[:, None] * ss(0, .1, e)[:, None] + np.array((.55, .045, .02), 'f4') * (.32 * seam)[:, None])[k]
    # --- steel: frost high up, melt below it, rust at the foot
    st = ~k; cold_ = ss(1.08, 1.60, z + .28 * big + .10 * mid) * (tag != COLLAR); f1, f2 = worley(P * 70); ice = np.clip(cold_ * (.35 + 1.1 * ss(-.35, .25, mid + .4 * fine)) , 0, 1); run = ss(.10, .5, thin * .6 + streak) * upright * (1 - cold_) * ss(.2, 1.4, z)
    brush = pn(np.stack([s * 4, z * 260, P[:, 0]], 1)); old = np.isin(tag, (OLDBELT, OLDBOLT)); q = .55 * big + .7 * mid + .3 * fine + np.where(old, .25, np.where(tag == COLLAR, -.28, -.38)) + .45 * edge * old + .25 * ss(1.0, .1, z); rust = ss(.0, .12, q)
    c = np.where(old[:, None], np.array((.30, .27, .26), 'f4'), np.array((.50, .53, .56), 'f4')) * (1 + .10 * mid + .07 * brush)[:, None]; c = np.where((tag == BOLT)[:, None], np.array((.70, .73, .75), 'f4') * (1 + .1 * mid)[:, None], c); c = np.where((tag == COLLAR)[:, None], np.array((.33, .34, .36), 'f4') * (1 + .15 * mid)[:, None], c)
    c = mix(c, (.80, .83, .85), .55 * ss(.2, .9, edge + .2 * mid) * ~old); c = mix(c, mix(C3(n, .30, .145, .08), (.17, .085, .06), ss(-.2, .4, fine + mid)), .9 * rust); c = mix(c, (.20, .21, .24), .5 * run); c = mix(c, (.10, .06, .06), .6 * ss(.6, .15, ao)); c = mix(c, (.30, .05, .045), np.where(tag == COLLAR, .22, .5) * heat * ss(.0, .5, mid + streak + .5 * (1 - ao)))
    c = mix(c, mix(C3(n, .88, .925, .96), (.70, .79, .88), ss(-.1, .4, fine)), .92 * ice)
    alb[st] = c[st]; rgh[st] = np.clip(.40 + .10 * mid + .06 * brush + .35 * rust - .22 * run * (1 - rust) - .16 * heat + .5 * ice, .14, .95)[st]; met[st] = (np.where(old, .35, .55) * (1 - rust) * (1 - ice))[st]; hgt[st] = (.0003 * brush - .0012 * rust * (1 + fine) + .0035 * ice * (.5 + ss(.05, .6, f1)) + .0010 * ice * fine)[st]
    frosty = k & (cold_ > 0); fr = np.clip(1.25 * ss(.45, 1.0, press + .35 * mid) * cold_ * ss(-.3, .25, mid + fine), 0, .85); alb[frosty] = mix(alb, (.90, .94, .97), fr)[frosty]; rgh[frosty] = (rgh + .4 * fr)[frosty]; hgt[frosty] += (.0016 * fr * ss(.05, .6, f1))[frosty]
    lin = np.clip(alb, 0, 1) ** 2.2; emi[st] += (lin * np.array((1.7, .20, .08), 'f4') * np.clip(f.spill * 1.5, 0, 1.0)[:, None])[st]
    return finish(f, size, alb * DIM, rgh, met, hgt, emi, back=(.5, .4, .4))

def paint_hold(B, size):
    """Everything that is not it: white enamel, steel, canvas and plastic, kept very clean for a long time."""
    f = fields(B); P, N, tag, glow, var, n, edge, ao = f.P, f.N, f.tag, f.glow, f.var, f.n, f.edge, f.ao; z = P[:, 2]; I = lambda *k: np.isin(f.pid, [ID[q] for q in k])
    alb, rgh, met, hgt, emi = C3(n, .4, .4, .4), np.full(n, .6, 'f4'), np.zeros(n, 'f4'), np.zeros(n, 'f4'), np.zeros((n, 3), 'f4')
    Q = P + 7.7 * f.pid[:, None]; big, mid, fine = fbm(Q * 2.1, 4), fbm(Q * 9 + 5, 4), fbm(Q * 46 + 9, 3); down = Q * np.array([1, 1, .05], 'f4'); streak = fbm(down * 14 + 3, 3); upright = ss(.85, .3, np.abs(N[:, 2])); low = ss(.45, .0, z); tone = (var - .5)[:, None]; dirt = ss(.75, .15, ao)
    def put(s, c, r, m=0, h=0):
        alb[s] = c[s]; rgh[s] = np.broadcast_to(r, (n,))[s]; met[s] = np.broadcast_to(m, (n,))[s]; hgt[s] = np.broadcast_to(h, (n,))[s]
    q = .5 * big + .7 * mid + .3 * fine + .5 * edge + .16 * low - .98; chip = ss(0, .035, q); rust = mix(C3(n, .34, .17, .09), (.18, .09, .06), ss(-.1, .4, fine + mid)); run = ss(.18, .6, streak + .3 * low + .3 * big) * upright
    c = C3(n, .85, .87, .86) * (1 + .07 * tone + .03 * mid[:, None]); c = mix(c, (.60, .58, .48), .35 * run); c = mix(c, rust, chip); c = mix(c, (.22, .21, .20), .65 * dirt); put(tag == ENAMEL, c, .34 + .08 * fine + .4 * chip + .1 * run, 0, -.0012 * chip + .0002 * mid)
    brush = pn(Q * np.array([5, 5, 160], 'f4')); q2 = .6 * big + .7 * mid + .3 * fine + .3 * low - np.where(I('gutter'), .45, .62); r2 = ss(0, .12, q2); base = np.where((tag == BOLT)[:, None], np.array((.68, .71, .73), 'f4'), np.array((.47, .50, .53), 'f4'))
    c = base * (1 + .10 * mid + .06 * brush)[:, None]; c = mix(c, (.76, .79, .81), .6 * ss(.2, .9, edge + .2 * mid)); c = mix(c, rust, .85 * r2); c = mix(c, (.14, .13, .13), .7 * dirt); ice = ss(-.1, .5, mid + .5 * fine + .3 * big) * (I('pipes') * .9 + I('bigbox') * .35 * ss(.5, 1.2, z)); c = mix(c, (.89, .93, .96), ice); put(np.isin(tag, (STEEL, BOLT)), c, .38 + .1 * mid + .3 * r2 + .4 * ice, .5 * (1 - r2) * (1 - ice), .0003 * brush - .0008 * r2 + .002 * ice * fine)
    # padding: quilted white canvas gone ivory, buttons at the crossings, grey where something lay on it
    flat = np.where(np.abs(N[:, 2])[:, None] > .5, P[:, :2], np.where(np.abs(N[:, 0])[:, None] > .5, P[:, 1:], P[:, [0, 2]])); g = .115; a, b = (flat[:, 0] + flat[:, 1]) / g, (flat[:, 0] - flat[:, 1]) / g; da, db = np.abs(a - np.rint(a)), np.abs(b - np.rint(b)); seam = np.exp(-(np.minimum(da, db) / .07) ** 2); puff = np.minimum(da, db) * 2; knot = np.exp(-(np.hypot(da, db) / .10) ** 2)
    c = mix(C3(n, .84, .82, .76), (.70, .66, .57), ss(-.3, .5, big + .5 * mid)); worn = ss(.85, .25, ao) * (tag == PAD); c = mix(c, (.47, .42, .38), .62 * worn); c = mix(c, (.40, .30, .24), .45 * ss(.1, .5, big + .5 * mid - .1) * worn); c = mix(c, (.36, .33, .30), .45 * seam + .4 * knot); card = var > .9; c = np.where(card[:, None], mix(C3(n, .88, .87, .80), (.42, .44, .46), .75 * (np.abs((P[:, 2] + P[:, 1] * I('desk')) * 48 % 1 - .5) < .16) * ss(-.25, .1, mid)), c)
    put(tag == PAD, c, .85 - .2 * worn, 0, np.where(card, 0, .016 * puff ** .6 - .006 * knot + .002 * mid))
    weave = np.sin(P[:, 1] * 900) * np.sin((P[:, 0] + P[:, 2]) * 900); c = mix(C3(n, .44, .385, .31) * (1 + .5 * tone), (.25, .205, .165), ss(-.2, .5, big + .6 * mid)); c = mix(c, (.72, .66, .55), .6 * ss(.1, .7, edge + .4 * mid)); hole = np.zeros(n, 'f4')
    if I('harness').any():                # a row of holes up every girth
        Yc = np.array([-1.62, -1.12, -.60, -.06, .48, 1.02, 1.56], 'f4'); dy = np.abs(P[:, 1:2] - Yc).min(1); an = np.arctan2(z - .36, np.abs(P[:, 0])); u = an / .115; hole = (I('harness') & (tag == WEB) & (an > .30)) * np.exp(-(np.hypot((u - np.rint(u)) * .115 * .8, np.abs(dy - .012) * .9) / .013) ** 4)
    c = mix(c, (.07, .055, .05), np.clip(hole * 1.2, 0, 1)); c = mix(c, (.12, .10, .09), .6 * dirt); put(tag == WEB, c, .72, 0, .0005 * weave + .0015 * mid - .004 * hole)
    fold = (1 - ss(0, .30, np.abs(pn(Q * np.array([13, 13, 2.0], 'f4'))))) * ss(-.25, .35, pn(Q * 3.1 + 20)); c = mix(C3(n, .88, .89, .87), (.80, .81, .78), ss(-.3, .5, big)); c = mix(c, (.60, .61, .60), .30 * fold + .55 * dirt); c = mix(c, (.60, .52, .38), .30 * ss(.15, .6, streak)); put(tag == CLOTH, c, .9, 0, -.005 * fold + .0008 * mid)
    smear = ss(.05, .55, streak + .5 * big + .2 * mid); c = mix(C3(n, .70, .77, .79), (.84, .88, .87), ss(-.3, .4, big + tone[:, 0])); c = mix(c, (.55, .57, .52), .55 * smear); hand = ss(.45, .0, np.abs(z - 1.15) / 1.2) * ss(.12, .45, mid + .6 * big); c = mix(c, (.42, .27, .22), .5 * hand); c = mix(c, (.93, .95, .95), .5 * ss(.2, .8, edge)); put(tag == PVC, c, .20 + .3 * smear, 0, .0012 * mid); emi[tag == PVC] = (np.clip(c, 0, 1) ** 2.2 * .045)[tag == PVC]
    f1, f2 = worley(Q * 60); c = mix(C3(n, .90, .935, .96), (.72, .80, .88), ss(-.1, .5, big + .6 * mid)); c = mix(c, (.50, .58, .66), .5 * dirt); put(tag == ICE, c, .80 - .35 * (var > .85), 0, .006 * mid + .004 * ss(.05, .6, f1) + .0015 * fine)
    c = mix(C3(n, .36, .22, .17), (.52, .35, .25), ss(-.2, .5, mid + fine)); c = mix(c, (.24, .12, .09), .7 * ss(0, .5, streak + big)); put(tag == HOT, c, .22 + .15 * mid, .45, .0008 * fine); emi[tag == HOT] = np.array((.022, .005, .003), 'f4')
    w_ = ss(-.3, .3, pn(Q * np.array([14, 2.2, 1], 'f4')) + .4 * mid); c = mix(C3(n, .17, .035, .035), (.32, .08, .065), w_); put(tag == FLUID, c, .10, 0, .003 * mid); emi[tag == FLUID] = (np.array((.045, .004, .003), 'f4') * (.25 + .75 * w_)[:, None])[tag == FLUID]
    s = tag == SCREEN                     # blank pale pink, a little uneven, and slowly nothing
    if s.any(): r = np.hypot((P[:, 0] + .12) / .205, (z - .985) / .135); L_ = (1 - .30 * ss(.3, 1.35, r)) * (1 + .05 * np.sin(z * 1400)) * (1 + .12 * big); put(s, C3(n, .30, .24, .24), .14); emi[s] = (np.array((.86, .50, .47), 'f4') * (L_ * .80)[:, None])[s]
    put(tag == INK, mix(C3(n, .07, .07, .08), (.34, .35, .36), .5 * ss(.25, .7, mid + .5 * fine)), .6); put(tag == RUBBER, mix(C3(n, .10, .105, .11), (.28, .28, .28), .5 * ss(.1, .7, edge + .4 * mid)), .6, 0, .0006 * fine); put(tag == VISOR, C3(n, .045, .055, .065), .10); f1, f2 = worley(Q * 50); put(tag == SEAT, mix(C3(n, .24, .29, .31), (.40, .44, .44), .6 * ss(.1, .8, edge + .3 * mid)), .5, 0, -.001 * (1 - ss(.02, .16, f2 - f1)))
    alb *= np.where(np.isin(tag, (SCREEN, FLUID, PVC, INK)), 1, .64 + .36 * ss(.05, .85, ao))[:, None]
    lin = np.clip(alb, 0, 1) ** 2.2; emi += lin * (np.where(I('desk')[:, None], np.array((1.0, .55, .50), 'f4'), np.array((1.2, .25, .12), 'f4')) * np.clip(f.spill * .55, 0, .6)[:, None]) * ~np.isin(tag, (SCREEN, FLUID))[:, None]
    return finish(f, size, alb * DIM, rgh, met, hgt, emi, back=(.5, .5, .5))

# ---------------------------------------------------------------- looks
# Eye and aim in the piece's own frame (x west, y south, from its floor point), lens in mm on a 36 mm frame.
LOOKS = {'far': ((0, 17.7, 1.62), (0, 2, 1.5), 78), 'fps': ((0, 17.7, 1.62), (0, 2, 1.55), 24), 'south': ((0, 6.4, 1.62), (0, 2, 1.55), 24), 'west': ((5.7, -.5, 1.62), (2, -.5, 1.6), 21), 'east': ((-5.7, -.5, 1.62), (-2, -.5, 1.6), 21),
         'low': ((-1.5, 5.2, .55), (.1, 2.2, 1.35), 24), 'southwest': ((4.6, 4.4, 1.62), (1.4, 1.2, 1.5), 22), 'close': ((.5, 4.3, 1.62), (.1, 2.2, 1.7), 28)}
def look_held(me, out, clay=False):
    """The cell, the ring round it and the black corridor in grey, warm light low in the cell and a little cold light from above."""
    sc = bpy.context.scene
    for o in list(bpy.data.objects): bpy.data.objects.remove(o, do_unlink=True)
    sc.render.engine = 'BLENDER_EEVEE'; sc.render.resolution_x, sc.render.resolution_y = (960, 720); sc.eevee.taa_render_samples = 24; sc.eevee.use_raytracing = not clay; sc.view_settings.view_transform = 'AgX'; sc.view_settings.look = 'AgX - Medium High Contrast'
    sc.world = bpy.data.worlds.new('dim'); sc.world.use_nodes = True; bg = sc.world.node_tree.nodes['Background']; bg.inputs[0].default_value = (.5, .6, .75, 1); bg.inputs[1].default_value = .02
    g = bpy.data.materials.new('room'); g.use_nodes = True; b = g.node_tree.nodes['Principled BSDF']; b.inputs[0].default_value = (.20, .21, .22, 1); b.inputs['Roughness'].default_value = .6
    q = Parts()
    def block(x0, x1, y0, y1, z0, z1): q.box(((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2), (x1 - x0, y1 - y0, z1 - z0), 0)
    block(-9, 9, -9, 27, -.1, 0); block(-3.1, 3.1, -3.2, -2.6, 0, 6); block(-3.1, 3.1, -3.2, 2.6, 3.4, 4.2)
    for s in (-1, 1): block(*sorted((s * 1.9, s * 3.1)), 1.8, 3.0, 0, 6); block(*sorted((s * 6.8, s * 7)), -7, 7, 0, 6.2); block(*sorted((s * 2.9, s * 7)), 6.6, 7.0, 0, 6.2); block(*sorted((s * 2.9, s * 3.1)), 6.6, 10.5, 0, 2.9); block(*sorted((s * 1.8, s * 3.1)), 10.5, 24, 0, 2.9)
    block(-3.1, 3.1, 6.6, 24, 2.9, 3.1); block(-7, 7, 6.6, 7, 2.9, 6.2); block(-7, 7, -7, 7, 6.2, 6.4); block(-7, 7, -7, -6.8, 0, 6.2)
    r = q.mesh('room'); r.materials.append(g); sc.collection.objects.link(bpy.data.objects.new('room', r)); o = bpy.data.objects.new('held', me); sc.collection.objects.link(o)
    def light(kind, at_, aim, e, color, **k):
        l = bpy.data.lights.new(kind, kind); l.energy = e; l.color = color
        for a, v in k.items(): setattr(l, a, v)
        o = bpy.data.objects.new(kind, l); o.location = at_; o.rotation_euler = (V(*aim) - V(*at_)).to_track_quat('-Z', 'Y').to_euler(); sc.collection.objects.link(o)
    warm, cold = (1, .40, .22), (.80, .90, 1)
    light('AREA', (.9, 3.3, .12), (0, 2, 1.0), 16, warm, size=1.0); light('AREA', (-1.3, 3.0, .12), (-.4, 2, 1.0), 9, warm, size=.6)
    for s in (-1, 1): light('AREA', (s * 3.7, .6, .12), (s * 2, 0, 1.0), 16, warm, size=1.0); light('AREA', (s * 3.3, -1.9, .12), (s * 2, -1.5, 1.0), 8, warm, size=.5); light('AREA', (s * 5.0, -4.6, 5.0), (s * 2.3, -.3, 1.8), 170, cold, size=.8)
    light('AREA', (2.6, 6.2, 3.9), (0, 2, 2.0), 130, cold, size=1.0); light('AREA', (-2.4, 6.2, 4.4), (0, 2, 2.0), 45, cold, size=1.6)
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam')); sc.collection.objects.link(cam); sc.camera = cam; cam.data.sensor_width = 36; want = opt('--views').split(',') if opt('--views') else LOOKS
    for k in want:
        e, a, lens = LOOKS[k]; cam.location = e; cam.rotation_euler = (V(*a) - V(*e)).to_track_quat('-Z', 'Y').to_euler(); cam.data.lens = lens; sc.render.filepath = os.path.join(out, f'held-{k}.png'); bpy.ops.render.render(write_still=True)
def clay(out):
    """The sheet at its full fineness, and the belts, in plain grey."""
    bpy.ops.wm.read_factory_settings(use_empty=True); random.seed(1); sculpt(); o = skin_mesh(None); p = Parts(); belts(p, random.Random(5)); collar(p); b = bpy.data.objects.new('b', p.mesh('b')); bpy.context.scene.collection.objects.link(b)
    for x, c, r, m in ((o, (.55, .5, .48), .42, 0), (b, (.12, .12, .13), .4, .6)):
        for f in x.data.polygons: f.use_smooth = x is o
        k = bpy.data.materials.new('c'); k.use_nodes = True; n = k.node_tree.nodes['Principled BSDF']; n.inputs[0].default_value = (*c, 1); n.inputs['Roughness'].default_value = r; n.inputs['Metallic'].default_value = m; x.data.materials.append(k)
    select([o, b]); bpy.ops.object.join(); print('clay', len(o.data.polygons)); os.makedirs(out, exist_ok=True); look_held(o.data, out, True)

def render(kit, out, only):
    if 'held' in kit and (not only or 'held' in only): os.makedirs(out, exist_ok=True); look_held(kit['held'], out)
    rest = {k: m for k, m in kit.items() if k != 'held'}
    if rest: _render(rest, out, only)
_render, kit_lib.render = kit_lib.render, render
VIEWS = {'harness': (.5, [('side', 90, 3.6, 24), ('front', 32, 4.0, 26), ('close', 60, 1.9, 24)]), 'box': (.4, [('front', -40, 1.9, 34), ('top', -75, 1.1, 24, .5), ('lid', 60, 1.9, 34)]), 'bigbox': (.7, [('front', -40, 3.1, 28), ('top', -80, 1.5, 20, .9), ('lid', 60, 3.1, 28)]),
         'suits': (1.0, [('front', 8, 3.3, 28), ('side', 50, 2.6, 28), ('close', -14, 1.5, 28, 1.35)]), 'desk': (.8, [('sitter', 165, 1.9, 30), ('front', 30, 2.1, 30), ('side', 235, 1.9, 30)]), 'strips': (1.2, [('front', 0, 3.0, 28), ('side', 60, 2.4, 28), ('back', 170, 3.0, 28)]),
         'pipes': (1.7, [('front', 0, 2.8, 26), ('side', 55, 2.4, 26), ('close', -10, 1.3, 26, 1.75)]), 'gutter': (0, [('front', 180, 2.0, 24), ('side', 120, 2.0, 24, .0)]), 'marks': (1.45, [('front', 0, 6.4, 24), ('first', 38, 6.0, 40, .9), ('last', -42, 5.2, 28, 1.9)])}
HOLD = [k for k in PIECES if k != 'held']
if __name__ == '__main__':
    if '--clay' in argv: clay(opt('--render')); sys.exit()
    run(name='confinement', pieces=PIECES, atlas={'held': ['held'], 'hold': HOLD}, size={'held': 2048, 'hold': 2048}, density={'box': 1.5, 'desk': 1.4, 'marks': 1.5, 'strips': .7, 'bigbox': .85, 'harness': .95, 'gutter': .9}, paint=paint, cache=os.path.join(HERE, 'confinement-kit.blend'), source=open(os.path.abspath(__file__)).read(), soft=(SKIN, CLOTH, ICE), on_wall=('suits', 'pipes', 'marks'), views=VIEWS, stage=lambda k, g: (1.62, 0, 3.0, []), wall=(.20, .21, .21))
