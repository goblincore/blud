# scripts/model_goblin_arm.py: builds the FPV goblin arms and exports
# public/assets/lab/goblin-arm.glb. Run headless:
#
#   /opt/homebrew/bin/blender -b -noaudio -P scripts/model_goblin_arm.py
#
# Prints "[goblin-arm] OK" or "[goblin-arm] FAIL: ..." and exits 1 on failure.
# Same pattern as model_grapeshot_shorty.py: build, export, RE-IMPORT and
# verify the runtime contract, gate, then render evidence. Writes only to
# docs/dev-notes/2026-09-04-fpv-goblin-arms/ (no tracked file elsewhere).
#
# FRAME (Blender space, before export): the hand centre is the origin and the
# arm runs along +Z toward the elbow. glTF Y-up export maps Blender +Z to glTF
# +Y, which is the local +Y game-arms.ts aims at the elbow anchor. Dorsal --
# the back of the hand, knuckles, rivets, watch -- is Blender -Y, which lands
# on Three +Z: the side armBasis() turns toward the camera.
#
# The left arm is authored; the right is the same build with x negated
# (build_arm(sx=-1)) so nothing is mirrored by a negative scale, which flips
# winding on export. The watch exists on the left only.
import bpy, bmesh, math, sys, os
from mathutils import Vector

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_GLB   = os.path.join(REPO_ROOT, "public", "assets", "lab", "goblin-arm.glb")
KIT_GLB   = os.path.join(REPO_ROOT, "assets-source", "goblin-hands", "goblin-hands.glb")   # merge-kit-hands.ts's source
NOTES_DIR = os.path.join(REPO_ROOT, "docs", "dev-notes", "2026-09-04-fpv-goblin-arms")
os.makedirs(NOTES_DIR, exist_ok=True)

# ---- numbers ---------------------------------------------------------------
HAND_R   = 0.046          # == GOBLIN_SKIN.handRadius; loadHold() depends on it
WRIST_Z, ELBOW_Z = 0.055, 0.235
WRIST_R, FORE_R0, FORE_R1, ELBOW_R = 0.034, 0.036, 0.042, 0.046
# THE UPPER ARM is its own node (Upper_L/R) rooted at the elbow and aimed by
# the runtime at a shoulder anchor behind the camera -- a two-bone arm, like
# every FPV rig (owner: "most FPV rigs are full upper arm / lower arm and
# hand"). The one-piece stick it replaces showed its far end at extreme view
# pitch. UPPER_IK_LEN is what the IK uses; the MESH overshoots it so that,
# straight or bent, it always runs past the shoulder and out of frame.
UPPER_IK_LEN, UPPER_MESH_LEN = 0.30, 0.46
UPPER_R0, UPPER_R1, SHOULDER_R = 0.042, 0.052, 0.060
BRACER_Z0, BRACER_Z1 = 0.075, 0.180
STRAP_Z = (0.100, 0.155)
TILE_M   = 0.042          # one tile of the generated skin maps per 42 mm of arm (finer grain, owner)
TRI_CAP  = 20000          # Includes two alternate left-hand poses; only one is drawn at a time.

REQUIRED_NODES = ["Arm_L", "Arm_R", "Hand_L", "Hand_R", "Grip_L", "Grip_R", "Wrist_L", "Wrist_R",
                  "Elbow_L", "Elbow_R", "Upper_L", "Upper_R", "Shoulder_L", "Shoulder_R",
                  "Watch_Screen", "handgrip_L", "GripBar_L"]

for o in list(bpy.data.objects):
    bpy.data.objects.remove(o, do_unlink=True)
col = bpy.data.collections.new('Arm'); bpy.context.scene.collection.children.link(col)

def M(n, base, met, rough):
    m = bpy.data.materials.new(n); m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = base
    b.inputs["Metallic"].default_value = met
    b.inputs["Roughness"].default_value = rough
    return m
MATS = {
    'Skin':      M('Skin',      (0.34, 0.44, 0.19, 1),   0.0, 0.42),   # goblin.blob palette
    'Leather':   M('Leather',   (0.14, 0.09, 0.06, 1),   0.0, 0.75),
    'Steel':     M('Steel',     (0.205, 0.215, 0.245, 1), 1.0, 0.22),  # == model_grapeshot_shorty.py
    'Brass':     M('Brass',     (0.62, 0.44, 0.16, 1),   1.0, 0.28),   # == model_grapeshot_shorty.py
    'Band':      M('Band',      (0.035, 0.035, 0.04, 1), 0.0, 0.60),
    'WatchBody': M('WatchBody', (0.06, 0.06, 0.07, 1),   0.6, 0.35),
    'Screen':    M('Screen',    (0.02, 0.03, 0.04, 1),   0.0, 0.20),
    # Claw tips: old yellowed horn, glossier than the skin so they catch the torch.
    'Claw':      M('Claw',      (0.30, 0.25, 0.15, 1),   0.0, 0.28),
}

# ---- mesh helpers ---------------------------------------------------------
def sphere(r, segs=24, rings=16):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=segs, v_segments=rings, radius=r)
    me = bpy.data.meshes.new('s'); bm.to_mesh(me); bm.free(); return me

def frustum(r0, r1, d, segs=24):
    """r0 at -d/2, r1 at +d/2, along local Z, capped."""
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=segs,
                          radius1=r0, radius2=r1, depth=d)
    me = bpy.data.meshes.new('f'); bm.to_mesh(me); bm.free(); return me

