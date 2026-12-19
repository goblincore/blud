# scripts/model_chainsaw.py — the chainsaw (spec docs/superpowers/specs/2026-12-06-chainsaw-design.md section 3).
#
# A low-poly saw: an engine block with a pull-start drum, a rear handle with a trigger guard, a wrap-round top handle,
# a guide bar and an articulated loop of steel cutters. Exports public/assets/lab/chainsaw.glb with the nodes
# game-chainsaw.ts reads: Saw (origin = the rear grip's centre), Guide (fixed bar), Chain (child of Guide, one U per link),
# GripRear, GripTop, BarTip (empties). Re-imports the GLB to assert the node contract and the triangle budget.
#
# Run:  blender -b --factory-startup -P scripts/model_chainsaw.py
# Metres. Blender space: +Y forward (the bar), +Z up, +X right. The glTF export turns it into +Y up, -Z forward.
import bpy, bmesh, math, os
import numpy as np
from mathutils import Vector, Matrix

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_GLB = os.path.join(REPO_ROOT, "public", "assets", "lab", "chainsaw.glb")
REQUIRED = {"Saw", "Guide", "Chain", "GripRear", "GripTop", "BarTip"}
MAX_TRIS = 3000

# Layout (Blender space, the rear grip's centre at the origin).
ENGINE_C = Vector((0.0, 0.17, 0.02));  ENGINE_S = Vector((0.11, 0.20, 0.15))
BAR_Y0 = 0.25;  BAR_LEN = 0.42;  BAR_H = 0.075;  BAR_T = 0.006;  BAR_Z = -0.005
CHAIN_W = 0.025
LINK_COUNT = 20
GRIP_TOP = Vector((-0.018, 0.148, 0.174))
BAIL_SWEEP = 0.66
# Sweep the bail back towards the left elbow. Keep the knuckles clear of the brake.
TOP_AXIS = Vector((math.cos(BAIL_SWEEP), -math.sin(BAIL_SWEEP), 0))
BAR_TIP = Vector((0.0, BAR_Y0 + BAR_LEN, BAR_Z))

bpy.ops.wm.read_factory_settings(use_empty=True)


def mat(name, color, metal, rough):
    m = bpy.data.materials.new(name)
    m.diffuse_color = (*color, 1)
    m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = (*color, 1)
    b.inputs["Metallic"].default_value = metal
    b.inputs["Roughness"].default_value = rough
    return m


# Warm lacquer over iron, bright ground edges, blackened steel and cast brass.
M_BODY = mat("SawBody", (0.32, 0.034, 0.022), 0.74, 0.22)
M_METAL = mat("SawMetal", (0.44, 0.48, 0.52), 0.84, 0.24)
M_GRIP = mat("SawGrip", (0.018, 0.013, 0.012), 0.18, 0.48)
M_CHAIN = mat("SawChain", (0.39, 0.41, 0.44), 0.79, 0.21)
M_COVER = mat("SawCover", (0.23, 0.033, 0.019), 0.68, 0.23)
M_DARK_METAL = mat("SawDarkMetal", (0.09, 0.104, 0.13), 0.78, 0.27)
M_BOLT = mat("SawFastener", (0.54, 0.52, 0.45), 0.87, 0.19)
M_TRIM = mat("SawAntiqueTrim", (0.49, 0.268, 0.083), 0.81, 0.22)


