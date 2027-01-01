# The homunculus's kit: a burning skull, built headless from the house demon skull (twinhead-kit.blend `skull|demonskull`).
#   Blender -b --python assets-source/homunculus-kit/build.py -- [--preview OUTDIR]
# writes homunculus-parts.glb beside this file (and the .blend), then:
#   npx tsx scripts/blender-kit.ts homunculus assets-source/homunculus-kit/homunculus-parts.glb
#
# What makes it the homunculus and not a head on a stick: the crown is BLOWN OPEN and the fire stands out of it, cracks run
# from the breach down over the brow with the heat in them, one horn is snapped off, the jaw hangs wide, and a torn
# length of spine trails behind. Soot blackens it from the breach back.
#
# It is cut into SHARDS, each on its own bone of homunculus.blob. Alive they are one rigid head (motion/flyer.ts); when it
# dies the kit comes apart by bone (kit-burst.ts), so the skull shatters into these pieces.
#
# Frames: blender (x, y, z) = blob (x, -z, y). The face is -y here, +z there.
import bpy, bmesh, math, os, random, sys
from mathutils import Vector, Matrix, noise

HERE = os.path.dirname(os.path.abspath(__file__))
argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
bpy.ops.wm.read_factory_settings(use_empty=True)
G = {'__name__': 'homunculus'}
exec(open(os.path.join(HERE, '../twinhead-kit/kit_sculpt.py')).read(), G)
bv, tube, ball, horn, fuse, decimate, clear_work = (G[k] for k in ('bv', 'tube', 'ball', 'horn', 'fuse', 'decimate', 'clear_work'))
# The imp's skull already cuts this sculpt into bones and swings its jaw (region, open_jaw): the same cut here.
S = {'__name__': 'homunculus', '__file__': os.path.join(HERE, '../../scripts/build_imp_skull.py')}
exec(open(S['__file__']).read(), S)
S['JAW_OPEN'], S['JAW_THRUST'], S['JAW_WIDTH'] = 0.34, 0.006, 1.0

SCALE = 1.45                                # 0.31 m across the horns in the source, 0.45 here
SOURCE = Vector((0.1789, -0.155, 2.065))    # the source point that becomes the head's centre
CENTRE = bv(0, 1.40, 0)                     # homunculus.blob `root pelvis at 1.40`
GROW = 1.18                                 # applied last; homunculus.blob's offsets and hem chain include it
TRIS = 17000
BREACH = Vector((0.045, 0.060, 0.150))      # the hole in the crown, from the centre: high, behind, off to its left
BREACH_R = 0.082
STUMP = 0.105                               # its right horn (-x) is gone above this height

MATS = {'cinderbone': (1, 1, 1), 'ventglow': (1.0, 0.45, 0.04)}
for n, c in MATS.items():
    m = bpy.data.materials.new(n); m.use_nodes = True; m.diffuse_color = (*c, 1); m.use_fake_user = True
    m.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (*c, 1)
scene = bpy.context.scene
scene.world = scene.world or bpy.data.worlds.new('w')
mech = bpy.data.collections.new('mech'); scene.collection.children.link(mech)


def smooth(a, b, v):
    t = min(1.0, max(0.0, (v - a) / (b - a))); return t * t * (3 - 2 * t)


with bpy.data.libraries.load(os.path.join(HERE, '../twinhead-kit/twinhead-kit.blend')) as (src, dst):
    dst.objects = ['skull|demonskull', 'skull|eyeL', 'skull|eyeR']
skull, *eyeballs = dst.objects
for o in dst.objects:
    scene.collection.objects.link(o); o.data = o.data.copy()
    o.data.transform(o.matrix_world); o.matrix_world.identity()
eyes = [sum((v.co for v in o.data.vertices), Vector()) / len(o.data.vertices) for o in eyeballs]
eyes = [(e - SOURCE) * SCALE for e in eyes]
for o in eyeballs: bpy.data.objects.remove(o, do_unlink=True)

# The loose black sheets inside the source close its neck for the twinhead. Here the fire has to show. (Its horns' dark
# tips wear the same material, and stay.)
dark = [i for i, m in enumerate(skull.data.materials) if m and m.name.startswith('black')]
bm = bmesh.new(); bm.from_mesh(skull.data)
bmesh.ops.delete(bm, geom=[f for f in bm.faces if f.material_index in dark and abs(f.calc_center_median().x - SOURCE.x) < 0.09], context='FACES')
bm.to_mesh(skull.data); bm.free()
region_of = [S['PIECES'].index(S['region'](p.center)) for p in skull.data.polygons]
for v in skull.data.vertices: v.co = (v.co - SOURCE) * SCALE
region_of = S['open_jaw'](skull, region_of)
for a in [a.name for a in skull.data.attributes if a.name in ('Col', '_glow')]: skull.data.attributes.remove(skull.data.attributes[a])

