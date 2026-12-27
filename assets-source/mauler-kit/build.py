# assets-source/mauler-kit/build.py
#
# Sweep the Mauler's hooked teeth, hand claws and ridged temple horns in bind space.
# blender -b -t 3 --python-exit-code 1 -P assets-source/mauler-kit/build.py
# npx tsx scripts/blender-kit.ts mauler .lab-tmp/mauler-parts.glb
from pathlib import Path
import bpy
from math import sin, pi

root = Path(__file__).resolve().parents[2]
exec((root / 'assets-source/twinhead-kit/kit_sculpt.py').read_text())
bpy.ops.wm.read_factory_settings(use_empty=True)
material = bpy.data.materials.new('tooth')
material.diffuse_color = (1, 1, 1, 1)


def hook(name, base, bend, tip, radius, tint, rings=6, ridges=False):
    # Cubic taper over a quadratic arc. Stain the roots burgundy. Vertex
    # colour keeps even the little incisors from reading as a white stripe.
    a, b, c = (bv(*p) for p in (base, bend, tip))
    steps = [i / rings for i in range(rings + 1)]
    points = [a*(1-u)**2 + 2*u*(1-u)*b + u*u*c for u in steps]
    radii = [radius * (1-u**1.45) * (1+.09*sin(12*pi*u) if ridges else 1) for u in steps]
    segs = 12 if ridges else 8
    obj = tube(name, points, radii, segs=segs)
    mesh = obj.data
    mesh.materials.append(material)
    for face in mesh.polygons:
        face.use_smooth = True
    colors = mesh.color_attributes.new(name='Stain', type='FLOAT_COLOR', domain='POINT')
    for v in mesh.vertices:
        u = min(1, (v.index // segs) / rings)
        colors.data[v.index].color = [lo + (hi-lo)*u**.6 for lo, hi in zip((.13, .033, .046), tint)] + [1]


for s, side in ((1, 'l'), (-1, 'r')):
    ivory = (.95, .78, .54)
    for i, length in enumerate((.076, .088, .070, .118, .080, .062)):
        x = .019 + i*.035
        z = .802 - 2.0*x*x
        hook('skull|fang', (s*x, 1.192, z), (s*x, 1.155, z+.016),
             (s*(x-.008), 1.192-length, z-.012), .024 if i == 3 else .019, ivory)
    for i, length in enumerate((.071, .062, .073, .059, .146)):
        x = .018 + .036*i
        z = .818 - 2.38*x*x
        hook('skull|tusk', (s*x, .924, z), (s*(x+.015), .966, z+.035),
             (s*(x+.003), .924+length, z+.011), .033 if i == 4 else .018, ivory)
    hook('skull|temple', (s*.213, 1.325, .56), (s*.385, 1.358, .54),
         (s*.41, 1.47, .366), .087, (.085, .04, .048), rings=24, ridges=True)
    for i in range(3):
        x = s*(.392+.063*i)
        hook('foreArm.'+side+'|claw', (x, .741, .582), (x, .684, .704),
             (x-s*.04, .653+.014*i, .582), .036, (.26, .135, .145))

out = root / '.lab-tmp/mauler-parts.glb'
out.parent.mkdir(exist_ok=True)
bpy.ops.export_scene.gltf(filepath=str(out), export_format='GLB', export_vertex_color='ACTIVE')
