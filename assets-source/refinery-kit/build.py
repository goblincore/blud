# The toxin refinery's set pieces, modelled and painted from nothing in headless Blender.
#   blender --background --factory-startup --python assets-source/refinery-kit/build.py -- --place place.json --out level.art.glb
#   ... -- --render OUTDIR [--only tank,pipes]     looks at the pieces under a torch
#   ... -- --rebuild                               ignores the cached refinery-kit.blend
#
# place.json: [{"piece": "tank", "pos": [x, y, z], "yaw": radians, "room": 5}, ...] in the GAME's frame (metres, y up,
# yaw 0 faces -z, pi/2 faces +x). pos is the floor point under the piece, or at the wall behind a wall piece.
#
# Pieces are built with x right, +y FRONT, z up. glTF turns blender (x, y, z) into (x, z, -y), so +y is the game's -z.
#
# How a piece is made: geometry (Parts) with a paint tag and a glow per vertex; Cycles bakes position, normal, AO and the
# green light the sludge throws on its surroundings into an atlas; numpy paints the maps from those (paint()). The game
# gives emissive surfaces no light of their own, so that spill is painted into the emissive map.
# The specimen's glass has no front: its liquid is a cylinder facing INWARD and culled from outside, so from every side
# you see the lit far wall with the thing in front of it. Keep those materials single-sided.
import bpy, bmesh, hashlib, json, math, os, random, struct, sys, time
import numpy as np
from mathutils import Vector, Matrix, Quaternion, noise

HERE = os.path.dirname(os.path.abspath(__file__))
argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
def opt(n, d=None): return argv[argv.index(n) + 1] if n in argv else d
CACHE = os.path.join(HERE, 'refinery-kit.blend')
SRC = open(os.path.abspath(__file__)).read()
KEY = hashlib.sha256(SRC.split('\n# ---- KIT ENDS')[0].encode()).hexdigest()
PIECES = ['tank', 'specimen', 'specimen-broken', 'burst', 'pipes']
TAU = math.tau

# ---------------------------------------------------------------- geometry
(PLATE, STEEL, BRICK, MORTAR, GOO, GROWTH, PUSTULE, LIQUID, RIM, RUBBER, FIGURE, CRUST, INSIDE, HAZARD, GLASS, VALVE, WINDOW, PIPE) = range(18)
R = random.Random(11)

def V(*a): return Vector(a)
def cyl(r, a, z): return V(r * math.sin(a), r * math.cos(a), z)      # angle from the front, towards +x
def smooth(a, b, v):
    t = min(1.0, max(0.0, (v - a) / (b - a))); return t * t * (3 - 2 * t)
def n1(x, s=0.0): return noise.noise(V(x, s * 7.31 + 0.5, s * 3.17 + 0.2))