# Which bone carries each region: the shards it breaks into.
SHARD = {'frontal': 'pelvis', 'nasal-core': 'pelvis', 'maxilla-left': 'pelvis', 'maxilla-right': 'pelvis', 'upper-teeth': 'pelvis',
         'cranial-base': 'pelvis', 'parietal-left': 'spine', 'temporal-left': 'clavicle.l', 'zygomatic-left': 'clavicle.l',
         'parietal-right': 'neck', 'temporal-right': 'clavicle.r', 'zygomatic-right': 'clavicle.r', 'occipital': 'spine', 'mandible': 'skull'}
BONES = ['pelvis', 'spine', 'neck', 'skull', 'clavicle.l', 'clavicle.r']
bm = bmesh.new(); bm.from_mesh(skull.data); bm.faces.ensure_lookup_table()
tag = bm.faces.layers.int.new('shard')
for f, r in zip(bm.faces, region_of): f[tag] = BONES.index(SHARD[S['PIECES'][r]])

# THE BREACH: a ragged hole, its broken edge turned in as thick as the bone is.
def ragged(co, r):
    d = co - BREACH
    if abs(co.x) > 0.145: return False      # never the horns
    return d.length < r * (1 + 0.55 * noise.noise(co * 26) + 0.25 * noise.noise(co * 70))
bmesh.ops.delete(bm, geom=[v for v in bm.verts if ragged(v.co, BREACH_R)], context='VERTS')
# ...and the stump of the lost horn, snapped across at a slant.
bmesh.ops.delete(bm, geom=[v for v in bm.verts if v.co.x < -0.135 and v.co.z > STUMP - 0.055 + 0.35 * (v.co.x + 0.2) + 0.012 * noise.noise(v.co * 90)], context='VERTS')
# Keep what hangs together (and the jaw, which is its own island).
seen, islands = set(), []
for v in bm.verts:
    if v in seen: continue
    isl, st = [], [v]; seen.add(v)
    while st:
        a = st.pop(); isl.append(a)
        for e in a.link_edges:
            b = e.other_vert(a)
            if b not in seen: seen.add(b); st.append(b)
    islands.append(isl)
bmesh.ops.delete(bm, geom=[v for isl in islands if len(isl) < 150 for v in isl], context='VERTS')
near = [e for e in bm.edges if e.is_boundary and min((e.verts[0].co - BREACH).length, (e.verts[1].co - BREACH).length) < BREACH_R * 2.2]
ext = bmesh.ops.extrude_edge_only(bm, edges=near)
for v in [g for g in ext['geom'] if isinstance(g, bmesh.types.BMVert)]: v.co += (Vector((0.02, 0.02, 0.02)) - v.co).normalized() * 0.017
caps = [e for e in bm.edges if e.is_boundary and e.verts[0].co.x < -0.12 and e.verts[0].co.z > 0.0]
bmesh.ops.holes_fill(bm, edges=caps, sides=0)
bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 4])
bm.to_mesh(skull.data); bm.free()

# CRACKS out of the breach: one down between the eyes, one to each temple, one down the back.
rnd = random.Random(5)
from mathutils.bvhtree import BVHTree
tree = BVHTree.FromObject(skull, bpy.context.evaluated_depsgraph_get())
def crack(to, amp=0.011, n=17):
    pts, side = [], (to - BREACH).cross(Vector((0, 0, 1))).normalized()
    for i in range(n + 1):
        u = i / n
        p = BREACH.lerp(to, u) + side * (amp * (rnd.random() * 2 - 1) if 0 < i < n else 0)
        d = (p - Vector((0, 0.01, 0.03))).normalized()
        hit = tree.ray_cast(d * 0.5 + Vector((0, 0.01, 0.03)), -d)
        if hit[0] is not None: pts.append(hit[0])
    return pts
CRACKS = [crack(Vector(t)) for t in ((-0.012, -0.150, 0.060), (0.135, -0.040, 0.050), (-0.125, -0.030, 0.075), (0.04, 0.165, 0.000), (0.075, -0.13, 0.085))]
fine = []
for c in CRACKS:
    for a, b in zip(c, c[1:]):
        for k in range(5): fine.append(a.lerp(b, k / 5))
