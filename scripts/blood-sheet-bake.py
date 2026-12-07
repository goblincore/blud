# scripts/blood-sheet-bake.py
#
# BLOOD SHEET BAKE (spec docs/superpowers/specs/2026-12-07-blood-sheet-flipbooks-design.md). Makes one burst of liquid
# in Blender, renders every flipbook frame from the SIDE and from the FRONT, and packs each view into the atlas the
# game plays (src/lab/sdf-zombie/blood-sheet-cards.ts reads the sidecar). Two bursts: `impact` is AUTHORED geometry,
# ropes with webbing generated a frame at a time from a seeded recipe (no simulation, about three minutes);
# `impact-fluid` is the Mantaflow sheet it replaced, kept as a recipe (it writes impact-fluid-*.png, which nothing loads).
#
#   R, G  camera-space normal x, y (0.5 = 0)      B  thickness, 0..1 of THICK_MAX_M      A  coverage
#
#   /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup --python scripts/blood-sheet-bake.py -- impact
#   ... -- impact --preview <dir>     also writes <dir>/<burst>-<view>-preview.png (a lit strip, for looking at)
#   ... -- impact --res 64            a fast, coarse bake while tuning sources
#   ... -- impact --out <dir>         write the atlases somewhere else (a trial bake that must not replace the asset)
#   ... -- impact --sphere --out <dir>   no liquid: a 0.12 m sphere in every frame, to check the passes by eye. Its right
#                                        edge must be red, its top green, and its centre B = 0.24 / 0.3 = 0.8
#
# Writes public/assets/lab/blood-sheets/<burst>-<view>.png and .json. The bake is NOT bit-reproducible across Blender
# versions; the committed atlas is the asset, this file is its recipe. Written against Blender 5.2.
import json, math, os, shutil, sys, tempfile
import bpy
import numpy as np

args = sys.argv[sys.argv.index('--') + 1:]
BURST = args[0]
PREVIEW = args[args.index('--preview') + 1] if '--preview' in args else None
SPHERE = '--sphere' in args
OUT = args[args.index('--out') + 1] if '--out' in args else 'public/assets/lab/blood-sheets'

SIM_SCALE = 5.0            # sim metres per game metre
WORLD_SIZE = 0.9           # game metres one cell covers
CELL, PAD = 256, 2
COLS, ROWS, FRAMES = 8, 4, 32
FPS = 40                   # flipbook frames per second of game time: 32 frames = 0.8 s
SIM_FRAMES = 70            # sim frames baked. The flipbook stops here on purpose: by 76 the root has sagged onto the
                           # cell's bottom edge (5 px clear at 70), and past 80 the thinned film perforates into lace
SIM_FIRST = 4              # sim frames skipped at the start (the smooth lump the sources begin as)
EASE = 1.0                 # how much of the sampling is even; the rest eases out. 1 = evenly spaced, so the sheet
                           # moves as much in the last frames as in the first (0.4 left the back half nearly a still)
THICK_MAX_M = 0.06         # game metres of liquid that read as fully thick
SIGMA = 2.0                # absorption per sim metre in the thickness pass
ANCHOR = {'side': (0.5, 0.1), 'front': (0.5, 0.5)}

# One recipe per burst. Sources are (location, rotation in degrees, scale, velocity, velocity along normals) in SIM
# units; the spray axis is +Z and the wound is the origin. A sheet is what two masses make when they collide: it spreads
# in the plane across the line they met along. So the burst is two rows of flattened slugs, one each side of the XZ
# plane, thrown up together and at each other along Y (the side camera sees the sheet's face). The throw is a FAN: slow
# at the wound and fast at the top (1.1 to 4.6 m/s), and spreading sideways toward the top, so the mass is drawn into a
# tongue with its root at the wound. Small fast slugs on the mid-plane at the top pull the rim out into fingers; made
# 1.4x larger they merged into a round cap instead. A slow thin slug behind is the tail.
#
# What decides membrane or net:
#   `particles` (FLIP particles per cell, per axis). At 2 a film that thins has too few particles to mesh and perforates
#       evenly into a chain-link net; at 3 it stays a membrane and tears in a few places. This is the setting that killed
#       the net. A larger mesh_radius alone (3.0) and surface tension (0.3) did not.
#   `res`. A finer grid thins further and gives a more ragged rim: 112 a smooth-rimmed tongue, 120 this, 128 lace again.
#   SIM_FRAMES. Every recipe laces if it runs long enough; the flipbook ends before that.
# velocity_random showed no visible effect (3 and 6 baked the same). Mantaflow's viscosity solver (use_viscosity, 0.3)
# was tried and dropped: a gum lump that never spread, ten times slower. The sim is chaotic: any change to a source
# reshuffles the whole shape, so look at every frame after touching one.

