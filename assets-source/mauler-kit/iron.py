# assets-source/mauler-kit/iron.py
#
# Corroded breathing apparatus, clamp jaw and talons for the second Mauler.
# blender -b -t 3 --python-exit-code 1 -P assets-source/mauler-kit/iron.py
# npx tsx scripts/blender-kit.ts mauler-iron .lab-tmp/mauler-iron-parts.glb
from pathlib import Path
import bpy
import sys
from math import sin, pi

root = Path(__file__).resolve().parents[2]
husk = '--husk' in sys.argv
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
        colors.data[v.index].color = [lo + (hi-lo)*u**.6 for lo, hi in zip((.026, .007, .01), tint)] + [1]


def finish(label, rgb):
    mat = bpy.data.materials.new(label)
    mat.use_nodes = True
    mat.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (*rgb, 1)
    return mat


iron = finish('iron', (.036, .04, .045))
rust = finish('rustplate', (.178, .045, .016))
brass = finish('brass', (.247, .15, .055))
hose = finish('cable', (.008, .005, .007))
black = finish('soot', (.002, .001, .001))


def pipe(label, points, radii, mat, segs=10, smooth=True):
    part = tube(label, points, radii, segs=segs)
    part.data.materials.append(mat)
    # Edge wear and soot in the bellows and at the ends of the pipes.
    wear = part.data.color_attributes.new(name='Patina', type='FLOAT_COLOR', domain='POINT')
    for vertex in part.data.vertices:
        x, y, z = vertex.co
        i = vertex.index // segs
        value = .58 + .18*sin(104*x+55*y-37*z) + .13*sin(191*z+27*x)
        if not smooth and i in (0, len(points)-1):
            value *= .46
        if label.endswith('|hose'):
            value = .24 if i%2 == 0 else .91
        wear.data[vertex.index].color = (min(1, 1.21*value), value, .91*value, 1)
    for f in part.data.polygons:
        f.use_smooth = smooth


def collar(label, center, axis, radius, width, mat, segs=10):
    d = axis.normalized() * width
    pipe(label, [center-d*.5, center-d*.34, center+d*.34, center+d*.5],
         [radius*.87, radius, radius, radius*.87], mat, segs, False)


def iron_jaw(s):
    # Two broken arcades, with a missing incisor and one sheared canine.
    ivory = (.465, .35, .212)
    for i, length in enumerate((.055, .041, .069, .117, .064)):
        x = .016 + i*.031
        z = .793 - 3.25*x*x
        if s == 1 and i == 1:
            continue
        hook('skull|fang', (s*x, 1.146, z), (s*x, 1.111, z+.022),
             (s*(x-.009), 1.146-length*(.73 if i == 3 and s == -1 else 1), z-.011),
             .025 if i == 3 else .017, ivory)
    for i, length in enumerate((.053, .063, .039, .108)):
        x = .014 + .034*i
        z = .82 - 2.79*x*x
        hook('skull|tusk', (s*x, .988, z), (s*(x+.006), 1.046, z+.025),
             (s*(x+.022), .988+length, z+.014), .024 if i == 3 else .014, ivory)

    # Black, split nasal cavity and a bolted jaw rail.
    pipe('skull|nasal', [bv(s*.009, 1.258, .774), bv(s*.019, 1.213, .827),
                         bv(s*.025, 1.192, .822)], [.012, .021, .015], black)
    pipe('skull|mandible', [bv(s*.185, 1.185, .612), bv(s*.181, 1.061, .658),
         bv(s*.16, .963, .731), bv(s*.107, .922, .796), bv(0, .913, .837)],
         [.05, .033, .049, .037, .032], iron, 8, False)
    for x, y, z, r in ((.198, 1.189, .665, .054), (.146, .963, .761, .037)):
        axis = bv(s*.46, 0, 1)
        origin = bv(s*x, y, z)
        collar('skull|hinge', origin, axis, r, .051, rust)
        collar('skull|nut', origin+axis*.027, axis, r*.54, .022, brass, 6)

    # The lower fittings and the entire flexible line ride the skull together.
    a, b, c, d = [bv(s*x, y, z) for x,y,z in [
        (.17, 1.32, .53), (.409, 1.329, .548), (.352, .824, .567), (.143, .965, .72)]]
    pts = [a*(1-t)**3 + 3*b*t*(1-t)**2 + 3*c*t*t*(1-t) + d*t**3 for t in [i/34 for i in range(35)]]
    pipe('skull|hose', pts, [.038 if i%2 else .032 for i in range(35)], hose)
    for k in range(5, 28, 3):
        collar('skull|rib', pts[k], pts[k+1]-pts[k-1], .041, .011, iron, 8)
    for k in [3, 28, 31]:
        collar('skull|crimp', pts[k], pts[k+1]-pts[k-1], .045, .024, brass if k==28 else iron)


