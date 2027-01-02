# The Lying-In Ward's set pieces, modelled and painted from nothing in headless Blender. Generic parts: ../kit_lib.py.
#   blender --background --factory-startup --python-exit-code 1 --python assets-source/ward-kit/build.py -- --place place.json --out level.art.glb
#   ... -- --render OUTDIR [--only mother,bed]     looks at the pieces under a torch
#   ... -- --draft mother [--half] --render OUTDIR builds only that piece (--half: at half size) and caches nothing
#   ... -- --rebuild                               ignores the cached ward-kit.blend
#   ... -- --bakes DIR                             keeps the bakes of unchanged geometry, for working on the paint
#
# place.json: [{"piece": "bed", "pos": [x, y, z], "yaw": radians, "room": 5}, ...] in the GAME's frame (metres, y up,
# yaw 0 faces -z, pi/2 faces +x). pos is the floor point under the piece, or at the wall behind "cords" and "curtain"
# (the curtain runs out of the wall along its own front). "mother" stands on the theatre's plinth: pos is the plinth's top.
#
# Pieces are built with x right, +y FRONT, z up. The materials are single-sided and must stay so: the incubator's fluid is
# a box facing INWARD, so from every side you see the lit far wall with the thing in front of it.
# The mother's skin is opaque. What is inside shows on it as a painted shadow: rays through each of the four windows
# between her muscle bands find the thing inside (shadow_map()), and through the real tear in front you see it itself.
# The game gives emissive surfaces no light of their own: the glow and its spill are in the emissive map.
import os, sys
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, os.path.dirname(HERE)); sys.dont_write_bytecode = True
from kit_lib import *
import kit_lib

(ENAMEL, MINT, IRON, STEEL, LEATHER, CLOTH, FLESH, CORD, VEIN, FIGURE, MEMBRANE, FLUID, RIM, GLASS, LENS, TILE, PLASTER, LATH, RUBBER, POOL, AMBER, SWADDLE, INSIDE, SAC, SCUM, EYE) = range(26)
Parts.STUD = STEEL
def arc(c, r, a0, a1, n, u=(1, 0, 0), v=(0, 0, 1)): c, u, v = V(*c), V(*u), V(*v); return [c + u * r * math.cos(a0 + (a1 - a0) * i / n) + v * r * math.sin(a0 + (a1 - a0) * i / n) for i in range(n + 1)]
def taper(n, a, b, p=1.0): return [a + (b - a) * (i / (n - 1)) ** p for i in range(n)]
def castor(p, x, y, r=.045, a=.4):
    p.tube([(x, y, r * 2 + .05), (x, y, r * 2 - .005)], .014, 5, STEEL, caps=False); m = Matrix.Translation(V(x, y, r)) @ Matrix.Rotation(a, 4, 'Z') @ Matrix.Rotation(math.pi / 2, 4, 'Y')
    p.lathe([(.004, -.013), (r * .96, -.012), (r * .96, .012), (.004, .013)], 9, RUBBER, m=m)
    for s in (-1, 1): d = Matrix.Rotation(a, 3, 'Z') @ V(s * .019, 0, 0); p.box(V(x, y, r + .022) + d, (.005, .03, r + .03), STEEL, m=Matrix.Rotation(a, 3, 'Z'))

def drape(p, s, prof, y0, y1, tips, n=12, hem=.06, seed=0, sag=.0):
    """Wet skin run over an edge: a thin web, thickest where it lies, torn at the foot into a few strings.
    s: side (+-1). prof: (x, z) from where it lies to where it hangs. tips: (place 0..1, how far the web reaches there, string down to z, its radius)."""
    F, B, G = [], [], []; x1, z1 = prof[-1]
    def low(u): return z1 - hem * (.25 + .5 * abs(n1(u * 9, seed))) - max([l * math.exp(-((u - t) / .055) ** 2) for t, l, _, _ in tips])
    rows = [(x, z, k / len(prof) * .30) for k, (x, z) in enumerate(prof)] + [(None, .5, .55), (None, 1, 1)]
    for x, z, g in rows:
        f, b = [], []
        for i in range(n + 1):
            u = i / n; e = min(1, 6 * min(u, 1 - u)); y = y0 + (y1 - y0) * (.5 + (u - .5) * (.62 + .38 * min(1, g * 4) - .16 * g)) + .030 * n1(u * 3 + g * 4, seed + 3)
            q = V(s * (x - .05 * (1 - e) * (1 - g)), y, z + .012 * n1(u * 7, seed + 1) * (g < .3)) if x is not None else V(s * (x1 + .004 + .010 * n1(u * 11 + z, seed + 5)), y, z1 + (low(u) - z1) * z)
            t = .010 * (1 - .8 * g); f.append(q); b.append(q - V(s * t * (g > .2), 0, t * (g <= .2))); G.append(.28 * g)
        F.append(f); B.append(b)
    if s > 0: F, B = [f[::-1] for f in F], [b[::-1] for b in B]
    p.sheet(F, FLESH, thick=B, glow=G + G, var=.5)
    for k, (t, l, z, rad) in enumerate(tips):
        y = y0 + (y1 - y0) * (.5 + (t - .5) * .84); a = low(t) + .03; w = .02 * n1(k * 1.7, seed + 7); m = 4
        p.tube([(s * (x1 + .004 + .008 * n1(j * .9, k + seed)), y + w * (j / m) ** 2, a + (z - a) * j / m) for j in range(m + 1)], [rad * 1.15, rad * .65, rad * .45, rad * .5, rad * .95], 5, FLESH, glow=.22, var=.5)
def puddle(p, x, y, r, seed, sy=1.0, z=.004, tag=None):
    q = [cyl(r * (1 + .55 * n1(i * .9, seed)), TAU * i / 14, z) for i in range(14)]; q = [V(x + a.x, y + a.y * sy, z) for a in q]; p.add(q, [tuple(range(14))[::-1]], POOL if tag is None else tag, uv=[(0, [a[:2] for a in q[::-1]])])

# ---------------------------------------------------------------- 1. the mother
SACZ = [(1.0, .36), (1.3, .46), (1.6, .74), (1.95, 1.0), (2.3, 1.10), (2.7, 1.05), (3.1, .88), (3.5, .65), (3.9, .44), (4.3, .29), (4.6, .22)]
def sac_r(a, z):
    """Radius of her outer skin: a heavy hanging drop, the widest part low, pushed out where the thing inside leans on it."""
    k = next((i for i in range(len(SACZ) - 1) if z <= SACZ[i + 1][0]), len(SACZ) - 2); p = [SACZ[max(0, min(len(SACZ) - 1, k + d))] for d in (-1, 0, 1, 2)]
    t = min(1, max(0, (z - p[1][0]) / (p[2][0] - p[1][0]))); b, c, a_, d = p[1][1], p[2][1], p[0][1], p[3][1]
    r = .5 * (2 * b + (c - a_) * t + (2 * a_ - 5 * b + 4 * c - d) * t * t + (3 * b - a_ - 3 * c + d) * t ** 3)
    r *= 1 + .09 * noise.noise(V(math.sin(a) * 1.1 + 4, math.cos(a) * 1.1, z * 1.1)); q = V(math.sin(a), math.cos(a), z)
    for (ax, zz, w, h) in ((1.25, 2.10, .20, .11), (-1.45, 2.15, .22, .10), (math.pi, 2.35, .34, .06), (2.5, 1.75, .2, .10), (-2.5, 2.85, .2, .09), (1.9, 3.0, .2, .08)): r += h * math.exp(-((q - V(math.sin(ax), math.cos(ax), zz)).length / w / 1.5) ** 2)
    return max(.02, r)
def skin(a, z, off=0.0): return cyl(sac_r(a, z) + off, a, z)
TZ0, TZ1 = 1.34, 3.16
def tear_mid(z): return .42 * (z - 2.3) + .09 * math.sin(z * 5.3) + .03
def tear_half(z):                         # metres: a slit below that gapes over the thing's face
    t = (z - TZ0) / (TZ1 - TZ0); return -.05 if not 0 < t < 1 else -.03 + .55 * max(0, math.sin(math.pi * t ** 1.62)) ** .85 + .06 * n1(z * 4, 2) + .03 * n1(z * 11, 7)
def band_a(k, z): return TAU * (k + .5) / 4 + .20 * math.sin(z * 1.9 + k * 1.7)      # the four muscle bands between her windows

EYES, BEAK = [], []
def creature():
    """What is inside: curled up with its spine against her back, its head bowed right down into the tear and far too big for it,
    one hand out over the edge. Returns its skin, its hand and eyes (meshed apart, they are too fine to melt), its bones, which
    only the shadow sees, and the bones as they show through her back, where its skull hangs to one side of a bent spine."""
    g, hand, bone, back = Parts(), Parts(), Parts(), Parts(); rr = random.Random(8)
    sp = spline([(-.34, -.26, 1.60), (.06, -.50, 1.76), (.38, -.64, 2.08), (.42, -.70, 2.46), (.14, -.72, 2.82), (-.20, -.60, 3.08), (-.24, -.26, 3.26), (-.04, .06, 3.14), (.14, .26, 2.90)], 4); n = len(sp)
    rad = [.07 + .17 * math.sin(math.pi * min(1, (i + 1) / n * 1.15)) ** .8 for i in range(n)]; g.tube(sp, rad, 11, FIGURE); bone.tube(sp, .042, 6, 0); back.tube(sp[:24], .042, 6, 0); hub = V(0, 0, 2.5)
    for i in range(1, n - 1):             # a saw of vertebrae, and ribs of no two lengths
        t = (sp[i + 1] - sp[i - 1]).normalized(); out = sp[i] - hub; out = (out - t * out.dot(t)).normalized(); side = t.cross(V(0, 1, 0)).normalized()
        for b in (bone, back)[:2 if i < 23 else 1]:
            b.ball(sp[i] + out * .03, (.085, .05, .034), 0, seg=6, m=V(0, 1, 0).rotation_difference(out).to_matrix()); b.ball(sp[i] + side * .05, (.05, .03, .02), 0, seg=6)
            if 5 < i < 21:
                w = math.sin(math.pi * (i - 4) / 18) ** .7
                for q in (-1, 1):
                    L = (.50 if q > 0 else .34) * w * (.55 + .45 * rr.random())
                    if (i * 7 + q) % 9: b.tube([sp[i] + side * q * L * math.sin(u * 1.9) + V(0, .50 * w * (1 - math.cos(u * 1.9)) / 2, 0) - t * (.10 * u * q) for u in [k / 6 for k in range(7)]], .015, 5, 0)
        if 1 < i < n - 5: g.ball(sp[i] + out * (rad[i] * .92), (.05, .085, .06), FIGURE, seg=8)
    q = spline([(-.22, -.60, 3.10), (-.44, -.55, 3.10), (-.60, -.5, 2.94), (-.63, -.5, 2.70), (-.55, -.5, 2.50), (-.44, -.5, 2.38)], 4); back.tube(q, [.05, .08, .12, .155, .175, .18, .175, .16, .14, .12, .10, .085, .07, .06, .05, .042, .035, .03, .025, .02, .012][:len(q)], 9, 0)
    # The head: far too big, and turned so that one enormous eye fills the gap; a hooked beak of old horn under it.
    H = V(.14, .31, 2.62); g.ball(H, (.45, .46, .40), FIGURE, seg=16); g.ball(H + V(-.02, -.12, .14), (.38, .36, .32), FIGURE, seg=12); bone.ball(H, (.40, .42, .36), 0, seg=12)
    for pts, r0, r1 in (([(.09, .62, 2.38), (.05, .84, 2.26), (-.02, .95, 2.10), (-.07, .95, 1.95), (-.065, .88, 1.84)], .19, .008), ([(.02, .58, 2.30), (-.06, .74, 2.14), (-.13, .82, 2.00), (-.17, .83, 1.90)], .14, .008)):
        q = spline(pts, 4); m = len(q); w = [r1 + (r0 - r1) * (1 - (i / (m - 1)) ** 1.5) for i in range(m)]; g.tube(q, w, 10, FIGURE); bone.tube(q, [v * .7 for v in w], 8, 0); BEAK.append([(a, k) for a, k in zip(q, w)][3:])
    for x, y, z, R_, lid, gl, ax in ((.150, .765, 2.580, .210, .62, .8, .1), (-.24, .665, 2.68, .072, .9, .45, -.3)):      # the second one is small, and half shut
        c = V(x, y, z); EYES.append((c, R_)); hand.ball(c, (R_, R_, R_), EYE, seg=16 if R_ > .1 else 9, glow=gl)
        for up, th in ((1, .30), (-1, .22)):
            for k in (1, 1.28): g.tube([c + turn('Z', -math.degrees(ax)) @ V(R_ * 1.06 * k * math.cos(b), R_ * (.10 + .86 * math.sin(b)) / k ** 1.5, up * R_ * k * (1.0 - (.50 if up > 0 else .16) * lid * math.sin(b) ** 2) * max(0, math.sin(b)) ** .6) for b in [math.pi * j / 8 for j in range(9)]], th * R_, 7, FIGURE)
    g.tube([H + V(-.34, .22, .17), H + V(-.14, .46, .22), H + V(.14, .50, .25), H + V(.38, .30, .18)], [.05, .085, .085, .05], 8, FIGURE)
    def limb(pts, r, n=5, into=g, seg=8, bones=True):
        q = spline(pts, n); rr_ = [r[0] + (r[1] - r[0]) * i / (len(q) - 1) + .22 * r[1] * abs(math.cos(math.pi * i / n)) ** 6 for i in range(len(q))]; into.tube(q, rr_, seg, FIGURE)
        if bones: bone.tube(q, [v * .5 for v in rr_], 6, 0); back.tube(q, [v * .4 for v in rr_], 6, 0)
        return q
    limb([(-.20, -.40, 2.95), (-.66, -.20, 2.78), (-.80, .16, 2.42), (-.62, .46, 2.26), (-.46, .62, 2.20)], (.10, .06))      # the arm that reaches out
    limb([(.20, -.50, 2.72), (.66, -.30, 2.62), (.84, .10, 2.30), (.62, .34, 2.02), (.40, .60, 1.98)], (.10, .04))
    limb([(.20, -.48, 1.95), (.66, -.16, 1.96), (.66, .30, 1.80), (.30, .42, 1.66), (.10, .36, 1.84)], (.12, .04)); limb([(-.10, -.40, 1.78), (-.50, -.18, 2.0), (-.52, .30, 1.94), (-.26, .46, 1.70)], (.11, .04))
    q = spline([(-.30, -.30, 1.62), (-.58, -.38, 1.72), (-.76, -.38, 1.98), (-.66, -.42, 2.22), (-.48, -.46, 2.18), (-.50, -.46, 2.04)], 4)      # a tail
    for b, k in ((g, 1), (bone, .6), (back, .6)): b.tube(q, [v * k for v in taper(len(q), .085, .016)], 7, FIGURE)
    w = V(-.46, .62, 2.20); hand.ball(w, (.08, .09, .12), FIGURE, seg=8)
    for k in range(4):                    # four fingers far too long, well apart, hooked over the lip
        z = (2.56, 2.36, 2.15, 1.94)[k]; a = tear_mid(z) - (tear_half(z) + .02) / sac_r(0, z); L = (.34, .44, .46, .36)[k]; o = cyl(sac_r(a, z) - .08, a + .13, z + .02)
        q = spline([w + V(0, 0, (.06, .02, -.03, -.07)[k]), w.lerp(o, .6) + V(.02, .05, .02), o, skin(a + .01, z + .05, .075), skin(a - L * .42, z + .03, .070), skin(a - L * .78, z - .03, .045), skin(a - L, z - .10, .002)], 2); m = len(q); hand.tube(q, [(.050 - .036 * (i / (m - 1)) ** 1.3) * (1 + .22 * (i in (6, 8, 10))) for i in range(m)], 6, FIGURE)
    return g, hand, bone, back