# THE AUTHORED BURST ('impact'): ropes with webbing. No simulation: every frame's geometry is generated here from a
# seeded recipe, as points with radii that Geometry Nodes fuses into one liquid surface (points -> SDF grid -> fillet
# -> mesh). What is modelled is what a thrown mass of syrupy liquid does: it leaves as a film with thick rims, holes
# open, the liquid gathers into the rims, the rims become strings that stretch, bead and break.
#   A STRAND is the locus of liquid that left the wound along one direction over a short window. The point emitted at
#       time s with velocity v(s) sits at  v(s) D(t - s) - fall(t - s)  at time t (D is travel under drag, so the burst
#       is fast at first and still moving at the end). Speed drops along the strand, so it stretches; smooth noise on
#       the direction makes it wave. Its radius follows the stretch (volume is kept), with a blob at the leading tip
#       and beads that grow with time until the thinnest parts break.
#   A FILM spans two neighbouring strands between points of equal emission phase. It exists where the strands are
#       close enough, behind a front that retreats toward the root, and outside holes (a noise field against a rising
#       threshold). Every film edge and hole edge carries a thicker RIM, which outlives the film as a string.
#   A LUMP sits on the wound for the first frames; the strands are drawn out of it.
# Strands are (polar angle from +Z, azimuth, speed, emission seconds, radius, tip blob), sim units, degrees. Unequal on
# purpose: a few long heavy ropes, several short ones, an uneven fan leaning +X.
ROPES = {
    'kind': 'ropes', 'seed': 7, 'voxel': 0.008, 'drag': 1.5, 'gravity': 4.5,
    'strands': [
        (14, 25, 9.4, 0.24, 0.105, 0.45),
        (36, -20, 7.4, 0.28, 0.095, 0.35),
        (30, 172, 6.0, 0.20, 0.080, 0.45),
        (52, 62, 5.0, 0.18, 0.060, 0.30),
        (45, -100, 5.6, 0.20, 0.070, 0.35),
        (9, 250, 4.8, 0.14, 0.055, 0.25),
        (58, 8, 4.2, 0.16, 0.052, 0.30),
        (48, 205, 3.8, 0.12, 0.046, 0.25),
        (24, 100, 5.0, 0.16, 0.050, 0.30),
    ],
    'film_angle': 38,          # strands closer than this (degrees) are webbed
    'film_span': 1.6,          # sim metres a film can bridge at the start; it shrinks to under half
    'film_r': (0.026, 0.018),  # film half-thickness, first frame and last
    'rim_r': 0.048, 'rim_w': 0.04,
}
RECIPES = {
    'impact': ROPES,
    'impact-fluid': {
        'res': 120, 'time_scale': 0.21, 'gravity': 3.0, 'mesh_radius': 2.5, 'particles': 3, 'velocity_random': 3.0,
        'sources': [
            # the near row, thrown up and away from the camera: slow and left at the wound, fast and right at the top
            ((-0.06, -0.09, 0.00), (-20, 0, 0), (0.100, 0.060, 0.11), (-0.72, 2.0, 1.232), 0.5),
            ((0.00, -0.10, 0.15), (-20, 0, 0), (0.160, 0.075, 0.17), (0.18, 2.8, 3.168), 0.5),
            ((0.07, -0.09, 0.33), (-20, 0, 0), (0.120, 0.055, 0.13), (1.62, 2.2, 4.576), 0.5),
            # the far row, thrown up and toward the camera, so the near row runs into it all along its length. Unequal
            # sizes and speeds on purpose (an even sheet tears evenly), and its top slug leans left to open the fan
            ((-0.03, 0.09, 0.06), (-20, 0, 0), (0.130, 0.060, 0.14), (-0.81, -2.6, 1.056), 0.5),
            ((0.03, 0.10, 0.24), (-20, 0, 0), (0.100, 0.050, 0.12), (0.81, -1.8, 2.816), 0.5),
            ((0.06, 0.09, 0.39), (-20, 0, 0), (0.130, 0.060, 0.13), (-0.54, -2.6, 4.224), 0.5),
            # fingers: small fast slugs on the mid-plane that outrun the rim
            ((0.10, 0.00, 0.42), (0, 0, 0), (0.040, 0.040, 0.07), (2.16, 0.0, 4.752), 0.2),
            ((-0.02, 0.00, 0.46), (0, 0, 0), (0.035, 0.035, 0.07), (0.27, 0.0, 5.016), 0.2),
            ((0.12, 0.00, 0.25), (0, 0, 0), (0.040, 0.040, 0.06), (2.34, 0.0, 3.344), 0.2),
            ((-0.08, 0.00, 0.30), (0, 0, 0), (0.040, 0.040, 0.06), (-1.44, 0.0, 4.048), 0.2),
            ((0.00, 0.00, -0.02), (0, 0, 0), (0.055, 0.055, 0.16), (0.0, 0.0, 1.3), 0.2),      # the tail
        ],
    },
}
R = RECIPES[BURST]
AUTHORED = R.get('kind') == 'ropes'
if '--res' in args:
    R['res'] = int(args[args.index('--res') + 1])