class Parts:
    def __init__(s): s.v, s.f, s.tag, s.glow, s.var = [], [], [], [], []
    def add(s, vs, fs, tag, glow=0.0, var=None, m=None):
        o = len(s.v); var = R.random() if var is None else var
        s.v += [m @ Vector(p) if m else Vector(p) for p in vs]
        s.glow += list(glow) if hasattr(glow, '__len__') else [glow] * len(vs)
        s.f += [tuple(i + o for i in f) for f in fs]
        s.tag += [tag] * len(fs); s.var += [var] * len(fs)
    def lathe(s, prof, seg, tag, c=(0, 0, 0), a0=0.0, a1=TAU, m=None, **k):
        """prof goes from the bottom to the top of the outside: faces look outward."""
        full = abs(a1 - a0 - TAU) < 1e-6; n = seg if full else seg + 1; c = Vector(c); vs = []
        for r, z in prof:
            for i in range(n): vs.append(cyl(r, a0 + (a1 - a0) * i / seg, z) + c)
        fs = []
        for j in range(len(prof) - 1):
            for i in range(seg):
                a, b = j * n + i, j * n + (i + 1) % n
                fs.append((b, a, a + n, b + n))
        s.add(vs, fs, tag, m=m, **k)
    def disc(s, r, seg, tag, c, up=True, **k):
        vs = [cyl(r, TAU * i / seg, 0) + Vector(c) for i in range(seg)]
        s.add(vs, [tuple(range(seg))[::-1] if up else tuple(range(seg))], tag, **k)
    def tube(s, path, rad, seg, tag, caps=True, **k):
        path = [Vector(p) for p in path]; n = len(path)
        rad = rad if hasattr(rad, '__len__') else [rad] * n
        t = [(path[min(i + 1, n - 1)] - path[max(i - 1, 0)]).normalized() for i in range(n)]
        u = t[0].orthogonal().normalized(); vs, fs = [], []
        for i in range(n):
            if i: u = (t[i - 1].rotation_difference(t[i]) @ u); u = (u - t[i] * u.dot(t[i])).normalized()
            w = t[i].cross(u)
            vs += [path[i] + (u * math.cos(TAU * j / seg) + w * math.sin(TAU * j / seg)) * rad[i] for j in range(seg)]
        for i in range(n - 1):
            for j in range(seg):
                a, b = i * seg + j, i * seg + (j + 1) % seg
                fs.append((a, b, b + seg, a + seg))
        if caps: fs += [tuple(range(seg))[::-1], tuple(range((n - 1) * seg, n * seg))]
        s.add(vs, fs, tag, **k)
    def box(s, c, size, tag, m=None, bevel=0.0, jit=0.0, **k):
        bm = bmesh.new(); bmesh.ops.create_cube(bm, size=1)
        for v in bm.verts: v.co = V(*(v.co[i] * size[i] + (R.random() - .5) * jit for i in range(3)))
        if bevel: bmesh.ops.bevel(bm, geom=list(bm.edges), offset=bevel, segments=1, affect='EDGES')
        bm.verts.index_update(); mm = Matrix.Translation(Vector(c)) @ (m.to_4x4() if m else Matrix())
        s.add([v.co.copy() for v in bm.verts], [[v.index for v in f.verts] for f in bm.faces], tag, m=mm, **k); bm.free()
    def stud(s, p, n, r, h, tag=STEEL, seg=6, dome=True, **k):
        """A rivet (dome) or a hex bolt head standing on p along n."""
        q = V(0, 0, 1).rotation_difference(Vector(n).normalized()).to_matrix().to_4x4()
        prof = [(r, -.003), (r * .62, h)] if dome else [(r, -.003), (r * .88, h)]
        vs = [cyl(a, TAU * i / seg, z) for a, z in prof for i in range(seg)]
        fs = [(j * seg + (i + 1) % seg, j * seg + i, (j + 1) * seg + i, (j + 1) * seg + (i + 1) % seg) for j in range(1) for i in range(seg)]
        s.add(vs, fs + [tuple(range(seg, 2 * seg))[::-1]], tag, m=Matrix.Translation(Vector(p)) @ q, **k)
    def sheet(s, grid, tag, thick=None, glow=None, **k):
        """grid[j][i] of points; the face looks along (i step) x (j step). thick: grid of back points makes it solid."""
        h, w = len(grid), len(grid[0]); vs = [p for r in grid for p in r]
        fs = [(j * w + i, j * w + i + 1, (j + 1) * w + i + 1, (j + 1) * w + i) for j in range(h - 1) for i in range(w - 1)]
        if thick:
            o = len(vs); vs += [p for r in thick for p in r]; fs += [tuple(a + o for a in f[::-1]) for f in fs]
            ring = [i for i in range(w)] + [j * w + w - 1 for j in range(1, h)] + [(h - 1) * w + i for i in range(w - 2, -1, -1)] + [j * w for j in range(h - 2, 0, -1)]
            fs += [(a, a + o, b + o, b) for a, b in zip(ring, ring[1:] + ring[:1])]
        s.add(vs, fs, tag, glow=glow or 0.0, **k)
    def ball(s, c, r, tag, seg=10, m=None, **k):
        bm = bmesh.new(); bmesh.ops.create_uvsphere(bm, u_segments=seg, v_segments=max(4, seg * 2 // 3), radius=1)
        r = r if hasattr(r, '__len__') else (r, r, r); bm.verts.index_update()
        mm = Matrix.Translation(Vector(c)) @ (m.to_4x4() if m else Matrix()) @ Matrix.Diagonal((*r, 1))
        s.add([v.co.copy() for v in bm.verts], [[v.index for v in f.verts] for f in bm.faces], tag, m=mm, **k); bm.free()
    def mesh(s, name):
        me = bpy.data.meshes.new(name); me.from_pydata(s.v, [], s.f); return me
    def fused(s, into, voxel, tris, tag, glow=None, floor=None, back=None, lump=0.0, freq=6.0, relax=4, var=0.5):
        """Melt everything in this Parts into one skin and add it to `into`. glow: f(point)."""
        o = bpy.data.objects.new('fuse', s.mesh('fuse')); bpy.context.scene.collection.objects.link(o)
        bpy.context.view_layer.objects.active = o
        m = o.modifiers.new('r', 'REMESH'); m.mode = 'VOXEL'; m.voxel_size = voxel
        m = o.modifiers.new('s', 'SMOOTH'); m.iterations = relax; m.factor = .5
        bpy.ops.object.modifier_apply(modifier='r'); bpy.ops.object.modifier_apply(modifier='s')
        normals = [v.normal.copy() for v in o.data.vertices]      # first: every write below would recompute them all
        for v, nrm in zip(o.data.vertices, normals):
            if lump: v.co += nrm * lump * (noise.noise(v.co * freq) + .5 * noise.noise(v.co * freq * 2.3))
            if floor is not None and v.co.z < floor: v.co.z = floor
            if back is not None and v.co.y < back: v.co.y = back
        bm = bmesh.new(); bm.from_mesh(o.data)
        dead = [f for f in bm.faces if (floor is not None and all(v.co.z <= floor + 1e-5 for v in f.verts)) or (back is not None and all(v.co.y <= back + 1e-5 for v in f.verts))]
        bmesh.ops.delete(bm, geom=dead, context='FACES'); bm.to_mesh(o.data); bm.free()
        n = sum(len(p.vertices) - 2 for p in o.data.polygons)
        m = o.modifiers.new('d', 'DECIMATE'); m.ratio = min(1, tris / n); bpy.ops.object.modifier_apply(modifier='d')
        vs = [v.co.copy() for v in o.data.vertices]
        into.add(vs, [tuple(p.vertices) for p in o.data.polygons], tag, glow=[glow(v) for v in vs] if glow else 0.0, var=var)
        bpy.data.objects.remove(o, do_unlink=True)

def wobble(a, b, n, amp, seed, sag=0.0):
    a, b = Vector(a), Vector(b); out = []
    for i in range(n + 1):
        t = i / n; p = a.lerp(b, t); k = math.sin(math.pi * t)
        out.append(p + V(n1(t * 3, seed), n1(t * 3, seed + 9), n1(t * 3, seed + 21)) * amp * 2 * k - V(0, 0, sag * k))
    return out

def spline(pts, n=6):
    pts = [Vector(p) for p in pts]; p = [pts[0] * 2 - pts[1]] + pts + [pts[-1] * 2 - pts[-2]]; out = []
    for i in range(1, len(p) - 2):
        a, b, c, d = p[i - 1:i + 3]
        for k in range(n):
            t = k / n; out.append(.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t ** 3))
    return out + [pts[-1]]

def turn(axis, deg): return Matrix.Rotation(math.radians(deg), 3, axis)

# ---------------------------------------------------------------- 1. the tank
TR, TB = 1.05, 1.20                       # shell and base ring radius
Z0, Z1 = 0.24, 2.24                       # the shell stands between these
BANDS = [0.34, 0.86, 1.42, 1.98]
def split_mid(z): return 0.10 * math.sin(z * 3.1 + .4) + .05 * n1(z * 4, 3)
def split_half(z):                        # half width of the split, metres
    return .015 + .25 * smooth(2.2, 1.25, z) * (.45 + .55 * smooth(.2, .8, z))

def tank():
    metal, goo = Parts(), Parts()
    metal.lathe([(TB, 0), (TB, .15), (TB - .03, .18), (TR + .07, .18), (TR + .07, .235), (TR - .03, .25)], 52, HAZARD, var=.5)
    for i in range(20):
        a = TAU * (i + .5) / 20; metal.stud(cyl(TR + .115, a, .18), (0, 0, 1), .032, .035, dome=False)
    for i in range(10):                   # gussets between base and shell
        a = TAU * (i + .5) / 10
        if min(a, TAU - a) < .5: continue
        t, r = V(math.cos(a), -math.sin(a), 0) * .018, V(math.sin(a), math.cos(a), 0)
        p = [r * (TR - .01) + V(0, 0, .2), r * (TB - .02) + V(0, 0, .18), r * (TB - .02) + V(0, 0, .23), r * (TR - .01) + V(0, 0, .52)]
        metal.add([q - t for q in p] + [q + t for q in p], [(0, 1, 2, 3)[::-1], (4, 5, 6, 7), (1, 5, 6, 2)[::-1], (2, 6, 7, 3)[::-1]], STEEL)
    # The shell. Two torn flaps reach back FL metres each side of the split, the rest is one sheet.
    rows = 36; zs = [Z0 + (Z1 - Z0) * j / rows for j in range(rows + 1)]; FL = .62
    edges = [0] + BANDS + [Z1 + .2]
    def peel(z, side):
        k = max(i for i, b in enumerate(edges[:-1]) if z >= b); f = (z - edges[k]) / (edges[k + 1] - edges[k])
        out = ((0, .20, .40, .27, .0), (0, .28, .27, .36, .0))[side][k]
        return out * max(0, math.sin(math.pi * f)) ** .55
    for side, sg in ((0, -1), (1, 1)):
        rr = random.Random(31 + side); front, back = [], []
        for j, z in enumerate(zs):
            jag = (.11 * abs(n1(z * 5.5, side + 4)) * 1.6 + .085 * rr.random() ** 2) * smooth(2.2, 1.9, z); w = split_half(z) + jag - .03
            pe = peel(z, side); a_e = (split_mid(z) + sg * max(.004, w)) / TR; a_b = sg * FL / TR; fr, bk = [], []
            for i in range(8):
                t = (i / 7) ** 1.5; a = a_e + (a_b - a_e) * t; c = (1 - t) ** 2.2
                r = TR + pe * c; a += sg * pe * .35 * c; zz = z + .05 * c * pe * n1(z * 9, side)
                fr.append(cyl(r, a, zz)); bk.append(cyl(r - .028, a + sg * .02 * c, zz))
            if side: front.append(fr[::-1]); back.append(bk[::-1])
            else: front.append(fr); back.append(bk)
        front = [r[::-1] for r in front]; back = [r[::-1] for r in back]
        metal.sheet([q[::-1] for q in front], PLATE, thick=[q[::-1] for q in back], var=.3 + .3 * side)
    metal.lathe([(TR, z) for z in (Z0, .6, 1.1, 1.7, Z1)], 56, PLATE, a0=FL / TR, a1=TAU - FL / TR, var=.45)
    # Seams of rivets up the shell.
    for a in (.82, 1.75, 2.62, 3.5, 4.4, 5.46):
        for i in range(21):
            z = Z0 + .2 + i * .085
            if min(abs(z - b) for b in BANDS) > .07: metal.stud(cyl(TR - .002, a, z), cyl(1, a, 0), .015, .013)
        metal.sheet([[cyl(TR + .006, a + d, z) for d in (.045, -.045)] for z in (Z0, 1.2, Z1)], STEEL)
    # Bands, snapped at the split with their ends sprung outward.
    for k, z in enumerate(BANDS):
        h = .055; n = 54; gap = (split_half(z) + .05) / TR if k else .0; rr = random.Random(k)
        if not k: metal.lathe([(TR, z - h), (TR + .035, z - h + .008), (TR + .035, z + h - .008), (TR, z + h)], 64, STEEL); a0, a1 = 0, TAU
        else:
            a0, a1 = gap + split_mid(z) / TR, TAU - gap + split_mid(z) / TR; outer, inner = [], []
            sp = [(0, 0), (.14, .10), (.10, .17), (.05, .04)][k]
            for i in range(n + 1):
                a = a0 + (a1 - a0) * i / n; d0, d1 = (a - a0) * TR, (a1 - a) * TR
                e = sp[1] * max(0, 1 - d0 / .30) ** 2 + sp[0] * max(0, 1 - d1 / .30) ** 2; r = TR + .036 + e; tw = .25 * e
                outer.append([cyl(r, a, z + h - tw), cyl(r, a, z - h - tw)]); inner.append([cyl(r - .034, a, z + h - tw), cyl(r - .034, a, z - h - tw)])
            metal.sheet([q[::-1] for q in outer], STEEL, thick=[q[::-1] for q in inner])
        for i in range(44):
            a = TAU * (i + .5) / 44
            if a0 + .3 < a < a1 - .3 or not k: metal.stud(cyl(TR + .034, a, z), cyl(1, a, 0), .020, .017)
    # Dome.
    dome = [(TR + .05, Z1 - .03), (TR + .05, Z1 + .035), (TR + .0, Z1 + .05)] + [(TR * math.cos(t) * .99, Z1 + .05 + .40 * math.sin(t)) for t in (.15, .35, .58, .82, 1.06, 1.3)] + [(.02, Z1 + .452)]
    metal.lathe(dome, 44, PLATE, var=.7)
    for i in range(36): metal.stud(cyl(TR + .025, TAU * i / 36, Z1 + .04), (0, 0, 1), .018, .016)
    def dz(r): return Z1 + .05 + .40 * math.sqrt(max(0, 1 - (r / TR) ** 2))
    for i in range(8):                    # ribs over the dome
        a = TAU * (i + .5) / 8; side = V(math.cos(a), -math.sin(a), 0) * .03
        up = [cyl(r, a, dz(r) + .022) for r in (1.02, .9, .7, .5, .3)]
        metal.sheet([[p + side, p - side] for p in up], STEEL, thick=[[p + side - V(0, 0, .05), p - side - V(0, 0, .05)] for p in up])
    def stub(a, r, rad):
        p = cyl(r, a, 0); z = dz(r) - .05
        metal.lathe([(rad * 1.55, z), (rad * 1.55, z + .07), (rad, z + .08), (rad, 2.93), (rad * 1.5, 2.935), (rad * 1.5, 3.0)], 14, PIPE, c=p)
        for i in range(6): metal.stud(p + cyl(rad * 1.28, TAU * i / 6, z + .072), (0, 0, 1), .014, .018, dome=False)
    metal.lathe([(.30, dz(.2) - .04), (.30, dz(0) + .03), (.19, dz(0) + .05), (.19, 2.93), (.29, 2.935), (.29, 3.0)], 32, PIPE)
    for i in range(10): metal.stud(cyl(.25, TAU * i / 10, dz(0) + .035), (0, 0, 1), .018, .022, dome=False)
    stub(.75, .68, .085); stub(-.62, .70, .11); stub(2.5, .68, .10); stub(-2.2, .66, .07)
    # Feed pipe and gauge on its left flank.
    a = -1.35
    metal.tube(spline([cyl(TR - .02, a, 1.7), cyl(TR + .10, a, 1.7), cyl(TR + .13, a, 1.62), cyl(TR + .13, a, .7), cyl(TR + .13, a, .16)], 5), .05, 12, PIPE)
    for z in (1.5, 1.15, .62): metal.lathe([(.05, z - .03), (.075, z - .03), (.075, z + .03), (.05, z + .03)], 12, STEEL, c=cyl(TR + .13, a, 0))
    # Sight windows: one beside the split, one round the back.
    for wa in (.98, math.pi + .3):
        w, z0, z1 = .15, .62, 1.86; an = [(-w + 2 * w * i / 6) / TR + wa for i in range(7)][::-1]; zz = [z0 + (z1 - z0) * j / 12 for j in range(13)]
        goo.sheet([[cyl(TR + .030, q, z) for q in an] for z in zz], WINDOW, glow=[1.0] * 91, var=.5)
        def bar(a0, a1, za, zb, n, t=.075):
            f = [[cyl(TR + t, a0 + (a1 - a0) * i / n, z) for i in range(n + 1)][::-1] for z in (za, zb)]
            b = [[cyl(TR - .01, a0 + (a1 - a0) * i / n, z) for i in range(n + 1)][::-1] for z in (za, zb)]
            metal.sheet(f, STEEL, thick=b)
        o, e = (w + .075) / TR, w / TR
        for s in (-1, 1):
            bar(*sorted((wa + s * e, wa + s * o)), z0 - .075, z1 + .075, 2)
            for i in range(9): metal.stud(cyl(TR + .073, wa + s * (e + o) / 2, z0 + (z1 - z0) * i / 8), cyl(1, wa, 0), .019, .018, dome=False)
            goo.sheet([[cyl(TR + .034, wa + s * e - .012 * (s + 1) / 2 + d, z) for d in (.012, 0)] for z in (z0, z1)], RIM, glow=.55)
        bar(wa - e, wa + e, z0 - .075, z0, 6); bar(wa - e, wa + e, z1, z1 + .075, 6)
        for z in (1.03, 1.45): bar(wa - e, wa + e, z - .014, z + .014, 6, .055)
    # Inside: a closed dark drum for the flaps to open on.
    goo.lathe([(TR - .035, Z1), (TR - .035, 1.2), (TR - .035, Z0)], 40, INSIDE)
    goo.disc(TR - .03, 40, INSIDE, (0, 0, Z1 - .01), up=False)
    # THE SLUDGE: a swollen mass behind the split, tongues over the sill, and what has set on the floor.
    g = Parts(); rr = random.Random(5)
    for i in range(34):
        z = .3 + 1.75 * i / 33; w = split_half(z)
        for s in (-1, 1): g.ball(cyl(.80 + .05 * rr.random(), (split_mid(z) + s * (w * .75 + .05)) / TR, z), (.15, .15 + .04 * rr.random(), .13), GOO)
        g.ball(cyl(.84 + .07 * rr.random() * smooth(1.9, 1.2, z), split_mid(z) / TR, z), (.15, .16, .12), GOO)
    for i in range(13):                   # drools out of the split, down and over the base ring
        x = -.34 + .68 * i / 12 + .03 * rr.random(); top = .42 + .75 * rr.random(); q = x / TR; r0 = .05 + .035 * rr.random()
        xx = lambda k: q * k
        p = spline([cyl(.90, q * .6, top), cyl(1.09, q * .8, top - .12), cyl(1.13, q, .32), cyl(1.215, xx(1.05), .215), cyl(1.245, xx(1.1), .12), cyl(1.30, xx(1.2), .02)], 5)
        g.tube(p, [r0 * (.8 + .4 * abs(n1(k * .4, i)) + .5 * smooth(18, 25, k)) for k in range(len(p))], 8, GOO)
    for i in range(11):                   # strings across the tear
        z = .62 + 1.15 * i / 10 + .05 * rr.random(); w = split_half(z); m = split_mid(z)
        g.tube(wobble(cyl(.98, (m - w - .03) / TR, z + .06 * rr.random()), cyl(.98, (m + w + .03) / TR, z - .1 * rr.random()), 8, .03, i, .09), [.028, .022, .018, .016, .018, .022, .024, .028, .03], 6, GOO)
    for i in range(60):                   # the puddle: lobes, thick at the rim
        a = rr.gauss(0, .62); r = 1.15 + .42 * rr.random() * math.exp(-(a / .95) ** 2); s = .10 + .11 * rr.random()
        g.ball(cyl(r, a, .0), (s * 1.3, s * 1.15, .035 + .05 * rr.random()), GOO)
    for a, r, s in ((.05, 1.62, .18), (-.32, 1.55, .17), (.42, 1.50, .15), (-.72, 1.42, .13), (.8, 1.36, .12)): g.ball(cyl(r, a, 0), (s, s, .06), GOO)
    def heat(p):
        r = math.hypot(p.x, p.y)
        return 1.0 if r < 1.0 else max(.16, 1 - .9 * smooth(1.05, 1.7, r + .35 * abs(math.atan2(p.x, p.y)) ** 2))
    g.fused(goo, .021, 5600, GOO, heat, floor=0, lump=.012, freq=9)
    return {'tank': metal, 'tank-sludge': goo}

# ---------------------------------------------------------------- 2, 3. the specimen tubes
GR, GZ0, GZ1 = .405, .46, 2.10
RODS = (TAU / 8, 3 * TAU / 8, 5 * TAU / 8, 7 * TAU / 8)
def foot(p):
    p.lathe([(.50, 0), (.50, .09), (.47, .12), (.43, .13), (.43, .29), (.47, .30), (.49, .32), (.49, .40), (.46, .43), (GR + .02, .44), (GR + .02, .475), (GR - .03, .475)], 32, PLATE, var=.35)
    for i in range(20):                   # machined fins round the waist
        a = TAU * (i + .5) / 20; p.box(cyl(.45, a, .21), (.022, .07, .165), STEEL, m=Matrix.Rotation(-a, 3, 'Z'))
    for i in range(12): p.stud(cyl(.472, TAU * i / 12, .10), (0, 0, 1), .018, .026, dome=False)
    for i in range(16): p.stud(cyl(.488, TAU * i / 16, .36), cyl(1, TAU * i / 16, 0), .014, .014)
    p.box((0, .46, .215), (.26, .07, .15), STEEL, bevel=.012)          # the control box on its front
    for i in range(3): p.stud((-.075 + .075 * i, .495, .24), (0, 1, 0), .020, .016, tag=VALVE if i else PUSTULE, seg=8, glow=.0 if i else .8)
    p.box((0, .497, .185), (.19, .008, .03), RUBBER)
def cap(p):
    p.lathe([(GR - .03, GZ1 - .005), (GR + .025, GZ1 - .005), (GR + .025, GZ1 + .03), (.475, GZ1 + .045), (.475, GZ1 + .15), (.45, GZ1 + .17), (.40, GZ1 + .18), (.34, GZ1 + .30), (.20, GZ1 + .345), (.20, GZ1 + .42), (.15, GZ1 + .44), (.0, GZ1 + .44)], 32, PLATE, var=.65)
    for i in range(16): p.stud(cyl(.474, TAU * (i + .5) / 16, GZ1 + .1), cyl(1, TAU * (i + .5) / 16, 0), .016, .015)
    for i in range(8): p.stud(cyl(.30, TAU * (i + .5) / 8, GZ1 + .32), (0, 0, 1), .016, .03, dome=False)
def rod(p, a): p.tube([cyl(.452, a, .41), cyl(.452, a, GZ1 + .07)], .016, 6, STEEL)
def spine(p):                             # the service duct up its back
    p.box((0, -.455, 1.27), (.13, .055, 1.72), STEEL, bevel=.01)
    for i in range(7): p.box((0, -.455, .6 + i * .23), (.155, .07, .03), STEEL)
def collar(p, r, z, n=32): p.lathe([(r, z - .012), (r + .016, z - .012), (r + .016, z + .012), (r, z + .012)], n, RIM, glow=.5)

def specimen():
    p = Parts(); foot(p); cap(p); spine(p)
    for a in RODS: rod(p, a)
    collar(p, GR, GZ0 + .035); collar(p, GR, GZ1 - .025)
    # Liquid, seen from inside only (see the top of the file), its floor lamp and its surface.
    zs = [GZ0 + (GZ1 - GZ0) * i / 4 for i in range(5)][::-1]
    p.lathe([(GR, z) for z in zs], 32, LIQUID, glow=.9, var=.5)
    p.disc(GR, 32, LIQUID, (0, 0, GZ0 + .012), glow=1.0, var=.5); p.disc(GR, 32, LIQUID, (0, 0, GZ1 - .012), up=False, glow=.5, var=.5)
    # Highlights that say there is glass in front.
    for a, z0, z1, w in ((-.62, .62, 1.55, .030), (-.52, .70, 1.2, .010), (.60, 1.25, 1.98, .018), (2.5, .6, 1.7, .026), (2.62, 1.1, 1.9, .009), (-2.2, .8, 1.9, .02), (1.57, .7, 1.5, .016), (-1.57, 1.0, 1.95, .018)):
        n = 8; p.sheet([[cyl(GR + .006, a + s * w * math.sin(math.pi * (.06 + .88 * i / n)) ** .5 / GR, z0 + (z1 - z0) * i / n) for s in (.5, -.5)] for i in range(n + 1)], RIM, glow=.42)
    # Hoses over the cap and down into the duct.
    for a0, a1, r in ((.5, 2.75, .030), (-.7, -2.8, .034), (1.6, 3.0, .022)):
        am = (a0 + a1) / 2
        p.tube(spline([cyl(.17, a0, GZ1 + .38), cyl(.29, a0, GZ1 + .44), cyl(.40, am, GZ1 + .36), cyl(.45, a1, GZ1 + .24), cyl(.47, a1 * .5 + math.copysign(math.pi, a1) * .5, GZ1 - .02)], 5), r, 7, RUBBER)
    p.tube([(0, 0, GZ1 + .42), (0, 0, 2.6)], .06, 12, PIPE)
    # THE THING: folded up, its back to one side, the head too big and hanging, one arm far too long.
    g = Parts()
    back = spline([(-.03, -.05, .95), (-.09, -.15, 1.10), (-.08, -.19, 1.30), (-.03, -.15, 1.48), (.03, -.04, 1.58), (.05, .05, 1.57)], 5)
    g.tube(back, [.10, .105, .11, .115, .12, .128, .135, .14, .145, .15, .15, .145, .14, .135, .125, .115, .10, .09, .08, .075, .075, .075, .075, .07, .07, .07][:len(back)], 12, FIGURE)
    for i in range(3, 20, 2): g.ball(back[i] + V(-.03, -.13, .03), (.022, .045, .024), FIGURE, seg=8)
    g.ball((.06, .10, 1.60), (.118, .145, .125), FIGURE, seg=14); g.ball((.125, .03, 1.70), (.095, .10, .085), FIGURE); g.ball((.05, .19, 1.51), (.062, .07, .075), FIGURE)
    def limb(pts, r): q = spline(pts, 5); g.tube(q, [r[0] + (r[1] - r[0]) * i / (len(q) - 1) for i in range(len(q))], 8, FIGURE)
    limb([(.11, -.06, 1.44), (.24, .0, 1.27), (.25, .11, 1.06), (.17, .20, .88), (.13, .22, .72)], (.058, .026))      # the long arm
    for k in range(4): limb([(.13, .22, .73), (.10 + .035 * k, .25, .64), (.085 + .045 * k, .235, .55 + .02 * (k % 2))], (.017, .010))
    limb([(-.15, -.05, 1.42), (-.24, .07, 1.30), (-.15, .20, 1.33), (-.04, .22, 1.40)], (.045, .025))                   # the short one, at its face
    limb([(-.08, -.06, .98), (-.15, .14, 1.13), (-.12, .20, .95), (-.10, .08, .78), (-.09, .15, .69)], (.085, .026))    # knees drawn up
    limb([(.05, -.05, .98), (.06, .16, 1.10), (.07, .15, .93), (.05, .03, .80), (.03, .09, .73)], (.075, .022))
    limb([(-.04, -.10, .95), (-.03, -.16, .80), (.05, -.12, .66), (.0, -.05, .57)], (.045, .010))                         # a tail it should not have
    g.fused(p, .014, 2400, FIGURE, lambda v: .12, lump=.008, freq=14, relax=3)
    p.tube(wobble((-.06, -.24, 1.40), (-.12, -.16, GZ1), 9, .09, 4), .016, 7, RUBBER); p.tube(wobble((.08, -.02, 1.76), (.10, -.05, GZ1), 7, .05, 8), .013, 7, RUBBER)
    rr = random.Random(3)
    for i in range(18):
        a, r = rr.random() * TAU, GR * (.35 + .55 * rr.random()); s = .006 + .012 * rr.random() ** 2; p.ball(cyl(r, a, .6 + 1.4 * rr.random()), s, RIM, seg=6, glow=.5)
    return {'specimen': p}

def shard(p, a, w, z0, h, lean, rr, r=GR, down=False, tag=GLASS):
    """One jagged tongue of the tube wall: an irregular blade with its broken edges lit."""
    s = -1 if down else 1; n = 4; L, Rr = [], []
    tip = (rr.random() - .5) * .9
    for i in range(n + 1):
        t = i / n; k = (1 - t) ** (.7 + .5 * rr.random()); z = z0 + s * h * t; rad = r + lean * t * t
        c = a + tip * w * t / r; j = w * .10 * (rr.random() - .5) / r
        L.append((c - k * w / 2 / r + j, rad, z)); Rr.append((c + k * w / 2 / r + j, rad, z + .02 * rr.random()))
    def ring(off, inset): return [[cyl(q[1] + off, q[0] + d * inset / r, q[2]) for q, d in (((Rr[i]), -1), (L[i], 1))] for i in range(n + 1)]
    f, b = ring(.007, .006), ring(-.007, .006); ef = ring(.0, 0)
    if down: f, b, ef = f[::-1], b[::-1], ef[::-1]
    p.sheet(f, tag, glow=.10); p.sheet([x[::-1] for x in b], tag, glow=.10)
    for e, o, fl in ((1, 0, 0), (0, 0, 1)):    # the bright broken edges
        for src, flip in ((f, fl), (b, 1 - fl)):
            g = [[ef[i][e], src[i][e]] for i in range(n + 1)]; p.sheet(g if flip else [x[::-1] for x in g], RIM, glow=.75)

def specimen_broken():
    p = Parts(); foot(p); cap(p); spine(p); rr = random.Random(21)
    rod(p, RODS[1]); rod(p, RODS[2])
    # The front rods went with the glass: bent out and torn off.
    p.tube(spline([cyl(.452, RODS[0], .41), cyl(.455, RODS[0], .75), cyl(.50, RODS[0], 1.02), cyl(.66, RODS[0] + .05, 1.26), cyl(.70, RODS[0] + .1, 1.30)], 4), .016, 6, STEEL)
    p.tube(spline([cyl(.452, RODS[0], GZ1 + .07), cyl(.455, RODS[0], 1.86), cyl(.52, RODS[0] - .05, 1.62)], 4), .016, 6, STEEL)
    p.tube(spline([cyl(.452, RODS[3], .41), cyl(.47, RODS[3], .60), cyl(.60, RODS[3] - .05, .80), cyl(.78, RODS[3] - .1, .84)], 4), .016, 6, STEEL)
    collar(p, GR, GZ0 + .035); collar(p, GR, GZ1 - .025)
    # The stump is one wall with a ragged lip: low where it came out, tall behind. Long edges, few points.
    lip, q = [], 0.0
    while q < TAU - .12:
        fr = (1 + math.cos(q)) / 2; lo = .05 + .42 * (1 - fr) ** 1.5; k = len(lip) % 2
        lip.append((q, lo + (.10 + .30 * rr.random() ** 1.5 * (1.25 - .8 * fr) if k else .05 * rr.random()))); q += rr.choice((.10, .17, .26, .34)) * (1.2 if k else .8)
    lip = lip[:len(lip) // 2 * 2]; lip.append((TAU, lip[0][1])); cols = []
    for (a0, h0), (a1, h1) in zip(lip, lip[1:]):
        m = max(1, round((a1 - a0) / .13)); cols += [(a0 + (a1 - a0) * i / m, h0 + (h1 - h0) * i / m) for i in range(m)]
    cols.append((TAU, cols[0][1])); z0 = GZ0 + .03; lean = lambda a, h: GR + .06 * (1 + math.cos(a)) / 2 * h / .2 * (h > .05)
    def wall(off, drop): return [[cyl(GR + off + (lean(a, h) - GR) * t, a, z0 + max(.01, h - drop) * t) for a, h in cols] for t in (0, .5, 1)]
    o, n_, top = wall(.007, .016), wall(-.007, .016), wall(0, 0)[2]
    p.sheet([q[::-1] for q in o], GLASS, glow=.10, var=.4); p.sheet(n_, GLASS, glow=.10, var=.4)
    p.sheet([o[2][::-1], top[::-1]], RIM, glow=.75); p.sheet([n_[2], top], RIM, glow=.75)
    a = .3
    while a < TAU:
        w = .12 + .20 * rr.random(); front = (1 + math.cos(a)) / 2
        shard(p, a, w, GZ1 - .03, .07 + .26 * rr.random() * (1.1 - .6 * front), .02, rr, down=True); a += w / GR * (1.1 + .9 * rr.random())
    # The empty cradle: a bent back frame, a neck yoke, straps torn open.
    p.tube(spline([(0, -.33, GZ0), (0, -.31, .8), (0, -.34, 1.2), (0, -.30, 1.55)], 4), .024, 8, STEEL)
    for z, w, o in ((.86, .20, .02), (1.14, .24, 0), (1.45, .15, .05)):
        for s in (-1, 1):
            b = .10 * (1 if s > 0 else .2)
            p.tube(spline([(0, -.32, z), (s * w * .7, -.28, z + .01), (s * (w + b * .3), -.10, z + .02 - b * .2), (s * (w * .8 + b), .03 + b * .6, z - b * .5)], 4), [.018] * 12 + [.012], 7, STEEL)
    p.box((0, -.285, 1.0), (.14, .03, .42), RUBBER, bevel=.01); p.box((.02, -.26, 1.56), (.17, .05, .09), RUBBER, bevel=.015, m=turn('Z', 12))
    p.disc(GR - .01, 32, INSIDE, (0, 0, GZ0 + .012))
    # Hoses: torn out of it, hanging from the cap.
    for i, (x, y, L, r) in enumerate(((-.16, .10, .78, .027), (.10, .17, .56, .022), (.20, -.02, .95, .030), (-.05, -.08, .48, .018), (-.24, -.08, .70, .02))):
        q = spline([(x, y, GZ1 + .02), (x * 1.05, y * 1.1, GZ1 - L * .4), (x * 1.3 + .03 * n1(i, 2), y * 1.3, GZ1 - L * .8), (x * 1.3 + (.07 if i % 2 else -.07), y * 1.3 + .05, GZ1 - L)], 5)
        p.tube(q, r, 7, RUBBER); d = (q[-1] - q[-2]).normalized()
        p.tube([q[-1] - d * .06, q[-1] + d * .01], r * 1.3, 9, STEEL); p.ball(q[-1] + d * .02, (r * .9, r * .9, r * 1.5), GOO, seg=8, glow=.7)
    p.tube(spline([cyl(.17, .5, GZ1 + .38), cyl(.30, .5, GZ1 + .45), cyl(.49, .55, GZ1 + .25), cyl(.53, .6, GZ1 - .15), cyl(.50, .55, GZ1 - .42)], 5), .03, 7, RUBBER)
    p.tube(spline([cyl(.17, -.7, GZ1 + .38), cyl(.29, -.9, GZ1 + .44), cyl(.45, -2, GZ1 + .30), cyl(.47, -2.9, GZ1 - .02)], 5), .034, 7, RUBBER)
    p.tube([(0, 0, GZ1 + .42), (0, 0, 2.6)], .06, 12, PIPE)
    # What was in it with it: dried down the foot, across the floor, and away in front, dragged.
    g = Parts()
    for i in range(15):
        q = rr.gauss(0, .55); w = .022 + .025 * rr.random(); end = .0 if rr.random() < .7 else .2
        pts = [cyl(.36, q, .475), cyl(.425, q, .485), cyl(.475, q, .43), cyl(.497, q, .36), cyl(.478, q, .28), cyl(.478, q * 1.02, .14), cyl(.515, q * 1.04, .09), cyl(.53, q * 1.06, .0)]
        if end: pts = pts[:5]
        pts = spline(pts, 4); g.tube(pts, [w * (.9 + .5 * abs(n1(k * .3, i))) for k in range(len(pts))], 7, CRUST)
    for i in range(34):
        q = rr.gauss(0, .55); r = .46 + .26 * rr.random() * math.exp(-q * q); s = .06 + .07 * rr.random(); g.ball(cyl(r, q, 0), (s, s, .022 + .015 * rr.random()), CRUST, seg=10)
    for x, y, s in ((.02, .78, .10), (.08, .90, .085), (-.05, .88, .06), (.11, 1.01, .07)): g.ball((x, y, 0), (s * .8, s * 1.3, .022), CRUST)
    for k in range(4): g.tube([(.02 + .05 * k, 1.02, .0), (.05 + .055 * k, 1.12, .004), (.07 + .065 * k, 1.20 + .02 * (k % 2), .0)], [.018, .016, .008], 6, CRUST)   # fingers
    g.fused(p, .0125, 1900, CRUST, lambda v: .30 * smooth(.9, .45, math.hypot(v.x, v.y)), floor=0, relax=2, lump=.004, freq=22)
    for i in range(17):                   # glass thrown outward
        q = rr.gauss(0, .75); r = .62 + .42 * rr.random(); s = .035 + .06 * rr.random(); c = cyl(r, q, .012); m = Matrix.Rotation(rr.random() * TAU, 3, 'Z') @ turn('X', rr.uniform(-9, 9))
        t = [m @ V(-s, -s * .5, 0), m @ V(s * .9, -s * .3, 0), m @ V(s * .1, s * 1.1, 0)]; up = V(0, 0, .012)
        top = [c + x * .8 + up for x in t]; lo = [c + x for x in t]
        p.add(top, [(0, 1, 2)], GLASS, glow=.14)
        p.add(lo + top, [(k, (k + 1) % 3, 3 + (k + 1) % 3, 3 + k) for k in range(3)], RIM, glow=.7)
    return {'specimen-broken': p}

# ---------------------------------------------------------------- 4. the burst wall
def burst():
    p = Parts(); rr = random.Random(8); C = V(.05, 0, 1.22)
    def hole(x, z):                       # < 1 inside the breach
        d = V(x - C.x, 0, z - C.z); a = math.atan2(d.z, d.x); return math.hypot(d.x / .66, d.z / .80) / (1 + .22 * n1(a * 1.6, 5) + .1 * math.sin(a * 5))
    # Brickwork: sound at the rim, tipped and shoved out round the breach, gone in the middle.
    bw, bh = .25, .10; nz = 24
    for j in range(nz):
        for i in range(-7, 8):
            x = i * bw + (bw / 2 if j % 2 else 0); z = bh * (j + .5); h = hole(x, z); w = bw
            lo, hi = max(-1.5, x - bw / 2), min(1.5, x + bw / 2)
            if hi - lo < .06 or h < .92: continue
            x, w = (lo + hi) / 2, hi - lo; k = max(0, 1 - (h - .92) / .75)
            if k < .1 and rr.random() < .04 or abs(x) > 1.02 and abs(x) < 1.36 and abs(z - 1.25) > .14 and .2 < z < 2.25: continue    # behind the plates
            d = V(x - C.x, 0, z - C.z).normalized(); push = .17 * k ** 1.6 + .012 * rr.random()
            m = Matrix.Rotation(k ** 1.5 * (.5 + .5 * rr.random()), 3, V(0, 1, 0).cross(d) * -1) @ Matrix.Rotation(k * (rr.random() - .5) * .5, 3, 'Y')
            p.box(V(x, .045 + push, z) + d * .05 * k, (w - .016, .09 + .03 * k, bh - .016), BRICK, m=m, jit=.014 + .02 * k, glow=0)
    p.add([(-1.5, .004, 0), (1.5, .004, 0), (1.5, .004, 2.4), (-1.5, .004, 2.4)], [(3, 2, 1, 0)], MORTAR)
    p.sheet([[V(x, .055, z) for x in (1.5, -1.5)] for z in (0, .22)], MORTAR)
    # Steel cladding, torn open like a tin: each plate hinged on its outer edge.
    def plate(cx, cz, w, h, lift, hinge, seed, tear=.0):
        n = 8; F, B = [], []
        for j in range(n + 1):
            f, b = [], []
            for i in range(n + 1):
                u, v = i / n, j / n; x, z = cx + (u - .5) * w, cz + (v - .5) * h
                t = ((x - (cx - hinge[0] * w / 2)) * hinge[0] / w if hinge[0] else 0) * abs(hinge[0]) + ((z - (cz - hinge[1] * h / 2)) * hinge[1] / h if hinge[1] else 0) * abs(hinge[1])
                t /= abs(hinge[0]) + abs(hinge[1]); edge = t > .9 and tear
                y = .105 + lift * t ** 2 + .012 * n1(u * 3 + v * 2, seed) * (1 + 3 * t); pull = lift * t * t * .5 + (tear * abs(n1((u if hinge[1] else v) * 9, seed + 3)) * 2 if edge else 0)
                q = V(x - hinge[0] * pull, y, z - hinge[1] * pull); f.append(q); b.append(q - V(0, .02, 0))
            F.append(f[::-1]); B.append(b[::-1])
        p.sheet(F, PLATE, thick=B, var=(seed * .37) % 1)
        for i in range(7):
            for e in (.06, .94):
                for u, v in ((i / 6 * .88 + .06, e), (e, i / 6 * .88 + .06)):
                    gi, gj = (1 - u) * n, v * n; a = F[min(n, round(gj))][min(n, round(gi))]
                    if (V(a.x, 0, a.z) - C).length > .78: p.stud(V(a.x + (.03 if a.x < cx else -.03), a.y - .002, a.z + (.03 if a.z < cz else -.03)), (0, 1, 0), .016, .014)
    plate(-1.12, .62, .76, 1.10, .20, (1, .4), 1, .05); plate(-1.10, 1.80, .80, 1.16, .26, (1, -.5), 2, .06)
    plate(1.14, 1.86, .72, 1.04, .22, (-1, -.4), 3, .05); plate(1.11, .72, .78, 1.20, .27, (-1, .35), 4, .06)
    plate(.02, 2.20, 1.36, .38, .17, (0, -1), 5, .05)
    # THE GROWTH: a knot of ropes forcing out of the breach, over the plates, and down to the floor.
    g = Parts()
    g.ball((C.x, .05, C.z), (.60, .17, .70), GROWTH, seg=16)
    for i in range(26):
        a = TAU * i / 26 + rr.random() * .3; r1 = .45 + .3 * rr.random(); s = .045 + .035 * rr.random()
        o = C + V(.35 * rr.uniform(-1, 1), .10, .45 * rr.uniform(-1, 1)); q = C + V(math.cos(a) * r1 * .95, .05, math.sin(a) * r1 * 1.15); m = (o + q) / 2 + V(.1 * rr.uniform(-1, 1), .17 + .05 * rr.random(), .1 * rr.uniform(-1, 1))
        t = spline([o, o.lerp(m, .6) + V(0, .05, 0), m, q.lerp(m, .4), q], 5); g.tube(t, [s * (1 + .25 * n1(k * .6, i)) for k in range(len(t))], 9, GROWTH)
    for i, (x, z, s) in enumerate(((-1.18, 2.02, .05), (-1.32, 1.15, .042), (-1.05, .25, .055), (-.45, .03, .07), (.05, .03, .085), (.40, .03, .065), (1.02, .30, .05), (1.33, 1.28, .045), (1.15, 2.18, .05), (.45, 2.33, .05), (-.35, 2.33, .045), (.75, .03, .045))):
        o = C + V(.3 * rr.uniform(-1, 1), .18, .35 * rr.uniform(-1, 1)); e = V(x, .17 if z > .1 else .21, z); m = o.lerp(e, .5)
        reach = max(abs(m.x - C.x) / .7, abs(m.z - C.z) / .85); m.y = .33 if z > .1 else .36
        t = spline([o, o.lerp(m, .55) + V(.05 * rr.uniform(-1, 1), .06, 0), m + V(.07 * rr.uniform(-1, 1), 0, .07 * rr.uniform(-1, 1)), m.lerp(e, .5) + V(.1 * rr.uniform(-1, 1), .03 if z > .1 else .03, .04), e], 6)
        g.tube(t, [max(.014, s * (1.15 - .85 * (k / (len(t) - 1)) ** 1.3) * (1 + .22 * n1(k * .7, i + 40))) for k in range(len(t))], 9, GROWTH)
        for b in range(2):                # thinner roots off it
            k = len(t) * (5 + 3 * b) // 12; c = t[k]; d = V(rr.uniform(-1, 1), -.1, rr.uniform(-1, 1)).normalized() * .32
            c2 = c + d; c2.y = .19; c2.z = max(.03, min(2.36, c2.z)); c2.x = max(-1.44, min(1.44, c2.x)); q = wobble(c, c2, 7, .07, i * 3 + b); g.tube(q, [.026 - .0024 * v for v in range(8)], 6, GROWTH)
    for i in range(15):                   # cords wound over the face of the knot
        a = rr.random() * TAU; u, v_ = V(math.cos(a), 0, math.sin(a)), V(-math.sin(a), 0, math.cos(a)); off = rr.uniform(-.26, .26); s = .024 + .024 * rr.random()
        t = spline([C + u * k * .52 + v_ * (off + .10 * n1(k * 2, i + 70)) + V(0, .30 - .22 * k * k - .25 * off * off, 0) for k in (-1, -.6, -.2, .2, .6, 1)], 4); g.tube(t, s, 7, GROWTH)
    for i in range(9): g.ball((C.x + rr.uniform(-.55, .6), .06, .0), (.16, .10, .05), GROWTH)
    pus = [(-.20, 1.50, .085), (-.10, 1.60, .042), (-.27, 1.63, .035), (.30, 1.30, .105), (.42, 1.20, .045), (.20, 1.19, .038), (-.02, .96, .075), (.07, .88, .036), (.24, .78, .055), (-.30, 1.08, .05), (.12, 1.70, .05)]
    for x, z, s in pus: g.ball((x, .26, z), (s * 1.35, s * 1.15, s * 1.35), GROWTH, seg=12)
    n0 = len(p.v)
    g.fused(p, .0165, 9000, GROWTH, lambda v: 0.0, floor=0, back=.004, lump=.010, freq=12, relax=2)
    for v in p.v[n0:]: v.y = v.y if v.y < .33 else .33 + (v.y - .33) * .5
    skin = p.v[n0:]
    for x, z, s in pus:                   # pustules sit in the skin where it stands furthest out
        y = max((v.y for v in skin if (v.x - x) ** 2 + (v.z - z) ** 2 < (s * .7) ** 2), default=None)
        if y: p.ball((x, y - s * .45, z), (s * .9, s * .72, s * .84), PUSTULE, seg=12 if s > .06 else 8, glow=.6)
    for v in p.v: v.x = max(-1.5, min(1.5, v.x)); v.y = max(0.0, min(.448, v.y)); v.z = max(0.0, min(2.4, v.z))
    return {'burst': p}

# ---------------------------------------------------------------- 5. the pipe run
def pipes():
    p = Parts(); L = 1.2
    def run(y, z, r, tag, seg, sag=0.0, var=.5): p.tube([(-L + 2 * L * i / 12, y, z - sag * math.sin(math.pi * i / 12)) for i in range(13)], r, seg, tag, var=var)
    def ring(x, y, z, r0, r1, w, tag=STEEL, seg=14, **k):
        m = Matrix.Translation(V(x, y, z)) @ Matrix.Rotation(math.pi / 2, 4, 'Y'); p.lathe([(r0, -w), (r1 * .96, -w), (r1, -w * .7), (r1, w * .7), (r1 * .96, w), (r0, w)], seg, tag, m=m, **k)
    A, B, Cc = (.125, 2.195, .085), (.095, 2.035, .050), (.05, 1.945, .024)
    run(*A, PIPE, 20, var=.2); run(*B, PIPE, 16, sag=.008, var=.6); run(*Cc, VALVE, 10, sag=.012, var=.9)
    # Flange on the big one, bolts round it.
    for s in (-1, 1): ring(-.50 + s * .021, A[0], A[1], A[2] - .01, .105 + .018, .017)
    for i in range(8):
        a = TAU * (i + .5) / 8; o = V(0, math.sin(a), math.cos(a)) * .103
        if A[0] + o.y < .03: continue
        for s in (-1, 1): p.stud(V(-.50 + s * .038, A[0], A[1]) + o, (s, 0, 0), .013, .016, dome=False)
    for x in (-1.17, .18, 1.17): ring(x, A[0], A[1], A[2] - .01, A[2] + .014, .022)
    for x in (-1.0, -.12, .62): ring(x, B[0], B[1] - .004, B[2] - .01, B[2] + .012, .02, seg=16)
    # Valve: a bonnet off the big pipe and a wheel turned to the room.
    vx = .62; ring(vx, A[0], A[1], A[2] - .01, A[2] + .012, .075, tag=PLATE)
    p.tube([(vx, A[0], A[1]), (vx, .222, A[1]), (vx, .224, A[1]), (vx, .245, A[1])], [.045, .042, .026, .024], 12, PLATE); p.tube([(vx, .24, A[1]), (vx, .298, A[1])], .012, 8, STEEL)
    wh = [V(vx + .098 * math.sin(TAU * i / 20), .277, A[1] + .098 * math.cos(TAU * i / 20)) for i in range(21)]; p.tube(wh, .0125, 8, VALVE, caps=False, var=.1)
    for i in range(5): a = TAU * i / 5 + .2; p.tube([(vx, .277, A[1]), (vx + .095 * math.sin(a), .277, A[1] + .095 * math.cos(a))], .008, 6, VALVE, caps=False, var=.1)
    p.ball((vx, .28, A[1]), (.024, .016, .024), VALVE, var=.1)
    # Brackets on flat wall pads.
    for x in (-.84, .30, .98):
        p.box((x, .008, 2.10), (.075, .016, .38), STEEL, bevel=.004)
        for y, z, r in (A, B): p.lathe([(r + .001, -.016), (r + .010, -.016), (r + .010, .016), (r + .001, .016)], 16, STEEL, m=Matrix.Translation(V(x, y, z)) @ Matrix.Rotation(math.pi / 2, 4, 'Y')); p.box((x, y / 2, z), (.03, y, .03), STEEL)
        for z in (1.925, 2.275): p.stud((x, .016, z), (0, 1, 0), .012, .012, dome=False)
    # The rust it has run down the wall under the leak: a stain with a ragged edge, a few mm proud.
    for cx, w, zt, zb in ((-.15, .15, 2.15, 1.90), (-.36, .05, 2.10, 1.925), (.62, .07, 2.12, 1.91)):
        p.sheet([[V(cx + sg * w * (1 - .55 * t ** 2) * (1 + .5 * n1(t * 9, sg + cx * 5)), .004, zt + (zb - zt) * t) for sg in (-1, 1)] for t in [i / 7 for i in range(8)]], INSIDE)
    # The leak: a split clamp on the middle pipe, weeping.
    lx = -.20; ring(lx, B[0], B[1] - .008, B[2] - .01, B[2] + .024, .035, seg=16); p.box((lx, B[0] + .085, B[1] + .01), (.04, .035, .03), STEEL, bevel=.005); p.stud((lx, B[0] + .10, B[1] + .01), (0, 1, 0), .012, .014, dome=False)
    g = Parts(); rr = random.Random(2); z0 = B[1] - .008
    for i in range(12):
        a = .2 + 2.6 * i / 11; x = lx + .05 + .03 * rr.uniform(-1, 1); g.ball((x, B[0] + .056 * math.sin(a), z0 + .056 * math.cos(a)), (.032, .020, .024), GOO)
    for x, y, e, r in ((lx + .05, .115, 1.905, .016), (lx + .085, .095, 1.935, .012), (lx + .02, .135, 1.95, .010)):
        g.tube([(x, y, z0 - .03), (x, y, (z0 + e) / 2), (x, y, e + .02)], [r * 1.2, r * .6, r * .8], 8, GOO); g.ball((x, y, e + .016), (r * 1.1, r * 1.1, r * 1.5), GOO)
    g.tube([(lx + .05, .05, z0), (lx + .05, .012, z0 - .03), (lx + .055, .004, 1.96), (lx + .05, .004, 1.91)], [.03, .03, .022, .012], 8, GOO)    # and down the wall
    g.fused(p, .0065, 900, GOO, lambda v: .95, back=0.0, relax=2)
    for v in p.v: v.y = max(0.0, v.y)
    return {'pipes': p}

# ---------------------------------------------------------------- atlases: bake, then paint
ATLAS = {'tank': ['tank'], 'sludge': ['tank-sludge'], 'specimen': ['specimen', 'specimen-broken'], 'burst': ['burst'], 'pipes': ['pipes']}
SIZE = {'sludge': 1024, 'pipes': 1024}

def to_object(name, parts, x):
    for v in parts.v: v.z = max(0.0, v.z)
    me = parts.mesh(name); glow = np.array(parts.glow, 'f4')
    bm = bmesh.new(); bm.from_mesh(me); lt, lg = bm.faces.layers.float.new('t'), bm.faces.layers.float.new('v')
    gl = bm.verts.layers.float.new('g')
    for v, g in zip(bm.verts, glow): v[gl] = g
    for f, t, v in zip(bm.faces, parts.tag, parts.var): f[lt] = t; f[lg] = v; f.smooth = True
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    bmesh.ops.dissolve_degenerate(bm, edges=bm.edges, dist=1e-5)
    bmesh.ops.triangulate(bm, faces=bm.faces); col = bm.loops.layers.float_color.new('tag')
    for f in bm.faces:
        for l in f.loops: l[col] = (f[lt] / 32, l.vert[gl], f[lg], 1)
    bm.to_mesh(me); bm.free()
    for a in ('t', 'v', 'g'): me.attributes.remove(me.attributes[a])
    me.set_sharp_from_angle(angle=math.radians(38))
    o = bpy.data.objects.new(name, me); bpy.context.scene.collection.objects.link(o); o.location.x = x; return o

def select(objs):
    bpy.context.view_layer.update()       # objects removed since leave holes in the list otherwise
    for o in bpy.context.view_layer.objects:
        if o: o.select_set(False)
    for o in objs: o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]

def bake_material():
    m = bpy.data.materials.new('bake'); m.use_nodes = True; nt = m.node_tree; nt.nodes.clear(); N = nt.nodes.new; k = {}
    k['img'] = N('ShaderNodeTexImage'); out = N('ShaderNodeOutputMaterial'); em = N('ShaderNodeEmission'); tc = N('ShaderNodeTexCoord'); ge = N('ShaderNodeNewGeometry')
    at = N('ShaderNodeVertexColor'); at.layer_name = 'tag'
    # The lit version: everything mid grey, glowing parts green by their glow.
    lit, dif, gem, sep, mul = N('ShaderNodeAddShader'), N('ShaderNodeBsdfDiffuse'), N('ShaderNodeEmission'), N('ShaderNodeSeparateColor'), N('ShaderNodeMath')
    dif.inputs[0].default_value = (.35, .35, .35, 1); gem.inputs[0].default_value = (1, 1, 1, 1); mul.operation = 'POWER'; mul.inputs[1].default_value = 1.5
    L = nt.links.new; L(at.outputs[0], sep.inputs[0]); L(sep.outputs[1], mul.inputs[0]); L(mul.outputs[0], gem.inputs[1]); L(dif.outputs[0], lit.inputs[0]); L(gem.outputs[0], lit.inputs[1])
    def use(what):
        if what == 'lit': L(lit.outputs[0], out.inputs[0]); return
        L({'pos': tc.outputs['Object'], 'nrm': ge.outputs['Normal'], 'tag': at.outputs[0], 'edge': ge.outputs['Pointiness']}[what], em.inputs[0]); L(em.outputs[0], out.inputs[0])
    nt.nodes.active = k['img']; return m, k['img'], use

def bake(objs, mat, img, use, full):
    sc = bpy.context.scene; out = {}; select(objs)
    for what, typ, spp in (('pos', 'EMIT', 1), ('nrm', 'EMIT', 1), ('tag', 'EMIT', 1), ('edge', 'EMIT', 1), ('ao', 'AO', 24), ('spill', 'DIFFUSE', 40)):
        t0 = time.time(); size = full if spp == 1 else full // 2       # soft things at half size, blurred up by paint()
        im = bpy.data.images.new(what, size, size, alpha=True, float_buffer=True); im.colorspace_settings.name = 'Non-Color'
        im.pixels.foreach_set(np.zeros(size * size * 4, 'f4')); img.image = im; use('lit' if spp > 1 else what); sc.cycles.samples = spp
        kw = {'pass_filter': {'DIRECT', 'INDIRECT'}} if typ == 'DIFFUSE' else {}
        bpy.ops.object.bake(type=typ, margin=5, margin_type='EXTEND', use_clear=False, **kw)
        a = np.empty(size * size * 4, 'f4'); im.pixels.foreach_get(a); a = a.reshape(size, size, 4); out[what] = a if spp == 1 else a.repeat(2, 0).repeat(2, 1); bpy.data.images.remove(im); print(f'  {what} {time.time() - t0:.1f}s', flush=True)
    return out

def bake_once(objs, os_, mat, img, use, size):
    """--bakes DIR keeps the bakes of unchanged geometry, for working on the paint."""
    if not opt('--bakes'): return bake(os_, mat, img, use, size)
    h = hashlib.sha256(str(size).encode())
    for o in objs.values():
        if o.hide_render: continue
        h.update(verts(o.data).tobytes()); c = np.empty(len(o.data.loops) * 4, 'f4'); o.data.attributes['tag'].data.foreach_get('color', c); h.update(c.tobytes())
    f = os.path.join(opt('--bakes'), f'{os_[0].name}-{h.hexdigest()[:16]}.npz')
    if os.path.exists(f): return dict(np.load(f))
    B = bake(os_, mat, img, use, size); np.savez(f, **B); return B

def verts(me): a = np.empty(len(me.vertices) * 3, 'f4'); me.vertices.foreach_get('co', a); return a.reshape(-1, 3)

rng = np.random.default_rng(4); PERM = np.tile(rng.permutation(256), 3).astype('i4'); GR3 = rng.normal(size=(256, 3)).astype('f4'); GR3 /= np.linalg.norm(GR3, axis=1)[:, None]; RND = rng.random((256, 3)).astype('f4')
def H(i): return PERM[PERM[PERM[i[:, 0] & 255] + (i[:, 1] & 255)] + (i[:, 2] & 255)]
def chunked(f):                            # small blocks stay in cache: several times faster than a million points at once
    def g(p):
        out = [f(p[i:i + 16384]) for i in range(0, len(p), 16384)]
        return tuple(np.concatenate(k) for k in zip(*out)) if isinstance(out[0], tuple) else np.concatenate(out)
    return g
@chunked
def pn(p):
    """Gradient noise, about -1..1."""
    p = p.astype('f4'); i = np.floor(p).astype('i4'); f = p - i; u = f * f * f * (f * (f * 6 - 15) + 10); r = np.zeros(len(p), 'f4'); i &= 255
    hx = [PERM[i[:, 0] + o] for o in (0, 1)]; wx, wy, wz = ((1 - u[:, k], u[:, k]) for k in range(3))
    for a in (0, 1):
        for b in (0, 1):
            hy = PERM[hx[a] + i[:, 1] + b]
            for c in (0, 1):
                g = GR3[PERM[hy + i[:, 2] + c]]; r += wx[a] * wy[b] * wz[c] * (g[:, 0] * (f[:, 0] - a) + g[:, 1] * (f[:, 1] - b) + g[:, 2] * (f[:, 2] - c))
    return r * 1.6
def fbm(p, n=4): return sum(pn(p * 2.03 ** k + 17.3 * k) * .5 ** k for k in range(n)) / 1.5
@chunked
def worley(p):
    i = np.floor(p).astype('i4'); f = p - i; a = np.full(len(p), 9., 'f4'); b = a.copy()
    for c in range(27):
        o = np.array([c % 3 - 1, c // 3 % 3 - 1, c // 9 - 1], 'i4'); d = np.linalg.norm(o + RND[H(i + o)] - f, axis=1); b = np.minimum(b, np.maximum(a, d)); a = np.minimum(a, d)
    return a, b
def ss(a, b, v): t = np.clip((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)
def mix(a, b, t): return a + (np.asarray(b, 'f4') - a) * np.asarray(t)[:, None]
def C3(n, *c): return np.tile(np.array(c, 'f4'), (n, 1))

GREEN, LIME, MOSS = (.34, .95, .05), (.72, 1.0, .20), (.10, .34, .03)      # linear emissive: sludge, its hot core, its murk

def paint(atlas, B, size):
    """Albedo (sRGB), roughness, metal, height (metres) and emissive (linear) for every covered texel."""
    mask = B['pos'][..., 3] > .5; P = B['pos'][mask][:, :3].copy(); N = B['nrm'][mask][:, :3]; T = B['tag'][mask]; tag = np.rint(T[:, 0] * 32).astype(int); glow = T[:, 1]; var = T[:, 2]
    n = len(P); edge = ss(.515, .60, B['edge'][mask][:, 0])
    def soft(k, n):                       # blur inside the islands
        w = (mask & (B[k][..., 3] > .5)).astype('f4'); a = B[k][..., 0] * w
        for _ in range(n):
            for ax in (0, 1): a = (np.roll(a, 1, ax) + 2 * a + np.roll(a, -1, ax)) / 4; w = (np.roll(w, 1, ax) + 2 * w + np.roll(w, -1, ax)) / 4
        return (a / np.maximum(w, 1e-3))[mask]
    spill = soft('spill', 5); ao = np.clip(soft('ao', 2), 0, 1)
    alb, rgh, met, hgt, emi = C3(n, .4, .4, .4), np.full(n, .7, 'f4'), np.zeros(n, 'f4'), np.zeros(n, 'f4'), np.zeros((n, 3), 'f4')
    big, mid, fine = fbm(P * 2.3, 4), fbm(P * 9 + 5, 4), fbm(P * 46 + 9, 3)
    down = P * np.array([1, 1, .05], 'f4'); streak = fbm(down * 13 + 3, 3); thin = pn(down * 48 + 1)
    # Rust starts under these heights and runs down.
    under = {'tank': [z - .05 for z in BANDS] + [Z1 - .03, 2.9], 'sludge': [], 'specimen': [.31, GZ1 + .04, GZ1 + .18, .44], 'burst': [2.36, 1.24, 1.20], 'pipes': [2.25, 2.08]}[atlas]
    reach = {'tank': .46, 'burst': .5}.get(atlas, .16); runs = np.zeros(n, 'f4')
    for k, z in enumerate(under):
        d = z - P[:, 2]; ln = reach * (.25 + 1.1 * np.clip(streak * 1.3 + .45 + .35 * pn(down * 5 + k * 9), 0, 1.3))
        runs = np.maximum(runs, (d > -.004) * np.clip(1 - d / ln, 0, 1) ** .8 * ss(-.35, .35, thin + streak + .4 * (d < .05)))
    if atlas == 'pipes': runs *= np.max([np.exp(-np.abs(P[:, 0] - x + .01 * mid) / .045) for x in (-.5, -.15, -.84, .3, .62, .98)], 0)      # from the joints only
    upright = ss(.8, .3, np.abs(N[:, 2])); runs *= upright
    OLD, RUST, FRESH = (.27, .15, .09), (.47, .25, .12), (.66, .38, .17)
    rust_tone = mix(mix(C3(n, *RUST), OLD, ss(-.1, .5, mid)), FRESH, ss(.15, .6, fine + .5 * big))
    def corrode(s, base, amount, r=.55, m=.35):
        """Painted or bare metal: patches of rust, runs, worn edges, grime in the corners."""
        q = ss(.02, .16, big * .75 + mid * .55 + amount - .32 + .30 * (1 - ao)); c = mix(base, rust_tone, q)
        c = mix(c, rust_tone * .82, .88 * runs); wear = edge * ss(-.2, .3, mid + .2) * (1 - q)
        c = mix(c, (.62, .61, .56), .7 * wear); c = mix(c, (.20, .16, .10), .45 * ss(.1, .6, streak + .3 * mid) * upright)
        alb[s] = c[s]; rr = r + .30 * np.maximum(q, runs) + .1 * fine; rgh[s] = rr[s]; met[s] = (m * (1 - np.maximum(q, runs)))[s]
        hgt[s] = (.0016 * q * (.4 + mid + fine) + .0005 * fine - .0006 * runs * thin)[s]
    tone = (var - .5)[:, None]
    for t, base, amt in ((PLATE, (.40, .46, .37), .10), (STEEL, (.47, .45, .41), .22), (PIPE, (.44, .43, .38), .16), (VALVE, (.62, .17, .10), .04), (HAZARD, (.42, .42, .37), .14), (INSIDE, (.36, .27, .17), .45)):
        s = tag == t
        if not s.any(): continue
        b = C3(n, *base) * (1 + .16 * tone + .12 * mid[:, None])
        if t == HAZARD:                   # worn hazard chevrons round the base
            a = np.arctan2(P[:, 0], P[:, 1]); st = (np.floor(a * 48 / TAU + P[:, 2] * 7) % 2 == 0) & (P[:, 2] < .152) & (ss(-.25, .0, mid + .5 * fine) > .5)
            b = np.where(st[:, None], np.array((.74, .55, .12), 'f4'), b * np.where((P[:, 2] < .152)[:, None], .62, 1))
        if t == PIPE: b = mix(b, (.50, .36, .22), (var > .5) * .7)
        corrode(s, b, amt, m=.15 if t in (VALVE, INSIDE) else .35)
    if atlas == 'tank':                   # a faded number on the shell, left of the split, and round the back
        a = np.arctan2(P[:, 0], P[:, 1]); worn = ss(-.22, .05, mid + .4 * fine + .1)
        for c0 in (-.84, math.pi - .55):
            x = -((a - c0 + math.pi) % TAU - math.pi) * TR; z = P[:, 2] - 1.12
            d7 = ((np.abs(x + .17 - 0) < .10) & (np.abs(z - .13) < .027)) | ((np.abs(x + .17 - z * .35 + .03) < .032) & (np.abs(z) < .155))
            o0 = (np.maximum(np.abs(x - .10) / .10, np.abs(z) / .157) < 1) & (np.maximum(np.abs(x - .10) / .045, np.abs(z) / .10) > 1)
            s = (d7 | o0) & (tag == PLATE) & (np.hypot(P[:, 0], P[:, 1]) < TR + .01); alb[s] = mix(alb, (.78, .74, .60), .8 * worn * (1 - .6 * runs))[s]
    s = tag == BRICK
    if s.any():
        b = mix(mix(C3(n, .46, .27, .20), (.56, .36, .26), var), (.36, .30, .25), ss(.7, 1, var)) * (1 + .22 * mid[:, None] + .2 * fine[:, None])
        b = mix(b, (.50, .48, .42), .5 * ss(.15, .5, big + .4 * fine)); b = mix(b, (.23, .20, .13), .6 * ss(.0, .6, streak)); b = mix(b, (.30, .17, .10), .5 * runs)
        alb[s] = b[s]; rgh[s] = .9; hgt[s] = (.003 * mid + .002 * fine)[s]
    s = tag == MORTAR; alb[s] = (C3(n, .33, .30, .25) * (1 + .3 * mid[:, None]))[s]; rgh[s] = .95; hgt[s] = (.003 * mid)[s]
    s = tag == RUBBER
    if s.any(): rib = np.sin(P[:, 2] * 420); alb[s] = mix(C3(n, .25, .25, .23) * (1 + .2 * mid[:, None]), (.40, .33, .20), .6 * ss(.1, .5, mid + big))[s]; rgh[s] = .6; hgt[s] = (.0012 * rib)[s]
    # Sludge: a skin that has crusted into plates, glowing through the cracks, hottest where it is fresh.
    s = (tag == GOO) | (tag == CRUST)
    if s.any():
        q = P[s] + .05 * np.stack([mid[s], big[s], fine[s] * .4], 1); f1, f2 = worley(q * (9 if atlas == 'sludge' else 20)); crack = 1 - ss(.02, .20, f2 - f1); g = glow[s]; dry = tag[s] == CRUST
        fresh = ss(.35, .95, g + .35 * mid[s] + .25 * big[s]); flow = ss(-.35, .55, mid[s] + .8 * streak[s]); open_ = np.clip(crack * (.22 + .5 * g) + .80 * fresh * flow, 0, 1)
        a = mix(C3(s.sum(), .30, .31, .13) * (1 + .3 * mid[s][:, None]), (.30, .42, .10), open_); a = mix(a, mix(C3(s.sum(), .40, .30, .17), (.27, .24, .13), flow), dry * (.9 - .35 * crack)); alb[s] = a
        e = mix(np.array(GREEN, 'f4') * open_[:, None], LIME, .45 * ss(.8, 1, open_) * fresh) * .72; e = e * (.25 + .75 * g[:, None]) * (.40 + .60 * ao[s][:, None]) + np.array(MOSS, 'f4') * (.35 * g)[:, None]
        emi[s] = e * np.where(dry, .35, 1)[:, None]; rgh[s] = np.where(dry, .62, .42) + .25 * (1 - open_); hgt[s] = (-.006 if atlas == 'sludge' else -.002) * crack * (1 - .6 * fresh) + .002 * mid[s]
    s = tag == WINDOW
    if s.any():                           # slow green murk behind the tank's sight glass, a level line near the top
        z = P[s][:, 2]; swirl = fbm(P[s] * np.array([5, 5, 2.2], 'f4') + 2 * np.stack([big[s]] * 3, 1), 4); lev = ss(1.70, 1.66, z + .012 * mid[s]); line = np.exp(-((z - 1.675) / .012) ** 2)
        f1, _ = worley(P[s] * 17); bub = ss(.24, .16, f1) * (thin[s] > 0); dirt = ss(.15, .5, mid[s] + .4 * big[s] + .25 * ss(.9, .6, z))
        g = (.30 + .55 * ss(-.5, .5, swirl)) * lev + .07; e = mix(mix(C3(s.sum(), *MOSS), GREEN, g), LIME, np.clip(.8 * bub * lev + line, 0, 1)) * (.20 + .66 * g + .4 * line)[:, None]; e *= (1 - .72 * dirt)[:, None]
        emi[s] = e; alb[s] = mix(C3(s.sum(), .28, .40, .15), (.30, .25, .14), dirt); rgh[s] = .22 + .5 * dirt
    s = tag == LIQUID
    if s.any():                           # lit from the foot, clouded, the glass wall stained in tide lines
        z = P[s][:, 2]; h = (z - GZ0) / (GZ1 - GZ0); swirl = fbm(P[s] * np.array([3.4, 3.4, 1.5], 'f4') + 1.5 * np.stack([big[s]] * 3, 1), 4)
        g = np.clip(.20 + .30 * np.exp(-((h - .55) / .34) ** 2) + .26 * np.exp(-h / .14) + .42 * swirl, .06, 1) * (1 - .65 * ss(.66, 1, h)); dirt = ss(.2, .6, mid[s] + .3 * thin[s]) * .45
        emi[s] = mix(mix(C3(s.sum(), *MOSS) * .6, (.30, .74, .07), g), LIME, .35 * ss(.75, 1, g)) * (.16 + .62 * g * (1 - dirt))[:, None]; alb[s] = (.25, .36, .14); rgh[s] = .45
    s = tag == FIGURE
    if s.any():                           # the murk in front of it: paler where it is further gone
        z = P[s][:, 2]; fog = np.clip(.10 + .40 * ss(1.15, .55, z) + .30 * ss(-.1, .5, big[s]), 0, .7); emi[s] = np.array((.17, .42, .05), 'f4') * (.04 + fog * .42)[:, None]
        alb[s] = C3(s.sum(), .25, .30, .17) * (1 + .3 * mid[s][:, None]); rgh[s] = .6; hgt[s] = .003 * mid[s]
    s = tag == RIM; alb[s] = (.55, .68, .48); emi[s] = np.array((.50, .85, .32), 'f4') * (glow[s] * (.35 + .6 * ss(-.3, .4, mid[s])))[:, None]; rgh[s] = .25
    s = tag == GLASS
    if s.any(): d = ss(.0, .5, mid[s] + .5 * streak[s]); alb[s] = mix(C3(s.sum(), .23, .30, .25), (.34, .30, .16), .8 * d); emi[s] = np.array((.20, .42, .14), 'f4') * (glow[s] * (1.2 - d))[:, None]; rgh[s] = .2 + .4 * d
    s = tag == GROWTH
    if s.any():                           # wet rope: pale ridges, bruised hollows, veins
        vein = 1 - ss(.0, .10, np.abs(pn(P[s] * 15 + 1.4 * np.stack([mid[s]] * 3, 1)))); fib = pn(P[s] * np.array([70, 70, 24], 'f4')); a = mix(C3(s.sum(), .52, .35, .29), (.38, .21, .23), ss(-.2, .4, big[s] + .4 * mid[s])); a = mix(a, (.64, .52, .36), .7 * ss(.1, .5, mid[s] + .5 * edge[s])); a = mix(a, (.30, .31, .13), .55 * vein)
        a = mix(a, (.22, .13, .12), .75 * ss(.75, .25, ao[s])); alb[s] = a; rgh[s] = .42 + .15 * fib; hgt[s] = .0035 * vein + .0015 * fib + .003 * mid[s]
    s = tag == PUSTULE
    if s.any():
        rim = ss(-.1, .95, N[s][:, 1]); v = 1 - ss(0, .12, np.abs(pn(P[s] * 26))); g = glow[s] * (.25 + .75 * rim) * (1 - .55 * v) * (.75 + .4 * mid[s]); emi[s] = mix(C3(s.sum(), .50, .42, .04), (.70, .88, .14), rim) * g[:, None] * (.45 + .55 * ao[s][:, None]); alb[s] = mix(C3(s.sum(), .62, .56, .24), (.42, .22, .16), np.maximum(.7 * v, 1 - rim)); rgh[s] = .25
    # Corners hold dirt; the sludge's light lands on what is near it.
    organic = np.isin(tag, (GOO, WINDOW, LIQUID, FIGURE, RIM, PUSTULE)); alb *= np.where(organic, 1, .60 + .40 * ss(.05, .85, ao))[:, None]
    lin = np.clip(alb, 0, 1) ** 2.2; emi += np.where(organic, .0, 1)[:, None] * lin * np.array((.62, 1.25, .22), 'f4') * np.clip(spill * {'sludge': 2.2, 'tank': 2.2}.get(atlas, 1.3), 0, 1.6)[:, None]
    def full(a, d): o = np.zeros((size, size) + a.shape[1:], 'f4') + np.array(d, 'f4'); o[mask] = a; return o
    h = full(hgt, 0); pos = full(P, 0)
    def grad(ax):                         # slope of the painted height along the atlas axes, per metre of surface
        ok = mask & np.roll(mask, 1, ax) & np.roll(mask, -1, ax); dp = np.linalg.norm(np.roll(pos, -1, ax) - np.roll(pos, 1, ax), axis=-1); ok &= (dp > 1e-5) & (dp < .06)
        return np.where(ok, (np.roll(h, -1, ax) - np.roll(h, 1, ax)) / np.maximum(dp, 1e-3), 0)
    nm = np.stack([-grad(1), -grad(0), np.ones_like(h)], -1); nm /= np.linalg.norm(nm, axis=-1)[..., None]
    e = np.clip(full(emi, 0), 0, 1); e = np.where(e < .0031308, e * 12.92, 1.055 * np.maximum(e, 1e-6) ** (1 / 2.4) - .055)
    return {'albedo': np.clip(full(alb, (.3, .28, .22)), .02, 1), 'orm': np.stack([np.ones_like(h), np.clip(full(rgh, .8), .18, 1), np.clip(full(met, 0), 0, 1)], -1), 'normal': nm * .5 + .5, 'emissive': e}

def image(name, a, srgb):
    size = a.shape[0]; im = bpy.data.images.new(name, size, size); im.colorspace_settings.name = 'sRGB' if srgb else 'Non-Color'
    im.pixels.foreach_set(np.concatenate([a, np.ones((size, size, 1))], -1).astype('f4').ravel()); im.update(); im.pack(); return im

def final_material(name, maps):
    m = bpy.data.materials.new('refinery-' + name); m.use_nodes = True; m.use_backface_culling = True; nt = m.node_tree; b = nt.nodes['Principled BSDF']; L = nt.links.new
    def tex(k, srgb): t = nt.nodes.new('ShaderNodeTexImage'); t.image = image(f'refinery-{name}-{k}', maps[k], srgb); return t.outputs[0]
    L(tex('albedo', True), b.inputs['Base Color']); s = nt.nodes.new('ShaderNodeSeparateColor'); L(tex('orm', False), s.inputs[0]); L(s.outputs[1], b.inputs['Roughness']); L(s.outputs[2], b.inputs['Metallic'])
    nn = nt.nodes.new('ShaderNodeNormalMap'); L(tex('normal', False), nn.inputs['Color']); L(nn.outputs[0], b.inputs['Normal']); L(tex('emissive', True), b.inputs['Emission Color']); b.inputs['Emission Strength'].default_value = 1; return m

def gpu():
    c = bpy.context.preferences.addons['cycles'].preferences
    try: c.compute_device_type = 'METAL'; c.get_devices()
    except TypeError: return 'CPU'
    for d in c.devices: d.use = d.type == 'METAL'
    return 'GPU' if any(d.use for d in c.devices) else 'CPU'

def build_kit():
    t0 = time.time(); parts = {}
    for f in (tank, specimen, specimen_broken, burst, pipes): parts.update(f())
    objs = {k: to_object(k, p, 8.0 * PIECES.index(k.replace('tank-sludge', 'tank'))) for k, p in parts.items()}
    sc = bpy.context.scene; sc.render.engine = 'CYCLES'; sc.cycles.device = gpu(); sc.cycles.seed = 1; sc.cycles.use_denoising = False; sc.cycles.max_bounces = 3
    sc.world = bpy.data.worlds.new('black'); sc.world.use_nodes = True; sc.world.node_tree.nodes['Background'].inputs[1].default_value = 0; sc.world.light_settings.distance = .35
    mat, img, use = bake_material()
    for o in objs.values(): o.data.materials.append(mat)
    print(f'geometry {time.time() - t0:.1f}s', flush=True)
    for atlas, names in ATLAS.items():
        os_ = [objs[k] for k in names]
        for k, o in objs.items(): o.hide_render = not (k in names or k.startswith('tank') and names[0].startswith('tank'))
        select(os_); bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT')
        bpy.ops.uv.smart_project(angle_limit=math.radians(62), island_margin=.0015, area_weight=.3, correct_aspect=False, scale_to_bounds=False); bpy.ops.object.mode_set(mode='OBJECT'); t1 = time.time()
        size = SIZE.get(atlas, 1024); B = bake_once(objs, os_, mat, img, use, size); t2 = time.time(); final_material(atlas, paint(atlas, B, size))
        print(f'atlas {atlas}: covered {float((B["pos"][..., 3] > .5).mean()):.2f}, bake {t2 - t1:.1f}s, paint {time.time() - t2:.1f}s', flush=True)
    for atlas, names in ATLAS.items():
        for k in names: objs[k].data.materials[0] = bpy.data.materials['refinery-' + atlas]; objs[k].data.attributes.remove(objs[k].data.attributes['tag'])
    select([objs['tank'], objs['tank-sludge']]); bpy.ops.object.join()
    out = {}
    for k in PIECES:
        me = objs[k].data; me.name = 'refinery:' + k; me.use_fake_user = True; out[k] = me; bpy.data.objects.remove(objs[k], do_unlink=True)
    bpy.data.materials.remove(mat); print(f'kit built in {time.time() - t0:.1f}s'); return out
# ---- KIT ENDS ----

def load_kit():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    if '--rebuild' not in argv and os.path.exists(CACHE):
        with bpy.data.libraries.load(CACHE) as (src, dst): dst.meshes = [n for n in src.meshes if n.startswith('refinery:')]; dst.texts = ['key'] if 'key' in src.texts else []
        kit = {m.name.split(':')[1]: m for m in dst.meshes}
        if dst.texts and dst.texts[0].as_string().strip() == KEY and set(kit) == set(PIECES): return kit
        print('cache is stale: rebuilding'); bpy.ops.wm.read_factory_settings(use_empty=True)
    kit = build_kit(); t = bpy.data.texts.new('key'); t.write(KEY); t.use_fake_user = True
    bpy.data.libraries.write(CACHE, {*kit.values(), t}, compress=True, fake_user=True); return kit

def bounds(a): return [round(float(x), 3) for x in a.min(0)], [round(float(x), 3) for x in a.max(0)]

def read_glb(path):
    """World positions of every node's mesh, from the file alone: {node index: (name, extras, points, triangles)}."""
    d = open(path, 'rb').read(); n = struct.unpack_from('<I', d, 12)[0]; j = json.loads(d[20:20 + n]); b = d[28 + n:]; out = []
    for nd in j['nodes']:
        if 'mesh' not in nd: continue
        pts, tris = [], 0; q = nd.get('rotation', [0, 0, 0, 1]); m = np.array(Quaternion((q[3], *q[:3])).to_matrix())
        for pr in j['meshes'][nd['mesh']]['primitives']:
            a = j['accessors'][pr['attributes']['POSITION']]; v = j['bufferViews'][a['bufferView']]
            pts.append(np.frombuffer(b, 'f4', a['count'] * 3, v.get('byteOffset', 0) + a.get('byteOffset', 0)).reshape(-1, 3)); tris += j['accessors'][pr['indices']]['count'] // 3
        out.append((nd['name'], nd.get('extras', {}), np.concatenate(pts) @ m.T * np.array(nd.get('scale', [1, 1, 1])) + np.array(nd.get('translation', [0, 0, 0])), tris))
    return j, out

def place(kit, placements, path):
    for o in list(bpy.data.objects): bpy.data.objects.remove(o, do_unlink=True)
    objs = []
    for i, p in enumerate(placements):
        if p['piece'] not in kit: raise SystemExit(f"place[{i}]: no piece '{p['piece']}' (have {', '.join(PIECES)})")
        o = bpy.data.objects.new(f"refinery:{p['piece']}:{i}", kit[p['piece']]); bpy.context.scene.collection.objects.link(o)
        x, y, z = p['pos']; o.location = (x, -z, y); o.rotation_euler = (0, 0, -p['yaw']); o['room'] = int(p['room']); objs.append(o)
    bpy.context.view_layer.update(); select(objs)
    bpy.ops.export_scene.gltf(filepath=os.path.abspath(path), use_selection=True, export_format='GLB', export_yup=True, export_extras=True, export_apply=False, export_animations=False, export_image_format='JPEG', export_image_quality=82, export_jpeg_quality=82, export_attributes=False, export_vertex_color='NONE', export_tangents=False)
    # Proof: read the file back; each piece must stand where the game's own frame says it should.
    j, got = read_glb(path); worst = 0.0
    byi = {int(name.split(':')[2]): (e, pts) for name, e, pts, _ in got}
    for i, p in enumerate(placements):
        v = verts(kit[p['piece']]); c, s = math.cos(p['yaw']), math.sin(p['yaw']); fwd, right = np.array([s, 0, -c]), np.array([c, 0, s])
        want = np.array(p['pos']) + v[:, :1] * right + v[:, 1:2] * fwd + v[:, 2:] * np.array([0, 1, 0]); e, pts = byi[i]
        err = max(abs(want.min(0) - pts.min(0)).max(), abs(want.max(0) - pts.max(0)).max()); worst = max(worst, err); assert e.get('room') == p['room'], (i, e)
        print(f"  {i:2d} {p['piece']:16s} room {e['room']} world {bounds(pts)}")
    print(f"{path}: {len(got)} nodes, {len(j['meshes'])} meshes, {len(j['materials'])} materials, {len(j['images'])} images, {os.path.getsize(path) / 1e6:.2f} MB, worst bounds error {worst * 1000:.3f} mm")
    if len(got) != len(placements) or worst > .002: raise SystemExit('the export does not match the placement')

def render(kit, out, only):
    os.makedirs(out, exist_ok=True); sc = bpy.context.scene
    for o in list(bpy.data.objects): bpy.data.objects.remove(o, do_unlink=True)
    sc.render.engine = 'BLENDER_EEVEE'; sc.render.resolution_x, sc.render.resolution_y = 540, 480; sc.eevee.taa_render_samples = 12; sc.view_settings.view_transform = 'AgX'
    sc.world = bpy.data.worlds.new('dim'); sc.world.use_nodes = True; sc.world.node_tree.nodes['Background'].inputs[0].default_value = (.55, .6, .7, 1); sc.world.node_tree.nodes['Background'].inputs[1].default_value = .035
    g = bpy.data.materials.new('room'); g.use_nodes = True; g.node_tree.nodes['Principled BSDF'].inputs[0].default_value = (.10, .095, .085, 1); g.node_tree.nodes['Principled BSDF'].inputs['Roughness'].default_value = .9
    def slab(a, b, c, d): me = bpy.data.meshes.new('s'); me.from_pydata([a, b, c, d], [], [(0, 1, 2, 3)]); me.materials.append(g); o = bpy.data.objects.new('s', me); sc.collection.objects.link(o); return o
    slab((-9, -9, 0), (9, -9, 0), (9, 9, 0), (-9, 9, 0)); wall = slab((-9, 0, 0), (-9, 0, 6), (9, 0, 6), (9, 0, 0))
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam')); sc.collection.objects.link(cam); sc.camera = cam; cam.data.sensor_width = 36
    def light(kind, e, **k):
        l = bpy.data.lights.new(kind, kind); l.energy = e
        for a, v in k.items(): setattr(l, a, v)
        o = bpy.data.objects.new(kind, l); sc.collection.objects.link(o); return o
    torch = light('SPOT', 260, spot_size=math.radians(62), spot_blend=.7, color=(1, .93, .8), shadow_soft_size=.05); light('POINT', 22, color=(.7, .8, 1), shadow_soft_size=.4).location = (3, 2.5, 2.9)
    # piece: aim height, [(label, degrees round from the front, distance, lens mm)]
    views = {'tank': (1.35, [('front', -8, 4.4, 24), ('right', 52, 4.2, 24), ('back', 190, 4.2, 24), ('close', -14, 2.5, 24)]), 'specimen': (1.28, [('front', 0, 4, 38), ('side', 75, 4, 38), ('close', 15, 2.1, 30)]),
             'specimen-broken': (1.2, [('front', -12, 4, 36), ('side', 60, 4, 36), ('close', 10, 2.2, 28)]), 'burst': (1.2, [('front', 0, 4, 34), ('side', 50, 3.6, 34), ('close', -20, 2.0, 30)]), 'pipes': (1.95, [('front', 0, 4, 42), ('close', -25, 1.9, 34)])}
    for k in PIECES:
        if only and k not in only: continue
        o = bpy.data.objects.new(k, kit[k]); sc.collection.objects.link(o); stands = k not in ('burst', 'pipes')
        for label, deg, d, lens in views[k][1]:
            a = math.radians(deg); wall.location = cyl(-2.4, a, 0) if stands else (0, 0, 0); wall.rotation_euler = (0, 0, -a if stands else 0); cam.data.lens = lens; cam.location = cyl(d, a, 1.62); aim = V(0, 0, views[k][0]); cam.rotation_euler = (aim - cam.location).to_track_quat('-Z', 'Y').to_euler()
            torch.location = cam.location + V(math.cos(a) * .25, -math.sin(a) * .25, -.15); torch.rotation_euler = (aim - torch.location).to_track_quat('-Z', 'Y').to_euler(); torch.data.energy = 420 * (d / 4) ** 2
            sc.render.filepath = os.path.join(out, f'{k}-{label}.png'); bpy.ops.render.render(write_still=True)
        bpy.data.objects.remove(o, do_unlink=True)

kit = load_kit(); total = 0
for k in PIECES:
    me = kit[k]; me.calc_loop_triangles(); n = len(me.loop_triangles); total += n; lo, hi = bounds(verts(me)); print(f'PIECE {k:16s} {n:6d} tris  x {lo[0]}..{hi[0]}  forward {lo[1]}..{hi[1]}  up {lo[2]}..{hi[2]}')
print('TOTAL', total, 'tris')
if opt('--place'): place(kit, json.load(open(opt('--place'))), opt('--out') or sys.exit('--place needs --out'))
if opt('--render'): render(kit, opt('--render'), opt('--only', '').split(',') if opt('--only') else None)