def lathe(profile, segs=28, name='lathe'):
    """A closed (r, z) polygon spun about local Z. Outer edge listed going up,
    inner edge coming back down gives a hollow band WITH thickness -- the
    cuff, straps, lip plate and watch band are all this."""
    bm = bmesh.new(); rings = []
    for (r, z) in profile:
        rings.append([bm.verts.new((r * math.cos(2 * math.pi * i / segs),
                                    r * math.sin(2 * math.pi * i / segs), z))
                      for i in range(segs)])
    n = len(profile)
    for j in range(n):
        a, b = rings[j], rings[(j + 1) % n]
        for i in range(segs):
            k = (i + 1) % segs
            bm.faces.new((a[i], a[k], b[k], b[i]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    me = bpy.data.meshes.new(name); bm.to_mesh(me); bm.free(); return me

def box(sx, sy, sz):
    bm = bmesh.new(); bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=(sx, sy, sz), verts=bm.verts)
    me = bpy.data.meshes.new('b'); bm.to_mesh(me); bm.free(); return me

def plane_uv(w, h):
    """One quad in the XZ plane facing -Y (dorsal), UVs 0..1 -- the watch
    screen. game-arms.ts maps a canvas straight onto it."""
    bm = bmesh.new(); uv = bm.loops.layers.uv.new('UVMap')
    v = [bm.verts.new(p) for p in ((-w/2, 0, -h/2), (w/2, 0, -h/2), (w/2, 0, h/2), (-w/2, 0, h/2))]
    f = bm.faces.new(v)
    for l, st in zip(f.loops, ((0, 0), (1, 0), (1, 1), (0, 1))):
        l[uv].uv = st
    bm.normal_update()
    if f.normal.y > 0:
        bmesh.ops.reverse_faces(bm, faces=[f])
    me = bpy.data.meshes.new('screen'); bm.to_mesh(me); bm.free(); return me

def cyl_uv(obj, tile=TILE_M):
    """Cylindrical UVs about local Z: u around, v along, one tile per `tile`
    metres. The wrap seam is fixed PER FACE (a quad may not span u 0.98 ->
    0.02, or the whole map streaks backward across it). The generated maps
    tile, so the seam itself is invisible. A skin mesh WITHOUT UVs samples one
    texel -- flat green, the thing this asset exists to remove -- and the gate
    below rejects it."""
    bm = bmesh.new(); bm.from_mesh(obj.data)
    uv = bm.loops.layers.uv.verify()
    for f in bm.faces:
        us = []
        for l in f.loops:
            x, y, z = l.vert.co
            us.append((math.atan2(y, x) / (2 * math.pi)) % 1.0)
            l[uv].uv = (0.0, z / tile)
        if max(us) - min(us) > 0.5:
            us = [u + 1.0 if u < 0.5 else u for u in us]
        for l, u in zip(f.loops, us):
            l[uv].uv = (u, l[uv].uv.y)
    bm.to_mesh(obj.data); bm.free()

def put(me, name, mat, parent, loc=(0, 0, 0), rot=(0, 0, 0), bevel=0.0, segs=2,
        smooth=True, uv=False):
    o = bpy.data.objects.new(name, me); col.objects.link(o)
    o.location = loc; o.rotation_euler = rot; o.parent = parent
    bpy.context.view_layer.objects.active = o
    if bevel:
        b = o.modifiers.new('bv', 'BEVEL'); b.width = bevel; b.segments = segs
        b.limit_method = 'ANGLE'; b.angle_limit = math.radians(32)
        bpy.ops.object.modifier_apply(modifier='bv')
    o.data.materials.append(MATS[mat])
    if smooth:
        for p in o.data.polygons: p.use_smooth = True
    if uv:
        cyl_uv(o)
    return o

def locator(name, parent, loc):
    e = bpy.data.objects.new(name, None); col.objects.link(e)
    e.location = loc; e.empty_display_size = 0.01; e.parent = parent
    return e

# ---- the hand ---------------------------------------------------------------
# BONY GOBLIN HAND (owner, 2026-10-24: "not realistic but fits the character
# ... bony skinny long fingers"), replacing the orb. Stylised, not anatomical:
# a small flat palm, four long thin digits whose joints are BALLS fatter than
# the shafts between them (the blob's "a shaft alone reads as a pipe" rule,
# at finger scale: the knuckle bulge is what reads as bony), a two-joint
# thumb, and a horn claw on every tip. One static loose-grip curl, round a
# ~32 mm bar across the palm, which is what the hand does on every weapon.
#
# Authored in the UNMIRRORED frame (origin = hand centre, fingers toward -Z,
# palmar +Y, dorsal -Y, thumb toward +X, the inner side opposite the
# buckles); every point goes through P() so the left hand is a true mirror.
# HAND_SIZE scales the finished hand about its centre. Everything below is authored at 1.0; at 1.0 the palm (58 mm)
# came out narrower than the 72 mm forearm and read small in the reload's shove (owner, 2026-10-24: "his hand looks a
# bit small"). The orb it replaced was 92 mm across.
HAND_SIZE = 1.4
PALM = (0.029, 0.012, 0.030)      # half-extents x (across), y (thick), z (long)
# (x at the knuckle line, splay deg, segment lengths, curl deg per joint)
FINGERS = (
    (+0.0205, +8, (0.035, 0.028, 0.022), (34, 52, 30)),   # index
    (+0.0068, +2, (0.039, 0.031, 0.024), (38, 55, 32)),   # middle, the longest
    (-0.0068, -4, (0.036, 0.029, 0.022), (42, 58, 34)),   # ring
    (-0.0205, -11, (0.029, 0.023, 0.018), (48, 62, 36)),  # little
)
# The thumb's three segment directions (grip: swings across the front of the bar and hooks over the curled index).
THUMB = ((-0.30, 0.62, -0.72), (-0.78, 0.45, -0.43), (-0.90, 0.10, -0.42))

# THE FPV GRIPS (owner, 2026-10-24). FINGERS above is the RELAXED loose curl the third-person kit hands keep
# (exported apart, KIT_GLB). In first person each hand has a job, so each gets its own pose:
#  * FIST, the right hand (the shotgun's grip, the axe and flail hafts): a tight curl. The loose one floated a ~45 mm
#    gap round a 17 mm haft, and the haft read as impaling the palm.
#  * FORE, the left hand under the fore-end: a cradle, palm up, the fingers wrapping the far (right) side and the THUMB
#    running forward along the near (left) flank with its claw out -- the one digit the camera sees ("cool to see the
#    thumbnail claw off the left side of the gun").
# Each hand's curl centre is exported as a `Grip_<tag>` locator (grip_centre); the runtime seats the held thing there.
FINGERS_FIST = (
    (+0.0205, +6, (0.035, 0.028, 0.022), (70, 95, 70)),
    (+0.0068, +2, (0.039, 0.031, 0.024), (72, 96, 72)),
    (-0.0068, -3, (0.036, 0.029, 0.022), (75, 98, 74)),
    (-0.0205, -8, (0.029, 0.023, 0.018), (78, 100, 76)),
)
FINGERS_FORE = (   # FLAT under the fore-end, wrapping its far edge: measured in the hand frame the wood is ~14 cm
    (+0.0205, +2, (0.035, 0.028, 0.022), (6, 18, 55)),    # across and 46 mm thick, so a real curl drove the fingers
    (+0.0068, +0, (0.039, 0.031, 0.024), (5, 16, 55)),    # into it (clip sweep, 2026-10-25); splay kept small and the
    (-0.0068, -1, (0.036, 0.029, 0.022), (6, 18, 57)),    # tips wrapped down onto the edge, not standing up past it
    (-0.0205, -3, (0.029, 0.023, 0.018), (8, 20, 60)),    # ("a little too wide/loose", owner 2026-10-25)
)
THUMB_FORE = ((0.70, 0.55, 0.15), (0.80, 0.55, 0.10), (0.80, 0.60, 0.00))   # forward and up the near flank, claw out
# The FORE pose has no curl to centre on: its Grip_L is where the fore-end's axis sits when the palm lies flat on its
# underside (authored frame: x 0, palmar, distal; scaled by HAND_SIZE like grip_centre).
GRIP_FORE = (0.0, 0.0314, -0.0286)

# THE SHELL-HOLD POSE (owner, 2026-10-24): the reload's cover-and-shove (game-viewmodel.ts coverRoll). The fore hand
# comes up already palm-down over the open tubes, the two fresh cases under it, and shoves them in. So this is a
# CUPPED open hand that covers the mouths, the fingers draping over the breech. Built as its own mesh, `handhold_L`
# (the fore hand only), which game-arms.ts shows instead of `hand_L` while the reload is carrying.
FINGERS_HOLD = (   # a FLAT cup: the fingers lie forward over the barrels, curled only at the tips (more and they
    (+0.0205, +6, (0.035, 0.028, 0.022), (8, 14, 18)),    # drooped into the bores while it pushed -- playtest 2026-10-25)
    (+0.0068, +1, (0.039, 0.031, 0.024), (6, 12, 18)),
    (-0.0068, -5, (0.036, 0.029, 0.022), (8, 14, 20)),
    (-0.0205, -12, (0.029, 0.023, 0.018), (12, 18, 22)),
)
THUMB_HOLD = ((0.35, 0.35, -0.87), (0.05, 0.55, -0.83), (-0.25, 0.60, -0.76))
# Two stand-in cases cradled in the cup, in the LEFT arm's Blender frame at final size (centre, hull axis), for the
# evidence render only (cylinders made after the export, never shipped -- see the render block).
HOLD_CASES = (((0.0, 0.030, -0.0255), (1.0, 0.0, 0.0)),
              ((0.0, 0.030, 0.0095), (1.0, 0.0, 0.0)))
CASE_R, CASE_LEN = 0.0172, 0.070        # == game-viewmodel.ts SHELL_RADIUS_M / SHELL_LEN_M

DIGIT_R  = (0.0056, 0.0048, 0.0040, 0.0029)   # shaft radius at base, joint 1, joint 2, tip
JOINT_R  = (0.0076, 0.0065, 0.0055)           # knuckle balls: MCP, PIP, DIP -- proud of the shafts
CLAW_LEN, CLAW_CURL = 0.014, 14

def seg_part(p0, p1, r0, r1, name, mat, parent, segs=8):
    """A tapered shaft from p0 (radius r0) to p1 (radius r1)."""
    a, b = Vector(p0), Vector(p1)
    d = b - a
    rot = Vector((0, 0, 1)).rotation_difference(d.normalized()).to_euler()
    return put(frustum(r0, r1, d.length, segs), name, mat, parent, loc=(a + b) / 2, rot=rot, uv=True)

def paint_hand(palm, parts, sx, fingers):
    """Bake broad anatomical colour into the FPV skin, beneath the repeating pores.
    Paint before the join so the same vertices carry the folds through each morph.
    """
    for obj in [palm] + parts:
        if obj.data.materials[0] != MATS['Skin']:
            continue
        paint = obj.data.color_attributes.new(name='SkinTone', type='BYTE_COLOR', domain='POINT')
        # cyl_uv gives every part one turn. Repeat whole tiles on wider
        # pads to keep the pores round and the wrap seam continuous.
        turns = 5 if obj == palm else 3 if obj.name.startswith(('thenar', 'heel')) else 1
        if turns > 1:
            for loop in obj.data.uv_layers.active.data:
                loop.uv.x *= turns
        rotation = obj.rotation_euler.to_matrix()
        for v in obj.data.vertices:
            # Across each digit the sides face neighbouring fingers. Preserve a
            # narrow dark valley between them even under the frontal lamp.
            n = rotation @ v.normal
            edge = abs(n.x)
            tone, warmth = .87, 0.
            if obj == palm:
                x, y, z = v.co
                if y < 0:
                    # Dorsal tendons fan out towards the four knuckles.
                    fan = .55 + .45 * min(1., max(0., (.018 - z) / .044))
                    d = min(abs(sx * x - k * fan) for k, *_ in fingers)
                    tone = .38 + .59 * math.exp(-(d / .0046)**2)
                    warmth = .22 * math.exp(-((z + .023) / .010)**2)
            elif obj.name.startswith(('k', 'f')):
                tone = .78 - .65 * edge**1.4
                if obj.name.startswith('k'):
                    tone += .12 * (1. - edge)
                    warmth = (1. - edge**2) * .59
            elif obj.name.startswith('m'):
                tone, warmth = .96, .09
            elif obj.name.startswith('t') and not obj.name.startswith('thenar'):
                tone = .31 + .67 * abs(n.y)**1.5
                warmth = .46 if obj.name.startswith('tk') else .13
            paint.data[v.index].color = (tone + warmth, tone - .25 * warmth, tone - .45 * warmth, 1.)

def build_hand(sx, tag, root, fingers=FINGERS, thumb=THUMB, name=None, bulk=1.0, thumb_root=None, thumb_reach=1.0):
    from mathutils import Quaternion
    P = lambda v: Vector((sx * v[0], v[1], v[2]))
    parts = []
    from mathutils import Matrix
    # Keep the curl centreline and fingertip contacts fixed as the grip thickens.
    extra = bulk - 1.0
    joint = [r * bulk for r in JOINT_R]
    digit = [r * bulk for r in DIGIT_R]
    pm = sphere(1.0, 20, 14)
    pm.transform(Matrix.Diagonal((PALM[0] * (1 + .65 * extra), PALM[1] * bulk, PALM[2] * (1 + .35 * extra), 1.0)))
    palm = put(pm, name or f'hand_{tag}', 'Skin', root, uv=True)
    i = 0
    for (kx, splay, lens, curls) in fingers:
        # The knuckle sits on the palm's distal rim, a touch dorsal so the MCP
        # ball humps the back of the hand like a bony fist.
        p = Vector((kx, -0.002, -PALM[2] * 0.86))
        q = Quaternion((0, 1, 0), math.radians(-splay))      # fan in the palm plane
        lateral = q @ Vector((1, 0, 0))
        parts.append(put(sphere(joint[0], 10, 7), f'k{i}0_{tag}', 'Skin', root, loc=P(p), uv=True))
        # Metacarpal ridge: a thin bone under the skin from the wrist end of
        # the palm to this knuckle, on the dorsal face -- the bony back.
        m0 = Vector((kx * 0.55, -PALM[1] * bulk * 0.80, PALM[2] * 0.55))
        parts.append(seg_part(P(m0), P(p + Vector((0, -0.002, 0))), 0.0034, 0.0046, f'm{i}_{tag}', 'Skin', root, segs=6))
        for j, (ln, c) in enumerate(zip(lens, curls)):
            q = Quaternion(lateral, math.radians(c)) @ q      # curl toward the palm (+Y)
            nxt = p + q @ Vector((0, 0, -ln))
            parts.append(seg_part(P(p), P(nxt), digit[j], digit[j + 1], f'f{i}{j}_{tag}', 'Skin', root))
            if j < 2:
                parts.append(put(sphere(joint[j + 1], 8, 6), f'k{i}{j + 1}_{tag}', 'Skin', root, loc=P(nxt), uv=True))
            p = nxt
        q = Quaternion(lateral, math.radians(CLAW_CURL)) @ q
        tip = p + q @ Vector((0, 0, -CLAW_LEN))
        parts.append(seg_part(P(p), P(tip), digit[3] * 0.95, 0.0005, f'c{i}_{tag}', 'Claw', root, segs=8))
        i += 1
    # THUMB: rooted low on the palmar side at the thumbward edge, it swings
    # across the front of the grip and hooks over the curled index.
    t0 = Vector(thumb_root or (PALM[0] * 0.80, 0.007, 0.006))
    t1 = t0 + Vector(thumb[0]).normalized() * (0.030 * thumb_reach)
    t2 = t1 + Vector(thumb[1]).normalized() * (0.024 * thumb_reach)
    t3 = t2 + Vector(thumb[2]).normalized() * CLAW_LEN
    # Tuck the support thumb back without thinning its pad or knuckle.
    thumb_bulk = bulk * max(1.0, thumb_reach)
    # Keep a smooth taper through the longer firing thumb's first joint.
    parts.append(put(sphere(0.0095 * thumb_bulk, 10, 8), f't0_{tag}', 'Skin', root, loc=P(t0), uv=True))
    parts.append(seg_part(P(t0), P(t1), 0.0078 * thumb_bulk, 0.0062 * bulk, f't1_{tag}', 'Skin', root))
    parts.append(put(sphere(joint[1], 10, 8), f'tk_{tag}', 'Skin', root, loc=P(t1), uv=True))
    parts.append(seg_part(P(t1), P(t2), 0.0062 * bulk, digit[3], f't2_{tag}', 'Skin', root))
    parts.append(seg_part(P(t2), P(t3), digit[3] * 0.95, 0.0005, f'tc_{tag}', 'Claw', root, segs=8))
    if extra > 0:
        # Thumb pad and heel bridge the thumb root to the cuff. All pump
        # poses need identical topology for the shell-carry morphs.
        for label, centre, radii in [('thenar', (.019, .003, .010), (.015, .015, .020)),
                                     ('heel', (.002, -.001, .021), (.026, .017, .018))]:
            pad = sphere(1.0, 14, 10)
            pad.transform(Matrix.Diagonal((*radii, 1.0)))
            parts.append(put(pad, label, 'Skin', root, loc=P(centre), uv=True))
    if not (name or '').startswith('kithand_'):
        paint_hand(palm, parts, sx, fingers)
    # One mesh (`hand_<tag>`, or the pose's own name): the verify gate and the runtime see one fist.
    with bpy.context.temp_override(active_object=palm, object=palm,
                                   selected_objects=[palm] + parts,
                                   selected_editable_objects=[palm] + parts):
        bpy.ops.object.join()
    # Scale the joined hand about its centre, and its UVs by the same factor so the skin grain keeps its size per metre
    # (cyl_uv ran on the unscaled parts).
    from mathutils import Matrix as _M
    palm.data.transform(_M.Scale(HAND_SIZE, 4))
    for loop_uv in palm.data.uv_layers.active.data:
        loop_uv.uv = (loop_uv.uv[0], loop_uv.uv[1] * HAND_SIZE)
    return palm

def grip_centre(fingers):
    """The centre of a pose's finger curl, in the authored hand frame at HAND_SIZE (x 0: the curl runs across the
    palm). A least-squares circle through every finger joint in the (palmar, distal) plane -- the same chain build_hand
    walks -- which is where a held bar's axis sits."""
    import numpy as np
    pts = []
    for (kx, splay, lens, curls) in fingers:
        y, z, ang = -0.002, -PALM[2] * 0.86, 0.0
        pts.append((y, z))
        for ln, c in zip(lens, curls):
            ang += math.radians(c)
            y += math.sin(ang) * ln; z -= math.cos(ang) * ln
            pts.append((y, z))
    P = np.array(pts)
    c = np.linalg.lstsq(np.c_[2 * P, np.ones(len(P))], (P ** 2).sum(1), rcond=None)[0]
    return (0.0, float(c[0]) * HAND_SIZE, float(c[1]) * HAND_SIZE)

# ---- the arm ----------------------------------------------------------------
def fore_r(z):
    """Forearm radius at height z: a taper from the wrist to the elbow."""
    return FORE_R0 + (FORE_R1 - FORE_R0) * (z - WRIST_Z) / (ELBOW_Z - WRIST_Z)

def build_arm(sx, tag, watch):
    root = bpy.data.objects.new(f'Arm_{tag}', None); col.objects.link(root)
    P = lambda x, y, z: (sx * x, y, z)

    # SKIN. Ball joints on purpose (the blob's stylisation: "a shaft alone
    # reads as a pipe"), radii up from the blob's 0.028 shaft per the owner.
    # The hand was the blob's plain orb until 2026-10-24; now the bony hand.
    pose = (FINGERS_FORE, THUMB_FORE) if watch else (FINGERS_FIST, THUMB)   # watch == the fore (left) arm
    build_hand(sx, tag, root, *pose)
    grip = tuple(c * HAND_SIZE for c in GRIP_FORE) if watch else grip_centre(pose[0])
    locator(f'Grip_{tag}', root, grip)
    if watch:   # the fore (left) arm carries the shells in the reload
        build_hand(sx, tag, root, FINGERS_HOLD, THUMB_HOLD, name=f'handhold_{tag}')
        # A separate closed grip for narrow transverse handles such as the chainsaw.
        # The shotgun fore-end pose is deliberately open and cannot wrap a bar.
        build_hand(sx, tag, root, FINGERS_FIST, THUMB, name='handgrip_L')
        locator('GripBar_L', root, grip_centre(FINGERS_FIST))
    put(sphere(WRIST_R, 16, 12), f'wrist_{tag}', 'Skin', root, loc=(0, 0, WRIST_Z), uv=True)
    put(frustum(FORE_R0, FORE_R1, ELBOW_Z - WRIST_Z, 24), f'forearm_{tag}', 'Skin', root,
        loc=(0, 0, (WRIST_Z + ELBOW_Z) / 2), uv=True)
    put(sphere(ELBOW_R, 16, 12), f'elbow_{tag}', 'Skin', root, loc=(0, 0, ELBOW_Z), uv=True)
    # UPPER ARM: a child node at the elbow, mesh along its local +Z, with a
    # shoulder ball at the far end. The runtime aims this node at the
    # shoulder anchor; the elbow ball above covers the joint at any bend.
    upper = bpy.data.objects.new(f'Upper_{tag}', None); col.objects.link(upper)
    upper.location = (0, 0, ELBOW_Z); upper.parent = root
    put(frustum(UPPER_R0, UPPER_R1, UPPER_MESH_LEN, 20), f'upperarm_{tag}', 'Skin', upper,
        loc=(0, 0, UPPER_MESH_LEN / 2), uv=True)
    put(sphere(SHOULDER_R, 16, 12), f'shoulder_{tag}', 'Skin', upper, loc=(0, 0, UPPER_MESH_LEN), uv=True)
    locator(f'Shoulder_{tag}', upper, (0, 0, UPPER_IK_LEN))
    for i, (x, y, z, r) in enumerate(((-0.030, -0.036, 0.070, 0.0038), (0.026, -0.042, 0.150, 0.0034))):
        put(sphere(r, 8, 6), f'uwart{i}_{tag}', 'Skin', upper, loc=P(x, y, z), uv=True)
    # Warts: on the hand, the wrist, and between bracer and elbow -- never
    # under the cuff, where they would be hidden geometry for nothing.
    # WARTS -- on the ARM, not the fist (owner: "warts are cool but make more
    # sense on the arm than the hand"): one above the band, three between
    # bracer and elbow, and two on the upper arm (in the Upper node's frame,
    # placed after it exists below).
    for i, (x, y, z, r) in enumerate(((0.024, -0.026, 0.066, 0.0032),
                                      (-0.031, 0.016, 0.192, 0.0040), (0.014, -0.043, 0.212, 0.0036),
                                      (0.036, 0.020, 0.224, 0.0030))):
        put(sphere(r, 8, 6), f'wart{i}_{tag}', 'Skin', root, loc=P(x, y, z), uv=True)

    # BRACER: leather cuff, steel lip at the wrist end, two straps with brass
    # buckles on the OUTER face (-X for the left arm; sx mirrors it), six
    # brass rivets along the dorsal ridge.
    z0, z1 = BRACER_Z0, BRACER_Z1
    cuff = [(fore_r(z0) + 0.007, z0), (fore_r(0.100) + 0.008, 0.100), (fore_r(0.130) + 0.009, 0.130),
            (fore_r(0.155) + 0.009, 0.155), (fore_r(z1) + 0.008, z1),
            (fore_r(z1) + 0.001, z1), (fore_r(z0) + 0.001, z0)]
    put(lathe(cuff, 28, 'cuff'), f'bracer_{tag}', 'Leather', root)
    lr = fore_r(z0)
    put(lathe([(lr + 0.009, z0 - 0.001), (lr + 0.009, z0 + 0.003), (lr + 0.001, z0 + 0.003), (lr + 0.001, z0 - 0.001)],
              28, 'lip'), f'lip_{tag}', 'Steel', root)
    for k, zs in enumerate(STRAP_Z):
        r = fore_r(zs) + 0.008
        put(lathe([(r + 0.0035, zs - 0.006), (r + 0.0035, zs + 0.006), (r - 0.001, zs + 0.006), (r - 0.001, zs - 0.006)],
                  28, 'strap'), f'strap{k}_{tag}', 'Leather', root)
        put(box(0.003, 0.012, 0.008), f'buckle{k}_{tag}', 'Brass', root, loc=P(-(r + 0.005), 0, zs),
            bevel=0.0006, smooth=False)
        put(box(0.0045, 0.0015, 0.010), f'pin{k}_{tag}', 'Brass', root, loc=P(-(r + 0.006), 0, zs),
            bevel=0, smooth=False)
    # CHROME SPIKE STUDS (owner: "instead of small brass dots maybe chrome
    # spikes"): three rows -- the dorsal ridge and +-32 deg either side --
    # of four steel cones each, between the two straps, base on the cuff,
    # tips 10 mm proud. A cone's local +Z is rotated onto the outward radial.
    SPIKE_H, SPIKE_R = 0.010, 0.0035
    for row, ang in enumerate((-32, 0, 32)):
        t = math.radians(-90 + ang)          # -90 deg = dorsal (-Y)
        ox, oy = math.cos(t), math.sin(t)    # outward unit radial in XY
        for k, zs in enumerate((0.112, 0.124, 0.136, 0.148)):
            rc = fore_r(zs) + 0.009 + SPIKE_H / 2
            put(frustum(SPIKE_R, 0.0006, SPIKE_H, 10), f'spike{row}{k}_{tag}', 'Steel', root,
                loc=P(ox * rc, oy * rc, zs), rot=(math.radians(90), 0, t + math.radians(90)),
                bevel=0, smooth=True)

    # SMARTWATCH, left wrist only: silicone band round the wrist ball, a
    # rounded-square body on the dorsal side, the screen a separate quad with
    # clean 0..1 UVs so a canvas maps onto it straight.
    if watch:
        zb = 0.050
        rb = math.sqrt(WRIST_R ** 2 - (zb - WRIST_Z) ** 2) + 0.0005   # on the wrist ball's surface
        put(lathe([(rb, zb - 0.004), (rb + 0.003, zb - 0.004), (rb + 0.003, zb + 0.004), (rb, zb + 0.004)],
                  28, 'band'), f'band_{tag}', 'Band', root)
        body_y = -(rb + 0.003 + 0.003)
        put(box(0.030, 0.006, 0.026), f'watchbody_{tag}', 'WatchBody', root, loc=(0, body_y, zb),
            bevel=0.0025, segs=3, smooth=False)
        put(plane_uv(0.024, 0.020), 'Watch_Screen', 'Screen', root, loc=(0, body_y - 0.0031, zb), smooth=False)

    locator(f'Hand_{tag}',  root, (0, 0, 0))
    locator(f'Wrist_{tag}', root, (0, 0, WRIST_Z))
    locator(f'Elbow_{tag}', root, (0, 0, ELBOW_Z))
    return root

def pose_key(hand, pose):
    key = hand.shape_key_add(name=pose.name, from_mix=False)
    for dst, src in zip(key.data, pose.data.vertices, strict=True):
        dst.co = src.co
    bpy.data.objects.remove(pose, do_unlink=True)

# blender -b --factory-startup -P scripts/model_goblin_arm.py -- --pistol-poses
# The service grip is deeper than a round haft. Reach into the guard with
# the index alone, and keep the thumb high on the backstrap.
if '--pistol-poses' in sys.argv:
    def pistol_hand(name, index, fan=5):
        fingers = (
            (+.0205, fan, (.035, .026, .018), index),
            (+.0063, 1, (.028, .033, .024), (30, 77, 77)),
            (-.0085, -2, (.028, .033, .023), (31, 76, 77)),
            (-.023, -5, (.027, .032, .021), (32, 75, 77)),
        )
        # Carry over the support palm, above and behind its thumbnail.
        thumb = ((.45, .87, -.26), (.18, .14, -.97), (.09, .025, -.99))
        return build_hand(1, 'R', None, fingers, thumb, name=name, bulk=1.39,
                          thumb_root=(.025, .013, .012), thumb_reach=1.085)

    hand = pistol_hand('pistol_hand', (16, 67, 68))
    hand.shape_key_add(name='Basis')
    pose_key(hand, pistol_hand('pull', (20, 81, 72)))
    # Straighten along the frame while the other hand works the action.
    pose_key(hand, pistol_hand('index', (16, 0, 0), fan=26))
    # Cup the firing fingers below the guard, with the thumb pointing
    # forward along the frame. Close tighter around a loose magazine.
    wrap = (
        (+.0186, 1, (.031, .029, .022), (32, 64, 56)),
        (+.0062, 0, (.034, .031, .024), (34, 64, 57)),
        (-.0062, -1, (.032, .029, .022), (36, 64, 58)),
        (-.0186, -3, (.027, .026, .018), (38, 64, 59)),
    )
    # Keep the lower knuckle outside the palm, then turn the pad inward
    # and run the claw along the side of the frame below the other thumb.
    forward = ((.38, .29, -.88), (.41, .46, -.82), (.34, .35, -.94))
    support = build_hand(-1, 'L', None, wrap, forward, name='pistol_support', bulk=1.14,
                         thumb_root=(.019, -.004, .010), thumb_reach=.88)
    # Roll the support palm down under the firing thumb. Compress the
    # entire upper edge toward the heel so the pad stays convex. Fade
    # out before the forward thumb joint and only shape the braced pose.
    for v in support.data.vertices:
        p = v.co
        heel = max(0., min(1., (p.z + .026) / .032))
        p.x += .25 * max(0., -p.x - .020) * heel
    support.data.update()
    support.shape_key_add(name='Basis')
    pose_key(support, build_hand(-1, 'L', None, FINGERS_FIST, THUMB, name='magazine', bulk=1.14))
    spread = ((-.22, .90, .33), (-.78, .61, .07), (-.88, .46, -.1))
    pose_key(support, build_hand(-1, 'L', None, FINGERS_HOLD, spread, name='open', bulk=1.14))
    catch = [(x, fan, lengths, curl) for (x, fan, lengths, _), curl in zip(FINGERS_FIST, (
        (39, 59, 6), (40, 63, 4), (39, 61, 5), (29, 61, 8),
    ))]
    clamp = ((-.64, .69, -.35), (-.94, .30, -.10), (-.99, .04, .12))
    pose_key(support, build_hand(-1, 'L', None, catch, clamp, name='catch', bulk=1.14))
    path = os.path.join(os.path.dirname(OUT_GLB), 'pistol-hand.glb')
    bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', export_yup=True, export_vertex_color='ACTIVE', export_morph=True)
    sys.exit(0)

# blender -b --factory-startup -P scripts/model_goblin_arm.py -- --machinegun-poses
# Keep the normal bar grip and open belt pinch. For the hammer strike, curl
# the claws toward the palm before wrapping the thumb outside the index.
if '--machinegun-poses' in sys.argv:
    def belt_hand(name, fingers, thumb):
        return build_hand(-1, 'L', None, fingers, thumb, name=name, bulk=1.24)

    # Leave space for the box and keep the index claw clear of the thumb pad.
    bar = [(x, fan, lengths, (70, 95, 103) if i == 0 else curl)
           for i, (x, fan, lengths, curl) in enumerate(FINGERS_FIST)]
    thumb = ((.51, .85, -.12), (.14, .78, -.61), (-.12, .52, -.85))
    hand = belt_hand('machinegun_hand', bar, thumb)
    hand.shape_key_add(name='Basis')
    pose_key(hand, belt_hand('open', FINGERS_HOLD, THUMB_HOLD))
    fist = [(x, fan, lengths, curl) for (x, _, lengths, _), fan, curl in zip(
        FINGERS_FIST, (-2, 0, 1, 3),
        ((67, 107, 94), (68, 108, 84), (69, 108, 83), (74, 102, 82)), strict=True)]
    # Take the thumb around the side first. A direct blend cuts through
    # the index knuckle as the fingers close.
    out = ((.57, .80, -.18), (-.09, .92, -.38), (-.40, .80, -.45))
    wrap = ((.41, .90, -.09), (-.79, .61, -.11), (-.98, .13, -.12))
    pose_key(hand, belt_hand('curl', fist, out))
    pose_key(hand, belt_hand('hammer', fist, wrap))
    path = os.path.join(os.path.dirname(OUT_GLB), 'machinegun-hand.glb')
    bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', export_yup=True, export_vertex_color='ACTIVE', export_morph=True)
    sys.exit(0)

# blender -b --factory-startup -P scripts/model_goblin_arm.py -- --pump-poses
# Standalone shape keys leave the other weapons' arm asset untouched. Each
# pose uses the original knuckles, finger lengths, claw taper and skin UVs.
if '--pump-poses' in sys.argv:
    def hand_pose(name, angles, thumb):
        fingers = [(x, spread, lengths, curl) for (x, _, lengths, _), (spread, curl)
                   in zip(FINGERS_FORE, angles, strict=True)]
        return build_hand(-1, 'L', None, fingers, thumb, name=name, bulk=1.36)

    hand = hand_pose('pump_hand',
                     [(5, (22, 68, 23)), (1, (20, 70, 27)), (-2, (22, 68, 26)), (-6, (20, 63, 32))],
                     ((.82, .57, .03), (.52, .85, .22), (.49, .69, .53)))
    # Sweep the heel back toward the elbow. Only the slide grip bends here,
    # so bake this before adding the straight carry and press poses. The
    # wrist marker drives the matching arm target during the same blend.
    heel = Vector((0.035, -0.006, -0.009))
    for vertex in hand.data.vertices:
        t = max(0.0, min(1.0, (vertex.co.z - 0.009) / (WRIST_Z - 0.009)))
        vertex.co.y *= 1.0 + 0.38 * t
        vertex.co += heel * (t * t * (3.0 - 2.0 * t))
    locator('PumpWrist_L', None, Vector((0, 0, WRIST_Z)) + heel)
    hand.shape_key_add(name='Basis')

    pose_key(hand, hand_pose('carry',
                       [(4, (15, 66, 50)), (0, (14, 68, 47)), (-4, (14, 68, 49)), (-7, (17, 62, 54))],
                       ((.75, -.04, -.66), (-.05, .47, -.88), (.20, .70, -.68))))
    pose_key(hand, hand_pose('press',
                       [(-6, (8, 45, 35)), (-12, (7, 43, 38)), (-17, (9, 44, 42)), (-23, (11, 50, 47))],
                       ((-.68, .22, -.70), (-.48, .71, -.55), (.15, .52, -.83))))
    path = os.path.join(os.path.dirname(OUT_GLB), 'pump-hand.glb')
    bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', export_yup=True, export_vertex_color='ACTIVE', export_morph=True)
    sys.exit(0)

ARM_L = build_arm(-1, 'L', watch=True)
ARM_R = build_arm(+1, 'R', watch=False)
bpy.context.view_layer.update()

# ---- export + verify ---------------------------------------------------------
def export_glb(path):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    bpy.ops.object.select_all(action='DESELECT')
    bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', export_apply=True,
                              export_yup=True, export_vertex_color='ACTIVE', export_extras=False)
    return os.path.getsize(path)