tmp = tempfile.mkdtemp(prefix='blood-sheet-')
bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene


def sim_frame(fi):
    """The sim frame flipbook frame `fi` shows: SIM_FIRST..SIM_FRAMES, evenly spaced at EASE = 1, eased out (fast
    first, slow last) below it."""
    u = (fi + 1) / FRAMES
    return max(1, round(SIM_FIRST + (SIM_FRAMES - SIM_FIRST) * (EASE * u + (1 - EASE) * (1 - (1 - u) ** 2))))

sc.frame_start, sc.frame_end = 1, SIM_FRAMES
sc.gravity = (0, 0, -R.get('gravity', 3.0))     # weaker than life: the sheet should hang and sag, not fall back

# --- the liquid -------------------------------------------------------------------------------------------------
view_m = WORLD_SIZE * SIM_SCALE                       # the side of the square both cameras see, sim metres
if SPHERE:                                             # a known shape in place of the liquid, to check the passes
    bpy.ops.mesh.primitive_uv_sphere_add(radius=0.12, location=(0, 0, (0.5 - ANCHOR['side'][1]) * view_m), segments=64, ring_count=32)
    dom = bpy.context.object
    bpy.ops.object.shade_smooth()
elif AUTHORED:
    pass                                               # built below, a frame at a time
else:
    bpy.ops.mesh.primitive_cube_add(size=view_m + 0.5, location=(0, 0, (0.5 - ANCHOR['side'][1]) * view_m))
    dom = bpy.context.object
    m = dom.modifiers.new('Fluid', 'FLUID'); m.fluid_type = 'DOMAIN'
    d = m.domain_settings
    d.domain_type = 'LIQUID'; d.resolution_max = R['res']
    d.use_mesh = True; d.mesh_scale = 2; d.mesh_particle_radius = R['mesh_radius']
    d.cache_type = 'ALL'; d.cache_directory = tmp + '/cache'
    d.cache_frame_start, d.cache_frame_end = 1, SIM_FRAMES
    d.flip_ratio = 0.97; d.time_scale = R['time_scale']; d.particle_number = R['particles']
    for s in ('front', 'back', 'left', 'right', 'top', 'bottom'):
        setattr(d, 'use_collision_border_' + s, False)     # liquid that leaves the box is gone, not splashed back
    for i, (loc, rot, scl, vel, vn) in enumerate(R['sources']):
        bpy.ops.mesh.primitive_uv_sphere_add(radius=1, location=loc, segments=24, ring_count=12)
        o = bpy.context.object; o.scale = scl; o.rotation_euler = [math.radians(v) for v in rot]; o.hide_render = True
        fm = o.modifiers.new('Fluid', 'FLUID'); fm.fluid_type = 'FLOW'
        f = fm.flow_settings
        f.flow_type = 'LIQUID'; f.flow_behavior = 'GEOMETRY'
        f.use_initial_velocity = True; f.velocity_coord = vel; f.velocity_normal = vn; f.velocity_random = R['velocity_random']
    bpy.context.view_layer.objects.active = dom
    for o in bpy.data.objects:
        o.select_set(o is dom)
    bpy.ops.fluid.bake_all()