kd = G['KDTree'](len(fine))
for i, p in enumerate(fine): kd.insert(p, i)
kd.balance()
G['press_lines'](skull, CRACKS, width=0.0055, depth=0.008)
bpy.context.view_layer.objects.active = skull
mod = skull.modifiers.new('d', 'DECIMATE'); mod.ratio = min(1, TRIS / len(skull.data.polygons))
bpy.ops.object.modifier_apply(modifier='d')


# ---------- the spine ----------
# homunculus.blob's hem chain before GROW (blob metres): the joints the vertebrae hang between.
CHAIN = [Vector(p) for p in ((0, 1.46, 0), (0, 1.252, -0.120), (0, 1.156, -0.235), (0, 1.100, -0.374))]
def vertebra(name, a, b, t, size):
    p = bv(*a.lerp(b, t)); d = (bv(*b) - bv(*a)).normalized(); up = Vector((1, 0, 0)).cross(d).normalized()
    if up.y < 0: up = -up          # the spinous process points back and up
    tube(name + 'body', [p - d * 0.019 * size, p - d * 0.010 * size, p + d * 0.010 * size, p + d * 0.019 * size], [0.026 * size, 0.021 * size, 0.021 * size, 0.026 * size], segs=16)
    horn(name + 'spine', p + up * 0.012 * size, up + d * 0.5, Vector((1, 0, 0)), 0.062 * size, 0.011 * size, curl=0.5)
    for s in (-1, 1): horn(name + 'wing%d' % s, p, Vector((s, 0, 0)) + d * 0.35 + up * 0.2, d, 0.050 * size, 0.011 * size, curl=0.35 * s)
parts = [(skull, None)]
for bone, i, spots in (('hem', 0, ((0.66, 1.2), (0.97, 1.12))), ('hem2', 1, ((0.36, 1.0), (0.80, 0.9))), ('hem3', 2, ((0.24, 0.8), (0.60, 0.68)))):
    clear_work()
    for k, (t, size) in enumerate(spots): vertebra(f'v{k}', CHAIN[i], CHAIN[i + 1], t, size)
    a, b = bv(*CHAIN[i]), bv(*CHAIN[i + 1])
    tube('cord', [a.lerp(b, 0.5 if i == 0 else 0.0), a.lerp(b, 1.0)], [0.011, 0.009], segs=10)
    if i == 2: horn('splinter', a.lerp(b, 0.6), (b - a), Vector((1, 0, 0)), 0.11, 0.013, curl=-0.5)
    o = fuse(bone, voxel=0.0028, noise=0.002, tris=1400); decimate(o, 1400)
    for c in list(o.users_collection): c.objects.unlink(o)
    scene.collection.objects.link(o)
    for v in o.data.vertices: v.co -= CENTRE
    parts.append((o, bone))

# ---------- colour and heat ----------
MOUTH, NOSE = Vector((0, -0.070, -0.090)), Vector((0, -0.165, -0.010))
def dress(o, tail):
    me = o.data
    me.materials.clear(); me.materials.append(bpy.data.materials['cinderbone'])
    G['bake_ao'](o, material='cinderbone', gain=1.0, gamma=1.25, tint=(1, 1, 1), ao_dist=0.07)
    col = me.color_attributes['Col']
    glow = me.attributes.new('_glow', 'FLOAT', 'POINT')
    for v, c, g in zip(me.vertices, col.data, glow.data):
        ao, co = c.color[0], v.co
        soot = smooth(0.17, 0.045, (co - BREACH).length) if not tail else 0.0
        soot = max(soot, 0.75 * smooth(-0.02, 0.17, co.y + 0.05 * noise.noise(co * 14)), 0.55 * smooth(0.05, 0.16, abs(co.x)) * smooth(0.02, 0.08, co.z), 0.5 if tail else 0)
        soot = min(1.0, max(0.0, soot + 0.22 * noise.noise(co * 30)))
        bone, char = Vector((0.17, 0.125, 0.085)), Vector((0.016, 0.013, 0.012))   # dark: paler, the game's lamps bleached it and hid the heat
        k = bone.lerp(char, soot) * ao
        c.color = (k.x, k.y, k.z, 1)
        h = 0.0
        for e in eyes: h = max(h, 0.95 * smooth(0.075, 0.020, (co - e).length) * (1.15 - ao))
        h = max(h, 0.8 * smooth(0.13, 0.03, (co - MOUTH).length) * (1.1 - ao), 0.9 * smooth(0.06, 0.015, (co - NOSE).length) * (1.1 - ao))
        h = max(h, 0.95 * smooth(0.135, 0.080, (co - BREACH).length) * (0.35 + 0.65 * (1 - ao)))
        if not tail:
            _, i, d = kd.find(co)
            fade = 1 - 0.6 * smooth(0.08, 0.30, (co - BREACH).length)
            h = max(h, smooth(0.0065, 0.0020, d) * fade)
        else: h = max(h, 0.55 * smooth(0.30, 0.10, (co - Vector((0, 0.05, -0.05))).length) * (1.1 - ao))
        g.value = min(1.0, max(0.0, h))
    for p in me.polygons: p.use_smooth = True