def brushed_finish():
    """A shared tile of mill grain, pitting and cross-scratches. Bake the relief into tangent normals."""
    n = 256
    rng = np.random.default_rng(9257)
    grain = rng.normal(size=(n, n))
    scuff = np.zeros_like(grain)
    for _ in range(185):
        x, y = rng.integers(n, size=2)
        steps = np.arange(rng.integers(3, 60))
        slope = rng.normal() * 0.35
        scuff[(y + np.rint(steps*slope).astype(int)) % n, (x + steps) % n] = rng.uniform(0.35, 1.0)
    # Each face is projected along the direction the part was machined.
    lines = sum(np.roll(grain, i, axis=1) for i in range(19)) / math.sqrt(19)
    pits = np.where(grain < -1.95, -0.3, 0)
    value = np.clip(0.84 + lines*0.023 + grain*0.031 + pits*0.65 - scuff*0.35, 0.18, 1)
    h = lines*0.014 + grain*0.015 + pits*0.49 - scuff*0.18
    normal = np.stack([np.roll(h, 1, axis=i) - np.roll(h, -1, axis=i) for i in (1, 0)] + [np.ones_like(h)], axis=2)
    normal /= np.linalg.norm(normal, axis=2, keepdims=True)

    def tile(name, pixels, data):
        img = bpy.data.images.new(name, n, n, alpha=False, is_data=data)
        img.pixels.foreach_set(np.dstack((pixels, np.ones((n, n)))).astype('float32').ravel())
        img.pack()
        return img

    albedo = tile("Ground finish", np.stack([value]*3, axis=2), False)
    relief = tile("Tool marks", normal*0.5 + 0.5, True)
    for material in (M_BODY, M_METAL, M_COVER, M_DARK_METAL, M_BOLT, M_TRIM):
        nodes = material.node_tree.nodes
        wire = material.node_tree.links.new
        bsdf = nodes["Principled BSDF"]
        tex = nodes.new("ShaderNodeTexImage")
        tex.image = albedo
        tint = nodes.new("ShaderNodeMix")
        tint.data_type = 'RGBA'
        tint.blend_type = 'MULTIPLY'
        tint.inputs[0].default_value = 1
        tint.inputs[7].default_value = material.diffuse_color
        wire(tex.outputs["Color"], tint.inputs[6])
        wire(tint.outputs[2], bsdf.inputs["Base Color"])
        bump = nodes.new("ShaderNodeTexImage")
        bump.image = relief
        normal_map = nodes.new("ShaderNodeNormalMap")
        wire(bump.outputs["Color"], normal_map.inputs["Color"])
        wire(normal_map.outputs["Normal"], bsdf.inputs["Normal"])


brushed_finish()


def new_obj(name, bm, material, shade_smooth=False):
    if material not in (M_GRIP, M_CHAIN):
        uv = bm.loops.layers.uv.new("UVMap")
        bm.normal_update()
        for face in bm.faces:
            axis = max(range(3), key=lambda k: abs(face.normal[k]))
            u, v = ((1, 2), (0, 2), (1, 0))[axis]
            for loop in face.loops:
                loop[uv].uv = (loop.vert.co[u] / 0.24, loop.vert.co[v] / 0.24)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    me.materials.append(material)
    for p in me.polygons:
        p.use_smooth = shade_smooth
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    return ob


def box(name, centre, size, material, bevel=0.0):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=size, verts=bm.verts)
    if bevel > 0:
        bmesh.ops.bevel(bm, geom=bm.edges[:], offset=bevel, segments=1, affect='EDGES')
    bmesh.ops.translate(bm, vec=centre, verts=bm.verts)
    return new_obj(name, bm, material)


def cyl(name, a, b, radius, material, segments=10):
    """A capped cylinder from point a to point b."""
    a, b = Vector(a), Vector(b)
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=segments, radius1=radius, radius2=radius, depth=(b - a).length)
    rot = Vector((0, 0, 1)).rotation_difference((b - a).normalized()).to_matrix().to_4x4()
    bmesh.ops.transform(bm, matrix=Matrix.Translation((a + b) / 2) @ rot, verts=bm.verts)
    return new_obj(name, bm, material, shade_smooth=True)


def engine_housing():
    """Taper the casting towards the top and nose instead of a rectangular block."""
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    for v in bm.verts:
        x, y, z = v.co
        # Inset the high edge and narrow the nose, while preserving the mount locations.
        v.co.x = x * ENGINE_S.x * (0.82 if z > 0 else 1.0) * (0.91 if y > 0 else 1.0)
        v.co.y = y * ENGINE_S.y - (0.012 if z > 0 else 0)
        v.co.z = z * ENGINE_S.z
    bmesh.ops.bevel(bm, geom=bm.edges[:], offset=0.008, segments=1, affect='EDGES')
    bmesh.ops.translate(bm, vec=ENGINE_C, verts=bm.verts)
    return new_obj("engine", bm, M_BODY)


def hand_guard():
    """Forward-leaning brake paddle, tapered at its top edge."""
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    for v in bm.verts:
        x, y, z = v.co
        v.co.x = x * (0.115 if z > 0 else 0.14)
        v.co.y = 0.232 + y * 0.01 + (0.012 if z > 0 else 0)
        v.co.z = 0.126 + z * 0.055
    bmesh.ops.bevel(bm, geom=bm.edges[:], offset=0.004, segments=1, affect='EDGES')
    return new_obj("front_hand_guard", bm, M_DARK_METAL)