# --- the authored burst ---------------------------------------------------------------------------------------------
def smoothstep(a, b, x):
    u = np.clip((x - a) / (b - a), 0, 1)
    return u * u * (3 - 2 * u)

def octaves(rng, n, f0, f1, dims=1):
    """A smooth noise in about -1..1: `n` sines of random frequency vector, phase and falling amplitude."""
    f = rng.uniform(f0, f1, (n, dims)) * rng.choice([-1, 1], (n, dims))
    a = 1 / np.linalg.norm(f, axis=1); a /= a.sum()
    return f, rng.uniform(0, 2 * math.pi, n), a

def wave(o, *x):
    f, ph, a = o
    return sum(a[k] * np.sin(sum(f[k, d] * x[d] for d in range(len(x))) + ph[k]) for k in range(len(a)))

def ropes_setup(R):
    rng = np.random.default_rng(R['seed'])
    tips = np.random.default_rng(R['seed'] + 1)        # its own stream: tuning the tips must not reshuffle the burst
    strands = []
    for theta, phi, V, S, rad, blob in R['strands']:
        th, ph = math.radians(theta), math.radians(phi)
        strands.append({
            'd': np.array([math.sin(th) * math.cos(ph), math.sin(th) * math.sin(ph), math.cos(th)]),
            'V': V, 'S': S, 'R': rad, 'blob': blob, 'k': R['drag'] * rng.uniform(0.85, 1.2),
            'wob': [octaves(rng, 3, 2.0, 8.0) for _ in range(3)], 'wamp': rng.uniform(0.10, 0.22),
            'bead': octaves(rng, 4, 20, 110), 'patch': octaves(rng, 2, 3, 9), 'girth': octaves(rng, 3, 4, 16), 'off': rng.normal(0, 0.03, 3),
            'whip': rng.normal(0, 1, 3) * rng.uniform(0.15, 0.45), 't0': rng.uniform(0, 0.025),
            'nose': tips.uniform(0.6, 1.0), 'head': tips.uniform(0.06, 0.14)})
    films = []
    cosmin = math.cos(math.radians(R['film_angle']))
    for i in range(len(strands)):
        for j in range(i + 1, len(strands)):
            if strands[i]['d'] @ strands[j]['d'] > cosmin:
                films.append({'i': i, 'j': j, 'hole': octaves(rng, 3, 2.0, 6.5, 2),
                              'fan': math.acos(min(1.0, strands[i]['d'] @ strands[j]['d'])), 'span': octaves(rng, 2, 4, 10),
                              'bulge': octaves(rng, 2, 3, 8), 'late': rng.uniform(-0.25, 0.25)})
    print('films', [(f['i'], f['j']) for f in films], flush=True)
    lump = np.concatenate([rng.normal(0, 0.06, (14, 3)) * (1.3, 1.0, 0.7), rng.uniform(0.5, 1.0, (14, 1))], 1)
    return strands, films, lump

VEND = 0.30                # the last liquid out leaves at this fraction of the strand's speed: the tail to the wound

