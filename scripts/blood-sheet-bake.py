# scripts/blood-sheet-bake.py
#
# BLOOD SHEET BAKE (spec docs/superpowers/specs/2026-12-07-blood-sheet-flipbooks-design.md). Simulates one burst of
# liquid in Blender, renders every flipbook frame from the SIDE and from the FRONT, and packs each view into the atlas
# the game plays (src/lab/sdf-zombie/blood-sheet-cards.ts reads the sidecar):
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
SIM_FRAMES = 96            # sim frames baked; the flipbook samples them fast first and slow last (sim_frame)
EASE = 0.4                 # how much of the sampling is even; the rest eases out. 1 = evenly spaced
THICK_MAX_M = 0.06         # game metres of liquid that read as fully thick
SIGMA = 2.0                # absorption per sim metre in the thickness pass
ANCHOR = {'side': (0.5, 0.1), 'front': (0.5, 0.5)}

# One recipe per burst. Sources are (location, rotation in degrees, scale, velocity, velocity along normals) in SIM
# units; the spray axis is +Z and the wound is the origin. A sheet is what two masses make when they collide: it spreads
# in the plane across the line they met along. So the burst is two rows of flattened slugs, one each side of the XZ
# plane, thrown up together and at each other along Y (the side camera sees the sheet's face), faster toward the top so
# the sheet is drawn out along the spray, and a slow slug behind them for the tail. Thin, fast, colliding sources tear;
# fat slow ones make a lump. `res` matters as much as the sources: a finer grid lets the sheet thin further before it
# tears, and it then tears into an even net (120 did, with these sources); a coarser one leaves a slab with a few holes.
# Mantaflow's viscosity solver (use_viscosity, 0.3) was tried and dropped: a gum lump that never spread, ten times slower.
RECIPES = {
    'impact': {
        'res': 112, 'time_scale': 0.21, 'gravity': 3.0, 'mesh_radius': 2.0, 'velocity_random': 3.0,
        'sources': [
            # the near row, thrown up and away from the camera: slow and left at the wound, fast and right at the top
            ((-0.05, -0.09, 0.00), (-20, 0, 0), (0.110, 0.060, 0.12), (-1.3, 2.0, 2.6), 0.5),
            ((0.00, -0.10, 0.16), (-20, 0, 0), (0.160, 0.075, 0.17), (0.1, 2.8, 4.0), 0.5),
            ((0.06, -0.09, 0.33), (-20, 0, 0), (0.120, 0.055, 0.13), (1.2, 2.2, 5.0), 0.5),
            # the far row, thrown up and toward the camera, slower, so the near row runs into it all along its length.
            # Unequal sizes and speeds on purpose: equal ones make an even sheet, and an even sheet tears into a net
            ((-0.03, 0.09, 0.06), (-20, 0, 0), (0.130, 0.060, 0.14), (-0.5, -2.6, 1.8), 0.5),
            ((0.03, 0.10, 0.24), (-20, 0, 0), (0.100, 0.050, 0.12), (0.4, -1.8, 3.0), 0.5),
            ((0.06, 0.09, 0.39), (-20, 0, 0), (0.130, 0.060, 0.13), (0.6, -2.6, 3.8), 0.5),
            ((0.00, 0.00, -0.04), (0, 0, 0), (0.07, 0.07, 0.16), (0.1, 0.0, 1.6), 0.3),       # the tail
        ],
    },
}
R = RECIPES[BURST]
if '--res' in args:
    R['res'] = int(args[args.index('--res') + 1])

tmp = tempfile.mkdtemp(prefix='blood-sheet-')
bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene


def sim_frame(fi):
    """The sim frame flipbook frame `fi` shows. Eased out: a burst opens fast and then hangs, so the lump the sim
    starts from is over in the first few frames and most of the flipbook is the open sheet."""
    u = (fi + 1) / FRAMES
    return max(1, round(SIM_FRAMES * (EASE * u + (1 - EASE) * (1 - (1 - u) ** 2))))

sc.frame_start, sc.frame_end = 1, SIM_FRAMES
sc.gravity = (0, 0, -R['gravity'])              # weaker than life: the sheet should hang and sag, not fall back

# --- the liquid -------------------------------------------------------------------------------------------------
view_m = WORLD_SIZE * SIM_SCALE                       # the side of the square both cameras see, sim metres
if SPHERE:                                             # a known shape in place of the liquid, to check the passes
    bpy.ops.mesh.primitive_uv_sphere_add(radius=0.12, location=(0, 0, (0.5 - ANCHOR['side'][1]) * view_m), segments=64, ring_count=32)
    dom = bpy.context.object
    bpy.ops.object.shade_smooth()
else:
    bpy.ops.mesh.primitive_cube_add(size=view_m + 0.5, location=(0, 0, (0.5 - ANCHOR['side'][1]) * view_m))
    dom = bpy.context.object
    m = dom.modifiers.new('Fluid', 'FLUID'); m.fluid_type = 'DOMAIN'
    d = m.domain_settings
    d.domain_type = 'LIQUID'; d.resolution_max = R['res']
    d.use_mesh = True; d.mesh_scale = 2; d.mesh_particle_radius = R['mesh_radius']
    d.cache_type = 'ALL'; d.cache_directory = tmp + '/cache'
    d.cache_frame_start, d.cache_frame_end = 1, SIM_FRAMES
    d.flip_ratio = 0.97; d.time_scale = R['time_scale']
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
        sc.frame_set(sim_frame(fi))
        dom.data.materials[0] = MAT_N
        n = render(f'{tmp}/n.exr', True)
        dom.data.materials[0] = MAT_T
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
    dom.data.materials[0] = lit_material()
    world.node_tree.nodes['Background'].inputs['Color'].default_value = (0.05, 0.05, 0.06, 1)
    bpy.ops.object.light_add(type='SUN', rotation=(0.9, 0.2, 0.6)); bpy.context.object.data.energy = 4
    sc.render.film_transparent = False
    for view, cam in CAMS.items():
        sc.camera = cam
        picks = [1, 5, 9, 14, 19, 25, 31]
        strip = np.zeros((INNER, INNER * len(picks), 4), np.float32)
        for k, fi in enumerate(picks):
            sc.frame_set(sim_frame(fi))
            strip[:, k * INNER:(k + 1) * INNER] = render(f'{tmp}/p.exr', False)
        strip[..., 0:3] = np.clip(strip[..., 0:3], 0, 1) ** (1 / 2.2); strip[..., 3] = 1
        img = bpy.data.images.new('preview', INNER * len(picks), INNER, alpha=True, float_buffer=False, is_data=True)
        img.pixels.foreach_set(strip[::-1].ravel())
        img.filepath_raw = os.path.abspath(f'{PREVIEW}/{BURST}-{view}-preview.png'); img.file_format = 'PNG'; img.save()

shutil.rmtree(tmp, ignore_errors=True)
print('wrote', OUT)