def badge(name, x, y, z, length, height, material):
    """A thin four-point relief on the side of the casing."""
    bm = bmesh.new()
    outline = [(-length/2, 0), (-length*.12, height*.12), (0, height/2),
               (length*.12, height*.12), (length/2, 0), (length*.12, -height*.12),
               (0, -height/2), (-length*.12, -height*.12)]
    verts = [bm.verts.new((x, y + dy, z + dz)) for dy, dz in outline]
    face = bm.faces.new(verts)
    geom = bmesh.ops.extrude_discrete_faces(bm, faces=[face])["faces"]
    bmesh.ops.translate(bm, verts=list({v for f in geom for v in f.verts}), vec=(0.0025, 0, 0))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    return new_obj(name, bm, material)


def stadium(y0, length, height, z, n_arc=8):
    """Points (y, z) round a stadium: straight top edge forward, round nose, straight bottom edge back, round heel."""
    r = height / 2
    ya, yb = y0 + r, y0 + length - r
    pts = [(ya, z + r), (yb, z + r)]
    for i in range(1, n_arc):
        t = math.pi / 2 - math.pi * i / n_arc
        pts.append((yb + r * math.cos(t), z + r * math.sin(t)))
    pts += [(yb, z - r), (ya, z - r)]
    for i in range(1, n_arc):
        t = -math.pi / 2 - math.pi * i / n_arc
        pts.append((ya + r * math.cos(t), z + r * math.sin(t)))
    return pts


parts = []
# The engine block, the pull-start drum on its left side, the exhaust on its right.
parts.append(engine_housing())
# Layered cast housing, with a narrower raised top and a separate side cover.

parts.append(box("top_cover", Vector((0, 0.167, 0.099)), Vector((0.085, 0.153, 0.024)), M_COVER, bevel=0.008))
parts.append(box("clutch_cover", Vector((0.058, 0.185, 0.013)), Vector((0.014, 0.155, 0.108)), M_COVER, bevel=0.009))
parts.append(box("bar_mount", Vector((0.054, 0.247, -0.008)), Vector((0.025, 0.065, 0.065)), M_DARK_METAL, bevel=0.006))
# Circular starter housing and central hub; radiating slots give it a recognisable pull-start face.
parts.append(cyl("drum", (-0.056, 0.17, 0.03), (-0.075, 0.17, 0.03), 0.056, M_COVER, 16))
parts.append(cyl("starter_face", (-0.075, 0.17, 0.03), (-0.077, 0.17, 0.03), 0.045, M_DARK_METAL, 16))
parts.append(cyl("starter_hub", (-0.077, 0.17, 0.03), (-0.081, 0.17, 0.03), 0.015, M_BOLT, 10))
for i in range(8):
    a = 2 * math.pi * i / 8
    y, z = 0.17 + 0.030 * math.cos(a), 0.03 + 0.030 * math.sin(a)
    parts.append(cyl("starter_vent", (-0.078, y, z), (-0.079, y, z), 0.005, M_GRIP, 6))
# Dark muffler and slotted heat shield, on the opposite side of the motor.
parts.append(box("exhaust", Vector((0.069, 0.205, 0.015)), Vector((0.025, 0.073, 0.05)), M_DARK_METAL, bevel=0.004))
parts.append(box("muffler_shield", Vector((0.084, 0.205, 0.015)), Vector((0.006, 0.062, 0.042)), M_METAL, bevel=0.003))
for z in (-0.001, 0.009, 0.019, 0.029):
    parts.append(box("muffler_slot", Vector((0.088, 0.205, z)), Vector((0.002, 0.043, 0.003)), M_GRIP))
# Case screws, oil/fuel caps and small cooling ribs make the housing read as machinery.
for y, z in ((0.125, -0.025), (0.225, -0.025), (0.125, 0.05), (0.225, 0.05)):
    parts.append(cyl("case_bolt", (0.065, y, z), (0.068, y, z), 0.0045, M_BOLT, 8))
# Cast-brass marks on the side cover and the heel of the bar.
parts.append(badge("cover_crest", 0.066, 0.125, 0.014, 0.032, 0.032, M_TRIM))
for z in (-0.031, 0.057):
    parts.append(box("case_inlay", Vector((0.0655, 0.175, z)), Vector((0.002, 0.105, 0.003)), M_TRIM))
for x, y in ((-0.025, 0.115), (0.025, 0.218)):
    parts.append(cyl("filler_cap", (x, y, 0.11), (x, y, 0.117), 0.012, M_GRIP, 10))