def strand_at(R, st, t, q):
    """Positions, radii and existence of strand `st` at game time `t` for emission phases `q` (0 the tip, 1 the root)."""
    tau = t - st['t0'] - q * st['S']
    exist = tau > 0
    tau = np.maximum(tau, 1e-4)
    d = st['d'][None, :] + st['wamp'] * np.stack([wave(o, q) for o in st['wob']], 1) + q[:, None] * st['whip'][None, :]
    d /= np.linalg.norm(d, axis=1, keepdims=True)
    speed = st['V'] * (VEND + (1 - VEND) * (1 - q) ** 1.4)
    k = st['k']
    D = (1 - np.exp(-k * tau)) / k
    p = st['off'][None, :] + d * (speed * D)[:, None]
    p[:, 2] -= R['gravity'] / k * (tau - D)
    L = np.linalg.norm(np.gradient(p, q * st['S'], axis=0), axis=1)          # stretch: sim metres per emitted second
    Lref = st['V'] / st['S'] * (1 - math.exp(-k * 0.25)) / k
    prof = 0.18 + 0.82 * (1 - q) ** 1.1                                       # less liquid toward the root
    r = st['R'] * np.sqrt(prof * Lref / np.maximum(L, 1e-6))
    r = np.minimum(r, st['R'] * 1.6) * (1 + 0.35 * wave(st['girth'], q))     # uneven girth, frozen into the liquid
    r *= 1 - 0.3 * smoothstep(0.2, 0.8, t)
    bead = wave(st['bead'], q) * (0.55 + 0.45 * wave(st['patch'], q))         # patchy: some lengths bead, some stay smooth
    r *= np.maximum(1 + 1.1 * smoothstep(0.12, 0.7, t) * bead, 0.05)                          # beads grow; the troughs pinch
    r *= 1 + st['blob'] * np.exp(-((q - 0.4 * st['head']) / st['head']) ** 2)  # the drawn-out blob behind the leading tip
    r *= st['nose'] + (1 - st['nose']) * smoothstep(0.0, 0.5 * st['head'], q)  # some tips blunt, some drawn out
    return p, r, exist

def film_at(R, strands, fl, t):
    MF, NW = 400, 120
    q = np.linspace(0, 1, MF)
    pi, ri, ei = strand_at(R, strands[fl['i']], t, q)
    pj, rj, ej = strand_at(R, strands[fl['j']], t, q)
    w = np.linspace(0, 1, NW)[None, :]
    Q = q[:, None]
    gap = np.linalg.norm(pj - pi, axis=1)
    tl = t - fl['late'] * 0.2
    hx, hy = 3.0 * Q, w * (0.2 + 3.0 * fl['fan'] * (1 - Q))                     # about metres at the end, so holes are round
    hole_ok = wave(fl['hole'], hx, hy) > -0.75 + 1.05 * smoothstep(0.04, 0.9, tl)
    span = R['film_span'] * (1 - 0.45 * smoothstep(0.1, 0.8, tl)) * (1 + 0.3 * wave(fl['span'], q))
    ragged = wave(fl['hole'], hy + 5.0, hx - 3.0)                              # so no film edge runs straight across
    inside = hole_ok & (gap[:, None] * (1 + 0.35 * ragged) < span[:, None]) & (Q + 0.15 * ragged > 0.03 + 0.3 * smoothstep(0.0, 0.8, tl))
    mid = 0.5 * (pi + pj)
    cq = np.linalg.norm(np.gradient(mid, axis=0), axis=1)[:, None]            # metres per row
    cw = (gap / (NW - 1))[:, None]                                            # metres per column
    dist = np.where(inside, 9.0, 0.0)                                         # metres to the nearest film or hole edge
    for _ in range(16):
        dist[1:] = np.minimum(dist[1:], dist[:-1] + cq[1:]); dist[:-1] = np.minimum(dist[:-1], dist[1:] + cq[:-1])
        dist[:, 1:] = np.minimum(dist[:, 1:], dist[:, :-1] + cw); dist[:, :-1] = np.minimum(dist[:, :-1], dist[:, 1:] + cw)
    rf = R['film_r'][0] + (R['film_r'][1] - R['film_r'][0]) * smoothstep(0.0, 0.6, t)
    r = rf + (R['rim_r'] - rf) * np.exp(-(dist / R['rim_w']) ** 2)
    across = pj - pi
    tang = np.gradient(mid, axis=0)
    nrm = np.cross(across, tang); nrm /= np.maximum(np.linalg.norm(nrm, axis=1, keepdims=True), 1e-6)
    belly = np.sin(math.pi * w) * gap[:, None]
    p = pi[:, None, :] * (1 - w[..., None]) + pj[:, None, :] * w[..., None]
    p += nrm[:, None, :] * (0.22 * belly * wave(fl['bulge'], Q + 0 * w))[..., None]
    p[..., 2] -= 0.10 * belly                                                 # the film sags between its ropes
    keep = inside & (ei & ej)[:, None]
    return p[keep], r[keep]