def verify_glb(path):
    """Re-import and assert the runtime contract game-arms.ts relies on."""
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    new = [o for o in bpy.data.objects if o not in before]
    base = lambda o: o.name.split('.')[0]
    names = {base(o) for o in new}
    tris = 0; no_uv = []; hand_dim = None
    def under(o, root):
        p = o.parent
        while p is not None:
            if base(p) == root: return True
            p = p.parent
        return False
    for o in new:
        if o.type != 'MESH': continue
        o.data.calc_loop_triangles(); tris += len(o.data.loop_triangles)
        mats = {m.name.split('.')[0] for m in o.data.materials if m}
        if 'Skin' in mats and not o.data.uv_layers:
            no_uv.append(o.name)
        if base(o) == 'hand_L':
            hand_dim = max(o.dimensions)
    screen = next((o for o in new if base(o) == 'Watch_Screen'), None)
    return {
        'tris': tris,
        'missing_nodes': sorted(set(REQUIRED_NODES) - names),
        'skin_without_uv': no_uv,
        'hand_dim': hand_dim,
        'screen_under_arm_l': bool(screen and under(screen, 'Arm_L')),
    }

size = export_glb(OUT_GLB)
info = verify_glb(OUT_GLB)

# THE KIT HANDS: the relaxed pose (FINGERS/THUMB) for the third-person goblin, as `kithand_L`/`kithand_R` in their
# own glb that scripts/merge-kit-hands.ts reads. Not a runtime asset, so it lives in assets-source.
for o in [o for o in bpy.data.objects if o not in set(col.objects)]:
    bpy.data.objects.remove(o, do_unlink=True)          # the verify re-import