for y in (0.122, 0.137, 0.152, 0.167, 0.182, 0.197, 0.212):
    parts.append(box("cooling_rib", Vector((0, y, 0.113)), Vector((0.048, 0.004, 0.005)), M_DARK_METAL,
                     bevel=0.001 if y in (0.122, 0.212) else 0))
# Four recessed black vent slots below the lip on the sloping back of the casting.
for z in (0.032, 0.044, 0.056, 0.068):
    parts.append(box("intake", Vector((0, 0.064 - 0.08*(z - 0.02), z)), Vector((0.065, 0.003, 0.006)), M_GRIP))
# The rear handle: the grip along X through the origin, two struts to the engine, a trigger guard under it.
parts.append(cyl("rear_grip", (-0.063, 0, 0), (0.063, 0, 0), 0.016, M_GRIP))
for side in (-1, 1):
    # The rails run into the side plates just behind the brass crest.
    parts.append(box("rear_strut", Vector((side*0.063, 0.049, 0.0)), Vector((0.016, 0.117, 0.032)), M_DARK_METAL, bevel=0.004))
    parts.append(cyl("rear_pin", (side*0.07, 0.003, 0), (side*0.073, 0.003, 0), 0.008, M_TRIM, 6))
# Open trigger guard rather than a solid plate; trigger is visible inside the loop.
parts.append(cyl("guard_left", (-0.063, -0.004, -0.011), (-0.063, -0.005, -0.055), 0.005, M_DARK_METAL, 8))
parts.append(cyl("guard_right", (0.063, -0.004, -0.011), (0.063, -0.005, -0.055), 0.005, M_DARK_METAL, 8))
parts.append(cyl("guard_lower", (-0.063, -0.005, -0.055), (0.063, -0.005, -0.055), 0.005, M_DARK_METAL, 8))
parts.append(cyl("trigger", (0.025, 0.015, -0.008), (0.025, 0.008, -0.037), 0.004, M_GRIP, 8))
# The top bail and its metal end fittings share the grip locator's axis.
parts.append(cyl("top_grip", GRIP_TOP - TOP_AXIS*0.072, GRIP_TOP + TOP_AXIS*0.072, 0.013, M_GRIP))
for side in (-1, 1):
    parts.append(cyl("mount", (0.04*side, 0.16, 0.072), (0.079*side, 0.16, 0.072), 0.013, M_DARK_METAL, 8))
    parts.append(cyl("mount_bolt", (0.079*side, 0.16, 0.072), (0.082*side, 0.16, 0.072), 0.007, M_BOLT, 6))
    parts.append(cyl("top_post", (0.07*side, 0.16, 0.071), GRIP_TOP + TOP_AXIS*(0.072*side), 0.010, M_DARK_METAL, 8))
    parts.append(cyl("grip_ferrule", GRIP_TOP + TOP_AXIS*(0.052*side), GRIP_TOP + TOP_AXIS*(0.063*side), 0.014, M_TRIM, 8))
# Chain brake / hand guard stands ahead of the wrap handle.
parts.append(hand_guard())

housing = parts
parts = []

# The guide bar: the stadium outline as a flat plate of thickness BAR_T (in X).
outline = stadium(BAR_Y0, BAR_LEN, BAR_H, BAR_Z)
bm = bmesh.new()
left = [bm.verts.new((-BAR_T / 2, y, z)) for (y, z) in outline]
right = [bm.verts.new((BAR_T / 2, y, z)) for (y, z) in outline]
bm.faces.new(left)
bm.faces.new(list(reversed(right)))
n = len(outline)
for i in range(n):
    j = (i + 1) % n
    bm.faces.new((left[i], left[j], right[j], right[i]))
bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
parts.append(new_obj("bar", bm, M_METAL))
parts.append(badge("bar_crest", 0.0032, 0.305, -0.005, 0.055, 0.027, M_TRIM))

# A tapered black fuller, blade inlay, and a flush sprocket pin on each face.
# The inside face of the bar shows at rest, the other on a level attack.
for side in (-1, 1):
    def inlay(name, x, outline, material):
        bm = bmesh.new()
        points = [bm.verts.new((x*side, y, BAR_Z+z)) for y, z in outline]
        bm.faces.new(points if side == 1 else points[::-1])
        parts.append(new_obj(name, bm, material))

    inlay("fuller", 0.00315, [(0.282, 0), (0.32, -0.017), (0.55, -0.011),
                             (0.615, 0), (0.55, 0.011), (0.32, 0.017)], M_DARK_METAL)
    for half in (-1, 1):
        inlay("spear", 0.0034, [(0.304, half*0.001), (0.355, half*0.012), (0.525, half*0.006),
                              (0.596, 0), (0.38, half*0.0035), (0.362, half*0.007)], M_TRIM)
    parts.append(cyl("sprocket", (0.003*side, 0.633, BAR_Z), (0.004*side, 0.633, BAR_Z), 0.017, M_DARK_METAL, 10))
    parts.append(cyl("sprocket_pin", (0.004*side, 0.633, BAR_Z), (0.005*side, 0.633, BAR_Z), 0.008, M_BOLT, 8))