def ropes_points(R, strands, films, t):
    P, Rr = [], []
    q = np.linspace(0, 1, 700)
    cut = 0.013 + 0.012 * smoothstep(0.3, 0.8, t)                             # thinner than this has broken
    for st in strands:
        p, r, e = strand_at(R, st, t, q)
        e &= r > cut
        P.append(p[e]); Rr.append(r[e])
    for fl in films:
        p, r = film_at(R, strands, fl, t)
        P.append(p); Rr.append(r)
    lump = 0.21 * (1 - smoothstep(0.02, 0.30, t))                              # the mass on the wound, drained by the strands
    if lump > 0.02:                                                            # an uneven clump, lifting off as it drains
        P.append(LUMP[:, :3] * (0.6 + 6 * t) + np.array([0.0, 0.0, 0.02 + 1.2 * t])); Rr.append(lump * LUMP[:, 3])
    P = np.concatenate(P); Rr = np.concatenate(Rr)
    keep = P[:, 2] - Rr > -0.33                                               # liquid that has dropped out of the cell
    return P[keep], Rr[keep]

def ropes_object(R):
    """An object whose vertices (with a 'rad' attribute) Geometry Nodes fuses into one smooth liquid surface."""
    me = bpy.data.meshes.new('ropes'); ob = bpy.data.objects.new('ropes', me); sc.collection.objects.link(ob)
    ng = bpy.data.node_groups.new('fuse', 'GeometryNodeTree')
    ng.interface.new_socket('Geometry', in_out='INPUT', socket_type='NodeSocketGeometry')
    ng.interface.new_socket('Geometry', in_out='OUTPUT', socket_type='NodeSocketGeometry')
    N = ng.nodes.new
    gi, go = N('NodeGroupInput'), N('NodeGroupOutput')
    rad = N('GeometryNodeInputNamedAttribute'); rad.data_type = 'FLOAT'; rad.inputs['Name'].default_value = 'rad'
    pts = N('GeometryNodeMeshToPoints')
    sdf = N('GeometryNodePointsToSDFGrid'); sdf.inputs['Voxel Size'].default_value = R['voxel']
    fil = N('GeometryNodeSDFGridFillet'); fil.inputs['Iterations'].default_value = 3      # liquid junctions, not tubes
    mean = N('GeometryNodeSDFGridMean'); mean.inputs['Width'].default_value = 1; mean.inputs['Iterations'].default_value = 1
    g2m = N('GeometryNodeGridToMesh')
    smooth = N('GeometryNodeSetShadeSmooth')
    mat = N('GeometryNodeSetMaterial'); mat.name = 'material'      # the fused mesh is new geometry: it has no slots
    L = ng.links.new
    L(gi.outputs[0], pts.inputs['Mesh']); L(rad.outputs[0], pts.inputs['Radius'])
    L(pts.outputs[0], sdf.inputs['Points']); L(rad.outputs[0], sdf.inputs['Radius'])
    L(sdf.outputs[0], fil.inputs['Grid']); L(fil.outputs[0], mean.inputs['Grid']); L(mean.outputs[0], g2m.inputs['Grid'])
    L(g2m.outputs[0], smooth.inputs[0]); L(smooth.outputs[0], mat.inputs[0]); L(mat.outputs[0], go.inputs[0])
    ob.modifiers.new('fuse', 'NODES').node_group = ng
    return ob

def ropes_frame(fi):
    t = (fi + 0.8) / FPS
    p, r = ropes_points(R, *ROPE_STATE[:2], t)
    me = dom.data
    me.clear_geometry()
    me.vertices.add(len(p))
    me.vertices.foreach_set('co', p.astype(np.float32).ravel())
    me.attributes.new('rad', 'FLOAT', 'POINT').data.foreach_set('value', r.astype(np.float32))
    me.update()
    bpy.context.view_layer.update()

