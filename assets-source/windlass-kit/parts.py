# assets-source/windlass-kit/parts.py
#
# Shared finishes, curved sweeps and dorsal winding gear for the Windlass kits.
from pathlib import Path
from math import sin, cos, pi
import bpy

root = Path(__file__).resolve().parents[2]
exec((root / 'assets-source/twinhead-kit/kit_sculpt.py').read_text())
bpy.ops.wm.read_factory_settings(use_empty=True)


def finish(name, rgb):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    mat.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (*rgb, 1)
    return mat


steel = finish('skullmetal', (.21, .228, .248))
iron = finish('iron', (.064, .066, .08))
brass = finish('brass', (.39, .19, .055))
rust = finish('rustplate', (.216, .05, .022))
rubber = finish('cable', (.018, .012, .013))
dentine = finish('tooth', (.82, .63, .35))
keratin = finish('horn', (.061, .036, .023))
sinew = finish('hide', (.154, .048, .018))
X, Y, Z = bv(1,0,0), bv(0,1,0), bv(0,0,1)


def surface(part, mat, segs, count, smooth=True, ribbed=False):
    mesh = part.data
    mesh.materials.append(mat)
    attr = mesh.color_attributes.new(name='Patina', type='FLOAT_COLOR', domain='POINT')
    for face in mesh.polygons:
        face.use_smooth = smooth
    for v in mesh.vertices:
        x,y,z = v.co
        i = min(count-1, v.index//segs)
        t = i/(count-1)
        # Darken roots, scratches in cast iron, recessed rubber concertinas.
        k = .71+.123*sin(129*x+54*z-37*y)+.091*sin(203*y-108*z)
        tint = (1,.98,.94)
        if mat in (keratin, dentine, sinew):
            k *= .22+1.04*sin(2.38*t)
            tint = (1,.65+.35*t,.52+.48*t)
        elif i in (0, count-1):
            k *= .53
        if ribbed and i%2 == 0:
            k *= .38
        attr.data[v.index].color = [k*c for c in tint]+[1]
    return part


def pipe(label, pts, radii, mat, segs=10, smooth=True, ribbed=False):
    return surface(tube(label,pts,radii,segs),mat,segs,len(pts),smooth,ribbed)


def ferrule(label, pos, axis, radius, width, mat, segs=12):
    # Flat end faces behind the bevel. kit_sculpt's normal tube end is domed.
    d = axis.normalized()*width
    part = pipe(label, [pos+d*t for t in (-.50,-.31,.31,.50)],
                [radius*k for k in (.83,1,1,.83)],mat,segs,False)
    part.data.vertices[-2].co = pos-d*.5
    part.data.vertices[-1].co = pos+d*.5


def curve(points, n):
    a,b,c,d = points
    return [a*(1-t)**3 + b*3*t*(1-t)**2 + c*3*t*t*(1-t) + d*t**3
            for t in (i/n for i in range(n+1))]


def barb(label, points, radius, mat=keratin, n=8, ridges=False):
    pts = curve([bv(*p) for p in points], n)
    radii = [radius*(1-(i/n)**1.41)*(.88 if ridges and i%2==0 else 1) for i in range(n+1)]
    pipe(label,pts,radii,mat,12 if ridges else 7,ribbed=ridges)


def hose(label, points, radius, n):
    pts = curve([bv(*p) for p in points],n)
    pipe(label+'|bellows',pts,[radius*(1 if i%2 else .83) for i in range(n+1)],rubber,8,ribbed=True)
    for i in (3,n-3):
        ferrule(label+'|crimp',pts[i],pts[i+1]-pts[i-1],radius*1.2,radius,brass,8)


def winding_gear():
    # Windlass. Sink the geared rim into the gap between the folded lats.
    # The two ribs disappear under the nape, two lower lines wind over the sacrum.
    back = bv(0,1.573,-.202)
    for depth,r,w,mat in [(-.07,.176,.136,rust),(.013,.144,.062,iron),(.053,.105,.027,brass),
                          (.074,.084,.028,rubber),(.102,.048,.074,steel)]:
        ferrule('spine|hub',back-Z*depth,Z,r,w,mat,16)
    for i in range(9):
        a = 2*pi*i/9
        d = X*cos(a)+Y*sin(a)
        e = Z.cross(d)
        pipe('spine|pawl',[back+d*.072-Z*.055,back+d*.13+e*.02-Z*.048,
             back+d*.167+e*.019,back+d*.189-e*.027+Z*.054],[.015,.028,.026,.007],steel,7,False)
    for s in (-1,1):
        hose('spine',[(s*.076,1.612,-.177),(s*.225,1.742,-.347),
             (s*.346,1.952,-.19),(s*.207,1.957,.062)],.038,36)
        hose('spine',[(s*.065,1.5,-.163),(s*.213,1.325,-.255),
             (s*.036,1.279,-.298),(s*.074,1.135,-.104)],.026,28)