# The guide is fixed to the housing. Only the links travel relative to the saw.
def join(objects, name):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objects:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]
    bpy.ops.object.join()
    obj = bpy.context.view_layer.objects.active
    obj.name = obj.data.name = name
    return obj


saw = join(housing, "Saw")
guide = join(parts, "Guide")
guide.parent = saw

# A rigid shoe and hooked cutter on each link. glTF carries the track dimensions
# on Chain. The game animates the vertex positions AND normals down this path.
# floor(U) identifies the link so its own finish and blood follow it round the loop.
heel = BAR_Y0 + BAR_H/2
nose = BAR_Y0 + BAR_LEN - BAR_H/2
radius = BAR_H/2 + 0.002
run = nose - heel
pitch = (run + math.pi*radius)*2 / LINK_COUNT


def rail(d):
    """Centre in Blender Y/Z and outward normal angle from the top of the bar."""
    turn = math.pi * radius
    if d < run:
        return heel+d, BAR_Z+radius, 0.0
    if d < run+turn:
        a = (d-run) / radius
        return nose + radius*math.sin(a), BAR_Z + radius*math.cos(a), a
    if d < 2*run+turn:
        return nose - (d-run-turn), BAR_Z-radius, math.pi
    a = math.pi + (d-2*run-turn) / radius
    return heel + radius*math.sin(a), BAR_Z + radius*math.cos(a), a


def cutter_finish():
    """One tile per rigid link. Peened rivets on an oiled plate, file marks on the bright bevel."""
    n = 160
    v, u = (np.indices((n, n)) + 0.5) / n
    h = (v*56 - 10)  # mm above the track centre
    x = (u - 0.5)*pitch*1000
    rng = np.random.default_rng(147)
    grit = rng.normal(0, 0.028, u.shape)
    grain = np.sin(3.2*x - 5*h)*0.03 + np.sin(7*h)*0.023
    # Dark relief just below the undercut. A bright edge crosses the back facet at a diagonal.
    bevel = (h > 23 - x*0.28) | ((h > 14) & (x > -2))
    level = np.where(h < 9, 0.145, np.where(bevel, 0.70, 0.31))
    level = np.where((np.abs(h) > 6.3) & (h < 8.5), 0.36, level)
    level = np.where(np.abs(x) > pitch*420, level*0.48, level)
    level = np.where((h > 8.5) & (h < 10.3), 0.048, level)
    steel = np.clip(level + grain + grit, 0.02, 0.95)
    rgb = np.stack((steel*0.87, steel*0.94, steel), axis=2)
    for cx in (-11, 11):
        d = np.hypot(x-cx, h)
        rgb[d < 6.1] *= 0.17
        pin = np.clip(0.32 + grit + 0.033*h + (d > 3.2)*0.32, 0.055, 1)
        mask = d < 4.5
        rgb[mask] = pin[mask,None] * (1.0, 0.83, 0.57)
        rgb[(d < 1.65) & (cx > 0)] *= 0.13
    image = bpy.data.images.new("Cutter plates", n, n, alpha=False)
    image.pixels.foreach_set(np.dstack((rgb, np.ones_like(h))).astype('float32').ravel())
    image.pack()
    nodes = M_CHAIN.node_tree.nodes
    texture = nodes.new('ShaderNodeTexImage')
    texture.image = image
    M_CHAIN.node_tree.links.new(texture.outputs['Color'], nodes["Principled BSDF"].inputs['Base Color'])


