# Generic parts of the headless Blender set-piece kits: geometry helpers, the atlas bake, numpy noise, the cached .blend,
# the placement export with its proof, and the torch-lit look renders. Copied from refinery-kit/build.py (which stands on
# its own) and made independent of any one kit. A kit script defines its pieces and its paint(), then calls run().
# Texture space: every primitive lays itself out in metres as it is built (a tube is one strip, a box one strip and two
# ends), and only melted skins are cut up by charts(). That keeps the atlas full: few islands, most of them rectangles.
# Frame: pieces are built with x right, +y FRONT, z up; glTF turns blender (x, y, z) into (x, z, -y).
import bpy, bmesh, hashlib, json, math, os, random, struct, sys, time
import numpy as np
from mathutils import Vector, Matrix, Quaternion, noise
from mathutils.bvhtree import BVHTree

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
def opt(n, d=None): return argv[argv.index(n) + 1] if n in argv else d
TAU = math.tau
R = random.Random(11)

def V(*a): return Vector(a)
def cyl(r, a, z): return V(r * math.sin(a), r * math.cos(a), z)      # angle from the front, towards +x
def smooth(a, b, v):
    t = min(1.0, max(0.0, (v - a) / (b - a))); return t * t * (3 - 2 * t)
def n1(x, s=0.0): return noise.noise(V(x, s * 7.31 + 0.5, s * 3.17 + 0.2))

ROPES = []                                # every rope built: (path, twist in radians a metre, strands)
def strip_uv(rings, caps):
    """A tube laid flat: each ring at its own width, centred, and its two ends. Faces in the order tube() and loft() make them."""
    at, d, mid = [], 0.0, None
    for r in rings:
        r = [Vector(p) for p in r]; c = sum(r, V(0, 0, 0)) / len(r); d += (c - mid).length if mid else 0; mid = c; w = [0.0]
        for a, b in zip(r, r[1:] + r[:1]): w.append(w[-1] + (b - a).length)
        at.append([(x - w[-1] / 2, d) for x in w])
    n, seg = len(rings), len(rings[0]); uv = [(0, [at[i][j], at[i][j + 1], at[i + 1][j + 1], at[i + 1][j]]) for i in range(n - 1) for j in range(seg)]
    if caps:
        for k, r in ((1, rings[0][::-1]), (2, rings[-1])):
            r = [Vector(p) for p in r]; c = sum(r, V(0, 0, 0)) / seg; far = max(r, key=lambda p: (p - c).length) - c; u = far.normalized() if far.length > 1e-6 else V(1, 0, 0); q = max(r, key=lambda p: ((p - c) - u * (p - c).dot(u)).length) - c; w = q - u * q.dot(u); w = w.normalized() if w.length > 1e-6 else u.orthogonal().normalized()
            uv.append((k, [((p - c).dot(u), (p - c).dot(w)) for p in r]))
    return uv
