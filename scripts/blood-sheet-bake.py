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
#   ... -- impact --shed-only         write only <burst>-shed.json (below): the geometry setup, no render, seconds
#   ... -- impact --sphere --out <dir>   no liquid: a 0.12 m sphere in every frame, to check the passes by eye. Its right
#                                        edge must be red, its top green, and its centre B = 0.24 / 0.3 = 0.8
#
# Writes public/assets/lab/blood-sheets/<burst>-<view>.png and .json, and for the authored burst <burst>-shed.json:
# where a few dozen of its pieces (rope points, the larger drops and scraps, the wound lump) are in each flipbook
# frame, so the game can drop them onto a floor and leave a mark where each lands (buildBloodSheetLandings in
# blood-sheet-cards.ts, which documents the format). The bake is NOT bit-reproducible across Blender
# versions; the committed atlas is the asset, this file is its recipe. Written against Blender 5.2.
import json, math, os, shutil, sys, tempfile
import bpy
import numpy as np

args = sys.argv[sys.argv.index('--') + 1:]
BURST = args[0]
PREVIEW = args[args.index('--preview') + 1] if '--preview' in args else None
SPHERE = '--sphere' in args
OUT = args[args.index('--out') + 1] if '--out' in args else 'public/assets/lab/blood-sheets'
SHED_ONLY = '--shed-only' in args
# --angles N (2026-12-08, multi-angle): also render the side view from N-1 more cameras turned about the spray axis
# (+Z) by k * 360/N degrees, as <burst>-side-a<k>.png/.json (k = 1..N-1; a0 is the plain side view). The game packs
# a burst's angles into one atlas (blood-sheet-downscale.py --pack-angles) and picks by the camera's azimuth around
# the burst. --angles-only renders just those extra views (side and front, and the shed, already exist).
ANGLES = int(args[args.index('--angles') + 1]) if '--angles' in args else 1
ANGLES_ONLY = '--angles-only' in args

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
    # debris (see DEBRIS below): drop clusters and loners thrown by the burst, break sites per rope that shed beads,
    # and the half-size (sim m) of each torn scrap of film
    'burst_clusters': 7, 'burst_loners': 8, 'break_sites': 2,
    'scraps': (0.30, 0.16, 0.24, 0.13, 0.20, 0.34, 0.15),
}
def rope_variant(base, seed, turn):
    """A seeded VARIANT of an authored ropes recipe (2026-12-08: one burst on every hit read as 'the same card').
    The strand table is hand-tuned, so a new seed alone only reshuffles noise and debris; the fan itself moves here:
    the whole fan turns `turn` degrees about the axis, each strand's polar angle and azimuth are jittered, speeds and
    radii are scaled per strand (so different ropes are the long heavy ones), and the scrap sizes are shuffled. Every
    draw is from its own stream (seed + 10), so the variant's noise/debris streams (seed, seed+1..3) stay as they are."""
    rng = np.random.default_rng(seed + 10)
    strands = []
    for theta, phi, V, S, rad, blob in base['strands']:
        k = rng.uniform(0.8, 1.25)
        strands.append((
            float(np.clip(theta + rng.uniform(-10, 10), 4, 64)), float(phi + turn + rng.uniform(-25, 25)),
            float(V * k), float(S * rng.uniform(0.85, 1.15)), float(rad * k ** 0.5 * rng.uniform(0.9, 1.1)),
            float(np.clip(blob * rng.uniform(0.7, 1.3), 0.15, 0.5)),
        ))
    scraps = list(base['scraps'])
    rng.shuffle(scraps)
    return {**base, 'seed': seed, 'strands': strands, 'scraps': tuple(float(x) for x in scraps)}


