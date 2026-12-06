# scripts/model_chainsaw.py — the chainsaw (spec docs/superpowers/specs/2026-12-06-chainsaw-design.md section 3).
#
# A low-poly saw: an engine block with a pull-start drum, a rear handle with a trigger guard, a wrap-round top handle,
# a guide bar and a chain ribbon looped round the bar's edge. Exports public/assets/lab/chainsaw.glb with the nodes
# game-chainsaw.ts reads: Saw (origin = the rear grip's centre), Chain (child; U along the loop, one U per PITCH),
# GripRear, GripTop, BarTip (empties). Re-imports the GLB to assert the node contract and the triangle budget.
#
# Run:  blender -b --factory-startup -P scripts/model_chainsaw.py
# Metres. Blender space: +Y forward (the bar), +Z up, +X right. The glTF export turns it into +Y up, -Z forward.
import bpy, bmesh, math, os
from mathutils import Vector, Matrix

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_GLB = os.path.join(REPO_ROOT, "public", "assets", "lab", "chainsaw.glb")
REQUIRED = {"Saw", "Chain", "GripRear", "GripTop", "BarTip"}
MAX_TRIS = 3000
PITCH = 0.02          # metres of chain per unit of U

# Layout (Blender space, the rear grip's centre at the origin).
ENGINE_C = Vector((0.0, 0.17, 0.02));  ENGINE_S = Vector((0.11, 0.20, 0.15))
BAR_Y0 = 0.25;  BAR_LEN = 0.42;  BAR_H = 0.075;  BAR_T = 0.006;  BAR_Z = -0.005
CHAIN_W = 0.012;  CHAIN_OUT = 0.004
GRIP_TOP = Vector((0.0, 0.16, 0.135))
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


# Dark on purpose: the scene's lights are tuned for SDF shading and blow a mid-grey mesh out to white.
M_BODY = mat("SawBody", (0.16, 0.035, 0.02), 0.1, 0.55)
M_METAL = mat("SawMetal", (0.20, 0.20, 0.21), 0.9, 0.38)
M_GRIP = mat("SawGrip", (0.02, 0.02, 0.022), 0.0, 0.8)
M_CHAIN = mat("SawChain", (0.12, 0.12, 0.13), 0.85, 0.45)


def new_obj(name, bm, material, shade_smooth=False):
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
parts.append(box("engine", ENGINE_C, ENGINE_S, M_BODY, bevel=0.012))
parts.append(cyl("drum", (-0.058, 0.17, 0.03), (-0.072, 0.17, 0.03), 0.055, M_GRIP, 12))
parts.append(box("exhaust", Vector((0.062, 0.21, 0.0)), Vector((0.02, 0.07, 0.05)), M_METAL, bevel=0.004))
# The rear handle: the grip along X through the origin, two struts to the engine, a trigger guard under it.
parts.append(cyl("rear_grip", (-0.045, 0, 0), (0.045, 0, 0), 0.016, M_GRIP))
parts.append(box("rear_strut_l", Vector((-0.045, 0.04, 0.0)), Vector((0.014, 0.09, 0.03)), M_BODY))
parts.append(box("rear_strut_r", Vector((0.045, 0.04, 0.0)), Vector((0.014, 0.09, 0.03)), M_BODY))
parts.append(box("guard", Vector((0.0, 0.035, -0.045)), Vector((0.10, 0.10, 0.008)), M_BODY))
# The top handle: a bar across the top, on two posts.
parts.append(cyl("top_grip", GRIP_TOP + Vector((-0.07, 0, 0)), GRIP_TOP + Vector((0.07, 0, 0)), 0.013, M_GRIP))
parts.append(cyl("top_post_l", (-0.07, 0.16, 0.09), GRIP_TOP + Vector((-0.07, 0, 0)), 0.010, M_GRIP, 8))
parts.append(cyl("top_post_r", (0.07, 0.16, 0.09), GRIP_TOP + Vector((0.07, 0, 0)), 0.010, M_GRIP, 8))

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

# Join the body parts into Saw, with its origin at the world origin (the rear grip's centre).
for o in bpy.context.scene.collection.objects:
    o.select_set(False)
for o in parts:
    o.select_set(True)
bpy.context.view_layer.objects.active = parts[0]
bpy.ops.object.join()
saw = bpy.context.view_layer.objects.active
saw.name = "Saw"
saw.data.name = "Saw"

# The chain: a ribbon CHAIN_OUT outside the bar's outline, CHAIN_W wide in X. U is the arc length / PITCH, so a
# repeating texture scrolled in U runs the chain round the bar; V is across the ribbon.
loop = stadium(BAR_Y0 - CHAIN_OUT, BAR_LEN + 2 * CHAIN_OUT, BAR_H + 2 * CHAIN_OUT, BAR_Z, n_arc=10)
arc = [0.0]
for i in range(1, len(loop) + 1):
    (y0, z0), (y1, z1) = loop[i - 1], loop[i % len(loop)]
    arc.append(arc[-1] + math.hypot(y1 - y0, z1 - z0))
# Stretch the loop's length to a whole number of pitches, so the texture meets itself at the seam.
u_total = max(1, round(arc[-1] / PITCH))
bm = bmesh.new()
uv = bm.loops.layers.uv.new("UVMap")
for i in range(len(loop)):
    j = (i + 1) % len(loop)
    (y0, z0), (y1, z1) = loop[i], loop[j]
    quad = [bm.verts.new((-CHAIN_W / 2, y0, z0)), bm.verts.new((-CHAIN_W / 2, y1, z1)),
            bm.verts.new((CHAIN_W / 2, y1, z1)), bm.verts.new((CHAIN_W / 2, y0, z0))]
    f = bm.faces.new(quad)
    u0, u1 = arc[i] / arc[-1] * u_total, arc[i + 1] / arc[-1] * u_total
    for lp, (u, v) in zip(f.loops, [(u0, 0), (u1, 0), (u1, 1), (u0, 1)]):
        lp[uv].uv = (u, v)
bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
chain = new_obj("Chain", bm, M_CHAIN)
chain.parent = saw


def empty(name, at):
    e = bpy.data.objects.new(name, None)
    e.empty_display_size = 0.02
    e.location = at
    e.parent = saw
    bpy.context.scene.collection.objects.link(e)
    return e


empty("GripRear", Vector((0, 0, 0)))
empty("GripTop", GRIP_TOP)
empty("BarTip", BAR_TIP)

# --- Export + verify -------------------------------------------------------------
os.makedirs(os.path.dirname(OUT_GLB), exist_ok=True)
bpy.ops.export_scene.gltf(filepath=OUT_GLB, export_format='GLB', export_apply=True, export_yup=True)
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
print(f"[chainsaw] exported {OUT_GLB} ({size} bytes, {tris} tris); nodes {sorted(names)}; chain U 0..{u_total}; "
      f"BarTip at {tuple(round(c, 3) for c in tip.matrix_world.translation)}")
if missing:
    raise SystemExit(f"[chainsaw] FAIL: missing nodes {missing}")
if tris > MAX_TRIS:
    raise SystemExit(f"[chainsaw] FAIL: {tris} tris > {MAX_TRIS}")
if abs(tip.matrix_world.translation.y - (BAR_Y0 + BAR_LEN)) > 1e-3:
    raise SystemExit("[chainsaw] FAIL: BarTip is not at the bar's nose")
print("[chainsaw] PASS")