class Parts:
    STUD = 0                              # the tag of a rivet when none is given: a kit sets it
    def __init__(s): s.v, s.f, s.tag, s.glow, s.var, s.uv, s.tex = [], [], [], [], [], [], []
    def add(s, vs, fs, tag, glow=0.0, var=None, m=None, uv=None, tex=1.0):
        """uv: per face, (island, [(u, v) in metres per corner]), or None to have the faces cut into charts. tex: how much texture, against the piece's own share."""
        o = len(s.v); var = R.random() if var is None else var
        s.v += [m @ Vector(p) if m else Vector(p) for p in vs]
        s.glow += list(glow) if hasattr(glow, '__len__') else [glow] * len(vs)
        s.f += [tuple(i + o for i in f) for f in fs]
        s.tag += [tag] * len(fs); s.var += [var] * len(fs); s.tex += [tex] * len(fs); k = Parts.ISLAND; Parts.ISLAND += 1000
        s.uv += [(k + i, q) for i, q in uv] if uv else [None] * len(fs)
    ISLAND = 0
    def join(s, o):
        n = len(s.v); s.v += o.v; s.f += [tuple(i + n for i in f) for f in o.f]
        for k in ('tag', 'glow', 'var', 'uv', 'tex'): getattr(s, k).extend(getattr(o, k))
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
        uv, isl, was, d, da = [], 0, None, 0.0, (a1 - a0) / seg      # steep parts unroll as strips, flat ones lie as rings
        for (r0, z0), (r1, z1) in zip(prof, prof[1:]):
            l = math.hypot(r1 - r0, z1 - z0); flat = abs(r1 - r0) > .75 * l
            if flat != was: isl += 1; d = (r0 if r1 > r0 else -r0) if flat else 0.0; was = flat
            if flat and (d >= 0) != (r1 > r0): isl += 1; d = r0 if r1 > r0 else -r0
            e = d + l
            for i in range(seg):
                if flat: p = lambda q, j: (abs(q) * math.sin(a0 + da * j), abs(q) * math.cos(a0 + da * j)); uv.append((isl, [p(d, i + 1), p(d, i), p(min(e, 0) if d < 0 else e, i), p(min(e, 0) if d < 0 else e, i + 1)]))
                else: w = lambda q, j: q * da * (j - seg / 2); uv.append((isl, [(w(r0, i + 1), d), (w(r0, i), d), (w(r1, i), e), (w(r1, i + 1), e)]))
            d = e
        s.add(vs, fs, tag, m=m, uv=uv, **k)
    def disc(s, r, seg, tag, c, up=True, **k):
        vs = [cyl(r, TAU * i / seg, 0) + Vector(c) for i in range(seg)]
        q = [cyl(r, TAU * i / seg, 0)[:2] for i in range(seg)]; s.add(vs, [tuple(range(seg))[::-1] if up else tuple(range(seg))], tag, uv=[(0, q[::-1] if up else q)], **k)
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
        s.add(vs, fs, tag, uv=strip_uv([vs[i * seg:(i + 1) * seg] for i in range(n)], caps), **k)
    def box(s, c, size, tag, m=None, bevel=0.0, jit=0.0, skip=None, **k):
        """skip: the direction of a face nobody will see (a tile's back)."""
        bm = bmesh.new(); bmesh.ops.create_cube(bm, size=1)
        for v in bm.verts: v.co = V(*(v.co[i] * size[i] + (R.random() - .5) * jit for i in range(3)))
        if bevel: bmesh.ops.bevel(bm, geom=list(bm.edges), offset=bevel, segments=1, affect='EDGES')
        bm.verts.index_update(); mm = Matrix.Translation(Vector(c)) @ (m.to_4x4() if m else Matrix())
        bm.normal_update(); bmesh.ops.delete(bm, geom=[f for f in bm.faces if skip and f.normal.dot(V(*skip)) > .9], context='FACES_ONLY'); L, A, B = sorted(range(3), key=lambda i: -size[i]); a, b = size[A] / 2, size[B] / 2; per = 4 * (a + b); uv = []
        def round_(v):                    # where it is on the way round the long axis
            x, y = v.co[A], v.co[B]; return (y + b if x > 0 else 2 * b + 2 * a + b - y) if abs(x) / a >= abs(y) / b else (2 * b + a - x if y > 0 else 4 * b + 2 * a + a + x)
        for f in bm.faces:
            if abs(f.normal[L]) > .8: uv.append((1 if f.normal[L] > 0 else 2, [(v.co[A], v.co[B]) for v in f.verts])); continue
            u = [round_(v) for v in f.verts]; u = [q + per if max(u) - q > per / 2 else q for q in u]; uv.append((0, list(zip(u, (v.co[L] for v in f.verts)))))
        s.add([v.co.copy() for v in bm.verts], [[v.index for v in f.verts] for f in bm.faces], tag, m=mm, uv=uv, **k); bm.free()
    def stud(s, p, n, r, h, tag=None, seg=6, dome=True, **k):
        """A rivet (dome) or a hex bolt head standing on p along n."""
        tag = s.STUD if tag is None else tag
        q = V(0, 0, 1).rotation_difference(Vector(n).normalized()).to_matrix().to_4x4()
        prof = [(r, -.003), (r * .62, h)] if dome else [(r, -.003), (r * .88, h)]
        vs = [cyl(a, TAU * i / seg, z) for a, z in prof for i in range(seg)]
        fs = [(j * seg + (i + 1) % seg, j * seg + i, (j + 1) * seg + i, (j + 1) * seg + (i + 1) % seg) for j in range(1) for i in range(seg)]
        fs.append(tuple(range(seg, 2 * seg))[::-1]); flat = [cyl(a + w, TAU * i / seg, 0)[:2] for a, w in ((prof[0][0], h), (prof[1][0], 0)) for i in range(seg)]; s.add(vs, fs, tag, m=Matrix.Translation(Vector(p)) @ q, uv=[(0, [flat[i] for i in f]) for f in fs], **k)
    def sheet(s, grid, tag, thick=None, glow=None, **k):
        """grid[j][i] of points; the face looks along (i step) x (j step). thick: grid of back points makes it solid."""
        h, w = len(grid), len(grid[0]); vs = [p for r in grid for p in r]
        fs = [(j * w + i, j * w + i + 1, (j + 1) * w + i + 1, (j + 1) * w + i) for j in range(h - 1) for i in range(w - 1)]
        def lie(g):                       # its own measure along and across, averaged
            us, vs_ = [0.0], [0.0]
            for i in range(w - 1): us.append(us[-1] + sum((r[i + 1] - r[i]).length for r in g) / h)
            for j in range(h - 1): vs_.append(vs_[-1] + sum((a - b).length for a, b in zip(g[j + 1], g[j])) / w)
            return [(us[i], vs_[j]) for j in range(h) for i in range(w)]
        at = lie([[Vector(p) for p in r] for r in grid]); uv = [(0, [at[i] for i in f]) for f in fs]
        if thick:
            uv += [(1, q[::-1]) for _, q in uv]; o = len(vs); vs += [p for r in thick for p in r]; fs += [tuple(a + o for a in f[::-1]) for f in fs]
            ring = [i for i in range(w)] + [j * w + w - 1 for j in range(1, h)] + [(h - 1) * w + i for i in range(w - 2, -1, -1)] + [j * w for j in range(h - 2, 0, -1)]
            fs += [(a, a + o, b + o, b) for a, b in zip(ring, ring[1:] + ring[:1])]; d = 0.0
            for i, (a, b) in enumerate(zip(ring, ring[1:] + ring[:1])): A, B = Vector(vs[a]), Vector(vs[b]); t, e = (A - Vector(vs[a + o])).length, d + (B - A).length; uv.append((2 + (i >= w - 1) + (i >= w + h - 2) + (i >= 2 * w + h - 3), [(d, 0), (d, t), (e, t), (e, 0)])); d = e
        s.add(vs, fs, tag, glow=glow or 0.0, uv=uv, **k)
    def ball(s, c, r, tag, seg=10, m=None, **k):
        bm = bmesh.new(); bmesh.ops.create_uvsphere(bm, u_segments=seg, v_segments=max(4, seg * 2 // 3), radius=1)
        r = r if hasattr(r, '__len__') else (r, r, r); bm.verts.index_update()
        mm = Matrix.Translation(Vector(c)) @ (m.to_4x4() if m else Matrix()) @ Matrix.Diagonal((*r, 1))
        q = sum(r) / 3; uv = []
        for f in bm.faces:
            up = f.calc_center_median().z > -1e-4; uv.append((int(up), [(lambda c, d: (c.x * d, c.y * d))(v.co, q * math.acos(max(-1, min(1, v.co.z if up else -v.co.z))) / max(1e-6, math.hypot(v.co.x, v.co.y))) for v in f.verts]))
        s.add([v.co.copy() for v in bm.verts], [[v.index for v in f.verts] for f in bm.faces], tag, m=mm, uv=uv, **k); bm.free()
    def loft(s, rings, tag, caps=True, **k):
        """Rings of equal length, each counter-clockwise seen from the far end (tube()'s order): faces look outward."""
        n, seg = len(rings), len(rings[0]); fs = [(i * seg + j, i * seg + (j + 1) % seg, (i + 1) * seg + (j + 1) % seg, (i + 1) * seg + j) for i in range(n - 1) for j in range(seg)]
        if caps: fs += [tuple(range(seg))[::-1], tuple(range((n - 1) * seg, n * seg))]
        s.add([p for r in rings for p in r], fs, tag, uv=strip_uv(rings, caps), **k)
    def strap(s, path, side, w, th, tag, **k):
        """A flat belt along path; side is the direction of its width (one vector, or one per point)."""
        path = [Vector(p) for p in path]; n = len(path); rings = []
        for i, p in enumerate(path):
            t = (path[min(i + 1, n - 1)] - path[max(i - 1, 0)]).normalized(); b = Vector(side[i] if hasattr(side[0], '__len__') else side); ww = w[i] if hasattr(w, '__len__') else w
            b = (b - t * b.dot(t)).normalized(); u = b.cross(t)
            rings.append([p + u * th / 2 + b * ww / 2, p - u * th / 2 + b * ww / 2, p - u * th / 2 - b * ww / 2, p + u * th / 2 - b * ww / 2])
        s.loft(rings, tag, **k)
    def rope(s, path, rad, tag, seg=7, twist=9.0, strands=3, lump=.07, **k):
        """A twisted cord. The mesh is a plain tube; its strands are painted by rope_coords(), which finds the rope by its var."""
        path = [Vector(p) for p in path]; rad = rad if hasattr(rad, '__len__') else [rad] * len(path); ROPES.append((path, twist, strands)); i = len(ROPES) - 1
        s.tube(path, [r * (1 + lump * math.sin(j * 2.1 + i)) for j, r in enumerate(rad)], seg, tag, var=i / 256, **k)
    def thin_out(s, k, where, start=0):
        """Less texture (k) for faces from `start` on whose middle is where(point) nobody looks closely."""
        for i in range(start, len(s.f)):
            if where(sum((s.v[j] for j in s.f[i]), V(0, 0, 0)) / len(s.f[i])): s.tex[i] *= k
    def bvh(s): return BVHTree.FromPolygons(s.v, s.f)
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
        fine = BVHTree.FromPolygons([v.co for v in o.data.vertices], [p.vertices for p in o.data.polygons])
        m = o.modifiers.new('d', 'DECIMATE'); m.ratio = min(1, tris / n); bpy.ops.object.modifier_apply(modifier='d')
        bm = bmesh.new(); bm.from_mesh(o.data)      # decimation turns a few triangles over: find them against the skin it started from, and draw them shut
        for _ in range(12):
            bm.normal_update(); bad = {min(f.edges, key=lambda e: e.calc_length()) for f in bm.faces if f.normal.dot(fine.find_nearest(f.calc_center_median())[1]) < .05}
            if not bad: break
            bmesh.ops.collapse(bm, edges=list(bad)); bmesh.ops.dissolve_degenerate(bm, edges=bm.edges, dist=1e-4)
        bm.normal_update(); print(f'  melted to {len(bm.faces)} triangles, {sum(f.normal.dot(fine.find_nearest(f.calc_center_median())[1]) < 0 for f in bm.faces)} still turned over')
        bm.to_mesh(o.data); bm.free(); vs = [v.co.copy() for v in o.data.vertices]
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

# ---------------------------------------------------------------- texture space
def charts(bm, ci, first, limit=.35):
    """Cuts the faces marked -1 into patches that each face one way, as large as they will go: the seams fall between them."""
    import heapq
    todo = {f for f in bm.faces if f[ci] < 0}; k = first
    while todo:
        seed = max(todo, key=lambda f: f.calc_area()); mean = seed.normal.copy(); heap, c, mine = [(0, 0, seed)], 1, set()
        while heap:
            _, _, f = heapq.heappop(heap)
            if f not in todo or f.normal.dot(mean.normalized()) < limit: continue
            todo.discard(f); mine.add(f); f[ci] = k; mean += f.normal * f.calc_area() * 400
            for e in f.edges:
                for g in e.link_faces:
                    if g in todo: heapq.heappush(heap, (1 - g.normal.dot(mean.normalized()) + .15 * (g.calc_center_median() - seed.calc_center_median()).length, c, g)); c += 1
        k += 1
    for small in (6, 14, 30):             # crumbs go to the neighbour they share most edge with
        by = {}
        for f in bm.faces:
            if f[ci] >= first: by.setdefault(f[ci], []).append(f)
        for q, fs in by.items():
            if len(fs) > small: continue
            share = {}
            for f in fs:
                for e in f.edges:
                    for g in e.link_faces:
                        if g[ci] != q and g[ci] >= first and f.normal.dot(g.normal) > (limit - .6 if small < 10 else limit - .2): share[g[ci]] = share.get(g[ci], 0) + e.calc_length()
            if share:
                to = max(share, key=share.get)
                for f in fs: f[ci] = to
    for e in bm.edges: e.seam = len({f[ci] for f in e.link_faces}) > 1
    if bm.faces: print(f'  {first} laid out, {len({f[ci] for f in bm.faces}) - first} charts')

def unfold(o, first):
    """Flattens the charts and brings them to the same scale as the rest, metres; then sets every island apart from the others."""
    me = o.data; n = len(me.polygons); isl = np.empty(n, 'i4'); me.attributes['island'].data.foreach_get('value', isl); uvl = me.uv_layers['UVMap']; me.uv_layers.active = uvl; keep = np.empty(len(me.loops) * 2, 'f4'); uvl.data.foreach_get('uv', keep); keep = keep.reshape(-1, 2)
    tex = np.empty(n, 'f4'); me.attributes['tex'].data.foreach_get('value', tex); soft = np.repeat(isl >= first, 3)
    if soft.any():
        co = verts(me); vi = np.empty(len(me.loops), 'i4'); me.loops.foreach_get('vertex_index', vi); T = co[vi].reshape(-1, 3, 3); N = np.cross(T[:, 1] - T[:, 0], T[:, 2] - T[:, 0]); A3 = np.linalg.norm(N, axis=1); done = np.zeros(n, bool); U = np.zeros((n, 3, 2), 'f4')
        cross = lambda U: (U[:, 1, 0] - U[:, 0, 0]) * (U[:, 2, 1] - U[:, 0, 1]) - (U[:, 1, 1] - U[:, 0, 1]) * (U[:, 2, 0] - U[:, 0, 0])
        for turn_, limit in enumerate((.55, .75, .88, None)):      # a chart that folds over when it is flattened is cut smaller and tried again
            todo = (isl >= first) & ~done
            if not todo.any(): break
            select([o]); me.polygons.foreach_set('select', todo); bpy.context.scene.tool_settings.mesh_select_mode = (False, False, True); bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.uv.unwrap(method='ANGLE_BASED', fill_holes=True, margin=.001, correct_aspect=False); bpy.ops.object.mode_set(mode='OBJECT')
            got = np.empty(len(me.loops) * 2, 'f4'); me.uv_layers['UVMap'].data.foreach_get('uv', got); got = got.reshape(-1, 3, 2); bad = np.zeros(n, bool)
            for c in np.unique(isl[todo]):
                f = isl == c; q = got[f]; d = cross(q); a2 = np.abs(d).sum(); big = T[f].reshape(-1, 3); wide = np.linalg.norm(big.max(0) - big.min(0))
                if a2 > 1e-10: q = q * math.sqrt(A3[f].sum() / a2)
                ok = a2 > 1e-10 and min((d > 0).mean(), (d < 0).mean()) <= .004 and (q.reshape(-1, 2).max(0) - q.reshape(-1, 2).min(0)).max() < 1.7 * wide + .01
                if ok: k = np.abs(cross(q)) / np.maximum(A3[f], 1e-12); ok = A3[f][k < .22].sum() < .02 * A3[f].sum()      # nor may any of it be crushed to nothing
                if not ok and (limit is None or f.sum() < 3): z = Vector(N[f].sum(0)).normalized(); x = z.orthogonal().normalized(); y = z.cross(x); q = T[f] @ np.array([x[:], y[:]], 'f4').T; ok = True; print('  flat chart of', int(f.sum()))
                if ok: U[f] = q; done |= f
                else: bad |= f
            if bad.any():
                bm = bmesh.new(); bm.from_mesh(me); ci = bm.faces.layers.int['island']; bm.faces.ensure_lookup_table(); bm.normal_update()
                for i in np.nonzero(bad)[0]: bm.faces[int(i)][ci] = -1
                charts(bm, ci, int(isl.max()) + 1, limit); bm.to_mesh(me); bm.free(); me.attributes['island'].data.foreach_get('value', isl)
        mean = np.bincount(isl, tex) / np.maximum(np.bincount(isl), 1); tex = np.where(isl >= first, mean[isl], tex)
        keep = np.where(soft[:, None], (U * tex[:, None, None]).reshape(-1, 2), keep); uvl = me.uv_layers['UVMap']
    li = np.repeat(isl, 3); lo = np.full((isl.max() + 1, 2), 1e9, 'f4'); np.minimum.at(lo, li, keep); side = int(math.ceil(math.sqrt(isl.max() + 1))); keep = keep - lo[li] + np.stack([li % side, li // side], 1) * 5.0
    uvl.data.foreach_set('uv', keep.astype('f4').ravel())
    for a in ('island', 'tex'): me.attributes.remove(me.attributes[a])

# ---------------------------------------------------------------- bake
def to_object(name, parts, x, pid=0):
    for v in parts.v: v.z = max(0.0, v.z)
    by = {}
    for f, t in zip(parts.f, parts.tag): by[t] = by.get(t, 0) + len(f) - 2
    print(f'  {name}: triangles by tag', by, flush=True)
    me = parts.mesh(name); glow = np.array(parts.glow, 'f4')
    bm = bmesh.new(); bm.from_mesh(me); lt, lg = bm.faces.layers.float.new('t'), bm.faces.layers.float.new('v')
    gl = bm.verts.layers.float.new('g'); uvl, ci, ck = bm.loops.layers.uv.new('UVMap'), bm.faces.layers.int.new('island'), bm.faces.layers.float.new('tex'); order = {}
    for v, g in zip(bm.verts, glow): v[gl] = g
    for f, t, v in zip(bm.faces, parts.tag, parts.var): f[lt] = t; f[lg] = v; f.smooth = True
    for f, q, k in zip(bm.faces, parts.uv, parts.tex):
        f[ck] = k; f[ci] = order.setdefault(q[0], len(order)) if q else -1
        if q:
            for l, c in zip(f.loops, q[1]): l[uvl].uv = (c[0] * k, c[1] * k)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    bmesh.ops.dissolve_degenerate(bm, edges=bm.edges, dist=1e-5)
    bmesh.ops.triangulate(bm, faces=bm.faces); col = bm.loops.layers.float_color.new('tag')
    bm.normal_update(); charts(bm, ci, len(order))
    for f in bm.faces:
        for l in f.loops: l[col] = ((f[lt] + 64 * pid) / 1024, l.vert[gl], f[lg], 1)
    bm.to_mesh(me); bm.free()
    for a in ('t', 'v', 'g'): me.attributes.remove(me.attributes[a])
    me.validate()                         # drops faces the melting left doubled
    me.set_sharp_from_angle(angle=math.radians(38)); soft = KIT.get('soft', ())      # flesh has no hard edges, whatever decimation left
    if soft:
        t = np.empty(len(me.loops) * 4, 'f4'); me.attributes['tag'].data.foreach_get('color', t); t = np.rint(t[::4] * 1024).astype(int) % 64; isoft = set(soft); ok = {}
        for p in me.polygons:
            for e in p.edge_keys: ok[e] = ok.get(e, True) and int(t[p.loop_start]) in isoft
        for e in me.edges:
            if ok.get(e.key): e.use_edge_sharp = False
    o = bpy.data.objects.new(name, me); bpy.context.scene.collection.objects.link(o); o.location.x = x; unfold(o, len(order)); return o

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
    # The lit version: everything mid grey, glowing parts white by their glow.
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
        u = np.empty(len(o.data.loops) * 2, 'f4'); o.data.uv_layers.active.data.foreach_get('uv', u); h.update(u.tobytes())      # the packing is not the same from run to run
    f = os.path.join(opt('--bakes'), f'{os_[0].name}-{h.hexdigest()[:16]}.npz')
    if os.path.exists(f): return dict(np.load(f))
    B = bake(os_, mat, img, use, size); np.savez(f, **B); return B

def verts(me): a = np.empty(len(me.vertices) * 3, 'f4'); me.vertices.foreach_get('co', a); return a.reshape(-1, 3)

rng = np.random.default_rng(4); PERM = np.tile(rng.permutation(256), 3).astype('i4'); GR3 = rng.normal(size=(256, 3)).astype('f4'); GR3 /= np.linalg.norm(GR3, axis=1)[:, None]; RND = rng.random((256, 3)).astype('f4')
def rope_coords(P, var):
    """Length along its rope (m) and winding angle (0 on the crest of a strand, +-pi in the grooves) for points on ropes."""
    along, wind = np.zeros(len(P), 'f4'), np.zeros(len(P), 'f4'); ids = np.clip(np.rint(var * 256).astype(int), 0, len(ROPES) - 1)
    for r in np.unique(ids):
        path, twist, strands = ROPES[r]; s = ids == r; q = P[s]; a = np.array([p[:] for p in path], 'f4'); d = a[1:] - a[:-1]; ln = np.linalg.norm(d, axis=1); cum = np.concatenate([[0], np.cumsum(ln)[:-1]])
        u = path[1] - path[0]; u = u.orthogonal().normalized(); us = []; t0 = None
        for k in range(len(d)):           # a frame carried along without twisting
            t = Vector(d[k]).normalized(); u = (t0.rotation_difference(t) @ u) if t0 else u; u = (u - t * u.dot(t)).normalized(); us.append((u[:], t.cross(u)[:])); t0 = t
        best = np.full(len(q), 1e9, 'f4'); al, an = np.zeros(len(q), 'f4'), np.zeros(len(q), 'f4')
        for k in range(len(d)):
            w = q - a[k]; t = np.clip(w @ d[k] / ln[k] ** 2, 0, 1); off = w - t[:, None] * d[k]; e = (off ** 2).sum(1); b = e < best; best = np.where(b, e, best); al = np.where(b, cum[k] + t * ln[k], al); an = np.where(b, np.arctan2(off @ np.array(us[k][1], 'f4'), off @ np.array(us[k][0], 'f4')), an)
        along[s] = al; wind[s] = (strands * (an - twist * al) + math.pi) % TAU - math.pi
    return along, wind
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
def mix(a, b, t): t = np.asarray(t); return a + (np.asarray(b, 'f4') - a) * (t[:, None] if t.ndim else t)
def C3(n, *c): return np.tile(np.array(c, 'f4'), (n, 1))
def fields(B):
    """The baked maps as flat arrays over the covered texels."""
    class F: pass
    f = F(); m = f.mask = B['pos'][..., 3] > .5; f.P = B['pos'][m][:, :3].copy(); f.N = B['nrm'][m][:, :3]; T = B['tag'][m]; code = np.rint(T[:, 0] * 1024).astype(int)
    f.tag, f.pid, f.glow, f.var, f.n = code % 64, code // 64, T[:, 1], T[:, 2], len(f.P); f.edge = ss(.515, .60, B['edge'][m][:, 0])
    def soft(k, n):                       # blur inside the islands
        w = (m & (B[k][..., 3] > .5)).astype('f4'); a = B[k][..., 0] * w
        for _ in range(n):
            for ax in (0, 1): a = (np.roll(a, 1, ax) + 2 * a + np.roll(a, -1, ax)) / 4; w = (np.roll(w, 1, ax) + 2 * w + np.roll(w, -1, ax)) / 4
        return (a / np.maximum(w, 1e-3))[m]
    f.spill = soft('spill', 5); f.ao = np.clip(soft('ao', 2), 0, 1); return f

def finish(f, size, alb, rgh, met, hgt, emi, back=(.3, .28, .22), rmin=.12):
    """Flat arrays (albedo sRGB, height in metres, emissive linear) to the four maps."""
    mask = f.mask
    def full(a, d): o = np.zeros((size, size) + a.shape[1:], 'f4') + np.array(d, 'f4'); o[mask] = a; return o
    h = full(hgt, 0); pos = full(f.P, 0)
    def grad(ax):                         # slope of the painted height along the atlas axes, per metre of surface
        ok = mask & np.roll(mask, 1, ax) & np.roll(mask, -1, ax); dp = np.linalg.norm(np.roll(pos, -1, ax) - np.roll(pos, 1, ax), axis=-1); ok &= (dp > 1e-5) & (dp < .06)
        return np.where(ok, (np.roll(h, -1, ax) - np.roll(h, 1, ax)) / np.maximum(dp, 1e-3), 0)
    nm = np.stack([-grad(1), -grad(0), np.ones_like(h)], -1); nm /= np.linalg.norm(nm, axis=-1)[..., None]
    e = np.clip(full(emi, 0), 0, 1); e = np.where(e < .0031308, e * 12.92, 1.055 * np.maximum(e, 1e-6) ** (1 / 2.4) - .055)
    half = lambda a: (a[::2, ::2] + a[1::2, ::2] + a[::2, 1::2] + a[1::2, 1::2]) / 4     # roughness and glow are soft: half size
    return {'albedo': np.clip(full(alb, back), .02, 1), 'orm': half(np.stack([np.ones_like(h), np.clip(full(rgh, .8), rmin, 1), np.clip(full(met, 0), 0, 1)], -1)), 'normal': nm * .5 + .5, 'emissive': half(e)}

def image(name, a, srgb):
    size = a.shape[0]; im = bpy.data.images.new(name, size, size); im.colorspace_settings.name = 'sRGB' if srgb else 'Non-Color'
    im.pixels.foreach_set(np.concatenate([a, np.ones((size, size, 1))], -1).astype('f4').ravel()); im.update(); im.pack(); return im

def final_material(name, maps):
    m = bpy.data.materials.new(KIT['name'] + '-' + name); m.use_nodes = True; m.use_backface_culling = True; nt = m.node_tree; b = nt.nodes['Principled BSDF']; L = nt.links.new
    def tex(k, srgb): t = nt.nodes.new('ShaderNodeTexImage'); t.image = image(f"{KIT['name']}-{name}-{k}", maps[k], srgb); return t.outputs[0]
    L(tex('albedo', True), b.inputs['Base Color']); s = nt.nodes.new('ShaderNodeSeparateColor'); L(tex('orm', False), s.inputs[0]); L(s.outputs[1], b.inputs['Roughness']); L(s.outputs[2], b.inputs['Metallic'])
    nn = nt.nodes.new('ShaderNodeNormalMap'); L(tex('normal', False), nn.inputs['Color']); L(nn.outputs[0], b.inputs['Normal']); L(tex('emissive', True), b.inputs['Emission Color']); b.inputs['Emission Strength'].default_value = 1; return m

def gpu():
    c = bpy.context.preferences.addons['cycles'].preferences
    try: c.compute_device_type = 'METAL'; c.get_devices()
    except TypeError: return 'CPU'
    for d in c.devices: d.use = d.type == 'METAL'
    return 'GPU' if any(d.use for d in c.devices) else 'CPU'

# ---------------------------------------------------------------- the kit: build, cache, place, look
KIT = {}
def build_kit(only=None):
    """KIT: name, pieces {piece: function -> Parts}, atlas {atlas: [pieces]}, size {atlas: px}, density {piece: k}, paint."""
    t0 = time.time(); names_ = [k for k in KIT['pieces'] if not only or k in only]; ids = list(KIT['pieces'])
    objs = {k: to_object(k, KIT['pieces'][k](), 8.0 * ids.index(k), ids.index(k)) for k in names_}
    for k, o in objs.items(): print(f'  {k}: {len(o.data.polygons)} tris', flush=True)
    sc = bpy.context.scene; sc.render.engine = 'CYCLES'; sc.cycles.device = gpu(); sc.cycles.seed = 1; sc.cycles.use_denoising = False; sc.cycles.max_bounces = 3
    sc.world = bpy.data.worlds.new('black'); sc.world.use_nodes = True; sc.world.node_tree.nodes['Background'].inputs[1].default_value = 0; sc.world.light_settings.distance = .35
    mat, img, use = bake_material()
    for o in objs.values(): o.data.materials.append(mat)
    print(f'geometry {time.time() - t0:.1f}s', flush=True)
    for atlas, names in KIT['atlas'].items():
        names = [k for k in names if k in objs]
        if not names: continue
        os_ = [objs[k] for k in names]
        for k, o in objs.items(): o.hide_render = k not in names
        size = (KIT['size'].get(atlas, 1024) // 2 if '--half' in argv else KIT['size'].get(atlas, 1024)); area = 0
        for k in names:                   # the islands are in metres: each piece takes its share of texels, then all are packed together
            uvl = objs[k].data.uv_layers.active; a = np.empty(len(uvl.data) * 2, 'f4'); uvl.data.foreach_get('uv', a); a *= KIT['density'].get(k, 1); uvl.data.foreach_set('uv', a)
        for o in objs.values(): o.data.polygons.foreach_set('select', np.ones(len(o.data.polygons), bool))
        select(os_); bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); bpy.context.scene.tool_settings.use_uv_select_sync = True
        tp = time.time(); bpy.ops.uv.pack_islands(rotate=True, rotate_method='ANY', scale=True, margin_method='FRACTION', margin=3.0 / size, shape_method='CONCAVE'); bpy.ops.object.mode_set(mode='OBJECT'); print(f'  packed in {time.time() - tp:.1f}s')
        for k in names:
            me = objs[k].data; a = np.empty(len(me.loops) * 2, 'f4'); me.uv_layers.active.data.foreach_get('uv', a); U = a.reshape(-1, 3, 2); d1, d2 = U[:, 1] - U[:, 0], U[:, 2] - U[:, 0]; A2 = np.abs(d1[:, 0] * d2[:, 1] - d1[:, 1] * d2[:, 0]) / 2
            vi = np.empty(len(me.loops), 'i4'); me.loops.foreach_get('vertex_index', vi); T = verts(me)[vi].reshape(-1, 3, 3); A3 = np.linalg.norm(np.cross(T[:, 1] - T[:, 0], T[:, 2] - T[:, 0]), axis=1) / 2; area += A2.sum(); print(f'  {k}: {A3.sum():.1f} m2 at {math.sqrt(A2.sum() / A3.sum()) * size:.0f} px/m')
        print(f'  atlas {atlas}: islands fill {area:.2f}')
        t1 = time.time(); B = bake_once(objs, os_, mat, img, use, size); t2 = time.time(); final_material(atlas, KIT['paint'](B, size))
        print(f'atlas {atlas}: covered {float((B["pos"][..., 3] > .5).mean()):.2f}, bake {t2 - t1:.1f}s, paint {time.time() - t2:.1f}s', flush=True)
        for k in names: objs[k]['atlas'] = atlas
    out = {}
    for k in names_:
        me = objs[k].data; me.materials[0] = bpy.data.materials[KIT['name'] + '-' + objs[k]['atlas']]; me.attributes.remove(me.attributes['tag'])
        me.name = KIT['name'] + ':' + k; me.use_fake_user = True; out[k] = me; bpy.data.objects.remove(objs[k], do_unlink=True)
    bpy.data.materials.remove(mat); print(f'kit built in {time.time() - t0:.1f}s'); return out

def load_kit():
    """--draft a,b builds only those pieces and caches nothing; --half does it at half size."""
    bpy.ops.wm.read_factory_settings(use_empty=True); cache = KIT['cache']; nm = KIT['name'] + ':'
    if opt('--draft'): return build_kit(opt('--draft').split(','))
    key = hashlib.sha256((KIT['source'] + open(os.path.abspath(__file__)).read()).encode()).hexdigest()
    if '--rebuild' not in argv and os.path.exists(cache):
        with bpy.data.libraries.load(cache) as (src, dst): dst.meshes = [n for n in src.meshes if n.startswith(nm)]; dst.texts = ['key'] if 'key' in src.texts else []
        kit = {m.name.split(':')[1]: m for m in dst.meshes}
        if dst.texts and dst.texts[0].as_string().strip() == key and set(kit) == set(KIT['pieces']): return kit
        print('cache is stale: rebuilding'); bpy.ops.wm.read_factory_settings(use_empty=True)
    kit = build_kit(); t = bpy.data.texts.new('key'); t.write(key); t.use_fake_user = True
    bpy.data.libraries.write(cache, {*kit.values(), t}, compress=True, fake_user=True); return kit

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
        if p['piece'] not in kit: raise SystemExit(f"place[{i}]: no piece '{p['piece']}' (have {', '.join(KIT['pieces'])})")
        o = bpy.data.objects.new(f"{KIT['name']}:{p['piece']}:{i}", kit[p['piece']]); bpy.context.scene.collection.objects.link(o)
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
    """KIT['views']: {piece: (aim height, [(label, degrees round from the front, distance, lens mm[, aim height])])}. KIT['stage'](piece, material)
    returns (eye height, floor height, distance of the wall behind, extra objects)."""
    os.makedirs(out, exist_ok=True); sc = bpy.context.scene
    for o in list(bpy.data.objects): bpy.data.objects.remove(o, do_unlink=True)
    sc.render.engine = 'BLENDER_EEVEE'; sc.render.resolution_x, sc.render.resolution_y = 720, 720; sc.eevee.taa_render_samples = 16; sc.view_settings.view_transform = 'AgX'
    sc.world = bpy.data.worlds.new('dim'); sc.world.use_nodes = True; bg = sc.world.node_tree.nodes['Background']; bg.inputs[0].default_value = (.62, .6, .62, 1); bg.inputs[1].default_value = .05
    def mat(name, c): g = bpy.data.materials.new(name); g.use_nodes = True; b = g.node_tree.nodes['Principled BSDF']; b.inputs[0].default_value = (*c, 1); b.inputs['Roughness'].default_value = .8; return g
    g = mat('room', KIT.get('wall', (.10, .095, .085)))
    def slab(a, b, c, d): me = bpy.data.meshes.new('s'); me.from_pydata([a, b, c, d], [], [(0, 1, 2, 3)]); me.materials.append(g); o = bpy.data.objects.new('s', me); sc.collection.objects.link(o); return o
    ground = slab((-9, -9, 0), (9, -9, 0), (9, 9, 0), (-9, 9, 0)); wall = slab((-9, 0, -1), (-9, 0, 7), (9, 0, 7), (9, 0, -1))
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam')); sc.collection.objects.link(cam); sc.camera = cam; cam.data.sensor_width = 36
    def light(kind, e, **k):
        l = bpy.data.lights.new(kind, kind); l.energy = e
        for a, v in k.items(): setattr(l, a, v)
        o = bpy.data.objects.new(kind, l); sc.collection.objects.link(o); return o
    torch = light('SPOT', 260, spot_size=math.radians(62), spot_blend=.7, color=(1, .93, .8), shadow_soft_size=.05); light('POINT', 30, color=(1, .93, .82), shadow_soft_size=.4).location = (2.4, 2.5, 2.9)
    for k in kit:
        if only and k not in only: continue
        o = bpy.data.objects.new(k, kit[k]); sc.collection.objects.link(o); stands = k not in KIT['on_wall']; aim0, shots = KIT['views'][k]
        eye, low, far, extra = KIT['stage'](k, g); ground.location.z = low
        for label, deg, d, lens, *more in shots:
            a = math.radians(deg); wall.location = cyl(-far, a, 0) if stands else (0, 0, 0); wall.rotation_euler = (0, 0, -a if stands else 0); cam.data.lens = lens; cam.location = cyl(d, a, eye) + KIT.get('centre', {}).get(k, V(0, 0, 0)); aim = V(0, 0, more[0] if more else aim0) + KIT.get('centre', {}).get(k, V(0, 0, 0)); cam.rotation_euler = (aim - cam.location).to_track_quat('-Z', 'Y').to_euler()
            torch.location = cam.location + V(math.cos(a) * .25, -math.sin(a) * .25, -.15); torch.rotation_euler = (aim - torch.location).to_track_quat('-Z', 'Y').to_euler(); torch.data.energy = 300 * (d / 4) ** 2
            sc.render.filepath = os.path.join(out, f'{k}-{label}.png'); bpy.ops.render.render(write_still=True)
        for e in [o, *extra]: bpy.data.objects.remove(e, do_unlink=True)

def run(**k):
    KIT.update(k); kit = load_kit(); total = 0
    for n, me in kit.items():
        me.calc_loop_triangles(); c = len(me.loop_triangles); total += c; lo, hi = bounds(verts(me)); print(f'PIECE {n:18s} {c:6d} tris  x {lo[0]}..{hi[0]}  forward {lo[1]}..{hi[1]}  up {lo[2]}..{hi[2]}')
    print('TOTAL', total, 'tris')
    if opt('--place'): place(kit, json.load(open(opt('--place'))), opt('--out') or sys.exit('--place needs --out'))
    if opt('--render'): render(kit, opt('--render'), opt('--only').split(',') if opt('--only') else None)