if AUTHORED and not SPHERE:
    ROPE_STATE = ropes_setup(R)
    LUMP = ROPE_STATE[2]
    dom = ropes_object(R)

def show(fi):
    """Put flipbook frame `fi` in the scene."""
    if AUTHORED and not SPHERE:
        ropes_frame(fi)
    else:
        sc.frame_set(sim_frame(fi))

# --- materials: the normal pass and the thickness pass ----------------------------------------------------------
def normal_material():
    mat = bpy.data.materials.new('sheet-normal'); mat.use_nodes = True
    nt = mat.node_tree; nt.nodes.clear()
    geo = nt.nodes.new('ShaderNodeNewGeometry')
    xf = nt.nodes.new('ShaderNodeVectorTransform')
    xf.vector_type = 'NORMAL'; xf.convert_from = 'WORLD'; xf.convert_to = 'CAMERA'
    half = nt.nodes.new('ShaderNodeVectorMath'); half.operation = 'MULTIPLY_ADD'
    half.inputs[1].default_value = (0.5, 0.5, 0.5); half.inputs[2].default_value = (0.5, 0.5, 0.5)
    em = nt.nodes.new('ShaderNodeEmission'); out = nt.nodes.new('ShaderNodeOutputMaterial')
    nt.links.new(geo.outputs['Normal'], xf.inputs['Vector'])
    nt.links.new(xf.outputs['Vector'], half.inputs[0])
    nt.links.new(half.outputs['Vector'], em.inputs['Color'])
    nt.links.new(em.outputs['Emission'], out.inputs['Surface'])
    return mat

def thickness_material():
    mat = bpy.data.materials.new('sheet-thickness'); mat.use_nodes = True
    nt = mat.node_tree; nt.nodes.clear()
    ab = nt.nodes.new('ShaderNodeVolumeAbsorption'); out = nt.nodes.new('ShaderNodeOutputMaterial')
    ab.inputs['Color'].default_value = (0, 0, 0, 1); ab.inputs['Density'].default_value = SIGMA
    nt.links.new(ab.outputs['Volume'], out.inputs['Volume'])
    return mat

def lit_material():
    mat = bpy.data.materials.new('sheet-preview'); mat.use_nodes = True
    b = mat.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (0.35, 0.005, 0.01, 1); b.inputs['Roughness'].default_value = 0.12
    return mat

MAT_N, MAT_T = normal_material(), thickness_material()
dom.data.materials.append(MAT_N)

def use(mat):
    dom.data.materials[0] = mat
    if AUTHORED and not SPHERE:
        dom.modifiers['fuse'].node_group.nodes['material'].inputs['Material'].default_value = mat

world = bpy.data.worlds.new('white'); world.use_nodes = True
world.node_tree.nodes['Background'].inputs['Color'].default_value = (1, 1, 1, 1)
world.node_tree.nodes['Background'].inputs['Strength'].default_value = 1
sc.world = world

# --- cameras: both see +X to the right, so one mirror flag serves both views ------------------------------------
def camera(name, location, rotation):
    bpy.ops.object.camera_add(location=location, rotation=rotation)
    c = bpy.context.object; c.name = name
    c.data.type = 'ORTHO'; c.data.ortho_scale = view_m; c.data.clip_end = 100
    return c

CAMS = {
    'side': camera('side', (0, -20, (0.5 - ANCHOR['side'][1]) * view_m), (math.pi / 2, 0, 0)),   # looks +Y, +Z up
    'front': camera('front', (0, 0, 20), (0, 0, 0)),                                              # looks -Z, +Y up
}

INNER = CELL - 2 * PAD
sc.render.engine = 'CYCLES'
sc.cycles.samples = 16; sc.cycles.use_denoising = False; sc.cycles.volume_bounces = 0
sc.cycles.transparent_max_bounces = 256      # the thickness ray crosses every fold of the sheet; the default 8 goes black
sc.render.resolution_x = sc.render.resolution_y = INNER; sc.render.resolution_percentage = 100
sc.render.image_settings.file_format = 'OPEN_EXR'; sc.render.image_settings.color_depth = '32'