for o, bone in parts: dress(o, bone is not None)

# ---------- into shards ----------
me = skull.data
normals = [v.normal.copy() for v in me.vertices]
me.normals_split_custom_set_from_vertices(normals)   # the cuts must not show while it is whole
ids = [d.value for d in me.attributes['shard'].data]
for k, bone in enumerate(BONES):
    if k not in ids: continue
    c = skull.copy(); c.data = me.copy(); mech.objects.link(c); c.name = f'{bone}|shard'
    bm = bmesh.new(); bm.from_mesh(c.data); bm.faces.ensure_lookup_table()
    keep = bm.faces.layers.int['shard']
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if f[keep] != k], context='FACES')
    bm.to_mesh(c.data); bm.free()
    c.location = CENTRE
bpy.data.objects.remove(skull, do_unlink=True)
for o, bone in parts[1:]:
    for c in list(o.users_collection): c.objects.unlink(o)
    mech.objects.link(o); o.name = f'{bone}|vertebrae'; o.location = CENTRE
clear_work()
# Its eyes: two hot coals deep in the sockets.
for e, s in zip(eyes, 'LR'):
    o = ball('eye' + s, Vector(), 0.019, 1.25, 0.8, 0.75); o.location = CENTRE + e + Vector((0, 0.008, 0))
    for c in list(o.users_collection): c.objects.unlink(o)
    mech.objects.link(o); o.name = f'pelvis|eye{s}'; G['plain'](o, 'ventglow')
# Sculpted at 1.45 times the source, then grown to the size that makes a fair target in flight.
for o in mech.objects:
    off = o.location - CENTRE
    for v in o.data.vertices: v.co = (v.co + off) * GROW
    o.location = CENTRE
bpy.context.view_layer.update()

print('EYES', [tuple(round(c, 3) for c in e) for e in eyes])
for o in mech.objects:
    pts = [o.matrix_world @ v.co for v in o.data.vertices]
    print('PART', o.name, len(o.data.polygons), [round(min(p[i] for p in pts), 3) for i in range(3)], [round(max(p[i] for p in pts), 3) for i in range(3)])
for o in bpy.context.view_layer.objects: o.select_set(False)
for o in mech.objects: o.select_set(True)
bpy.ops.export_scene.gltf(filepath=os.path.join(HERE, 'homunculus-parts.glb'), use_selection=True, export_format='GLB',
                          export_vertex_color='ACTIVE', export_attributes=True, export_apply=True)

if '--preview' in argv:
    out = argv[argv.index('--preview') + 1]; os.makedirs(out, exist_ok=True)
    # The heat shown as colour: the matcap knows nothing of emission.
    for o in mech.objects:
        g, c = o.data.attributes.get('_glow'), o.data.color_attributes.get('Col')
        if not g or not c: continue
        for a, b in zip(c.data, g.data): a.color = (a.color[0] + 1.6 * b.value, a.color[1] + 0.5 * b.value, a.color[2], 1)
    scene.render.engine = 'BLENDER_WORKBENCH'; sh = scene.display.shading; sh.light = 'MATCAP'; sh.color_type = 'VERTEX'
    scene.render.resolution_x = scene.render.resolution_y = 640
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam')); scene.collection.objects.link(cam); scene.camera = cam
    cam.data.type = 'ORTHO'; cam.data.ortho_scale = 0.66
    aim = CENTRE + Vector((0, 0.06, -0.01))
    for label, yaw, up in (('front', 0, .1), ('q', 38, .2), ('side', 90, .1), ('back', 205, .35), ('top', 20, 1.6)):
        a = math.radians(yaw); d = Vector((math.sin(a), -math.cos(a), up)).normalized()
        cam.location = aim + d * 3; cam.rotation_euler = (-d).to_track_quat('-Z', 'Y').to_euler()
        scene.render.filepath = os.path.join(out, label + '.png'); bpy.ops.render.render(write_still=True)