kit_roots = []
for sx, tag in ((-1, 'L'), (+1, 'R')):
    kr = bpy.data.objects.new(f'KitArm_{tag}', None); col.objects.link(kr); kit_roots.append(kr)
    build_hand(sx, tag, kr, name=f'kithand_{tag}')
bpy.ops.object.select_all(action='DESELECT')
kit_objs = [o for o in col.objects if o in kit_roots or o.parent in kit_roots]
for o in kit_objs: o.select_set(True)
os.makedirs(os.path.dirname(KIT_GLB), exist_ok=True)
bpy.ops.export_scene.gltf(filepath=KIT_GLB, export_format='GLB', export_apply=True, export_yup=True,
                          export_extras=False, use_selection=True)
print(f"[goblin-arm] kit hands -> {KIT_GLB}")
for o in kit_objs:
    bpy.data.objects.remove(o, do_unlink=True)
print(f"[goblin-arm] exported {OUT_GLB} ({size} bytes)")
print(f"[goblin-arm] verify: {info}")
ok = True
if size > 1024 * 1024:
    print(f"[goblin-arm] FAIL: glb {size} bytes over 1 MB", file=sys.stderr); ok = False
if info['tris'] > TRI_CAP:
    print(f"[goblin-arm] FAIL: {info['tris']} tris over {TRI_CAP}", file=sys.stderr); ok = False