def render(path, transparent):
    sc.render.film_transparent = transparent
    sc.render.filepath = path
    bpy.ops.render.render(write_still=True)
    img = bpy.data.images.load(path)
    px = np.empty(INNER * INNER * 4, np.float32); img.pixels.foreach_get(px)
    bpy.data.images.remove(img)
    return px.reshape(INNER, INNER, 4)[::-1]            # Blender rows are bottom-up; return top-down

os.makedirs(OUT, exist_ok=True)
for view, cam in CAMS.items():
    sc.camera = cam
    atlas = np.zeros((ROWS * CELL, COLS * CELL, 4), np.float32)
    atlas[..., 0:2] = 0.5                                # a flat normal wherever there is no liquid
    for fi in range(FRAMES):
        show(fi)
        use(MAT_N)
        n = render(f'{tmp}/n.exr', True)
        use(MAT_T)
        t = render(f'{tmp}/t.exr', False)
        a = np.clip(n[..., 3], 0, 1)
        safe = np.maximum(a, 1e-3)[..., None]
        nrm = np.where(a[..., None] > 1e-3, n[..., 0:2] / safe, 0.5)   # the EXR is premultiplied
        thick = -np.log(np.clip(t[..., 0], 1e-4, 1.0)) / SIGMA / (THICK_MAX_M * SIM_SCALE)
        cell = np.zeros((INNER, INNER, 4), np.float32)
        cell[..., 0:2] = np.clip(nrm, 0, 1); cell[..., 2] = np.clip(thick, 0, 1) * (a > 1e-3); cell[..., 3] = a
        r, c = divmod(fi, COLS)
        atlas[r * CELL + PAD:r * CELL + PAD + INNER, c * CELL + PAD:c * CELL + PAD + INNER] = cell
        print(f'{BURST} {view} frame {fi + 1}/{FRAMES} coverage {a.mean():.3f}', flush=True)
    img = bpy.data.images.new(f'{BURST}-{view}', COLS * CELL, ROWS * CELL, alpha=True, float_buffer=False, is_data=True)
    img.alpha_mode = 'STRAIGHT'
    img.pixels.foreach_set(atlas[::-1].ravel())
    img.filepath_raw = os.path.abspath(f'{OUT}/{BURST}-{view}.png'); img.file_format = 'PNG'; img.save()
    with open(f'{OUT}/{BURST}-{view}.json', 'w') as fh:
        json.dump({'version': 1, 'burst': BURST, 'view': view, 'cols': COLS, 'rows': ROWS, 'cell': CELL, 'pad': PAD,
                   'frames': FRAMES, 'fps': FPS, 'worldSize': WORLD_SIZE, 'anchor': list(ANCHOR[view])}, fh, indent=2)
        fh.write('\n')

# --- optional lit strip for looking at --------------------------------------------------------------------------
if PREVIEW:
    os.makedirs(PREVIEW, exist_ok=True)
    use(lit_material())
    world.node_tree.nodes['Background'].inputs['Color'].default_value = (0.05, 0.05, 0.06, 1)
    bpy.ops.object.light_add(type='SUN', rotation=(0.9, 0.2, 0.6)); bpy.context.object.data.energy = 4
    sc.render.film_transparent = False
    for view, cam in CAMS.items():
        sc.camera = cam
        picks = [1, 5, 9, 14, 19, 25, 31]
        strip = np.zeros((INNER, INNER * len(picks), 4), np.float32)
        for k, fi in enumerate(picks):
            show(fi)
            strip[:, k * INNER:(k + 1) * INNER] = render(f'{tmp}/p.exr', False)
        strip[..., 0:3] = np.clip(strip[..., 0:3], 0, 1) ** (1 / 2.2); strip[..., 3] = 1
        img = bpy.data.images.new('preview', INNER * len(picks), INNER, alpha=True, float_buffer=False, is_data=True)
        img.pixels.foreach_set(strip[::-1].ravel())
        img.filepath_raw = os.path.abspath(f'{PREVIEW}/{BURST}-{view}-preview.png'); img.file_format = 'PNG'; img.save()

shutil.rmtree(tmp, ignore_errors=True)
print('wrote', OUT)
