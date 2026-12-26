"""Blender kit for the bare-chested gunner. Run at repository root, see README."""
from pathlib import Path
from math import sin, cos, pi
import bpy, bmesh, json

root = Path(__file__).resolve().parents[2]
exec((root / "assets-source/twinhead-kit/kit_sculpt.py").read_text())
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.context.scene.collection.children.link(bpy.data.collections.new("mech"))
for mat, rgb in {
    "iron": (.048,.051,.055), "rustplate": (.057,.071,.066),
    "chrome": (.35,.33,.29), "brass": (.48,.25,.069),
    "leather": (.045,.028,.019), "cable": (.024,.024,.022),
}.items():
    material = bpy.data.materials.new(mat)
    material.diffuse_color = (*rgb,1)
    material.node_tree.nodes.get("Principled BSDF").inputs["Base Color"].default_value = (*rgb,1)

# Coordinates below are millimetres in the character's rest pose, +z forward.
def point(x,y,z):
    return bv(x*.001,y*.001,z*.001)

# Unwrap in the rest pose. One UV seam at the back of each loft, and
# separate planar caps so the worn edges follow the actual contour.
tiles = {}
def unwrap(mesh, rings, levels, right):
    uv = mesh.uv_layers.new(name="Wear")
    if not rings:  # Studs and knuckles use a spherical projection.
        lo = [min(v.co[k] for v in mesh.vertices) for k in range(3)]
        hi = [max(v.co[k] for v in mesh.vertices) for k in range(3)]
    for poly in mesh.polygons:
        coords = []
        for i in poly.vertices:
            if rings:
                ring, column = divmod(i,rings)
                # Offset the right-side pieces so chips do not repeat in pairs.
                column = (column + (rings//3 if right else 0)) % rings
                a = column/rings
                if ring == len(levels):  # tube end points
                    coords.append((None, i % 2))
                elif len(poly.vertices) == rings:
                    coords.append((.5+.48*sin(2*pi*a), .5+.48*cos(2*pi*a)))
                else:
                    u = ((column + rings//2) % rings)/rings
                    v = levels[ring]
                    if rings == 7:  # room for both tube caps
                        v = .06+.88*v
                    coords.append((u,v))
            else:
                x,y,z = [(mesh.vertices[i].co[k]-lo[k])/(hi[k]-lo[k])-.5 for k in range(3)]
                coords.append((.5+math.atan2(x,-y)/(2*pi), .5+math.atan2(z,math.hypot(x,y))/pi))
        us = [u for u,v in coords if u is not None]
        seam = len(poly.vertices) != rings and max(us)-min(us) > .5
        def shift(u):
            return 1 if seam and u < .5 else u
        for loop,(u,v) in zip(poly.loop_indices,coords):
            uv.data[loop].uv = (shift(u) if u is not None else sum(map(shift,us))/len(us), v)

def part(bone, name, mat, obj, rings=0, levels=None):
    unwrap(obj.data,rings,levels,bone.endswith('.r'))
    if rings > 7:  # Blender needs the loft caps triangulated for tangents.
        bm=bmesh.new()
        bm.from_mesh(obj.data)
        bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts)>4])
        bm.to_mesh(obj.data)
        bm.free()
    tiles[bone+'|'+name] = name if name in ('pot','knee','toe','boot') else mat
    plain(obj,mat)
    install(obj,bone+'|'+name)

def piping(bone,name,mat,r,pts):
    part(bone,name,mat,tube(name,[point(*p) for p in pts],[r*.001]*len(pts),7),7,
        [i/(len(pts)-1) for i in range(len(pts))])

def stud(bone,name,mat,p,axes):
    bm=bmesh.new()
    x,y,z=axes
    transform=Matrix.Translation(point(*p)) @ Matrix.Diagonal((x,z,y,1))
    bmesh.ops.create_icosphere(bm, subdivisions=2, radius=.001, matrix=transform)
    part(bone,name,mat,mkobj(name,bm))

def loft(bone,name,mat,rows,warp=None,n=18):
    # Cross sections: elevation, center x/z, lateral and sagittal radii.
    bm=bmesh.new()
    rings=[]
    for y,x,z,w,d in rows:
        row=[]
        for i in range(n):
            a=i*2*pi/n
            p=(x+w*sin(a),y,z+d*cos(a))
            row.append(bm.verts.new(point(*(warp(a,*p) if warp else p))))
        rings.append(row)
    for lo,hi in zip(rings,rings[1:]):
        for i in range(n):
            bm.faces.new((lo[i-1],lo[i],hi[i],hi[i-1]))
    bm.faces.new(rings[0]); bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    part(bone,name,mat,mkobj(name,bm),n,
        [(r[0]-rows[0][0])/(rows[-1][0]-rows[0][0]) for r in rows])

# Deep rolled brim, low at the nape, kicked up over the eye sockets.
def brim(a,x,y,z):
    k=max(0,(2185-y)/75)
    return x,y-k*(21-19*cos(a)),z+k*18*max(0,cos(a))**6

def helmet():
    b='skull'
    loft(b,'pot','rustplate',[(2110,0,-6,127,130),(2119,0,-6,129,133),
        (2134,0,-7,118,123),(2185,0,-10,107,108),(2211,0,-10,91,91),
        (2229,0,-10,59,58),(2235,0,-10,26,25)],brim,32)
    piping(b,'welt','iron',6,[brim(a,128*sin(a),2114,-6+131*cos(a))
        for a in [i*pi/20 for i in range(41)]])
    loft(b,'rim','cable',[(2122,0,-7,126,130),(2125,0,-7,126,131),
        (2139,0,-7,120,124),(2141,0,-7,117,121)],brim,32)
    piping(b,'ridge','iron',9,[(0,2141,117),(0,2189,98),(0,2218,74),
        (0,2233,38),(0,2236,-11),(0,2229,-71),(0,2198,-104),(0,2150,-125)])
    # Brass inverted spear insignia, a dark enamel inset and two wing bars.
    stud(b,'badge','brass',(0,2166,110),(19,27,7))
    stud(b,'inset','cable',(0,2166,115),(12,17,5))
    piping(b,'blade','chrome',3,[(0,2150,120),(0,2184,119)])
    for s in [-1,1]:
        for i in range(2):
            piping(b,'wing'+str((s,i)),'brass',3,[(s*12,2162+i*9,114),
                (s*33,2169+i*9,108),(s*52,2181+i*9,93)])
        # Temple hinge and curved leather cheek stay, open down the front.
        stud(b,'hinge'+str(s),'iron',(s*105,2072,-6),(21,45,39))
        stud(b,'boss'+str(s),'brass',(s*123,2076,-6),(6,17,17))
        stud(b,'pivot'+str(s),'cable',(s*129,2076,-6),(4,10,10))
        piping(b,'stay'+str(s),'leather',10,[(s*112,2085,22),(s*99,2036,37),
            (s*83,1984,66),(s*59,1938,80),(s*28,1911,71),(0,1907,70)])
        for a in (.62,1.55,2.62):
            stud(b,'rivet'+str((s,a)),'brass',brim(a,s*123*sin(a),2130,-6+126*cos(a)),(5,5,5))

def belt():
    b='pelvis'
    loft(b,'webbing','leather',[(1260,0,0,206,158),(1266,0,0,214,163),
        (1333,0,0,181,142),(1343,0,0,175,138)],n=28)
    for y,w,d in [(1266,211,161),(1334,180,141)]:
        piping(b,'seam'+str(y),'cable',5,[(w*sin(i*pi/16),y,d*cos(i*pi/16)) for i in range(33)])
    stud(b,'clasp','brass',(0,1302,160),(59,40,13))
    stud(b,'buckle','iron',(0,1302,167),(44,29,12))
    for s in [-1,1]:
        for j in range(3):
            a=s*(.46+j*.17)
            x,z=205*sin(a),157*cos(a)
            piping(b,'cartridge'+str((s,j)),'brass',12,[(x,1254,z),(x,1335,z-11)])
            piping(b,'link'+str((s,j)),'cable',15,[(x,1286,z),(x,1304,z-2)])
        x=s*174
        loft(b,'pouch'+str(s),'leather',[(1206,x,0,28,34),(1225,x,0,44,44),
            (1296,x,0,39,43),(1314,x,0,32,39)],n=10)
        stud(b,'stud'+str(s),'brass',(s*213,1263,11),(8,10,10))

def limbs(s,side):
    # Washed metal knee cup, straps, turned boot cuff and stacked toe cap.
    b='shin.'+side
    x=s*122
    for y in (638,695):
        loft(b,'strap'+str(y),'leather',[(y,x,0,91,94),(y+26,x,0,93,97)],n=14)
    loft(b,'knee','rustplate',[(614,x,79,34,22),(685,x,73,80,41),
        (756,x,61,92,58),(796,x,57,80,49),(810,x,60,62,32)],n=12)
    piping(b,'keel','iron',8,[(x,634,101),(x,726,118),(x,784,113)])
    for t in [-1,1]:
        stud(b,'pin'+str(t),'brass',(x+t*63,758,103),(10,10,6))
    x=s*137
    loft(b,'boot','leather',[(100,x,0,85,91),(207,x,1,84,88),(267,x,0,80,86),
        (293,x,0,89,92),(467,x,0,93,97),(498,x,0,101,101),(529,x,0,102,102)])
    for y in (191,258,466,513):
        r=106 if y>400 else 90
        loft(b,'band'+str(y),'cable',[(y,x,0,r,r),(y+16,x,0,r+2,r+2)])
    b='foot.'+side
    x=s*142
    loft(b,'sole','cable',[(2,x,68,98,177),(12,x,68,107,185),(44,x,68,107,185)])
    loft(b,'vamp','leather',[(39,x,68,107,184),(83,x,66,102,179),
        (111,x,43,97,149),(171,x,0,90,102),(200,x,0,83,92)])
    loft(b,'toe','iron',[(43,x,169,102,94),(75,x,168,98,94),(99,x,161,86,84),(115,x,141,52,61)],n=14)
    b='forearm.'+side
    loft(b,'wrap','leather',[(1121,s*295,52,68,69),(1155,s*294,50,74,72),
        (1203,s*290,43,76,77),(1281,s*285,31,88,87)])
    for y in (1140,1180,1250):
        r=76+(y-1140)*.12
        loft(b,'ring'+str(y),'cable',[(y,s*291,42,r,r),(y+14,s*291,42,r+2,r+2)])
    b='hand.'+side
    for j in range(4):
        y=1034+j*29
        stud(b,'finger'+str(j),'leather',(s*297,y,104),(61,19,33))
    stud(b,'thumb','leather',(s*247,1099,79),(29,42,39))

helmet()
belt()
limbs(1,'l')
limbs(-1,'r')
(root/'.lab-tmp/chaingunner-tiles.json').write_text(json.dumps(tiles))
bpy.ops.export_scene.gltf(filepath=str(root/'.lab-tmp/chaingunner-parts.glb'),
    export_format='GLB',export_yup=True,export_tangents=True)