if info['missing_nodes']:
    print(f"[goblin-arm] FAIL: missing nodes {info['missing_nodes']}", file=sys.stderr); ok = False
if info['skin_without_uv']:
    print(f"[goblin-arm] FAIL: skin meshes without UVs {info['skin_without_uv']} -- "
          f"they would sample one texel and read flat", file=sys.stderr); ok = False
# The fist must stay inside the old orb's reach: loadHold() still places the
# shells by GOBLIN_SKIN.handRadius, so a hand much bigger than the orb would
# swallow them and a much smaller one would leave them floating.
# (The upper bound is loose since HAND_SIZE: a bigger fist covering more of the two cases during the shove is the
# point -- loadHold's own comment says the hand doing it should hide them.)
# 4.2x since the fore cradle went FLAT under the fore-end (183 mm, fingers straight). hand_L is no longer the hand that
# carries the shells (handhold_L is), so this is a sanity bound now, not loadHold's.
if info['hand_dim'] is None or not (1.2 * HAND_R <= info['hand_dim'] <= 4.2 * HAND_R):
    print(f"[goblin-arm] FAIL: hand extent {info['hand_dim']} outside "
          f"[{1.2 * HAND_R}, {4.2 * HAND_R}] (a sanity bound on the FPV hand's size)",
          file=sys.stderr); ok = False