SIL = {}
def shadow_map(skin_, bones, back):
    """How much of the glow the thing inside takes from each point of her skin, flesh faint and bone dark as in an X-ray:
    rows z 1..4.3, columns angle."""
    na, nz = 480, 300; M = {}
    for name, t, tb in (('skin', skin_.bvh(), back.bvh()), ('bone', bones.bvh(), back.bvh())):
        m = M[name] = np.zeros((nz, na), 'f4')
        for j in range(nz):
            z = 1.0 + 3.3 * (j + .5) / nz; ed = [band_a(k, z) for k in range(4)]
            for i in range(na):
                a = TAU * (i + .5) / na; k = sum(a > e for e in ed) % 4; m[j, i] = (tb if k == 2 and name == 'bone' else t).ray_cast(skin(a, z), -cyl(1, TAU * k / 4, 0), 1.15 if k == 2 else 2.2)[0] is not None
    def blur(m, n):
        for _ in range(n): m = (np.roll(m, 1, 1) + 2 * m + np.roll(m, -1, 1)) / 4; m = np.concatenate([m[:1], (m[:-2] + 2 * m[1:-1] + m[2:]) / 4, m[-1:]])
        return m
    SIL['m'] = np.clip(.40 * blur(M['skin'], 7) + .70 * blur(M['bone'], 1), 0, 1)