cutter_finish()
bm = bmesh.new()
uv = bm.loops.layers.uv.new("UVMap")
for k in range(LINK_COUNT):
    y, z, angle = rail((k + 0.5)*pitch)
    sn, cs = math.sin(angle), math.cos(angle)
    # Stagger the set and the heights so the hooked edge breaks up at speed.
    rake = 1 if k % 2 else -1
    tooth = (0.043, 0.034, 0.039, 0.036, 0.041)[k % 5]
    w = CHAIN_W/2
    # (fraction along pitch, height above track, half width, lateral offset)
    # The short leading raker and the hollow throat leave daylight under a swept tip.
    profile = [
        (-0.405, -0.008, w, 0), (0.405, -0.008, w, 0),
        (0.48, -0.003, w, 0), (0.46, 0.016, 0.008, -0.002*rake),
        (0.30, 0.012, 0.009, 0), (0.20, 0.008, w, 0),
        (0.025, 0.009, w, 0), (-0.015, 0.017, 0.009, 0.003*rake),
        (0.335, tooth, 0.00065, 0.016*rake),
        (-0.115, tooth*0.82, 0.005, 0.006*rake),
        (-0.29, tooth*0.62, 0.008, 0.002*rake),
        (-0.395, 0.008, w, 0), (-0.48, 0.004, w, 0),
    ]
    coords = {}
    def vertex(span, h, x):
        v = bm.verts.new((x, y+span*pitch*cs+h*sn, z-span*pitch*sn+h*cs))
        coords[v] = (k+0.5+span, (h+0.010) / 0.056)
        return v
    def row(side):
        return [vertex(span, h, offset + side*width) for span, h, width, offset in profile]
    l, r = row(-1), row(1)
    for face in (l, r):
        for poly in ((0, 1, 2, 5, 6, 11, 12), (2, 3, 4, 5), (6, 7, 10, 11), (7, 8, 9), (7, 9, 10)):
            bm.faces.new([face[i] for i in poly])
    for i in range(len(profile)):
        j = (i+1) % len(profile)
        bm.faces.new((l[i], l[j], r[j], r[i]))
    # A raised drive pin catches a moving glint on each outside plate.
    for side in (-1, 1):
        center = vertex(-0.011/pitch, 0, side*(w+0.0026))
        rim = [vertex((-0.011+0.0045*math.cos(a))/pitch, 0.0045*math.sin(a), side*(w+0.0001))
               for a in (0, math.pi/2, math.pi, math.pi*1.5)]
        for i in range(4):
            tri = (center, rim[i], rim[(i+1)%4])
            bm.faces.new(tri if side > 0 else tri[::-1])
    for v in coords:
        for corner in v.link_loops:
            corner[uv].uv = coords[v]
bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
chain = new_obj("Chain", bm, M_CHAIN)
chain["track"] = [heel, nose, BAR_Z, radius, LINK_COUNT]
chain.parent = guide


def empty(name, at):
    e = bpy.data.objects.new(name, None)
    e.empty_display_size = 0.02
    e.location = at
    e.parent = saw
    bpy.context.scene.collection.objects.link(e)
    return e


empty("GripRear", Vector((0, 0, 0)))
empty("GripTop", GRIP_TOP).rotation_euler.z = -BAIL_SWEEP
empty("BarTip", BAR_TIP).parent = guide

# --- Export + verify -------------------------------------------------------------
os.makedirs(os.path.dirname(OUT_GLB), exist_ok=True)
bpy.ops.export_scene.gltf(filepath=OUT_GLB, export_format='GLB', export_apply=True, export_yup=True, export_extras=True)
size = os.path.getsize(OUT_GLB)

before = set(bpy.data.objects)
bpy.ops.import_scene.gltf(filepath=OUT_GLB)
new = [o for o in bpy.data.objects if o not in before]
names = {o.name.split('.')[0] for o in new}
tris = 0
for o in new:
    if o.type == 'MESH':
        o.data.calc_loop_triangles()
        tris += len(o.data.loop_triangles)
missing = sorted(REQUIRED - names)
tip = next(o for o in new if o.name.split('.')[0] == "BarTip")
print(f"[chainsaw] exported {OUT_GLB} ({size} bytes, {tris} tris); nodes {sorted(names)}; chain U 0..{LINK_COUNT}; "
      f"BarTip at {tuple(round(c, 3) for c in tip.matrix_world.translation)}")
if missing:
    raise SystemExit(f"[chainsaw] FAIL: missing nodes {missing}")
if tris > MAX_TRIS:
    raise SystemExit(f"[chainsaw] FAIL: {tris} tris > {MAX_TRIS}")
if abs(tip.matrix_world.translation.y - (BAR_Y0 + BAR_LEN)) > 1e-3:
    raise SystemExit("[chainsaw] FAIL: BarTip is not at the bar's nose")
print("[chainsaw] PASS")