if not info['screen_under_arm_l']:
    print("[goblin-arm] FAIL: Watch_Screen is not under Arm_L", file=sys.stderr); ok = False

if os.environ.get('GOBLIN_ARM_NO_RENDER') == '1':
    if not ok: sys.exit(1)
    print('[goblin-arm] OK')
    sys.exit(0)

# ---- render: a four-angle turntable of the LEFT arm --------------------------
# The imported copy is deleted first so the render shows the authored scene.
for o in list(bpy.data.objects):
    if o.name not in {ob.name for ob in col.objects}:
        bpy.data.objects.remove(o, do_unlink=True)
ARM_R.hide_render = True
for o in col.objects:
    if o.parent is ARM_R or (o.parent and o.parent.parent is ARM_R): o.hide_render = True
w = bpy.context.scene.world = bpy.data.worlds.new('W'); w.use_nodes = True
w.node_tree.nodes['Background'].inputs[0].default_value = (0.16, 0.17, 0.19, 1)
sun = bpy.data.objects.new('S', bpy.data.lights.new('S', 'SUN')); sun.data.energy = 3.5
sun.rotation_euler = (math.radians(52), 0, math.radians(38)); bpy.context.collection.objects.link(sun)
rim = bpy.data.objects.new('R', bpy.data.lights.new('R', 'AREA')); rim.data.energy = 260; rim.data.size = 2.0
rim.location = (-1.2, 1.1, 0.9); rim.rotation_euler = (math.radians(60), 0, math.radians(-135))
bpy.context.collection.objects.link(rim)
cam = bpy.data.objects.new('C', bpy.data.cameras.new('C')); bpy.context.collection.objects.link(cam)
bpy.context.scene.camera = cam
sc = bpy.context.scene; sc.render.engine = 'BLENDER_EEVEE'
sc.eevee.taa_render_samples = 64
sc.render.resolution_x = 860; sc.render.resolution_y = 640
HOLD_L = next(o for o in col.objects if o.name == 'handhold_L')
HOLD_L.hide_render = True   # the turntable shows the grip hand; the hold renders below swap them
next(o for o in col.objects if o.name == 'handgrip_L').hide_render = True
ctr = Vector((0, 0, 0.12)); R = 0.55
for n, (az, el) in enumerate(((-90, 10), (-30, 20), (40, 15), (150, 25))):
    a = math.radians(az); e = math.radians(el)
    cam.location = ctr + Vector((math.sin(a) * math.cos(e), -math.cos(a) * math.cos(e), math.sin(e))) * R
    cam.rotation_euler = (ctr - cam.location).to_track_quat('-Z', 'Y').to_euler()
    sc.render.filepath = os.path.join(NOTES_DIR, f'turntable-{n}.png')
    bpy.ops.render.render(write_still=True)