def husk_jaw():
    # A shrunken arcade tied to the cheek on the low side. Two splinters
    # run down the open part of the face, bracing the collapsing nasal wall.
    bone = finish('horn', (.137, .082, .051))
    shadow = finish('void', (.009, .003, .002))
    eye = finish('cacoeye', (.051, .008, .005))
    # The little eye above the split is on the hump in the saved depth
    # map. Seat it on the spine so it stays buried when the head dips.
    pit = bv(-.124, 1.56, .489)
    gaze = bv(-.26, .73, .63).normalized()
    side = bv(0, 1, 0).cross(gaze).normalized()
    up = gaze.cross(side)
    angles = [i * pi/8 for i in range(17)]
    lid = [pit + side*(.041*math.cos(t)) + up*(.057*sin(t))
           + gaze*(.008+.009*sin(t-.53)) for t in angles]
    pipe('spine|socket', lid, [.018+.005*sin(t+.37) for t in angles], shadow, 8)
    pipe('spine|eye', [pit+gaze*t for t in (-.036, .008, .022, .027)],
         [.026, .036, .027, .008], eye, 12)
    pipe('spine|pupil', [pit+gaze*t for t in (.025, .027, .028)],
         [.012, .010, .005], shadow, 8)
    pipe('skull|splint', [bv(-.165, 1.255, .698), bv(-.167, 1.208, .728),
         bv(-.156, 1.134, .739), bv(-.163, 1.041, .742), bv(-.147, .97, .756)],
         [.031, .023, .018, .014, .026], bone)
    pipe('skull|splint', [bv(-.065, 1.221, .749), bv(-.068, 1.174, .757),
         bv(-.051, 1.134, .746), bv(-.061, 1.041, .737), bv(-.043, .97, .756)],
         [.021, .016, .013, .009, .017], bone)
    pipe('skull|septum', [bv(-.12, 1.27, .678), bv(-.095, 1.209, .775),
         bv(-.108, 1.113, .781), bv(-.134, 1.03, .736)], [.033,.018,.011,.007], shadow)
    # A crooked bite. The broken stumps sit behind the curled bottom lip.
    for i, length in enumerate((.043, .031, .052, .023, .037, .074)):
        x = -.018 + .027*i
        z = .787 - 3.9*x*x
        y = .976 + x*.17
        hook('skull|stump', (x, y, z), (x+.007, y+.021, z+.019),
             (x+.012, y+length, z+.012), .014, (.24,.172,.095))
    # An incomplete raised rim around the collapsed socket. Both ends
    # disappear into the cheek. The high orbit keeps its deep shadow.
    pipe('skull|orbit', [bv(x,y,z) for x,y,z in [
        (-.018, 1.286, .717), (.012, 1.223, .779), (.041, 1.166, .78),
        (.084, 1.143, .758), (.14, 1.158, .729), (.178, 1.20, .684), (.189, 1.272, .625)]],
        [.021,.014,.010,.014,.012,.017,.030], bone)


if husk:
    husk_jaw()

for s, side in ((1, 'l'), (-1, 'r')):
    if not husk:
        iron_jaw(s)
    # The three knuckles taper into separate, deeply hooked talons.
    for i in range(3):
        x = s*(.482+.078*i)
        hook('foreArm.'+side+'|claw', (x, .583, .579-.008*i), (x+s*(i-1)*.031, .439, .689),
             (x-s*.077, .317+.041*i, .485), .037, (.012, .009, .007), rings=9)

# Bent, staggered exhausts rise out of the left trapezius. Dark bores at
# the bevels, with the pipes raked backward from their mounts.
for i in range(3):
    # Anchor both outboard vents in the deltoid so a severed arm takes them.
    mount = 'upperArm.l|' if i > 0 else 'spine|'
    root_p = bv([.178, .36, .469][i], 1.42-i*.031, .132+i*.026)
    k = bv(.073+.047*i, .379-i*.061, -.065)
    end = root_p+k
    axis = bv(.42+.22*i, .9-.14*i, .23)
    mid = root_p + bv(.041+.028*i,.229-.028*i,-.095)
    pipe(mount+'stack', [root_p, mid, end-axis*.054, end],
         [.079, .066, .054, .056], iron, 12)
    collar(mount+'seat', mid-k*.21, k, .088, .064, rust)
    collar(mount+'flange', end-axis*.026, axis, .063, .025, brass)
    collar(mount+'bore', end+axis*.006, axis, .048, .01, black)

if not husk:
    # Iron balances the stacks with a cuff. Husk has bare wrists.
    wrist = bv(-.58, .714, .406)
    fore = bv(.13, -.285, .329).normalized()
    collar('foreArm.r|cuff', wrist, fore, .136, .137, iron, 14)
    for f in [-1, 1]:
        collar('foreArm.r|lip', wrist+fore*.058*f, fore, .142, .025, rust, 14)

    for a in [-.89, -.36, .17, .7]:
        normal = bv(1,0,0).cross(fore).normalized()
        radial = normal*math.cos(a)+fore.cross(normal)*math.sin(a)
        collar('foreArm.r|rivet', wrist+radial*.136, radial, .016, .014, brass, 6)

    # An inset lock breaks up the chin rail.
    collar('skull|lock', bv(0,.915,.835), bv(0,0,1), .047, .056, rust, 8)
    collar('skull|bolt', bv(0,.915,.865), bv(0,0,1), .026, .02, iron, 6)

out = root / ('.lab-tmp/mauler-husk-parts.glb' if husk else '.lab-tmp/mauler-iron-parts.glb')
out.parent.mkdir(exist_ok=True)
bpy.ops.export_scene.gltf(filepath=str(out), export_format='GLB', export_vertex_color='ACTIVE')