def vein_map():
    """Veins over her skin, drawn in the same angle and height grid: a tree of them climbing from each root."""
    na, nz = 1400, 660; m = np.zeros((nz, na), 'f4'); rr = random.Random(23)
    def grow(a, z, da, dz, r, n, depth, s):
        for i in range(n):
            da += .30 * n1(i * .11, s) - .05 * da; h = math.hypot(da, dz); a += .008 * da / h / sac_r(a, z); z += .008 * dz / h
            if not 1.05 < z < 4.1: return
            q = r * (1 - .75 * i / n); k = max(1, int(q / .005) + 1); R_ = sac_r(a, z); ci, cj = int(a / TAU * na), int((z - 1) / 3.3 * nz); w = max(1, int(k * 1.12 / R_) + 1)
            for j in range(max(0, cj - k), min(nz, cj + k + 1)):
                for c in range(ci - w, ci + w + 1):
                    d = math.hypot((j + .5) / nz * 3.3 + 1 - z, ((c + .5) / na * TAU - a) * R_); m[j, c % na] = max(m[j, c % na], 1 - d / q) if d < q else m[j, c % na]
            if depth and i and i % (n // 4) == 0: sg = rr.choice((-1, 1)); grow(a, z, da + sg * rr.uniform(.8, 1.6), dz * rr.uniform(.3, .9), q * .72, int(n * .5), depth - 1, rr.random() * 99)
    for k in range(8): grow(TAU * (k + .5 * rr.random()) / 8, 1.15 + .2 * rr.random(), rr.uniform(-.5, .5), 1, .030, 260, 2, k * 3.3)
    for k in range(6): grow(TAU * (k + .5 * rr.random()) / 6 + .4, 3.9, rr.uniform(-.5, .5), -1, .024, 170, 2, k * 5.1 + 40)
    SIL['v'] = m ** .4
def shadow_at(P, what='m'):
    m = SIL[what]; nz, na = m.shape; u = (np.arctan2(P[:, 0], P[:, 1]) % TAU) / TAU * na - .5; v = np.clip((P[:, 2] - 1.0) / 3.3 * nz - .5, 0, nz - 1.001); i, j = np.floor(u).astype(int), np.floor(v).astype(int); f, g = u - i, v - j
    return (m[j, i % na] * (1 - f) + m[j, (i + 1) % na] * f) * (1 - g) + (m[j + 1, i % na] * (1 - f) + m[j + 1, (i + 1) % na] * f) * g

def mother():
    p = Parts(); rr = random.Random(4)
    # --- the delivery table: a cast iron foot, a hydraulic column, a steel frame, three leather pads, the back one raised.
    p.box((0, 0, .05), (.30, 1.30, .10), ENAMEL, bevel=.03, var=.5); p.box((0, .42, .045), (.96, .26, .09), ENAMEL, bevel=.03, var=.5); p.box((0, -.46, .045), (.96, .26, .09), ENAMEL, bevel=.03, var=.5)
    p.lathe([(.25, .09), (.25, .13), (.19, .17), (.19, .40), (.21, .41), (.21, .45), (.13, .46), (.13, .68)], 20, ENAMEL, var=.95)
    for i in range(6): p.stud(cyl(.22, TAU * i / 6, .13), (0, 0, 1), .018, .018, dome=False)
    for s in (-1, 1): p.box((s * .36, .02, .705), (.05, 1.62, .07), ENAMEL, bevel=.01, var=.95); p.tube([(s * .47, -.72, .80), (s * .47, .84, .80)], .017, 7, STEEL)
    for y in (-.70, -.1, .46, .80): p.box((0, y, .70), (.94, .05, .05), ENAMEL, var=.5)
    for s in (-1, 1):
        for y in (-.70, -.1, .46, .80): p.tube([(s * .47, y, .70), (s * .47, y, .80)], .013, 5, STEEL)
    p.box((0, .0, .745), (.84, 1.66, .025), ENAMEL, bevel=.01)
    def pad(c, l, m=None, w=.80, h=.10):
        rings = []
        for i in range(6):
            t = i / 5 * 2 - 1; e = (1 - abs(t) ** 6) ** .5 * .35 + .65; y = l / 2 * t; q = [V(w / 2 * math.copysign(abs(math.sin(b)) ** .45, math.sin(b)) * (.96 + .04 * e), y, h / 2 * e * math.copysign(abs(math.cos(b)) ** .45, math.cos(b))) for b in (TAU * (j + .5) / 12 for j in range(12))]
            rings.append([V(*c) + (m @ v if m else v) for v in q])
        p.loft(rings, LEATHER, var=.5)
    pad((0, .55, .81), .58); pad((0, .0, .81), .48); pad((0, -.66, 1.03), .74, turn('X', -38))
    p.tube([(.30, -.55, .74), (.30, -.86, 1.14)], .018, 6, STEEL); p.tube([(-.30, -.55, .74), (-.30, -.86, 1.14)], .018, 6, STEEL)
    for s in (-1, 1):                     # arm boards swung out, padded, their cuffs lying open
        q = turn('Z', -s * 24); c = V(s * .80, .02, .82); p.box(c, (.62, .17, .03), ENAMEL, bevel=.01, m=q, var=.95); p.box(c + V(0, 0, .035), (.58, .145, .05), LEATHER, bevel=.016, m=q, var=.5); p.tube([(s * .36, .10, .72), (s * .70, .04, .80)], .020, 6, STEEL)
        for d in (.10, -.16):
            o = c + q @ V(s * d, 0, .062)
            for e in (-1, 1): a = [o + q @ V(0, e * y, z) for y, z in ((.0, .006), (.06, .012), (.10, .062), (.145, .085), (.195, .060))]; p.strap(a, q @ V(1, 0, 0), .070, .012, LEATHER, var=.2); p.box(a[-1], (.082, .014, .030), STEEL, m=q)
    for i, (s, y, L, k) in enumerate(((1, .36, .44, .10), (-1, .40, .52, .07), (1, .68, .36, .13), (-1, .70, .30, .12))):      # straps torn open, hanging from the rails
        q = spline([(s * .24, y, .872), (s * .40, y, .868), (s * .498, y, .80), (s * (.50 + k * .4), y + .02, .80 - L * .5), (s * (.50 + k * .2), y - .03, .80 - L)], 2); p.strap(q, (0, 1, .12), .060, .010, LEATHER, var=.2); p.box(q[-1] + V(0, 0, .0), (.014, .080, .055), STEEL, bevel=.004)
    m = Matrix.Translation(V(.50, .12, .55)) @ Matrix.Rotation(math.pi / 2, 4, 'Y'); w = [m @ V(.13 * math.cos(TAU * i / 16), .13 * math.sin(TAU * i / 16), 0) for i in range(17)]; p.tube(w, .012, 6, IRON, caps=False)      # the height wheel
    for i in range(3): p.tube([m @ V(0, 0, 0), m @ V(.13 * math.cos(TAU * i / 3), .13 * math.sin(TAU * i / 3), 0)], .009, 5, IRON, caps=False)
    p.tube([(.12, .12, .55), (.53, .12, .55)], .018, 7, STEEL)
    p.lathe([(.11, .0), (.15, .24), (.165, .245), (.165, .26), (.145, .26), (.135, .235)], 20, ENAMEL, c=(.02, 1.00, 0), var=.9); p.disc(.137, 20, POOL, (.02, 1.00, .232))      # a slop pail under her
    # --- the surgical lamp, still on its ceiling arm, swung out and tipped down at her.
    lc = V(1.42, 1.50, 3.80); aim = (V(.20, .80, 2.60) - lc).normalized(); q = V(0, 0, 1).rotation_difference(-aim).to_matrix(); m = Matrix.Translation(lc) @ q.to_4x4()
    K = .70 / .53; p.lathe([(.66, -.06), (.70, -.03), (.70, .04), (.62, .11), (.40, .18), (.14, .21), (.14, .26), (.0, .26)], 24, ENAMEL, m=m, var=.2); p.lathe([(.0, -.012), (.34, -.016), (.64, -.03), (.66, -.06)], 24, ENAMEL, m=m, var=.5)
    for i in range(7):
        c = cyl(.42, TAU * i / 6, 0) if i < 6 else V(0, 0, 0); on = (0, 1, 0, 1, 1, 0, 1)[i]
        mm = m @ Matrix.Translation(V(c.x, c.y, -.03)) @ Matrix.Rotation(math.pi, 4, 'X'); p.lathe([(.175, -.02), (.160, .034), (.154, .012)], 12, STEEL, m=mm); p.lathe([(.155, .010), (.0, .028)], 12, LENS, m=mm, glow=1.0 if on else .0, var=i / 7)
    top = V(1.50, -.10, 5.27); kn = V(1.50, -.10, 4.72); el = V(1.92, .95, 4.46); p.lathe([(.18, 5.17), (.18, 5.24), (.20, 5.27)], 14, ENAMEL, c=(top.x, top.y, 0)); p.disc(.18, 14, ENAMEL, (top.x, top.y, 5.17), up=False)
    p.tube([top, kn], .038, 8, ENAMEL); p.ball(kn, .066, STEEL, seg=8); p.tube([kn, el], .034, 8, ENAMEL); p.ball(el, .060, STEEL, seg=8); p.tube([el, m @ V(0, 0, .24)], .032, 8, ENAMEL); p.ball(m @ V(0, 0, .27), .07, STEEL, seg=8)
    # --- HER. The skin is a thick shell, open at the tear; bands, tubes and roots melt into it.
    g = Parts(); rows, cols = 74, 64; F, B = [], []
    for j in range(rows + 1):
        z = 1.02 + 3.5 * j / rows; h, mid = tear_half(z), tear_mid(z); f, b = [], []
        for i in range(cols + 1):
            t = i / cols; r = sac_r(mid, z); e = h / max(r, .3); a = mid + e + (TAU - 2 * e) * t; d = min(t, 1 - t) * TAU * r; lift = (.16 if t < .5 else .10) * max(0, 1 - d / .26) ** 2 * smooth(0, .2, h) * (1 + .8 * n1(z * 6, t > .5))
            rad = sac_r(a, z); f.append(cyl(rad + lift, a, z)); b.append(cyl(max(.004, rad + lift - .075), a, z))
        F.append(f[::-1]); B.append(b[::-1])
    g.sheet(F, FLESH, thick=B)
    for k in range(4):                    # muscle bands from the neck to the tubes
        q = [skin(band_a(k, z), z, .0) for z in [1.1 + 3.3 * i / 24 for i in range(25)]]; g.tube(q, [.055 + .03 * math.sin(math.pi * i / 24) + .012 * n1(i * .6, k) for i in range(25)], 8, FLESH)
    for s, e, k in ((1, (1.15, -.75, 5.32), 0), (-1, (-1.35, .35, 5.32), 1)):      # two great tubes up to the ceiling
        q = spline([(s * .35, -.05, 3.35), (s * .78, -.05 - .1 * s, 3.62), (s * 1.16, -.22 * s, 3.95), (s * 1.24, -.40 * s, 4.45), (e[0] * 1.02, e[1], 4.95), e], 7); g.tube(q, [(.27 - .17 * min(1, i / 22) + .05 * smooth(31, 35, i)) * (1 + .13 * n1(i * .7, k + 30)) for i in range(len(q))], 12, FLESH)
    g.tube([(0, 0, 4.2), (.03, .02, 4.6), (0, 0, 4.95), (0, 0, 5.2), (0, 0, 5.32)], [.27, .21, .25, .42, .62], 16, FLESH)
    for i in range(34):                   # what she grew out of: a mass over the pads, folding off the table
        a = TAU * i / 34; r = .16 + .24 * rr.random(); g.ball((r * math.sin(a), r * math.cos(a) - .12, .90 + .16 * rr.random()), (.17, .18, .13 + .08 * rr.random()), FLESH)
    for i in range(10):                   # folds down from the neck onto the pads, held back from the front of the table
        a = TAU * i / 10 + .2; k = .62 if math.cos(a) > .2 else 1.1; q = spline([cyl(.44, a, 1.42), cyl(.45, a - .05, 1.16), cyl(.47, a - .1, .97), cyl(.54 * k, a - .1, .88)], 4); g.tube([V(v.x, min(.44, v.y), v.z) for v in q], [.05, .055, .06, .065, .07, .07, .07, .065, .06, .055, .05, .04, .03][:13], 7, FLESH)
    for i in range(7):                    # thick strands across the tear at every height, one of them parted
        z, dz, w_ = ((1.56, .05, .036), (1.72, -.07, .040), (1.90, .10, .044), (2.14, -.11, .050), (2.95, .05, .036), (2.86, -.10, .046), (3.02, .07, .036))[i]; h, mid = tear_half(z), tear_mid(z); e = (h + .07) / sac_r(mid, z); q = wobble(skin(mid - e, z + dz, .015), skin(mid + e, z - dz, .015), 10, .035, i, .03 + .05 * rr.random())
        if i != 4: g.tube(q, [w_ * k for k in (1.9, 1.45, 1.15, 1, .92, .9, .92, 1, 1.15, 1.45, 1.9)], 8, FLESH)
        else:
            for w in (q[:3], q[:8:-1]): g.tube([*w, w[-1] - V(0, 0, .16)], [.07, .045, .034, .036][:len(w)] + [.034], 7, FLESH)
    def hot(v):                           # 1 inside her, .45 on the skin of the sac, 0 on everything else
        a = math.atan2(v.x, v.y); r = math.hypot(v.x, v.y)
        if not 1.05 < v.z < 4.4: return 0.0
        s = sac_r(a, v.z); mid = (a - tear_mid(v.z) + math.pi) % TAU - math.pi; near = abs(mid) * s < tear_half(v.z) + .02
        if near: return 1.0 if r < s - .085 else .0      # lips and strands stay dark against the light behind them
        return 1.0 if r < s - .045 else .45 * smooth(1.2, 1.65, v.z) * smooth(4.1, 3.3, v.z) * smooth(.14, .05, r - s)
    i0 = len(p.f); g.fused(p, .024, 3500, SAC, hot, floor=0, lump=.014, freq=7, relax=3); p.thin_out(.5, lambda c: 1.1 < c.z < 4.3 and math.hypot(c.x, c.y) < sac_r(math.atan2(c.x, c.y), c.z) - .05 or c.z > 4.6, i0)      # her lining, and what is up under the ceiling
    f, hand, bones, back = creature(); shadow_map(f, bones, back); vein_map(); f.fused(p, .022, 1600, FIGURE, lambda v: 0.0, lump=.008, freq=11, relax=2); p.thin_out(.35, lambda c: c.y < .25, len(p.f) - 1590); p.join(hand)
    # It has run over the sides in webs and strings, one cord slides into the pail, another has let itself down to the floor.
    drape(p, 1, [(.26, .905), (.40, .90), (.50, .872), (.522, .80)], -.52, -.06, ((.10, .10, .42, .016), (.36, .22, .30, .020), (.62, .08, .56, .012), (.88, .16, .20, .017)), n=8, seed=3)
    drape(p, -1, [(.26, .905), (.40, .90), (.50, .872), (.522, .80)], -.56, .02, ((.12, .14, .36, .018), (.34, .06, .60, .012), (.60, .24, .16, .020), (.86, .10, .46, .014)), n=8, seed=6)
    p.rope(spline([(-.02, .20, 1.04), (.03, .42, .925), (.07, .68, .892), (.05, .85, .87), (.03, .905, .72), (.03, .95, .46), (.02, .98, .24)], 2), [.052, .050, .046, .042, .040, .038, .038, .036, .034, .032, .032, .036, .044], CORD, seg=7, twist=20)
    q = spline([(-.30, -.02, .93), (-.46, .06, .90), (-.535, .09, .78), (-.56, .10, .45), (-.60, .14, .12), (-.74, .28, .045), (-.98, .20, .035), (-1.04, -.10, .035), (-.84, -.26, .035), (-.66, -.12, .035), (-.80, .04, .06)], 3); p.rope(q, [.046 * (1 - .55 * (k / len(q)) ** 2) for k in range(len(q))], CORD, seg=7, twist=-18); puddle(p, -.84, .0, .21, 3, 1.1); puddle(p, .10, .98, .19, 7, .9)
    def root(x, y, r, R_, seed):
        """Where a cord takes hold of the ceiling: three or four toes creeping out flat, skin stretched between them."""
        n = 12; nt = 3 + seed % 2; th = [TAU * (k + .30 * n1(k * 3.3, seed)) / nt + seed for k in range(nt)]; L = [R_ * (.72 + .5 * abs(n1(k * 2.1, seed + 4))) for k in range(nt)]; rings = []
        for t, z in ((0, 5.03), (.24, 5.17), (1, 5.255), (1.04, 5.32)):
            ring = []
            for i in range(n):
                a = TAU * i / n; w = [max(0, math.cos(min(math.pi / 2, abs((a - q + math.pi) % TAU - math.pi) * 1.25))) ** 2.5 for q in th]; k = max(range(nt), key=lambda j: w[j] * L[j]); far = r * 1.25 + (L[k] - r * 1.25) * w[k]; rr_ = r * 1.04 + (far - r * 1.04) * t; v = cyl(rr_, a, z - .035 * w[k] * math.sin(math.pi * min(1, t)) + .012 * (1 - w[k]) * (0 < t < 1)); q = V(x + v.x, y + v.y, v.z); ring.append(q)
            rings.append(ring[::-1])
        p.loft(rings, FLESH, caps=False, var=.5, tex=.5)
    # Thick twisted cords: from her crown out across the ceiling.
    for i, (a, r) in enumerate(((.05, 1.65), (.60, 2.10), (1.30, 1.45), (1.95, 2.20), (2.55, 1.8), (3.2, 2.22), (3.85, 1.7), (4.4, 2.20), (5.05, 1.65), (5.7, 2.22))):
        z = 3.72 + .16 * (i % 3); q = spline([cyl(.24, a + .9, z), cyl(.46, a + .6, z + .26), cyl(r * .50, a + .2, 4.52 - .12 * (i % 2)), cyl(r * .84, a, 4.86), cyl(r * .97, a - .03, 5.02), cyl(r, a - .04, 5.14)], 2); w = .080 + .020 * (i % 3)
        p.rope(q, w, CORD, seg=6, twist=(7, -8, 9)[i % 3], strands=3); root(q[-1].x, q[-1].y, w, .42 + .05 * (i % 3), i)
    for x, y, w, k in ((1.15, -.75, .13, 11), (-1.35, .35, .13, 14)): root(x, y, w, .46, k)
    q = spline([(.20, .40, 3.52), (.50, .74, 3.90), (1.05, .72, 4.30), (1.58, .42, 4.50), (1.72, .36, 4.70), (1.50, .12, 4.64), (1.38, -.14, 4.84), (1.56, -.24, 5.02), (1.72, -.14, 5.16)], 2); p.rope(q, [.052] * len(q), CORD, seg=6, twist=14); root(q[-1].x, q[-1].y, .052, .26, 5)      # one has found the lamp's arm
    for v in p.v:
        v.z = min(5.32, v.z); r = math.hypot(v.x, v.y)
        if v.z > 3: k = min(1, 2.57 / max(r, .01)); v.x *= k; v.y *= k
        else: v.x = max(-1.19, min(1.19, v.x)); v.y = max(-1.19, min(1.19, v.y))
    return p

# ---------------------------------------------------------------- 2, 3. the incubators
BX, BY, BZ0, BZ1 = .405, .245, .845, 1.235
def stand(p):
    for sx in (-1, 1):
        for sy in (-1, 1): p.tube([(sx * .36, sy * .215, .09), (sx * .36, sy * .215, .56)], .016, 7, ENAMEL); castor(p, sx * .36, sy * .215, a=.5 * sx + sy)
        p.tube([(sx * .36, -.215, .24), (sx * .36, .215, .24)], .012, 6, ENAMEL)
        p.tube(spline([(sx * .39, -.16, .72), (sx * .435, -.16, .73), (sx * .435, .16, .73), (sx * .39, .16, .72)], 2), .011, 5, STEEL)      # push handles
    p.box((0, 0, .235), (.74, .44, .018), ENAMEL, bevel=.006)
    p.box((0, 0, .675), (.80, .48, .27), ENAMEL, bevel=.022, var=.3); p.box((0, 0, .825), (.87, .53, .04), ENAMEL, bevel=.012, var=.8)
    m = Matrix.Translation(V(-.20, .02, .325)) @ Matrix.Rotation(math.pi / 2, 4, 'Y'); p.lathe([(.0, -.16), (.05, -.155), (.078, -.12), (.078, .20), (.05, .25), (.025, .26), (.025, .31), (.0, .31)], 10, IRON, m=m, var=.2)      # the gas bottle
    for x in (-.24, -.08): p.strap(arc((x, .02, .325), .083, -.2, math.pi + .2, 6, (0, 1, 0), (0, 0, 1)), (1, 0, 0), .03, .006, STEEL)
    for i, x in enumerate((-.26, -.13)): m = Matrix.Translation(V(x, .238, .70)) @ Matrix.Rotation(-math.pi / 2, 4, 'X'); p.lathe([(.05, 0), (.05, .018), (.042, .02), (.040, .012), (.0, .012)], 12, STEEL, m=m, var=.1 + i * .1); p.box((x + .008, .253, .708), (.004, .003, .045), INSIDE, m=turn('Y', 35 + 60 * i))
    p.box((.14, .242, .70), (.26, .012, .13), MINT, bevel=.005)
    for i in range(3): p.stud((.06 + .08 * i, .246, .715), (0, 1, 0), .014, .016, tag=LENS if i == 2 else RUBBER, seg=6, glow=.55 if i == 2 else 0)
    p.box((.14, .250, .662), (.20, .005, .022), ENAMEL)
def frame(p, lid=True):
    for sx in (-1, 1):
        for sy in (-1, 1): p.box((sx * (BX + .004), sy * (BY + .004), (BZ0 + BZ1) / 2), (.022, .022, BZ1 - BZ0), STEEL)
    for z in (BZ0 + .004, BZ1 - .004):
        for sy in (-1, 1): p.box((0, sy * (BY + .004), z), (2 * BX, .022, .016), STEEL)
        for sx in (-1, 1): p.box((sx * (BX + .004), 0, z), (.022, 2 * BY, .016), STEEL)
    if lid: p.box((0, 0, 1.252), (.86, .53, .035), ENAMEL, bevel=.012, var=.7); p.box((0, 0, 1.278), (.66, .36, .025), ENAMEL, bevel=.01, var=.7); p.tube(spline([(-.10, .0, 1.285), (-.09, 0, 1.325), (.09, 0, 1.325), (.10, 0, 1.285)], 3), .010, 5, STEEL)
def port(p, x, z, r=.085):
    m = Matrix.Translation(V(x, BY + .002, z)) @ Matrix.Rotation(-math.pi / 2, 4, 'X'); p.lathe([(r, 0), (r + .022, 0), (r + .022, .014), (r, .016), (r, 0)], 14, ENAMEL, m=m, var=.1)

def incubator():
    p = Parts(); stand(p); frame(p); x, y, z0, z1 = BX - .006, BY - .006, BZ0 + .004, BZ1 - .004; c = [V(-x, -y, 0), V(x, -y, 0), V(x, y, 0), V(-x, y, 0)]
    for i in range(4):                    # the fluid: four walls, floor and ceiling, all facing in
        a, b = c[i], c[(i + 1) % 4]; p.sheet([[b.lerp(a, u / 4) + V(0, 0, z) for u in range(5)] for z in (z0, (z0 + z1) / 2, z1)], FLUID, glow=.72, var=.5)
    p.sheet([[V(-x, -y, z0), V(x, -y, z0)], [V(-x, y, z0), V(x, y, z0)]], FLUID, glow=.85, var=.5); p.sheet([[V(x, -y, z1), V(-x, -y, z1)], [V(x, y, z1), V(-x, y, z1)]], FLUID, glow=.35, var=.5)
    port(p, -.245, 1.03)
    def pane(o, u, w, s):                 # scum along the foot of each pane and slanted highlights: this is glass
        q = [o + u * (w * i / 12) for i in range(13)]; up = V(0, 0, 1); p.sheet([q, [b + up * (.022 + .035 * abs(n1(i * .55, s)) + .02 * (i in (0, 12))) for i, b in enumerate(q)]], SCUM, glow=.25)
        for f, h0, h1, wd in ((.68, .08, .33, .007), (.705, .16, .34, .003), (.90 if w > .6 else .8, .19, .35, .005)): p.sheet([[o + u * (w * f + (h - .2) * .35 + d) + up * h for d in (0, wd)] for h in (h0, h1)], RIM, glow=.16, var=.0)
    e = .004; pane(V(BX, BY + e, BZ0), V(-1, 0, 0), 2 * BX, 1); pane(V(-BX, -BY - e, BZ0), V(1, 0, 0), 2 * BX, 2); pane(V(BX + e, -BY, BZ0), V(0, 1, 0), 2 * BY, 3); pane(V(-BX - e, BY, BZ0), V(0, -1, 0), 2 * BY, 4)
    # Curled in it: one comma of a thing, all head and beak, a saw of a spine over the top, its tail drawn in under it.
    n_in = len(p.v); g = Parts(); sp = spline([(.115, 0, 1.075), (.045, 0, 1.125), (-.06, 0, 1.128), (-.16, 0, 1.065), (-.19, 0, .97), (-.125, .01, .905), (-.02, .035, .886), (.06, .05, .892), (.11, .055, .925)], 4); n = len(sp)
    rad = [(.052, .062, .074, .085, .092, .095, .094, .090, .084, .077, .070, .063, .056, .050, .044, .039, .034, .030, .026, .023, .020, .017, .015, .013, .011, .010, .009, .008, .007, .006, .006, .005, .005)[i] for i in range(n)]; g.tube(sp, rad, 14, FIGURE)
    g.ball((.205, 0, 1.055), (.118, .112, .118), FIGURE, seg=18); g.ball((.175, 0, 1.095), (.105, .098, .092), FIGURE, seg=16)
    q = spline([(.235, .0, 1.02), (.300, .004, .975), (.326, .010, .915), (.296, .016, .868), (.240, .02, .862)], 4); g.tube(q, [.080, .074, .067, .060, .053, .047, .041, .036, .031, .027, .023, .019, .016, .013, .010, .008, .006][:len(q)], 12, FIGURE)      # the beak, hooked back under its chin
    for s in (-1, 1): g.ball((.232, s * .088, 1.050), (.056, .034, .052), FIGURE, seg=12); p.ball((.236, s * .112, 1.048), (.040, .018, .036), POOL, seg=10)      # blind eyes, bulging
    for i in range(2, n - 8):             # the spine, a row of hooked thorns
        t = (sp[i + 1] - sp[i - 1]).normalized(); o = V(t.z, 0, -t.x); g.tube([sp[i] + o * rad[i] * k + t * d for k, d in ((.7, 0), (1.12, .004), (1.12 + .034 / rad[i], .016))], [.026, .018, .005], 7, FIGURE) if i % 2 == 0 else None
    for s in (-1, 1):                     # thin hooked legs, like a tick's, folded against its chest
        for k in range(3): x = .03 - .065 * k; g.tube(spline([(x, s * .07, 1.07 - .02 * k), (x + .05, s * .112, 1.01 - .02 * k), (x - .015, s * .115, .955 - .015 * k), (x + .05, s * .10, .915)], 3), [.017, .014, .013, .012, .011, .010, .010, .009, .008, .005], 6, FIGURE)
    g.fused(p, .0068, 1200, FIGURE, lambda v: .05, relax=2, lump=.002, freq=40)
    b = sp[6:9]; p.tube(b, [rad[6 + i] + (.010, .016, .009)[i] for i in range(3)], 14, SWADDLE, caps=False)      # one tight band of cloth
    p.rope(spline([(-.02, -.07, 1.0), (-.08, -.15, .93), (-.22, -.16, .90), (-.31, -.10, .96), (-.30, -.12, 1.10), (-.24, -.14, BZ1)], 3), .0125, CORD, seg=6, twist=70)
    m = Matrix.Translation(V(-.035, .0, .975)) @ Matrix.Rotation(math.radians(-13), 4, 'Z') @ Matrix.Rotation(math.radians(-10), 4, 'X') @ Matrix.Diagonal((1.14, 1.05, .81, 1)) @ Matrix.Translation(V(-.02, 0, -1.02))
    for v in p.v[n_in:]: v[:] = m @ v; v.z = min(BZ1 - .006, max(BZ0 + .008, v.z)); v.y = max(-BY + .012, min(BY - .012, v.y)); v.x = max(-BX + .012, min(BX - .012, v.x))
    rr = random.Random(3)
    for i in range(6): p.ball((rr.uniform(-.34, .34), rr.uniform(-.15, .18), rr.uniform(.9, 1.2)), .004 + .007 * rr.random(), RIM, seg=5, glow=.5)
    # Hoses: out of the lid, over the end and down into the cabinet.
    p.tube(spline([(.18, -.10, 1.27), (.18, -.10, 1.325), (.28, -.12, 1.33), (.415, -.13, 1.27), (.432, -.14, 1.05), (.432, -.13, .86), (.415, -.10, .76), (.39, -.08, .72)], 2), .0155, 6, RUBBER); p.tube(spline([(-.22, -.10, 1.27), (-.24, -.10, 1.33), (-.34, -.14, 1.32), (-.38, -.262, 1.24), (-.34, -.28, 1.0), (-.28, -.28, .7), (-.22, -.24, .42), (.02, -.12, .34), (.11, .02, .33)], 2), .013, 5, RUBBER)
    for v in p.v: v.x = max(-.45, min(.45, v.x))
    return p

def incubator_broken():
    p = Parts(); stand(p); frame(p); rr = random.Random(12); up = V(0, 0, 1)
    p.sheet([[V(-BX, -BY, BZ0 + .004), V(BX, -BY, BZ0 + .004)], [V(-BX, BY, BZ0 + .004), V(BX, BY, BZ0 + .004)]], POOL); p.sheet([[V(BX, -BY, BZ1 - .01), V(-BX, -BY, BZ1 - .01)], [V(BX, BY, BZ1 - .01), V(-BX, BY, BZ1 - .01)]], INSIDE)
    def stump(o, u, w, hs, n, top=False, lean=0.0):
        """What is left of a pane along one edge: a ragged strip with lit broken edges, both sides."""
        s = -1 if top else 1; q = []; f = 0.0
        while f < 1: q.append((f, hs * (.10 + 1.3 * rr.random() ** 2.2 if len(q) % 2 else .03 + .22 * rr.random()))); f += rr.choice((.03, .05, .09, .17)) * (1.0 if w > .6 else 1.5)
        q.append((1, hs * .4)); T = .004
        def line(h0, off): return [o + u * (w * f) + up * (s * max(.0, h - h0)) + n * (off + lean * h) for f, h in q]
        lo = [o + u * (w * f) for f, h in q]; a, b, e = line(.009, T), line(.009, -T), line(0, 0)
        def sh(l0, l1, flip, tag, gl): l0, l1 = (l1, l0) if top else (l0, l1); p.sheet([l0[::-1], l1[::-1]] if flip else [l0, l1], tag, glow=gl, var=.4)
        sh([x + n * T for x in lo], a, 0, GLASS, .12); sh([x - n * T for x in lo], b, 1, GLASS, .12); sh(a, e, 0, RIM, .55); sh(b, e, 1, RIM, .55)
    F, K, E, W = (V(BX, BY, 0), V(-1, 0, 0), 2 * BX, V(0, 1, 0)), (V(-BX, -BY, 0), V(1, 0, 0), 2 * BX, V(0, -1, 0)), (V(BX, -BY, 0), V(0, 1, 0), 2 * BY, V(1, 0, 0)), (V(-BX, BY, 0), V(0, -1, 0), 2 * BY, V(-1, 0, 0))
    for (o, u, w, n), lo, hi in ((F, .07, .10), (K, .25, .16), (E, .20, .15), (W, .13, .20)): stump(o + up * (BZ0 + .01), u, w, lo, n, lean=.25 if n.y > 0 else 0); stump(o + up * (BZ1 - .01), u, w, hi, n, top=True)
    port(p, .245, 1.03); p.tube([(.245, BY, 1.13), (.245, BY, BZ1)], .006, 5, STEEL)      # a port ring left hanging in the gap
    # The membrane: slit, slid over the sill, down the cabinet to the floor, and the cord after it.
    g = Parts()
    for i in range(20): x = rr.uniform(-.27, .20); y = rr.uniform(-.12, .20); g.ball((x, y, BZ0 + .02), (.085, .07, .03 + .035 * rr.random()), FLESH)
    for i in range(11):
        x = -.24 + .042 * i; L = (.30, .52, .40, .66, .80, .58, .815, .74, .48, .62, .34)[i]; w = .030 + .012 * rr.random(); k = .03 * n1(i, 3)
        q = spline([(x * .9, .10, BZ0 + .05), (x, .20, BZ0 + .045), (x + .01, .262, BZ0 + .03), (x + k, .272, BZ0 - L * .35), (x + k * 1.5, .262, BZ0 - L * .7), (x + k * 2, .255, max(.02, BZ0 - L))], 4); g.tube(q, [w * (1 - .55 * j / len(q)) * (1 + .25 * n1(j * .8, i)) + (.010 if j == len(q) - 1 else 0) for j in range(len(q))], 7, FLESH)
    for x, y, s in ((-.02, .20, .10), (.07, .22, .08), (-.10, .21, .07), (.02, .14, .08)): g.ball((x, y, 0), (s, s * .8, .022), FLESH)
    for i in range(5): x = -.20 + .09 * i; g.tube(wobble((x, .15, BZ0 + .05), (x + .05 * n1(i, 8), .225, BZ1 - .01), 7, .03, i), [.022, .014, .009, .007, .008, .012, .018, .024], 6, FLESH)
    g.fused(p, .0095, 950, FLESH, None, floor=0, relax=2, lump=.005, freq=24)
    for v in p.v: v.y = min(v.y, .297)
    q = spline([(-.16, .0, BZ0 + .06), (-.20, .17, BZ0 + .075), (-.215, .268, BZ0 + .01), (-.20, .278, .60), (-.24, .275, .32), (-.21, .262, .10), (-.14, .22, .022), (-.02, .24, .020), (.12, .255, .020), (.22, .20, .020), (.20, .10, .02), (.08, .08, .02), (.02, .13, .035), (.09, .18, .03)], 3); p.rope(q, [.019] * (len(q) - 1) + [.026], CORD, seg=6, twist=48)
    for i in range(9):                    # glass thrown out, as far as it may lie
        x, y = rr.uniform(-.42, .42), rr.uniform(.05, .28) * (1 if i % 4 else -1); s = .022 + .028 * rr.random(); m = Matrix.Rotation(rr.random() * TAU, 3, 'Z') @ turn('X', rr.uniform(-8, 8)); z = .25 if i > 8 else .006; c = V(x * (.8 if i > 8 else 1), y * (.7 if i > 8 else 1), z)
        t = [m @ V(-s, -s * .5, 0), m @ V(s * .9, -s * .3, 0), m @ V(s * .1, s * 1.1, 0)]; top = [c + v * .8 + V(0, 0, .008) for v in t]; lo = [c + v for v in t]; p.add(top, [(0, 1, 2)], GLASS, glow=.14); p.add(lo + top, [(k, (k + 1) % 3, 3 + (k + 1) % 3, 3 + k) for k in range(3)], RIM, glow=.55)
    p.tube(spline([(-.22, -.10, 1.27), (-.24, -.10, 1.33), (-.34, -.14, 1.32), (-.38, -.262, 1.24), (-.34, -.28, 1.0), (-.28, -.28, .7), (-.22, -.24, .42), (.02, -.12, .34), (.11, .02, .33)], 2), .013, 5, RUBBER)
    q = spline([(.18, -.06, BZ1), (.19, -.05, 1.13), (.15, .02, 1.03), (.18, .05, .97)], 4); p.tube(q, .0135, 7, RUBBER); p.ball(q[-1], (.014, .014, .02), FLESH, seg=6)
    for v in p.v: v.x = max(-.45, min(.45, v.x))
    return p

# ---------------------------------------------------------------- 4. the bed
def bed_shadow(bones):
    """Its bones seen from straight above: rows y -1..1, columns x -.5...5."""
    t = bones.bvh(); m = np.zeros((400, 200), 'f4')
    for j in range(400):
        for i in range(200): m[j, i] = t.ray_cast(V((i + .5) / 200 - .5, (j + .5) / 200 - 1, 2), V(0, 0, -1))[0] is not None
    for _ in range(3):
        for ax in (0, 1): m = (np.roll(m, 1, ax) + 2 * m + np.roll(m, -1, ax)) / 4
    SIL['bed'] = m
def bed():
    p = Parts(); rr = random.Random(9); W, L = .455, .985
    for y, h, n in ((-L, 1.20, 5), (L, .84, 5)):      # head and foot: a hoop, a rail and bars
        q = [V(-W, y, .09), V(-W, y, h - .16)] + [V(-W + .14 - .14 * math.cos(a), y, h - .162 + .14 * math.sin(a)) for a in (.4, .8, 1.2, math.pi / 2)]; q += [V(-v.x, v.y, v.z) for v in q[::-1]]; p.tube(q, .022, 8, ENAMEL, var=.3)
        p.tube([(-W, y, h - .24), (W, y, h - .24)], .012, 6, ENAMEL); p.tube([(-W, y, .38), (W, y, .38)], .014, 6, ENAMEL)
        for i in range(n): x = -W + 2 * W * (i + 1) / (n + 1); p.tube([(x, y, .38), (x + (.035 if i == 2 and y < 0 else 0), y, (.38 + h) / 2), (x, y, h - .03)], .009, 5, ENAMEL); None
        for s in (-1, 1): castor(p, s * W, y, a=s * .7 + y)
    for s in (-1, 1): p.box((s * W, 0, .40), (.03, 2 * L, .05), IRON)
    for i in range(7): p.box((0, -.84 + .28 * i, .405), (2 * W, .035, .012), IRON)
    # Mattress: swollen, sagging in the middle under the weight.
    rows = []
    for i in range(15):
        t = i / 14 * 2 - 1; e = max(0, 1 - abs(t) ** 10) ** .5 * .4 + .6; y = t * .93; ring = []
        for j in range(14):
            b = TAU * (j + .5) / 14; sx, cz = math.sin(b), math.cos(b); x = .445 * math.copysign(abs(sx) ** .4, sx) * (.95 + .05 * e); z = .525 + .085 * e * math.copysign(abs(cz) ** .5, cz)
            z += .012 * n1(x * 6 + y * 5, 3) - (.035 * math.exp(-(x / .3) ** 2 - (y / .6) ** 2) if cz > 0 else .01 * (i % 2)); ring.append(V(x, y, z))
        rows.append(ring)
    p.loft(rows, CLOTH, var=.3)
    # The cocoon: something folded up on its side under a wet skin, webbed to the bars, run over the edge.
    # A chrysalis: ringed all the way down, one high hump off its middle, drawn out to a tail. Nothing about it is a person.
    g = Parts(); q = spline([(.06, -.76, .74), (.09, -.58, .72), (.04, -.36, .73), (-.05, -.10, .745), (-.07, .16, .72), (.02, .42, .68), (.14, .62, .64), (.19, .78, .62)], 6); n = len(q)
    g.tube(q, [(.05 + .235 * math.sin(math.pi * min(1, (i + 3) / (n + 1)) ** .85) ** .9) * (1 + .075 * math.cos(i * TAU / 4)) for i in range(n)], 16, FLESH)
    g.ball((-.11, -.13, .875), (.20, .25, .165), FLESH, seg=16, m=turn('Z', 18))
    for i in range(9): u = i / 8; g.ball((.055 + .12 * math.sin(u * 2.6), -.52 + .86 * u, .935 - .22 * u ** 2 - .02 * (i % 2)), (.026, .034, .034), FLESH, seg=8)      # a row of knobs under the skin
    for i in range(22): a = TAU * i / 22; g.ball((.31 * math.sin(a), -.04 + .66 * math.cos(a) , .60), (.13, .14, .035), FLESH)      # where it has spread and stuck
    for i, (x, z, sx, sz) in enumerate(((-.30, 1.17, -.02, .86), (-.15, .96, .02, .82), (.15, 1.18, .09, .90), (.30, .96, .14, .80), (.0, 1.19, .06, .90), (-.44, .80, -.06, .74), (.44, .86, .18, .74))): q = wobble((sx, -.62, sz), (x, -.975, z), 7, .03, i, .05); g.tube(q, [.07, .045, .028, .02, .017, .018, .024, .036], 7, FLESH)
    for i, (x, z, sx) in enumerate(((.30, .80, .16), (.08, .74, .15), (.44, .66, .22))): g.tube(wobble((sx, .66, .66), (x, .975, z), 6, .03, i + 40, .04), [.05, .032, .022, .018, .018, .024, .034], 7, FLESH)
    b_ = Parts(); sp = []                 # what is folded up in it: only its shadow is ever seen. A coil, like a fern or a snail.
    for i in range(34): u = i / 33; a = 1.0 + u * 10.2; r = .285 - .225 * u; sp.append(V(-.03 + .78 * r * math.sin(a), -.06 + 1.50 * r * math.cos(a), 0))
    b_.tube(sp, taper(34, .020, .007), 6, 0); rb = random.Random(2)
    for i in range(1, 32):
        t = (sp[i + 1] - sp[i - 1]).normalized(); w = V(t.y, -t.x, 0); w = w if w.dot(sp[i] - V(-.03, -.06, 0)) > 0 else -w; k = 1 - i / 40; b_.ball(sp[i] + w * .022 * k, .025 * k, 0, seg=6)
        if i < 22 and i % 4: L = (.070 + .055 * rb.random()) * k; b_.tube([sp[i] - w * L * u + t * .05 * u * u for u in (0, .5, 1)], .0075, 5, 0)
    q = spline([sp[0], sp[0] + V(.0, .10, 0), sp[0] + V(-.10, .17, 0), sp[0] + V(-.22, .17, 0), sp[0] + V(-.30, .11, 0)], 3); b_.tube(q, [.03, .05, .066, .074, .072, .062, .048, .036, .026, .018, .012, .008, .005][:len(q)], 8, 0)      # a long-beaked skull at the end of it
    bed_shadow(b_)
    g.fused(p, .0165, 1250, MEMBRANE, lambda v: .36 * smooth(.64, .80, v.z) * smooth(-.70, -.45, v.y) * smooth(.66, .45, v.y), floor=0, relax=2, lump=.008, freq=13)
    t = p.bvh()
    def over(y, x0, x1, n=14, sk=.0):     # a strap laid over whatever is there
        q = []
        for i in range(n + 1): x = x0 + (x1 - x0) * i / n; h = t.ray_cast(V(x, y + sk * (i / n - .5), 2), V(0, 0, -1)); q.append(V(x, y + sk * (i / n - .5), h[0].z if h[0] else .6))
        for _ in range(3): q = [q[0]] + [V(b.x, b.y, max(b.z, (a.z + c.z) / 2)) for a, b, c in zip(q, q[1:], q[2:])] + [q[-1]]
        return [v + V(0, 0, .007) for v in q]
    for y, sk in ((-.40, .06), (.34, -.05)):
        q = over(y, -.42, .42, sk=sk); q = [V(-.476, q[0].y, .40), V(-.476, q[0].y, .56)] + q + [V(.476, q[-1].y, .56), V(.476, q[-1].y, .40)]; p.strap(q, (0, 1, 0), .055, .010, LEATHER); b = q[6]; p.box(b + V(0, 0, .008), (.055, .078, .012), STEEL, m=turn('Y', -40), bevel=.003)
    # It has wept over the edge in webs that tear to strings, and let one cord down to the floor.
    drape(p, 1, [(.16, .69), (.33, .638), (.452, .612), (.482, .55)], -.26, .27, ((.10, .05, .33, .010), (.30, .13, .20, .015), (.50, .05, .38, .009), (.68, .17, .05, .018), (.90, .08, .27, .012)), n=10, hem=.07, seed=2)
    drape(p, -1, [(.16, .69), (.33, .638), (.452, .612), (.482, .55)], .02, .29, ((.16, .10, .24, .012), (.52, .15, .09, .016), (.86, .06, .36, .009)), n=7, hem=.07, seed=5)
    q = spline([(.14, .50, .74), (.30, .50, .665), (.43, .50, .632), (.472, .50, .55), (.470, .51, .30), (.44, .50, .08), (.34, .42, .022), (.22, .48, .020), (.20, .62, .020), (.32, .70, .020), (.42, .62, .02)], 2); p.rope(q, [.024 - .010 * (k / len(q)) ** 2 for k in range(len(q))], CORD, seg=6, twist=38); puddle(p, .36, .17, .10, 2, 1.5); puddle(p, .31, .56, .12, 6)
    q = spline([(-.476, -.02, .44), (-.488, -.02, .34), (-.484, -.04, .16), (-.478, -.02, .05)], 3); p.strap(q, (0, 1, 0), .055, .010, LEATHER); p.box(q[-1], (.012, .075, .05), STEEL, bevel=.003)
    for v in p.v: v.x = max(-.5, min(.5, v.x))
    return p

# ---------------------------------------------------------------- 5. the curtain
def curtain():
    p = Parts(); rr = random.Random(5); ZR = 2.33
    for y in (.03, 1.87): p.tube([(0, y, 0), (0, y, ZR)], .013, 7, ENAMEL); p.lathe([(.085, 0), (.085, .008), (.014, .03)], 10, IRON, c=(0, y, 0)); p.ball((0, y, ZR), .022, STEEL, seg=8)
    p.tube([(0, .0, ZR), (0, 1.9, ZR)], .011, 7, STEEL)
    hooks = [.07 + .083 * i for i in range(22)]; off = (9, 10, 11, 17)      # the hooks it has come off
    for i, y in enumerate(hooks): m = Matrix.Translation(V(0, y if i not in off else y + .05, ZR - .012)) @ Matrix.Rotation(.3 * rr.uniform(-1, 1), 4, 'Z') @ Matrix.Rotation(math.pi / 2, 4, 'X'); p.lathe([(.016, -.002), (.021, 0), (.016, .002)], 6, STEEL, m=m)
    def sag(y):
        for a, b, d in ((hooks[8], hooks[12], .21), (hooks[16], hooks[18], .085)):
            if a < y < b: return d * math.sin(math.pi * (y - a) / (b - a)) ** .8
        return .006 * abs(math.sin((y - .07) / .083 * math.pi))
    def cloth(y0, y1, n, hem, seed, lean=0.0, rag=.10):
        m = 10; F, B = [], []
        for j in range(m + 1):
            f, b = [], []
            for i in range(n + 1):
                u = i / n; y = y0 + (y1 - y0) * u; top = ZR - .028 - sag(y); bot = hem(u) + rag * abs(n1(u * 17, seed)) ** .7 * (1.6 if i % 2 else .4); v = j / m; z = top + (bot - top) * v
                ph = y * 24 + 1.3 * n1(y * 2.2, seed + 1) + .5 * n1(v * 1.6 + y, seed + 2) * v; A = .030 + .034 * v + .012 * n1(y * 3, seed + 5); x = A * math.sin(ph) + .016 * n1(y * 5 + v * 3, seed + 3) * v + .012 * math.sin(2 * ph + 1) * v; yy = y + .020 * math.cos(ph) * v + lean * v ** 2
                d = V(1, -A * 24 * math.cos(ph), 0).normalized() * .0055; yy = max(.045, min(1.86, yy)); x = max(-.108, min(.108, x)); f.append(V(x, yy, z) + d); b.append(V(x, yy, z) - d)
            F.append(f); B.append(b)
        p.sheet([r[::-1] for r in F], CLOTH, thick=[r[::-1] for r in B], var=.5)
    cloth(.05, 1.13, 38, lambda u: .16 + .10 * u + .45 * smooth(.62, .98, u) ** 2, 3, lean=-.05); cloth(1.10, 1.85, 27, lambda u: .62 - .46 * smooth(.0, .35, u) + .20 * smooth(.8, 1, u), 8, lean=.07)
    for i, (y, z, L) in enumerate(((.98, .62, .34), (1.20, .58, .30), (.60, .2, .14), (1.62, .2, .13))): p.strap(spline([(.02, y, z + .08), (.03 * n1(i, 2), y + .01, z - L * .4), (.05 * n1(i, 5), y - .02, z - L)], 4), (0, 1, .3), [.05 - .004 * k for k in range(9)], .006, CLOTH, var=.5)      # strips hanging at the tear
    for v in p.v: v.x = max(-.12, min(.12, v.x)); v.y = max(0, min(1.9, v.y)); v.z = min(2.35, v.z)
    return p

# ---------------------------------------------------------------- 6. the cords in the wall
def cords():
    p = Parts(); rr = random.Random(14)
    # The breach is a crack forced open: low on one side, leaning up to the other, widest at knee to waist.
    def mid(z): return -.20 + .24 * z + .05 * math.sin(z * 4)
    def half(z): return .05 + .30 * math.exp(-((z - .78) / .42) ** 2) + .05 * n1(z * 5, 3) + .03 * n1(z * 13, 5) if .10 < z < 2.0 else .0
    HOLES = [(-.70, 1.52, .060), (-.46, 2.02, .068), (-.10, 2.20, .078), (.20, 1.80, .060), (.44, 2.24, .070), (.66, 1.74, .056), (.76, 2.10, .046), (-.74, 1.98, .050), (.60, 1.36, .050)]      # where the cords go back in
    def gap(x, z): return min(abs(x - mid(z)) - half(z), min(math.hypot(x - a, z - b) - r + .02 for a, b, r in HOLES))          # metres outside the edge of the breach, or of a hole
    for i, (x, z, r) in enumerate(HOLES):
        n = 9; rg = [[V(x + q * (1 + .35 * n1(k * 1.3, i + 60)) * math.sin(TAU * k / n), y, z + q * (1 + .35 * n1(k * 1.3, i + 60)) * math.cos(TAU * k / n)) for k in range(n)][::-1] for q, y in ((r * 1.9, .003), (r * 1.25, .022), (r * .95, .006))]; p.loft(rg, PLASTER, caps=False, var=.5); p.add(rg[-1], [tuple(range(n))], INSIDE)
    # Plaster stripped bare along it, laths behind, the dark of the wall behind those.
    zs = [.0, .12, .28, .44, .60, .76, .92, 1.08, 1.26, 1.46, 1.68, 1.92, 2.16, 2.33]
    for s in (-1, 1):
        cols = [[V(mid(z) + s * (half(z) + o * (1 + .7 * n1(z * 6, s + k))), y + (.02 * rr.random() if k == 1 else 0), z) for z in zs] for k, (o, y) in enumerate(((0, .004), (.015, .045), (.17, .016), (.34, .003)))]
        for c in cols:
            for v in c: v.x = max(-.89, min(.89, v.x))
        for a, b in zip(cols, cols[1:]): p.sheet([a, b] if s > 0 else [b, a], PLASTER, var=.5)
    p.sheet([[V(mid(z) + half(z) + .01, .005, z), V(mid(z) - half(z) - .01, .005, z)] for z in zs], INSIDE)
    for i in range(8): z = .36 + .145 * i; h = half(z); s = (-1, 1)[i % 2]; L = h * rr.uniform(.5, 1.1) + .05; p.box((mid(z) + s * (h + .03 - L / 2), .03 + .05 * rr.random(), z), (L, .010, .034), LATH, m=turn('Y', rr.uniform(-9, 9)) @ turn('Z', -s * rr.uniform(8, 30)))
    # Tiles: sound far out, shoved off the wall along the breach, a ragged outer edge.
    ts = .15
    for j in range(16):
        for i in range(-6, 6):
            x, z = (i + .5) * ts, (j + .5) * ts; g = gap(x, z); lim = .30 + .34 * n1(x * 3 + 2, z * 1.1) + .26 * n1(z * 4, i * .3)
            if g < .045 or g > lim * (.75 if z > 1.3 else .9) or rr.random() < .06 + .30 * (g < .12) or abs(x) > .83 or z > 2.33: continue
            k = max(0, 1 - g / .26); s = 1 if x > mid(z) else -1; m = turn('Z', s * 38 * k ** 1.5 * rr.uniform(.5, 1.2)) @ turn('X', 16 * k * rr.uniform(-1, 1)) @ turn('Y', 14 * k * rr.uniform(-1, 1))
            p.box(V(x, .016 + .075 * k ** 1.5, z), (ts - .006, .018, ts - .006), TILE, m=m, skip=(0, -1, 0), var=(1.0 if j == 8 else .2 + .5 * rr.random()))
    for i in range(9): x = rr.uniform(-.70, .55); p.box((x, rr.uniform(.06, .38), .012), (.03 + .09 * rr.random(), .03 + .08 * rr.random(), .016), TILE if i % 3 else PLASTER, m=turn('Z', rr.random() * 90) @ turn('X', rr.uniform(-12, 12)), var=.4)
    # THE CORDS: packed in the breach like gut, pushing out at the bottom and climbing the wall to the ceiling.
    g = Parts()
    for i in range(16): z = .16 + .105 * i; h = half(z); g.ball((mid(z) + .3 * h * n1(i, 4), .05, z), (h * .95 + .02, .085 + .12 * math.exp(-((z - .7) / .35) ** 2), .11), FLESH, seg=10)
    for i, (z, t, r, d, k0) in enumerate(((.28, -.14, .060, .33, 1), (.40, .20, .046, .24, .8), (.50, -.05, .078, .36, 1.05), (.60, -.30, .040, .34, .7), (.66, .24, .066, .30, 1), (.80, .10, .050, .38, .9), (.88, -.26, .072, .26, 1), (1.02, .16, .044, .30, .9), (1.10, -.10, .058, .22, 1))):      # loops of it, one over the other
        h = (half(z) + .05) * k0; q = spline([(mid(z) - h, .04, z - t * .7), (mid(z) - h * .70, d * .80, z - t), (mid(z) - .15 * h, d + .05, z + .1 * t), (mid(z) + h * .60, d * .85, z + t), (mid(z) + h, .04, z + t * .6)], 5); g.tube(q, [r * (1 + .30 * n1(k * .8, i)) for k in range(len(q))], 9, FLESH)
    climb = [(0, .040, .70, .16, 0), (1, .088, .92, -.24, 0), (2, .046, 1.42, .20, .05), (3, .034, 1.16, -.15, .02), (4, .070, 1.02, .26, 0), (5, .050, .62, .18, 0), (6, .030, 1.52, -.10, .03)]      # each finds its own way back into the wall, swinging wide and lying over the others
    for i, (k_, s, z0, sw, dx) in enumerate(climb):
        x, zt, hr = HOLES[k_]; o = V(mid(z0) + dx + .4 * half(z0) * n1(i, 9), .10, z0); q = [o]
        for u, y in ((.28, .17 + .07 * (i % 3)), (.55, .10 + .08 * (i % 2)), (.80, .13)): q.append(V(o.x + (x - o.x) * u + sw * math.sin(u * 5.2), y, o.z + (zt + .07 - o.z) * u ** .85))
        q += [V(x + .25 * (q[-1].x - x), .10, zt + .085), V(x, .065, zt + .035), V(x, .0, zt - .01), V(x, -.06, zt - .03)]; q = spline(q, 4); g.tube(q, [max(.015, s * (1.1 + .22 * n1(k * .55, i)) * (1 - .78 * (k / len(q)) ** 1.9)) for k in range(len(q))], 9, FLESH)
        k = 9 + i % 4; c = q[k]; e = V(max(-.84, min(.84, c.x + (-1) ** i * .24)), .020, min(2.34, c.z + .24 * rr.uniform(.1, 1))); g.tube(wobble(c, e, 6, .04, i * 2), [.028, .024, .02, .017, .014, .011, .008], 6, FLESH)      # creepers feeling along the tiles
    for pts, s in (([(-.02, .20, .55), (-.14, .34, .40), (-.22, .33, .18), (-.30, .28, .05), (-.52, .22, .02), (-.74, .16, .02)], .070), ([(.02, .22, .48), (.06, .36, .30), (.10, .34, .10), (.24, .30, .025), (.40, .34, .02)], .055), ([(-.10, .20, .40), (-.06, .30, .20), (-.02, .26, .03)], .08)): q = spline(pts, 5); g.tube(q, [s * (1 - .5 * k / len(q)) * (1 + .2 * n1(k * .6, s * 99)) for k in range(len(q))], 8, FLESH)      # and what has slid to the floor
    for x, y, s in ((-.12, .22, .17), (.06, .24, .14), (-.30, .20, .11), (.24, .22, .09)): g.ball((x, y, 0), (s, s * .9, .032), FLESH)
    g.fused(p, .0125, 1750, FLESH, lambda v: .0, floor=0, back=.004, relax=2, lump=.007, freq=15); t = p.bvh()
    for dx, z, s in ((.10, 1.02, .046), (.16, 1.09, .034), (.07, 1.12, .038), (.14, 1.18, .026), (.05, .95, .030), (.18, 1.01, .024), (.09, 1.20, .020)):      # a clutch of sacs with a light in them
        x = mid(z) + dx; h = t.ray_cast(V(x, 1, z), V(0, -1, 0)); y = h[0].y if h[0] else .2; p.ball((x, min(y + s * .2, .44 - s), z), (s, s * .95, s * 1.15), MEMBRANE, seg=9 if s > .035 else 7, glow=.9)
    for i, (k_, x0, y) in enumerate(((7, -.10, .31), (8, .22, .30))):      # twisted ones over the top, in at their own holes
        x1, zt, _ = HOLES[k_]; z0 = .74 + .1 * i; q = spline([(mid(z0) - .1, .20, z0), (x0, y, z0 + .28), (x0 + .5 * (x1 - x0), y - .09, (z0 + zt) / 2 + .16), (x1 - .04 * (x1 - x0), .13, zt + .03), (x1, .07, zt + .03), (x1, -.03, zt - .01)], 4); p.rope(q, [(.040 - .004 * i) * (1 - .45 * (k / len(q)) ** 3) for k in range(len(q))], CORD, seg=7, twist=26 - 50 * i)
    for v in p.v: v.x = max(-.9, min(.9, v.x)); v.y = max(0, min(.45, v.y)); v.z = max(0, min(2.4, v.z))
    return p

# ---------------------------------------------------------------- 7. the trolley
def trolley():
    p = Parts(); rr = random.Random(6)
    for sx in (-1, 1):
        for sy in (-1, 1): p.tube([(sx * .36, sy * .215, .09), (sx * .36, sy * .215, .86)], .012, 7, STEEL); castor(p, sx * .36, sy * .215, a=sx + .6 * sy); p.ball((sx * .36, sy * .215, .865), .016, STEEL, seg=6)
    for z, tg in ((.80, ENAMEL), (.34, ENAMEL)):      # two trays with raised edges
        p.box((0, 0, z), (.74, .45, .014), tg, bevel=.004, var=.3)
        for sy in (-1, 1): p.box((0, sy * .225, z + .016), (.75, .008, .036), tg, var=.3)
        for sx in (-1, 1): p.box((sx * .371, 0, z + .016), (.008, .45, .036), tg, var=.3)
    p.tube(spline([(.36, -.215, .84), (.392, -.19, .865), (.392, .19, .865), (.36, .215, .84)], 4), .010, 6, STEEL)
    Z = .807
    def bowl(x, y, r, h, z=Z, fill=.7, var=.5): p.lathe([(r * .55, 0), (r * .85, h * .45), (r, h), (r + .008, h + .002), (r - .006, h + .006), (r * .80, h * .45), (r * .55, h * .1)], 15, ENAMEL, c=(x, y, z), var=var); p.disc(r * (.55 + .45 * fill) * .97, 18, POOL, (x, y, z + h * fill))
    bowl(-.19, .03, .135, .085, fill=.72, var=.1)
    q = spline([(-.27, .05, Z + .05), (-.24, .10, Z + .075), (-.16, .10, Z + .08), (-.11, .04, Z + .078), (-.14, -.03, Z + .082), (-.22, -.03, Z + .085), (-.24, .03, Z + .09), (-.19, .06, Z + .10), (-.14, .03, Z + .105), (-.12, .12, Z + .105), (-.13, .175, Z + .09), (-.14, .195, Z + .02), (-.15, .222, Z + .045), (-.155, .24, Z - .04), (-.15, .24, Z - .16)], 3); p.rope(q, [.0165] * (len(q) - 3) + [.016, .018, .012], CORD, seg=5, twist=60)      # a length of cord coiled in it, one end over the side
    # Kidney dish.
    def kidney(k, z): return [V(.10 + (.105 * math.cos(a)) * k, .085 + (.052 * math.sin(a) + .032 * math.cos(a) ** 2 - .016) * k, z) for a in (TAU * i / 16 for i in range(16))]
    p.loft([kidney(.78, Z), kidney(1.0, Z + .038), kidney(1.05, Z + .040), kidney(.96, Z + .036), kidney(.76, Z + .006)], ENAMEL, caps=False, var=.9); p.add(kidney(.84, Z + .016), [tuple(range(16))], POOL)
    def forceps(c, ang, tag=STEEL, s=1.0, lift=0.0):
        m = Matrix.Translation(V(*c)) @ Matrix.Rotation(ang, 4, 'Z') @ Matrix.Rotation(lift, 4, 'X')
        for k in (-1, 1):
            p.tube([m @ (V(k * a, b, .004 * k) * s) for a, b in ((.030, -.135), (.012, -.06), (-.004, 0), (-.020, .05), (-.034, .09), (-.026, .13), (-.008, .15))], [.0045, .0045, .006, .0055, .007, .006, .003], 4, tag); p.tube([m @ (V(k * .030 + .017 * math.cos(TAU * i / 8), -.152 + .017 * math.sin(TAU * i / 8), .004 * k) * s) for i in range(9)], .004, 4, tag, caps=False)
    forceps((.10, .085, Z + .048), 1.35, s=.95, lift=.05); forceps((.20, -.06, Z + .018), .5, s=.9)
    p.tube([(.02, -.14, Z + .012), (.10, -.17, Z + .012)], .005, 5, STEEL); p.box((.13, -.181, Z + .012), (.06, .012, .003), STEEL, m=turn('Z', -20))
    def bottle(x, y, z, r, h, tag=AMBER, var=.5, cork=True): p.lathe([(.0, 0), (r * .95, 0), (r, .006), (r, h * .60), (r * .88, h * .70), (r * .38, h * .80), (r * .36, h * .95), (r * .48, h * .96), (r * .48, h), (0, h)][1:], 9, tag, c=(x, y, z), var=var); p.lathe([(r * 1.012, h * .16), (r * 1.012, h * .48)], 7, CLOTH, c=(x, y, z), a0=-1.1, a1=1.1, var=.9); (p.lathe([(r * .34, h), (r * .38, h * 1.10), (0, h * 1.10)], 8, LATH, c=(x, y, z)) if cork else None)
    bottle(.285, .15, Z, .034, .135, var=.2); bottle(.215, .165, Z, .026, .105, var=.8); bottle(.30, .07, Z, .024, .09, var=.5)
    # A stained cloth over the back corner, hanging down both trays' edge.
    n, m_ = 9, 10; F, B = [], []
    for j in range(m_ + 1):
        f, b = [], []
        for i in range(n + 1):
            x = -.02 + .31 * i / n; s = .50 * j / m_ * (1 + .12 * n1(i * .5, 3)); y = -.03 - s; z = Z + .010 + .012 * abs(n1(i * .7 + j * .2, 4)); w = .0
            if j: q = s - .205; z = z if q < 0 else Z + .036 - max(0, q - .02) ; w = max(0, q); y = -.03 - min(s, .209) - .007 - .010 * (1 + math.sin(i * 1.5)) * min(1, w * 6) * .8
            if -.05 < s - .205 <= .02: z = Z + .044
            f.append(V(x + .02 * n1(j * .4, 1) * w * 3, max(-.249, y), z)); b.append(V(x + .02 * n1(j * .4, 1) * w * 3, max(-.243, y + (.005 if w else 0)), z - (0 if w else .005)))
        F.append(f[::-1]); B.append(b[::-1])
    p.sheet(F, CLOTH, thick=B, var=.1)
    # Below: a deep enamel basin, a jar with something folded in it, a roll of dressing.
    bowl(.17, .0, .155, .13, z=.347, fill=.55, var=.7)
    jx, jy = -.19, .05; p.lathe([(.088, .345), (.092, .36), (.092, .55), (.075, .575)], 16, FLUID, c=(jx, jy, 0), glow=.55, var=.5) if False else None
    jar = [(.092, .56), (.092, .46), (.092, .352)]; p.lathe(jar, 16, FLUID, c=(jx, jy, 0), glow=.62, var=.5); p.disc(.092, 16, FLUID, (jx, jy, .354), glow=.8, var=.5)
    p.lathe([(.088, .347), (.097, .347), (.097, .362), (.092, .364)], 16, STEEL, c=(jx, jy, 0)); p.lathe([(.090, .556), (.100, .556), (.100, .592), (.085, .604), (.02, .608), (.02, .63), (0, .63)], 16, ENAMEL, c=(jx, jy, 0), var=.2); p.disc(.098, 16, INSIDE, (jx, jy, .557), up=False)
    for a, z0, z1, w in ((-.75, .39, .53, .006), (-.62, .44, .54, .003), (1.9, .38, .52, .005), (3.4, .40, .53, .005), (.95, .46, .54, .003)): p.sheet([[cyl(.0945, a + s * w / .092, z) + V(jx, jy, 0) for s in (.5, -.5)] for z in (z0, z1)], RIM, glow=.16, var=.0)
    g = Parts(); q = spline([(-.02, 0, .375), (.035, .01, .40), (.045, .0, .455), (.0, -.01, .50), (-.045, .0, .485), (-.04, .01, .43), (-.01, .02, .425)], 4); g.tube([v + V(jx, jy, 0) for v in q], [.010, .013, .016, .019, .021, .023, .025, .027, .028, .029, .030, .031, .032, .033, .033, .031, .028, .025, .022, .018, .016, .014, .012, .010, .008][:len(q)], 8, FIGURE)
    for i in range(2, 16, 2): v = q[i] + V(jx, jy, 0); d = (q[i] - V(0, 0, .44)).normalized(); g.ball(v + d * .026, .009, FIGURE, seg=6)
    g.fused(p, .0065, 320, FIGURE, lambda v: .05, relax=1); m = Matrix.Translation(V(-.03, -.13, .385)) @ Matrix.Rotation(math.pi / 2, 4, 'Y'); p.lathe([(.0, -.05), (.036, -.05), (.038, -.046), (.038, .046), (.036, .05), (.0, .05)], 12, CLOTH, m=m, var=.9)
    for v in p.v: v.x = max(-.4, min(.4, v.x)); v.y = max(-.25, min(.25, v.y))
    return p

PIECES = {'mother': mother, 'incubator': incubator, 'incubator-broken': incubator_broken, 'bed': bed, 'curtain': curtain, 'cords': cords, 'trolley': trolley}
ID = {k: i for i, k in enumerate(PIECES)}

# ---------------------------------------------------------------- paint
EMBER, FIRE, GOLD = (.20, .010, .006), (.86, .135, .022), (1.0, .46, .12)      # linear emissive: deep in the flesh, the glow, its heart
def paint(B, size):
    """Albedo (sRGB), roughness, metal, height (metres) and emissive (linear) for every covered texel."""
    f = fields(B); P, N, tag, pid, glow, var, n, edge, ao = f.P, f.N, f.tag, f.pid, f.glow, f.var, f.n, f.edge, f.ao
    alb, rgh, met, hgt, emi = C3(n, .4, .4, .4), np.full(n, .7, 'f4'), np.zeros(n, 'f4'), np.zeros(n, 'f4'), np.zeros((n, 3), 'f4')
    Q = P + 7.7 * pid[:, None]; big, mid, fine = fbm(Q * 2.3, 4), fbm(Q * 9 + 5, 4), fbm(Q * 46 + 9, 3); down = Q * np.array([1, 1, .05], 'f4'); streak = fbm(down * 13 + 3, 3); thin = pn(down * 55 + 1); warp = np.stack([pn(Q * 6 + 11), pn(Q * 6 + 23), pn(Q * 6 + 37)], 1)
    upright = ss(.85, .3, np.abs(N[:, 2])); tone = (var - .5)[:, None]; z = P[:, 2]; I = lambda *k: np.isin(pid, [ID[q] for q in k])
    for k in ('incubator', 'trolley'):    # shut in a jar everything is occluded: what counts is one part against another
        s = np.isin(tag, (FIGURE, SWADDLE)) & I(k)
        if s.any(): ao[s] = .50 + .45 * np.clip(ao[s] / max(.06, np.percentile(ao[s], 90)), 0, 1)
    OLD, RUST, FRESH, BROWN, BLOOD = (.20, .11, .075), (.40, .19, .09), (.60, .30, .13), (.30, .17, .085), (.25, .045, .04)
    rust = mix(mix(C3(n, *RUST), OLD, ss(-.1, .5, mid)), FRESH, ss(.15, .6, fine + .5 * big))
    def stain(c, v, col, k=.75, w=.10):
        """An old wet mark where v > 0: faint inside, a dark tide line at its edge."""
        return mix(c, col, np.clip(k * .62 * ss(0, w * .5, v) + k * .55 * np.exp(-((v - w * .2) / (w * .28)) ** 2), 0, .95))
    low = ss(.55, .0, z) * (1 - I('cords', 'curtain'))
    def worn(s, base, amount, rough, metal):
        """Enamel, iron or steel: chips to black and rust, rust run from them, yellowing, grime in the corners."""
        q = big * .55 + mid * .70 + .28 * fine + amount - np.where(I('mother'), .70, .67) + .20 * (1 - ao) + .42 * edge + .10 * low; chip = ss(.0, .035, q); halo = ss(-.10, .0, q) * (1 - chip); run = ss(.10, .55, thin * .6 + streak + .35 * low + amount) * upright
        c = mix(base, (.62, .47, .24), .55 * ss(-.25, .5, big + .4 * mid) * (1 - metal)); c = mix(c, (.42, .25, .12), .60 * run); c = mix(c, (.50, .27, .12), .6 * halo); c = mix(c, rust * (.55 + .6 * ss(0, .2, q))[:, None], chip)
        c = mix(c, (.16, .10, .07), .55 * ss(.7, .15, ao)); alb[s] = c[s]; rgh[s] = (rough + .14 * fine + .45 * chip + .18 * run)[s]; met[s] = (metal * (1 - chip))[s]; hgt[s] = (-.0030 * chip + .0014 * chip * fine + .0016 * halo * (1 - chip) + .0003 * mid)[s]
    for t, base, amt, ro, me in ((ENAMEL, (.86, .81, .66), .06, .40, 0), (MINT, (.60, .73, .68), .06, .42, 0), (IRON, (.27, .25, .24), .14, .62, .35), (STEEL, (.68, .65, .59), -.04, .34, .40), (INSIDE, (.13, .075, .06), -.3, .7, 0)):
        s = tag == t
        if s.any():
            b = C3(n, *base) * (1 + .12 * tone + .05 * mid[:, None])
            if t == ENAMEL: b = np.where((var > .85)[:, None], np.array((.62, .74, .68), 'f4'), b)      # some of it is the mint set
            worn(s, b, amt, ro, me)
    s = tag == LEATHER
    if s.any(): f1, f2 = worley(Q[s] * 55); cr = 1 - ss(.02, .16, f2 - f1); pad = ss(.0, .3, fine + big); ox = (I('mother') & (var > .4))[:, None]; c = mix(np.where(ox, np.array((.44, .115, .095), 'f4'), np.array((.40, .22, .13), 'f4')) * (1 + .25 * mid[:, None]), np.where(ox, np.array((.66, .36, .25), 'f4'), np.array((.60, .40, .24), 'f4')), .85 * ss(.05, .7, edge + .45 * mid)) if I('mother').any() else mix(C3(n, .26, .125, .075) * (1 + .25 * mid[:, None]), (.44, .25, .14), .75 * ss(.1, .9, edge + .35 * mid)); c[s] = mix(c[s], (.11, .055, .04), .6 * cr); c = stain(c, big + .5 * mid - .12, BLOOD, .8); alb[s] = c[s]; rgh[s] = (.58 - .16 * pad)[s]; hgt[s] = -.0022 * cr
    s = (tag == CLOTH) | (tag == SWADDLE)
    if s.any():
        c = mix(C3(n, .80, .72, .55), (.66, .53, .33), ss(-.35, .5, big + .5 * mid)); cu, be, tr = I('curtain'), I('bed'), I('trolley')
        st = np.where(cu, (np.abs((P[:, 1] * 6.5) % 1 - .5) < .17), np.where(be, np.abs((P[:, 0] * 11) % 1 - .5) < .16, 0)) * ss(-.5, .1, mid + .3); c = mix(c, np.where(cu[:, None], np.array((.47, .60, .55), 'f4'), np.array((.34, .36, .40), 'f4')), .62 * st * (tag == CLOTH))
        wick = .62 - z + .42 * big + .16 * mid + .10 * streak; c = stain(c, np.where(cu, wick, -1), BROWN, 1.0, .16)
        d = np.hypot(P[:, 1] - .72, (z - 1.32) * np.where(z < 1.32, .42, 1.1)); c = stain(c, np.where(cu, .30 - d + .17 * mid + .16 * streak, -1), BLOOD, 1.05, .12); d = np.hypot(P[:, 1] - 1.55, (z - 1.62) * np.where(z < 1.62, .35, 1.1)); c = stain(c, np.where(cu, .13 - d + .12 * mid + .10 * streak, -1), BLOOD, .9, .08)
        c = stain(c, np.where(cu, big * .8 + .3 * mid - .28, -1), (.55, .36, .16), .6)
        d = np.hypot(P[:, 0] * 1.2, P[:, 1] * .62); c = stain(c, np.where(be, .46 - d + .22 * mid + .2 * big, -1), BLOOD, 1.0, .14); c = stain(c, np.where(be, .62 - d + .25 * big + .12 * mid, -1), BROWN, .8, .14); c = stain(c, np.where(be, big + .3 * mid - .05, -1), (.50, .33, .15), .8, .1)
        c = stain(c, np.where(tr & (var < .5), big * 1.2 + .7 * mid + .16, -1), BLOOD, 1.0, .12)
        c = mix(c, (.74, .60, .43), .5 * (tag == SWADDLE)); c = stain(c, np.where(tag == SWADDLE, .9 * mid + .5 * big, -1), (.34, .13, .08), .9, .10); weave = np.sin(P[:, 2] * 1500) * np.sin((P[:, 0] + P[:, 1]) * 1500); c *= (1 + .05 * fine)[:, None]; c = mix(c, (.22, .14, .09), .75 * ss(.85, .25, ao)); lab = tr & (var > .8) & (tag == CLOTH) & (np.abs((P[:, 2] * 120) % 1 - .5) < .2) & (P[:, 2] > .81); c = mix(c, (.2, .14, .1), .6 * lab)
        alb[s] = c[s]; rgh[s] = np.where(tag == SWADDLE, .5, .96)[s]; crease = 1 - ss(.0, .10, np.abs(pn(Q * np.array([7, 7, 1.6] if cu.any() and not be.any() else [6, 6, 3], 'f4') + .5 * warp))); hgt[s] = (.0012 * fine + .0024 * mid + .0035 * crease * ss(-.3, .3, big) + .0009 * np.where(cu | be, weave, 0))[s]; alb[s] *= (1 - .07 * crease * ss(-.3, .3, big))[s][:, None]
    # --- flesh: wet, pale pink going to liver, purple vessels, white strings
    fl = np.isin(tag, (SAC, FLESH, CORD, VEIN, MEMBRANE, FIGURE)); s = fl
    v1 = 1 - ss(.0, .075, np.abs(pn(Q * 6.5 + 1.2 * warp))); v2 = 1 - ss(.0, .06, np.abs(pn(Q * 19 + 1.6 * warp + 40))); big_v = np.where(I('mother'), 1 - ss(.0, .05, np.abs(pn(Q * 4.2 + 1.1 * warp))), np.where(I('cords'), .7 * (1 - ss(.0, .07, np.abs(pn(Q * np.array([9, 9, 1.6], 'f4') + .5 * warp)))), v1))
    on_her = (tag == SAC) & I('mother'); stray = (tag == SAC) & ~I('mother'); tag[stray] = ENAMEL; big_v = np.where(on_her, .25 * big_v, big_v)
    if on_her.any(): big_v[on_her] = np.maximum(big_v[on_her], shadow_at(P[on_her], 'v') * ss(.02, .2, glow[on_her]) * (glow[on_her] < .6))
    liver = ss(-.22, .34, big + .55 * mid); skin_ = mix(C3(n, .80, .545, .485), (.50, .17, .16), liver); skin_ = mix(skin_, (.44, .22, .36), .55 * ss(.10, .5, fbm(Q * 3.1 + 60, 3))); skin_ = mix(skin_, (.90, .74, .64), .65 * ss(.12, .55, .7 * mid + .6 * edge + .25 * fine)); skin_ = mix(skin_, (.34, .13, .27), np.where(on_her, .72, .50) * big_v); skin_ = mix(skin_, (.52, .10, .09), .22 * v2 * ss(-.1, .4, big))
    skin_ = mix(skin_, (.19, .045, .05), .80 * ss(.80, .22, ao)); skin_ *= (1 + .10 * fine)[:, None]
    alb[s] = skin_[s]; rgh[s] = (.24 + .10 * mid + .14 * ss(.1, .5, mid + fine))[s]; hgt[s] = (np.where(on_her, .016, .0042) * big_v + .0026 * v2 + .0045 * mid + .0014 * fine)[s]
    web = (tag == FLESH) & (glow > .002)
    if web.any():                         # skin run thin: liver and purple where it lies, a lit ragged edge where it tears
        g = ss(.0, .28, glow[web]); c = mix(mix(C3(web.sum(), .58, .27, .26), (.40, .17, .28), ss(-.2, .35, mid[web] + .5 * big[web])), (.24, .06, .11), .75 * np.maximum(v1, .7 * v2)[web]); c = mix(c, (.62, .30, .30), .55 * g * ss(-.1, .4, fine[web] + .5 * mid[web])); alb[web] = mix(alb[web], c, ss(.03, .14, glow[web])); rgh[web] = .16; emi[web] = np.array((.20, .022, .018), 'f4') * (g * (1 - .7 * v1[web]))[:, None]
    s = tag == CORD; groove = np.zeros(n, 'f4'); blue = np.zeros(n, 'f4')
    if s.any(): al, wi = rope_coords(P[s], var[s]); groove[s] = ss(.50, .98, np.abs(wi) / math.pi + .06 * mid[s]); blue[s] = ss(.1, .5, pn(np.stack([al * 9, wi * .25, var[s] * 99], 1)) + .35 * mid[s]); rad_ = np.where(I('mother'), .020, .006); hgt[s] = (-rad_ * groove)[s] + .002 * mid[s]
    c = mix(mix(C3(n, .86, .64, .57), (.55, .13, .14), ss(.0, .5, big + .5 * mid)), (.38, .22, .40), .75 * blue); c = mix(c, (.20, .05, .09), .85 * groove); c = mix(c, (.92, .80, .70), .5 * edge); c = mix(c, (.17, .05, .08), .65 * ss(.75, .25, ao)); alb[s] = c[s]; rgh[s] = (.20 + .12 * mid)[s]
    s = tag == EYE
    if s.any():                           # clouded, with the long flat pupil of a calf
        q = P[s]; D = np.stack([np.linalg.norm(q - np.array(c[:], 'f4'), axis=1) for c, _ in EYES], 1); w = D.argmin(1); c = np.array([c[:] for c, _ in EYES], 'f4')[w]; R_ = np.array([r for _, r in EYES], 'f4')[w]; u, h = (q[:, 0] - c[:, 0]) / R_, (q[:, 2] - c[:, 2]) / R_; pup = ss(1.15, .85, np.hypot(h / .20, u / .52)) * (N[s][:, 1] > 0); iris = ss(.86, .70, np.hypot(h, u)); d = ss(.0, .8, N[s][:, 1] + .2 * mid[s])
        col = mix(C3(s.sum(), .62, .34, .24), mix(C3(s.sum(), .88, .66, .30), (.50, .24, .08), ss(.35, .75, np.hypot(h, u))), iris); col = mix(col, (.02, .01, .01), pup); alb[s] = mix(C3(s.sum(), .16, .05, .04), col, d); emi[s] = np.clip(col, 0, 1) ** 2.2 * (1.5 * glow[s] * d * (1 - pup) * (.35 + .65 * iris))[:, None]; rgh[s] = .12
    s = tag == VEIN; alb[s] = mix(C3(n, .33, .12, .27), (.50, .20, .30), ss(-.2, .4, mid))[s]; rgh[s] = .2
    s = tag == FIGURE; c = mix(C3(n, .62, .36, .31), (.36, .13, .13), ss(-.15, .4, big + .6 * mid)); c = mix(c, (.82, .62, .52), .7 * ss(.1, .7, edge + .3 * mid)); c = mix(c, (.12, .03, .035), .75 * ss(.75, .2, ao)); c = mix(c, (.27, .08, .16), .65 * np.maximum(v1, .6 * v2)); alb[s] = c[s]; rgh[s] = .20
    s = (tag == FIGURE) & ~I('mother'); c = mix(mix(C3(n, .70, .50, .40), (.38, .15, .15), ss(-.15, .30, big + .9 * mid)), (.30, .11, .20), .8 * np.maximum(v1, .7 * v2)); c = mix(c, (.16, .05, .05), .7 * ss(.75, .2, ao)); inc = I('incubator')[:, None]; c = np.where(inc, mix(mix(C3(n, .50, .23, .20), (.27, .085, .115), ss(-.30, .30, big + .7 * mid)), (.15, .045, .10), .75 * np.maximum(v1, .7 * v2)), c); alb[s] = c[s]
    s = (tag == FIGURE) & I('mother') & (P[:, 1] > .25)
    for pts in (BEAK if s.any() else ()):  # horn: dark, dry, ringed, worn pale at its point
        q = P[s]; D = np.stack([np.linalg.norm(q - np.array(a[:], 'f4'), axis=1) / k for a, k in pts], 1); near = ss(1.9, 1.35, D[:, :-2].min(1)) * (q[:, 2] < 2.27); u = D.argmin(1) / len(pts); ring = np.sin(q[:, 2] * 150 + 3 * mid[s]); c = mix(C3(len(q), .17, .105, .085), (.62, .50, .33), ss(.25, .9, u + .25 * mid[s])) * (1 + .16 * ring)[:, None]; alb[s] = mix(alb[s], c, near); rgh[s] = rgh[s] + near * .2; hgt[s] += near * .003 * ring
    if s.any():                           # the lining burns behind its head: an edge of fire all round it
        rim = ss(.62, .05, N[s][:, 1]) * ss(-.75, -.1, N[s][:, 1]) * np.where(np.hypot(P[s][:, 0], P[s][:, 1]) > .97, .25, 1); emi[s] += mix(C3(s.sum(), *FIRE), GOLD, .5 * rim) * (.85 * rim ** 1.5 * (.6 + .4 * ss(-.3, .3, mid[s])))[:, None]
    s = (tag == FIGURE) & I('incubator')
    if s.any(): rim = np.maximum(ss(.50, .95, np.abs(N[s][:, 2])), .55 * ss(.80, 1, np.abs(N[s][:, 0]))) * (.55 + .45 * ss(-.3, .3, mid[s])); emi[s] += np.array((.80, .36, .12), 'f4') * (.62 * rim ** 1.6)[:, None]
    # --- her glow: the thing's shadow on the skin, the lining blazing behind it
    s = tag == SAC
    if s.any():
        p, g = P[s], glow[s]; inside = ss(.50, .90, g); out = ss(.02, .42, g) * (1 - inside); a = np.arctan2(p[:, 0], p[:, 1]) % TAU; r = np.hypot(p[:, 0], p[:, 1]); zz = p[:, 2]
        bd = np.min([np.abs((a - (TAU * (k + .5) / 4 + .20 * np.sin(zz * 1.9 + k * 1.7)) + math.pi) % TAU - math.pi) for k in range(4)], 0) * r; win = ss(.07, .24, bd + .03 * mid[s]); sil = shadow_at(p); deep = np.exp(-((zz - 2.2) / .85) ** 2)
        net = np.clip(.85 * big_v[s] + .30 * v2[s] + .2 * v1[s], 0, 1); e = (.16 + .84 * win) * (1 - .90 * sil * (.35 + .65 * win)) * (.55 + .45 * ss(-.45, .35, mid[s] + .5 * big[s])) * (.30 + .70 * deep) * (1 - .88 * net)
        hot = mix(mix(C3(len(p), *EMBER), FIRE, ss(.05, .42, e)), GOLD, .75 * ss(.45, .95, e)); oe = hot * (.05 + .80 * e)[:, None]
        L = (.50 + .50 * ss(-.4, .4, big[s] + .6 * mid[s])) * (1 - .62 * net) * (.25 + .75 * np.exp(-((zz - 2.25) / .95) ** 2)); ie = mix(mix(C3(len(p), *EMBER), FIRE, ss(.03, .45, L)), GOLD, ss(.38, .9, L)) * (.12 + .95 * L)[:, None]
        emi[s] = oe * out[:, None] + ie * inside[:, None]; thinw = (out * win)[:, None]; alb[s] = mix(mix(alb[s], (.66, .24, .15), .55 * out * win), (.72, .24, .12), inside); alb[s] = mix(alb[s], (.16, .03, .03), .65 * out * sil * win); rgh[s] = np.where(out > .3, .17 + .10 * mid[s], rgh[s])
    s = (tag == MEMBRANE) & I('bed')
    if s.any():                           # the cocoon: lit dull red from in it, its tenant's bones in the way
        q = P[s]; m = SIL['bed']; u, v = np.clip((q[:, 0] + .5) * 200 - .5, 0, 198.9), np.clip((q[:, 1] + 1) * 200 - .5, 0, 398.9); i, j = u.astype(int), v.astype(int); a, b = u - i, v - j; sil = (m[j, i] * (1 - a) + m[j, i + 1] * a) * (1 - b) + (m[j + 1, i] * (1 - a) + m[j + 1, i + 1] * a) * b
        g = ss(.03, .34, glow[s]); net = np.clip(.8 * v1[s] + .4 * v2[s], 0, 1); e = g * (1 - .93 * sil) * (1 - .6 * net) * (.50 + .50 * ss(-.4, .4, mid[s] + .6 * big[s])) * ss(-.1, .7, N[s][:, 2]); emi[s] = mix(mix(C3(s.sum(), *EMBER), FIRE, ss(.05, .55, e)), GOLD, .5 * ss(.6, 1, e)) * (.03 * g + .62 * e)[:, None]
        alb[s] = mix(mix(alb[s], (.62, .25, .18), .5 * g), (.15, .03, .03), .7 * g * sil); rgh[s] = .16 + .10 * mid[s]
    s = (tag == MEMBRANE) & ~I('bed')
    if s.any():
        g = glow[s]; rim = np.clip(ao[s], 0, 1); face = ss(-.2, .9, np.where(pid[s] == ID['cords'], N[s][:, 1], N[s][:, 2])); lump = ss(-.1, .30, fbm(P[s] * 11 + 3, 3)); e = g * (.25 + .75 * face) * (1 - .6 * v1[s]) * (1 - .8 * lump); emi[s] = mix(mix(C3(s.sum(), *EMBER), FIRE, ss(.05, .5, e)), GOLD, .6 * ss(.5, .9, e)) * (1.0 * e)[:, None] * ss(.1, .6, rim)[:, None]; rgh[s] = .15 + .1 * mid[s]
    s = tag == FLUID
    if s.any():                           # cloudy amber, lit from its floor
        jar = pid[s] == ID['trolley']; b0, b1 = np.where(jar, .35, BZ0), np.where(jar, .56, BZ1); h = (z[s] - b0) / (b1 - b0) - .47; nx, ny, nz = np.abs(N[s]).T; a = np.where(jar, 0, np.where(ny > .5, P[s][:, 0] / BX, np.where(nx > .5, P[s][:, 1] / BY, P[s][:, 0] / BX))); h = np.where(nz > .5, np.where(jar, 0, P[s][:, 1] / BY * .5), h)
        sw = fbm(P[s] * 5 + .8 * warp[s], 3); d = np.maximum(0, np.hypot(a * .92, h * 1.75) + .16 * sw); g = np.exp(-(d / .66) ** 2.2)      # milk, brightest behind the thing, dark in the corners
        emi[s] = mix(mix(C3(s.sum(), .030, .010, .005), (.50, .205, .060), ss(.0, .5, g)), (.95, .66, .36), ss(.35, 1, g)) * np.where(nz > .5, np.where(jar, .12, .55), .88)[:, None] * np.where(jar, .55, 1)[:, None]; alb[s] = mix(C3(s.sum(), .36, .22, .13), (.72, .58, .40), g); rgh[s] = .55
    s = tag == POOL; c = mix(C3(n, .17, .025, .025), (.36, .12, .07), ss(-.1, .5, mid + big)); alb[s] = c[s]; rgh[s] = .12; hgt[s] = 0
    s = tag == SCUM; alb[s] = mix(C3(n, .62, .46, .28), (.34, .17, .09), ss(-.2, .4, mid))[s]; rgh[s] = .7; emi[s] = np.array((.30, .10, .03), 'f4') * (glow[s] * (.5 + .5 * ss(-.3, .3, fine[s])))[:, None]
    s = tag == RIM; alb[s] = np.where((var < .01)[:, None], np.array((.46, .36, .26), 'f4'), np.array((.80, .76, .66), 'f4'))[s]; emi[s] = np.array((.80, .60, .40), 'f4') * (glow[s] * (.45 + .6 * ss(-.3, .4, mid[s])) * np.where(pid[s] == ID['incubator-broken'], .30, .8))[:, None]; rgh[s] = .2
    s = tag == GLASS; d = ss(.0, .5, mid + .5 * streak); alb[s] = mix(C3(n, .17, .18, .165), (.34, .20, .11), .75 * d)[s]; emi[s] = np.array((.25, .20, .15), 'f4') * (glow[s] * (1.2 - d[s]))[:, None]; rgh[s] = .15 + .35 * d[s]
    s = tag == LENS
    if s.any(): cr = 1 - ss(.0, .05, np.abs(pn(Q[s] * 14 + 2 * warp[s]))); lit = glow[s] * (.72 + .28 * ss(-.3, .3, mid[s])); alb[s] = mix(C3(s.sum(), .74, .70, .58), (.20, .17, .14), np.maximum(.6 * (glow[s] < .1), .7 * cr)); emi[s] = np.array((1.0, .83, .52), 'f4') * lit[:, None] * (1 - .6 * cr)[:, None]; rgh[s] = .15
    s = tag == TILE
    if s.any(): c = np.where((var > .9)[:, None], np.array((.36, .17, .13), 'f4'), np.where(((np.floor(P[:, 0] / .15) + np.floor(P[:, 2] / .15)) % 2 == 0)[:, None] & (z < 1.2)[:, None], np.array((.47, .68, .61), 'f4'), np.array((.85, .80, .65), 'f4'))); f1, f2 = worley(Q[s] * 9); cz = 1 - ss(.0, .03, f2 - f1); c = mix(c, (.66, .50, .27), .5 * ss(-.2, .5, big + .5 * mid)); c[s] = mix(c[s], (.22, .13, .09),   .6 * cz * (ss(.0, .3, mid)[s])); c = mix(c, (.34, .17, .10), .7 * ss(.05, .5, streak + .3 * mid)); c = mix(c, (.66, .58, .48), .8 * ss(.3, .9, edge + .5 * mid)); c = mix(c, (.20, .09, .07), .7 * ss(.85, .3, ao)); alb[s] = c[s]; rgh[s] = (.30 + .35 * ss(.05, .5, streak) + .1 * fine)[s]; hgt[s] = -.001 * cz
    s = tag == PLASTER; c = mix(C3(n, .68, .60, .48), (.40, .24, .15), ss(-.15, .45, big + .6 * mid)); c = mix(c, (.26, .07, .06), .7 * ss(1.0, .4, ao)); alb[s] = c[s]; rgh[s] = .95; hgt[s] = (.004 * mid + .002 * fine)[s]
    s = tag == LATH; g = pn(Q * np.array([8, 90, 90], 'f4')); alb[s] = (C3(n, .46, .31, .19) * (1 + .35 * g[:, None] + .2 * mid[:, None]))[s]; rgh[s] = .9; hgt[s] = .001 * g[s]
    s = tag == RUBBER; alb[s] = mix(C3(n, .30, .17, .13) * (1 + .2 * mid[:, None]), (.48, .33, .24), .5 * ss(.1, .5, mid + big))[s]; rgh[s] = .55; hgt[s] = (.0008 * np.sin(P[:, 2] * 500))[s]
    s = tag == AMBER; c = mix(C3(n, .30, .12, .03), (.46, .22, .06), ss(.0, .12, z % 1 - .88)); c = np.where((var > .7)[:, None], np.array((.16, .18, .22), 'f4'), c); alb[s] = c[s]; rgh[s] = .12 + .2 * ss(.1, .5, mid[s])
    # --- what has run off the flesh: dark wet stains on the iron and enamel near her, and the light it throws
    dry = ~(fl | np.isin(tag, (FLUID, LENS, RIM, GLASS, SCUM, POOL))); wet = np.where(I('mother'), ss(.15, .6, .35 * ss(.95, .2, np.abs(P[:, 0])) + mid * .6 + .7 * streak * upright + .30 * (1 - ao) + .18 * (z < 1.3) - .05), np.where(I('bed', 'incubator-broken'), .8 * ss(.25, .6, mid * .7 + .6 * streak * upright + .35 * (1 - ao)), 0)) * dry * ~np.isin(tag, (CLOTH,)) * np.where(I('mother'), ss(.75, .15, P[:, 1]) * .75 + .12, 1)
    wet = np.where(I('mother') & (z > 3), 0, wet); alb = mix(alb, BLOOD, .80 * wet); rgh = np.where(dry, rgh * (1 - .55 * wet), rgh); spill = f.spill * np.where((tag == FIGURE) & I('mother'), .45, np.where((tag == FIGURE) & I('incubator'), .22, np.where(np.isin(tag, (FIGURE, SWADDLE)), .8, 1))); self_lit = np.isin(tag, (FLUID, LENS, RIM, SCUM, EYE)) | (glow > .3); alb *= np.where(self_lit, 1, .62 + .38 * ss(.05, .85, ao))[:, None]
    lin = np.clip(alb, 0, 1) ** 2.2; cool = (z > 3.0) & (P[:, 0] > 1) & I('mother'); tint = np.where(cool[:, None], np.array((1.1, .85, .5), 'f4'), np.where((np.isin(tag, (FIGURE, SWADDLE, CORD)) & I('incubator', 'trolley'))[:, None], np.array((1.5, .95, .62), 'f4'), np.array((1.7, .48, .14), 'f4'))); emi += np.where(self_lit, 0, 1)[:, None] * lin * tint * np.clip(spill * np.where(I('mother'), 1.9, 1.6), 0, 1.8)[:, None]
    s = np.isin(tag, (FIGURE, SWADDLE, CORD)) & I('incubator', 'trolley') & ((tag != CORD) | (pid == ID['incubator']))      # what floats in the jars stands in their lids' shadow: its light is painted
    face = ss(-.5, .9, N @ np.array([.15, .62, .55], 'f4')); emi[s] += (lin * np.array((1.0, .80, .60), 'f4') * (.06 + .94 * face * ss(.0, .7, ao))[:, None])[s] * np.where((tag == FIGURE) & I('incubator'), .12, .24)[s][:, None]
    return finish(f, size, alb, rgh, met, hgt, emi, back=(.35, .2, .16))

def stage(k, g):
    """What a piece stands in for a look: she gets her plinth and the ceiling, and the eye is down on the theatre floor."""
    if k != 'mother': return 1.62, 0, 2.4, []
    q = Parts(); q.lathe([(1.9, -.73), (1.9, -.02), (1.88, -.001), (0, -.001)], 40, 0); q.add([(-9, -9, 5.27), (9, -9, 5.27), (9, 9, 5.27), (-9, 9, 5.27)], [(3, 2, 1, 0)], 0); me = q.mesh('stage'); me.materials.append(g); o = bpy.data.objects.new('stage', me); bpy.context.scene.collection.objects.link(o); return .89, -.73, 4.2, [o]
VIEWS = {'mother': (2.35, [('front', -6, 5.2, 22), ('left', 78, 5.0, 22), ('back', 182, 5.0, 22), ('right', -95, 5.0, 22), ('close', -6, 3.0, 24, 2.3), ('table', 28, 3.0, 26, .9)]),
         'incubator': (.72, [('front', 0, 1.9, 42), ('side', 62, 1.9, 42), ('close', 12, 1.1, 42, 1.0)]), 'incubator-broken': (.70, [('front', -10, 1.9, 42), ('side', 55, 1.9, 42), ('close', 15, 1.2, 38, .95)]),
         'bed': (.6, [('front', 32, 2.7, 38), ('side', 90, 2.6, 36), ('close', -40, 1.8, 28, .7)]), 'curtain': (1.2, [('left', 90, 3.0, 28), ('right', -75, 3.0, 28), ('close', 60, 1.6, 26, 1.2)]),
         'cords': (1.2, [('front', 0, 3.0, 30), ('side', 50, 2.6, 30), ('close', -18, 1.6, 26, 1.1)]), 'trolley': (.5, [('front', 15, 1.6, 42), ('close', -20, 1.1, 42, .8), ('back', 200, 1.6, 42)])}
SMALL = [k for k in PIECES if k != 'mother']
if __name__ == '__main__':
    run(name='ward', pieces=PIECES, atlas={'mother': ['mother'], 'ward': SMALL}, size={'mother': 2048, 'ward': 2048}, density={'incubator': 1.25, 'incubator-broken': 1.2, 'trolley': 1.45, 'curtain': .8, 'cords': .95, 'bed': .95},
        paint=paint, cache=os.path.join(HERE, 'ward-kit.blend'), source=open(os.path.abspath(__file__)).read(), soft=(FLESH, SAC, CORD, VEIN, FIGURE, MEMBRANE, SWADDLE), on_wall=('cords',), views=VIEWS, stage=stage, centre={'curtain': V(0, .95, 0)}, wall=(.16, .14, .11))