# Hand close-ups (the bony hand, 2026-10-24): back, side, palm.
ctr = Vector((0, 0, -0.050)); R = 0.26
for n, (az, el) in enumerate(((0, 15), (-90, 10), (180, 20))):
    a = math.radians(az); e = math.radians(el)
    cam.location = ctr + Vector((math.sin(a) * math.cos(e), -math.cos(a) * math.cos(e), math.sin(e))) * R
    cam.rotation_euler = (ctr - cam.location).to_track_quat('-Z', 'Y').to_euler()
    sc.render.filepath = os.path.join(NOTES_DIR, f'hand-{n}.png')
    bpy.ops.render.render(write_still=True)
# The shell-hold hand with the two cases where the game puts them (HOLD_CASES; brass stand-ins, render only).
HAND_L = next(o for o in col.objects if o.name == 'hand_L')
HAND_L.hide_render = True; HOLD_L.hide_render = False
for k, (c, ax) in enumerate(HOLD_CASES):
    cyl = put(frustum(CASE_R, CASE_R, CASE_LEN, 20), f'case{k}', 'Brass', ARM_L, loc=c,
              rot=Vector((0, 0, 1)).rotation_difference(Vector(ax).normalized()).to_euler())
ctr = Vector((0.0, 0.02, -0.01)); R = 0.30
for n, (az, el) in enumerate(((180, 20), (120, 15), (-90, 10), (0, 25))):   # palm side first
    a = math.radians(az); e = math.radians(el)
    cam.location = ctr + Vector((math.sin(a) * math.cos(e), -math.cos(a) * math.cos(e), math.sin(e))) * R
    cam.rotation_euler = (ctr - cam.location).to_track_quat('-Z', 'Y').to_euler()
    sc.render.filepath = os.path.join(NOTES_DIR, f'hold-{n}.png')
    bpy.ops.render.render(write_still=True)

if not ok:
    sys.exit(1)
print("[goblin-arm] OK")