# The bursts the game picks between per hit (blood-sheet-view.ts BLOOD_SHEET_BURSTS): the authored one and three
# seeded variants of it. Change one and rebake it; the others keep their assets.
RECIPES = {
    'impact': ROPES,
    'impact-b': rope_variant(ROPES, 19, 115),
    'impact-c': rope_variant(ROPES, 31, 235),
    'impact-d': rope_variant(ROPES, 53, 60),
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
    inside &= Q - 0.15 * ragged < 1.05 - 0.5 * smoothstep(0.3, 0.85, tl)       # late on the root drains too: no pile of films on the wound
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
        P.append(LUMP[:, :3] * (1.3 + 6 * t) + np.array([0.0, 0.0, 0.02 + 1.2 * t])); Rr.append(0.62 * lump * LUMP[:, 3])
    for p, r in (drops_at(R, DEBRIS[0], t), scraps_at(R, DEBRIS[1], t)):
        P.append(p); Rr.append(r)
    P = np.concatenate(P); Rr = np.concatenate(Rr)
    keep = P[:, 2] - Rr > -0.33                                               # liquid that has dropped out of the cell
    return P[keep], Rr[keep]

# DEBRIS: what the burst sheds. Free liquid is ballistic under the same drag law as the strands (a strand IS the locus
# of such points), so a bead let go of a rope with the rope's own velocity and drag would ride along inside it: what
# separates debris from the mass is a different drag and a small kick. Everything here draws from its own random
# streams (seed + 2 drops, seed + 3 scraps), so tuning debris does not reshuffle the ropes and films.
#   DROPS  three sources. The BURST throws clusters of fast small drops at t = 0, each cluster a ray with a spread of
#       speeds, so it strings out into a trail. TIPS shed a few drops forward of each rope. BREAKS: where a rope's
#       radius falls under the cut (found by scanning the strand over time), beads come off at that place and moment.
#       Radii are log-normal (many tiny, a few fat) with a floor of 0.022 sim m, about 2.5 px across in a 256 px cell.
#       A drop is a short teardrop along its velocity that relaxes to a ball.
#   SCRAPS  pieces of film left behind where a film's front has just retreated: an irregular outline (a few angular
#       harmonics) with a thick rim, some holed, some trailing a string; they tumble, shrink and gather into a blob,
#       and some let go of a drop or two.
BOUND_XY, BOUND_TOP = 2.02, 3.78       # debris is slowed at setup until it stays inside these (sim m; the cell is 2.25, 4.05)

def ballistic(p0, v0, k, g, dt):
    """Position and velocity after `dt` seconds of free flight with linear drag `k` and gravity `g`."""
    e = np.exp(-k * dt)
    D = (1 - e) / k
    p = p0 + v0 * D[..., None]; p[..., 2] -= g / k * (dt - D)
    v = v0 * e[..., None]; v[..., 2] -= g / k * (1 - e)
    return p, v

def strand_pv(R, st, t, q):
    """Position and velocity of the liquid at phase `q` of a strand at time `t`."""
    q = float(q) + np.array([-2e-3, 0.0, 2e-3]); h = 2e-3                     # strand_at differentiates along q
    a, b = strand_at(R, st, t, q)[0], strand_at(R, st, t + h, q)[0]
    return a[1], (b[1] - a[1]) / h

def debris_setup(R, strands, films):
    rng = np.random.default_rng(R['seed'] + 2)
    g = R['gravity']
    D = {k: [] for k in ('p0', 'v0', 'k', 't0', 'r', 'el')}
    def radius(scale=1.0):
        return float(np.clip(0.028 * scale * math.exp(rng.normal(0, 0.6)), 0.022, 0.09))
    def add(p0, v0, k, t0, r, el):
        tt = np.linspace(t0 + 1e-3, 0.82, 24) - t0
        for _ in range(40):                                # slow it until its whole flight stays in the cell
            p, _v = ballistic(np.asarray(p0, float)[None, :], np.asarray(v0, float)[None, :], k, g, tt)
            if np.abs(p[:, :2]).max() + r < BOUND_XY and p[:, 2].max() + r < BOUND_TOP:
                break
            v0 = np.asarray(v0) * 0.93
        for key, val in zip(('p0', 'v0', 'k', 't0', 'r', 'el'), (p0, v0, k, t0, r, el)):
            D[key].append(val)
    # the burst: clusters of fast drops, each a ray strung out by a spread of speeds, plus a few loners
    for c in range(R['burst_clusters'] + 1):
        loners = c == R['burst_clusters']
        th, ph = math.radians(rng.uniform(12, 78)), rng.uniform(0, 2 * math.pi)
        Vc = rng.uniform(6.0, 11.0)
        for _ in range(R['burst_loners'] if loners else rng.integers(3, 9)):
            if loners:
                th, ph, Vc = math.radians(rng.uniform(5, 75)), rng.uniform(0, 2 * math.pi), rng.uniform(4.5, 10)
            d = np.array([math.sin(th) * math.cos(ph) + 0.12, math.sin(th) * math.sin(ph), math.cos(th)]) + rng.normal(0, 0.07, 3)
            d /= np.linalg.norm(d)
            add(rng.normal(0, 0.04, 3), d * Vc * rng.uniform(0.5, 1.1), rng.uniform(1.3, 2.3), rng.uniform(-0.04, 0.01),
                radius(0.95), rng.uniform(3.0, 6.5))      # some are already out when the first frame is taken
    n_burst = len(D['r'])
    # rope tips shed a few drops forward
    for st in strands:
        for _ in range(2 + int(st['R'] * 28)):
            q, tr = rng.uniform(0, 0.08), st['t0'] + rng.uniform(0.08, 0.45)
            p, v = strand_pv(R, st, tr, q)
            add(p, v * (1 + rng.uniform(0.04, 0.3)) + rng.normal(0, 0.35, 3), st['k'] * rng.uniform(0.7, 1.1), tr,
                radius(1.15), rng.uniform(2.5, 5.0))
    n_tip = len(D['r']) - n_burst
    # where a rope pinches through, beads come off: scan each strand for the places and moments it breaks
    q = np.linspace(0, 1, 700); tg = np.linspace(0.12, 0.76, 33)
    for st in strands:
        first = np.full(len(q), 9.0)
        for t in tg[::-1]:
            _p, r, e = strand_at(R, st, t, q)
            first[e & (r <= 0.013 + 0.012 * smoothstep(0.3, 0.8, t))] = t
        broken = first < 9
        edges = np.flatnonzero(np.diff(np.concatenate([[0], broken.astype(int), [0]])))
        runs = [(a, b) for a, b in zip(edges[::2], edges[1::2]) if a > 20]          # not the nose
        for a, b in [runs[i] for i in sorted(rng.permutation(len(runs))[:R['break_sites']])]:
            for _ in range(rng.integers(2, 6)):
                qq = float(np.clip(q[(a + b) // 2] + rng.normal(0, 0.012 + 0.5 * (q[b - 1] - q[a])), 0, 1))
                tr = float(first[a:b].min() + rng.uniform(0.0, 0.14))
                p, v = strand_pv(R, st, tr, qq)
                add(p, v + rng.normal(0, 0.3, 3), st['k'] * rng.uniform(0.7, 1.4), tr, radius(0.85), rng.uniform(2.0, 4.0))
    n_break = len(D['r']) - n_burst - n_tip
    # scraps of film
    rs = np.random.default_rng(R['seed'] + 3)
    scraps = []
    for n, size in enumerate(R['scraps']):
        fl = films[rs.integers(len(films))]
        tb = rs.uniform(0.14, 0.40)
        qq = 0.06 + 0.3 * float(smoothstep(0.0, 0.8, tb)) + rs.uniform(0.0, 0.12); w = rs.uniform(0.2, 0.8)
        pi, vi = strand_pv(R, strands[fl['i']], tb, qq); pj, vj = strand_pv(R, strands[fl['j']], tb, qq)
        p0, v0 = pi * (1 - w) + pj * w, vi * (1 - w) + vj * w
        out = p0 * (1, 1, 0.3); out /= max(np.linalg.norm(out), 1e-6)
        v0 = v0 * (1 + rs.uniform(0.05, 0.25)) + out * rs.uniform(0.6, 1.6) + rs.normal(0, 0.4, 3)
        k = rs.uniform(1.2, 2.1)
        tt = np.linspace(1e-3, 0.82 - tb, 24)
        for _ in range(40):
            p, _v = ballistic(p0[None, :], v0[None, :], k, g, tt)
            if np.abs(p[:, :2]).max() + 1.3 * size < BOUND_XY and p[:, 2].max() + 1.3 * size < BOUND_TOP:
                break
            v0 = v0 * 0.93
        ax = rs.normal(0, 1, 3); ax /= np.linalg.norm(ax)
        fr = np.linalg.qr(rs.normal(0, 1, (3, 3)))[0]
        sc_ = {'p0': p0, 'v0': v0, 'k': k, 't0': tb, 'size': size, 'axis': ax, 'omega': rs.uniform(1.5, 5.0), 'frame': fr,
               'amp': rs.uniform(0.08, 0.2, 4), 'ph': rs.uniform(0, 2 * math.pi, 4), 'bend': rs.uniform(-0.5, 0.5),
               'hole': (rs.uniform(-0.3, 0.3, 2), rs.uniform(0.28, 0.42)) if n % 3 == 0 else None,
               'string': rs.uniform(1.5, 3.0) if n % 3 == 1 else 0.0, 'gather': rs.uniform(0.45, 0.75),
               'bead': rs.uniform(0, 2 * math.pi)}
        scraps.append(sc_)
        for _ in range(rs.integers(0, 3)):                 # late on some let go of a drop or two
            ts = tb + rs.uniform(0.18, 0.34)
            p, v = ballistic(p0[None, :], v0[None, :], k, g, np.array([ts - tb]))
            add(p[0] + rs.normal(0, 0.3 * size, 3), v[0] + rs.normal(0, 0.45, 3), k * rs.uniform(0.8, 1.2), ts,
                float(rs.uniform(0.026, 0.045)), rs.uniform(2.0, 3.5))
    print('debris: drops', len(D['r']), '(burst', n_burst, 'tips', n_tip, 'breaks', n_break, ') scraps', len(scraps), flush=True)
    return {k: np.array(v, float) for k, v in D.items()}, scraps

def drops_at(R, D, t):
    age = t - D['t0']
    on = age > 0
    if not on.any():
        return np.zeros((0, 3)), np.zeros(0)
    age = age[on]
    p, v = ballistic(D['p0'][on], D['v0'][on], D['k'][on], R['gravity'], age)
    r = D['r'][on]
    d = v / np.maximum(np.linalg.norm(v, axis=1, keepdims=True), 1e-6)
    el = D['el'][on] * (0.22 + 0.78 * np.exp(-age / 0.3))                     # syrup: a teardrop that relaxes, never quite to a ball
    head = r / np.sqrt(1 + 0.25 * el)
    s = np.linspace(0, 1, 7)[None, :]
    P = p[:, None, :] - d[:, None, :] * (r * el)[:, None, None] * s[..., None]
    Rr = head[:, None] * (1 - 0.55 * s)
    return P.reshape(-1, 3), Rr.reshape(-1)

def scraps_at(R, scraps, t):
    P, Rr = [np.zeros((0, 3))], [np.zeros(0)]
    u, v = np.meshgrid(np.linspace(-1.4, 1.4, 40), np.linspace(-1.4, 1.4, 40))
    rho, ang = np.hypot(u, v), np.arctan2(v, u)
    for s in scraps:
        age = t - s['t0']
        if age <= 0:
            continue
        c, vel = ballistic(s['p0'][None, :], s['v0'][None, :], s['k'], R['gravity'], np.array([age]))
        ga = float(smoothstep(0.06, s['gather'], age))                         # 0 a membrane, 1 gathered into a blob
        size = s['size'] * float(smoothstep(-0.04, 0.05, age))
        edge = (1 + (1 - 0.8 * ga) * sum(s['amp'][m] * np.sin((m + 2) * ang + s['ph'][m]) for m in range(4))) * (1 - 0.78 * ga)
        inside = rho < edge
        dist = (edge - rho) * size
        if s['hole'] is not None and ga < 0.8:
            hd = np.hypot(u - s['hole'][0][0], v - s['hole'][0][1]) - s['hole'][1] * (1 + 0.5 * ga) * (1 - 0.78 * ga)
            inside &= hd > 0; dist = np.minimum(dist, hd * size)
        rim = 0.036 * (1 + 0.5 * ga) * min(1.0, 0.55 + 2.5 * s['size'])
        rf = 0.018 + (rim - 0.018) * ga * ga                                  # gathered, it is one smooth blob
        r = rf + (rim - rf) * np.exp(-(dist / 0.032) ** 2)
        local = np.stack([u, v, s['bend'] * (u * u - v * v)], -1)[inside] * size
        a = s['omega'] * age; ax = s['axis']                                   # a slow tumble (Rodrigues)
        w = local @ s['frame'].T
        w = w * math.cos(a) + np.cross(ax, w) * math.sin(a) + ax[None, :] * (w @ ax)[:, None] * (1 - math.cos(a))
        P.append(c + w); Rr.append(r[inside])
        if ga > 0.3:                                                           # the gathered mass
            P.append(c); Rr.append(np.array([min(0.085, (ga - 0.3) * (0.5 * s['size'] + 0.03))]))
        if s['string'] > 0:                                                    # a string trailing behind, drawn thin
            n = 40; x = np.linspace(0, 1, n)
            L = s['size'] * s['string'] * float(smoothstep(0.0, 0.15, age)) * (1 - 0.7 * ga)
            dv = vel[0] / max(np.linalg.norm(vel[0]), 1e-6)
            P.append(c - dv[None, :] * (0.6 * size * (1 - 0.78 * ga) + L * x)[:, None] + np.array([0, 0, -0.25 * L])[None, :] * (x * x)[:, None])
            Rr.append((0.026 - 0.011 * x) * (1 + 0.3 * np.sin(14 * x + s['bead'])) * (1 + 0.8 * np.exp(-((x - 0.92) / 0.08) ** 2)))
    return np.concatenate(P), np.concatenate(Rr)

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
    DEBRIS = debris_setup(R, *ROPE_STATE[:2])
    dom = ropes_object(R)

# THE SHED FILE: the paths of representative pieces, for landing them. Lengths are in CELLS (sim metres / view_m, so
# 1 = the card's edge), relative to the wound: x lateral (+X, the right of both atlases), y depth (+Y, away from the
# side camera), z along the spray axis. A piece's path covers the flipbook frames it exists in, from `first`; one that
# ends early broke, drained or left the cell. Times are the frames' own (ropes_frame), so a path matches the picture.
SHED_ROPE_Q = (0.02, 0.35, 0.7)        # emission phases recorded on each rope: the tip and two points behind it
SHED_DROPS, SHED_SCRAPS = 24, 4        # the largest of each

def write_shed(path):
    strands, _films, lump_pts = ROPE_STATE
    drops, scraps = DEBRIS
    times = [(fi + 0.8) / FPS for fi in range(FRAMES)]
    tracks = []                                            # (kind, per-frame (position or None), per-frame radius)
    q = np.linspace(0, 1, 700)
    for st in strands:
        per = [strand_at(R, st, t, q) for t in times]
        for qq in SHED_ROPE_Q:
            k = int(round(qq * (len(q) - 1)))
            cut = [0.013 + 0.012 * smoothstep(0.3, 0.8, t) for t in times]
            tracks.append(('rope', [p[k] if e[k] and r[k] > c and p[k][2] - r[k] > -0.33 else None for (p, r, e), c in zip(per, cut)], [r[k] for _p, r, _e in per]))
    for i in np.argsort(-drops['r'])[:SHED_DROPS]:
        pos = []
        for t in times:
            age = t - drops['t0'][i]
            p = ballistic(drops['p0'][i][None, :], drops['v0'][i][None, :], drops['k'][i:i + 1], R['gravity'], np.array([max(age, 1e-4)]))[0][0]
            pos.append(p if age > 0 and p[2] - drops['r'][i] > -0.33 else None)
        tracks.append(('drop', pos, [drops['r'][i]] * FRAMES))
    for sc_ in sorted(scraps, key=lambda s: -s['size'])[:SHED_SCRAPS]:
        pos = []
        for t in times:
            age = t - sc_['t0']
            p = ballistic(sc_['p0'][None, :], sc_['v0'][None, :], sc_['k'], R['gravity'], np.array([max(age, 1e-4)]))[0][0]
            pos.append(p if age > 0 and p[2] - 0.35 * sc_['size'] > -0.33 else None)
        tracks.append(('scrap', pos, [0.35 * sc_['size']] * FRAMES))
    lump_r = [0.62 * 0.21 * (1 - smoothstep(0.02, 0.30, t)) * float(lump_pts[:, 3].mean()) for t in times]
    tracks.append(('lump', [np.array([0.0, 0.0, 0.02 + 1.2 * t]) if 0.21 * (1 - smoothstep(0.02, 0.30, t)) > 0.02 else None for t in times], lump_r))
    pieces = []
    for kind, pos, rad in tracks:
        first = next((i for i, p in enumerate(pos) if p is not None), None)
        if first is None:
            continue
        last = first
        while last + 1 < FRAMES and pos[last + 1] is not None:
            last += 1
        r = float(np.median(rad[first:last + 1])) / view_m
        pieces.append({'kind': kind, 'r': round(r, 5), 'first': first,
                       'path': [round(float(v) / view_m, 4) for p in pos[first:last + 1] for v in p]})
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    with open(path, 'w') as fh:
        fh.write('{"version": 1, "burst": %s, "frames": %d, "fps": %d, "pieces": [\n' % (json.dumps(BURST), FRAMES, FPS))
        fh.write(',\n'.join('  ' + json.dumps(p) for p in pieces))
        fh.write('\n]}\n')
    print('shed:', len(pieces), 'pieces,', sum(p['first'] + len(p['path']) // 3 == FRAMES for p in pieces), 'last to the end ->', path, flush=True)

if AUTHORED and not SPHERE:
    write_shed(f'{OUT}/{BURST}-shed.json')
if SHED_ONLY:
    shutil.rmtree(tmp, ignore_errors=True)
    sys.exit(0)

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
# The turned side cameras: the side camera rotated by th about +Z. Camera k sits toward (sin th, -cos th) from the
# axis and its image's right is (cos th, sin th): blood-sheet-cards.ts sheetAngleOf assumes exactly this.
for k in range(1, ANGLES):
    th = 2 * math.pi * k / ANGLES
    CAMS[f'side-a{k}'] = camera(f'side-a{k}', (20 * math.sin(th), -20 * math.cos(th), (0.5 - ANCHOR['side'][1]) * view_m),
                                (math.pi / 2, 0, th))
if ANGLES_ONLY:
    CAMS = {v: c for v, c in CAMS.items() if v.startswith('side-a')}
ANCHOR.update({v: ANCHOR['side'] for v in CAMS if v.startswith('side-a')})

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
                   'frames': FRAMES, 'fps': FPS, 'worldSize': WORLD_SIZE, 'anchor': list(ANCHOR[view]),
                   **({'view': 'side', 'angle': int(view[6:]), 'angles': ANGLES} if view.startswith('side-a') else {})},
                  fh, indent=2)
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
