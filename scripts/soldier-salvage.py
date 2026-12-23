"""Bake the Soldier Studio variant over the issued skinned shell.

Run python3 scripts/soldier-salvage.py (NumPy and Pillow), adding --undead
for the bare-chested set with corroded leg guards. Keep the original
bind matrices and joint order. Use a material atlas instead of vertex colors
so the game's detached armor pieces keep the same paint and normals.
"""
import argparse
import base64
import copy
import io
import json
import struct
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--undead', action='store_true')
undead = parser.parse_args().undead
LAB = Path(__file__).resolve().parents[1] / 'public/assets/lab'
doc = json.loads((LAB / 'soldier-kit.gltf').read_text())
binary = base64.b64decode(doc['buffers'][0]['uri'].split(',')[1])
olive, rubber, iron, brass, hide, crimson, enamel, ash = range(8)


def maps():
    # Pigment, exposed metal, old blood and pits share one height field.
    rng = np.random.default_rng(387)
    n = 256
    def noise(size):
        field = Image.fromarray(rng.normal(size=(size, size)).astype('f'))
        return np.asarray(field.resize((n,n), Image.Resampling.BICUBIC))

    def tile(i, pigment):
        grain, rust = noise(n), noise(7)*.6 + noise(23)*.4 + noise(60)*.34
        pitting = noise(73) + grain*.5
        score = Image.new('L', (n,n))
        paint = ImageDraw.Draw(score)
        for _ in range(70):
            x,y = rng.integers(n, size=2)
            paint.line((x,y,x+rng.integers(3,52),y+rng.integers(-17,4)),
                       int(rng.integers(75,255)), int(rng.choice([1,1,1,2])))
        chips = np.clip((rust + grain*.23 - .87)*3,0,1)
        scratch = np.asarray(score)/255 * np.clip(.63 + .4*pitting,0,1)
        raw = np.clip(chips*.73 + scratch,0,1)
        color = np.array(pigment)*(1 + .19*rust + .095*pitting + .17*noise(4))[...,None]
        color += (chips-scratch)[...,None]*[16,-11,-16]
        color += (raw**2)[...,None]*([95,89,80] if i not in (hide,rubber) else [33,26,18])
        stains = Image.new('L',(n,n))
        brush = ImageDraw.Draw(stains)
        for _ in range(3 if i in (olive,ash,crimson) else 1):
            x,y = rng.integers(20,230,size=2)
            for _ in range(55):
                u,v = rng.normal((x,y), (23,13))
                r = rng.exponential(3)
                brush.ellipse((u-r,v-r,u+r,v+r),int(rng.integers(100,256)))
                if r>6:
                    brush.polygon([(u-r/2,v),(u+r/2,v),(u+2,v+r*6)],170)
        blood = np.clip(np.asarray(stains)/265 + .09*rust,0,.92)[...,None]
        color = color*(1-blood) + blood*[84,11,5]
        height = .064*pitting + .05*grain - .45*raw + blood[...,0]*.19
        if undead and i not in (hide, rubber):
            # Broad islands of oxidation survive the VHS filter. Scuffs
            # through the oxide expose the old steel on the ridges.
            oxide = np.clip(.55 + .66*rust + .09*pitting,0,1)
            scale = np.clip(.83 + .35*pitting + .32*rust,.34,1.38)
            color = color*.67*(1-oxide[...,None]) + (oxide*scale)[...,None]*[144,63,26]
            color += scratch[...,None]*[112,106,93]
            height += oxide*(.12*pitting-.36)
        y,x = np.gradient(height)
        normal = np.dstack((-x,y,np.ones_like(y)))
        normal /= np.linalg.norm(normal,axis=2,keepdims=True)
        return color, (normal+1)*127.5

    tiles = [tile(i,p) for i,p in enumerate([
        (84,87,58),(30,27,22),(122,116,98),(166,118,58),
        (63,46,32),(118,29,17),(188,173,135),(54,58,49)])]
    for group in zip(*tiles):
        atlas = np.vstack((np.hstack(group[:4]),np.hstack(group[4:])))
        stream = io.BytesIO()
        Image.fromarray(np.clip(atlas,0,255).astype('uint8')).save(stream,format='PNG')
        yield stream.getvalue()


def read(index, dtype, components):
    a = doc['accessors'][index]
    v = doc['bufferViews'][a['bufferView']]
    offset = v.get('byteOffset',0)+a.get('byteOffset',0)
    return np.frombuffer(binary,dtype,a['count']*components,offset).reshape(-1,components)


# Author in bind-space mm. Duplicate UV seams are welded by position for kit damage.
joints = {doc['nodes'][node]['name']: i for i,node in enumerate(doc['skins'][0]['joints'])}
parts = [[],[]]
def triangle(points, tone, bone, group=0, normals=None):
    points = np.array(points,dtype=float)
    cross = np.cross(points[1]-points[0],points[2]-points[0])
    if np.linalg.norm(cross)<1e-6:
        return
    if normals is None:
        normals = np.tile(cross/np.linalg.norm(cross),(3,1))
    # Box project each bevel onto a shared tile. Leave a mip gutter.
    plane = np.delete(points,np.argmax(abs(cross)),axis=1)
    uv = .5 + (plane - np.round(plane.mean(0)/160)*160)*[1,-1]/530
    uv = (np.clip(uv,.04,.96)+[tone%4,tone//4])/[4,2]
    if isinstance(bone,str):
        bone = np.tile([joints[bone],0,0,0,1,0,0,0],(3,1))
    parts[group].extend(np.hstack((points*.001,normals,bone,uv)))


base = doc['meshes'][0]['primitives']
attrs = base[0]['attributes']
pos = read(attrs['POSITION'],'f',3)*1000
norm = read(attrs['NORMAL'],'f',3)
skin = np.hstack((read(attrs['JOINTS_0'],'H',4),read(attrs['WEIGHTS_0'],'f',4)))
for group, primitive in enumerate(base):
    for ids in read(primitive['indices'],'I',1).reshape(-1,3):
        x,y,z = pos[ids].mean(0)
        tone = hide if group else olive
        if not group and (y<400 or 1090<y<1310 or (z>175 and y>1300)):
            tone = ash
        if y<90 or (z<0 and 1200<y<1600):
            tone = rubber
        triangle(pos[ids],tone,skin[ids],group,norm[ids])


def components(rows):
    """Use the same micron position weld as kit-damage.ts."""
    parents = {}
    def root(v):
        p = parents.setdefault(v,v)
        if p != v:
            parents[v] = root(p)
        return parents[v]
    for tri in np.rint(np.asarray(rows)[:,:3]*1e6).astype(int).reshape(-1,3,3):
        a,b,c = map(tuple,tri)
        parents[root(b)] = root(a)
        parents[root(c)] = root(a)
    groups = {}
    for row in rows:
        key = root(tuple(np.rint(row[:3]*1e6).astype(int)))
        groups.setdefault(key, []).append(row)
    return list(groups.values())


def islands(rows):
    return len(components(rows))


if undead:
    # Remove whole welded shells before mounting trim. Missing pieces
    # never enter the hit, occluder, or detached debris meshes.
    upper = {joints[name] for name in ('upperarm.l', 'upperarm.r', 'chest')}
    parts[0] = [v for shell in components(parts[0])
                if upper.isdisjoint(int(v[6]) for v in shell) for v in shell]
    assert islands(parts[0]) == 6


issued = [islands(rows) for rows in parts]
# kit-damage welds positions within each material. Tie each new trim's
# underside to an existing vertex on its carrier with an internal gusset.
# Allow subsequent fasteners to bind to the trim they sit on.
mounts = {}
for row in parts[0]+parts[1]:
    mounts.setdefault(int(row[6]), []).append(row[:3]*1000)


def attach(bone, back, front):
    points = mounts[joints[bone]]
    base = np.asarray(points)
    rim = np.asarray(back)
    delta = rim[:,None,:]-base
    i,j = np.unravel_index(np.sum(delta**2,axis=2).argmin(),delta.shape[:2])
    triangle([rim[i-1],rim[i],base[j]],rubber,bone)
    points.extend(front)


def bridge(loop, other, tone, bone):
    for i,a in enumerate(loop):
        triangle([loop[i-1],a,other[i]],tone,bone)
        triangle([loop[i-1],other[i],other[i-1]],tone,bone)


def panel(bone,outline,depth,thick,tone,edge=iron,axis=2):
    """Chamfered shield with its own undercut, on the front, rear or flank."""
    p = np.array(outline,float)
    def contour(scale,d):
        a = p.mean(0)+(p-p.mean(0))*scale
        return np.insert(a,axis,depth+d,axis=1)
    # Point the face outwards regardless of which side is mirrored.
    if np.cross(*(contour(1,0)[1:3]-contour(1,0)[0]))[axis]*depth < 0:
        p = p[::-1]
    distance = thick*np.sign(depth)
    back, rim, face = contour(.95,0), contour(1,distance*.72), contour(.88,distance)
    attach(bone,back,face)
    bridge(back,rim,rubber,bone)
    bridge(rim,face,edge,bone)
    for i in range(2,len(p)):
        triangle([face[0],face[i-1],face[i]],tone,bone)
        triangle([back[0],back[i],back[i-1]],rubber,bone)


def stud(bone,x,y,z,r):
    a = np.arange(8)*np.pi/4
    panel(bone,np.column_stack((x+r*np.cos(a),y+r*np.sin(a))),z,6,brass,iron)


# Flared gorget with a continuous sloping helmet seat. The front dips
# below the chin, while the raised rear protects the base of the skull.
# Build it on the cuirass so it follows the chest when the head turns.
def gorget():
    bone = 'chest'
    angles = np.arange(24)*np.pi/12
    center = np.array([0,1686,-7])
    slope = -.36
    def ring(rx, rz, lift):
        z = rz*np.cos(angles)
        return center + np.column_stack((rx*np.sin(angles),lift+slope*z,z))

    # Follow the closed cross section from the flared skirt up over the
    # latching rail, then return on the inside of the rubber gasket.
    profile = [(126,174,-114,rubber), (134,180,-98,ash), (127,173,-89,iron),
               (109,138,-48,olive), (108,132,-42,ash), (99,120,-37,rubber),
               (99,119,-30,rubber), (107,128,-26,iron), (107,128,-16,ash),
               (102,123,-11,brass), (97,118,-11,iron), (94,115,0,rubber),
               (79,98,0,rubber), (77,96,-39,rubber), (89,121,-110,rubber)]
    loops = [ring(x,z,h) for x,z,h,_ in profile]
    for i,(_,_,_,tone) in enumerate(profile):
        bridge(loops[i-1], loops[i], tone, bone)
    mounts[joints[bone]] = [v for loop in loops for v in loop]

    # Front lock and twin pins, inset beneath the rail.
    latch = int(center[1]+slope*128)-22
    panel(bone,[(-38,latch-1),(-28,latch+16),(28,latch+16),(38,latch-1),
                (26,latch-35),(0,latch-46),(-26,latch-35)],121,28,ash,iron)
    panel(bone,[(-10,latch+6),(10,latch+6),(8,latch-26),(0,latch-32),(-8,latch-26)],147,7,crimson,rubber)
    for sign in [-1,1]:
        stud(bone,sign*23,latch-4,149,6)

    # The mating surface for future mask skirts is the flat gasket between
    # loops 11 and 12. Store the actual perimeter in glTF bind-space metres.
    seat = np.asarray(loops[11:13])
    assert np.allclose(seat[:,:,1]-center[1], slope*(seat[:,:,2]-center[2]))
    doc['meshes'][0].setdefault('extras',{})['helmetSeat'] = dict(
        bone=bone, outer=(seat[0]*.001).round(6).tolist(), inner=(seat[1]*.001).round(6).tolist())




# Overlapping ribs over black backing. Reverse chevrons on the backpack.
for sign,side in [(1,'l'),(-1,'r')]:
    arm, leg = 'upperarm.'+side, 'shin.'+side
    def mirror(poly):
        return [(sign*x,y) for x,y in poly]

    if not undead:
        for k in range(3):
            y = 1506-58*k
            panel('chest',mirror([(9,y-25),(124,y+21),(155,y+8),(128,y-25),
                                      (25,y-66),(9,y-54)]),212,30-k*2,olive)
            panel('chest',mirror([(13,y-12),(116,y+9),(110,y-18),(21,y-41)]),-220,25,ash)
        for y in (1343,1502):
            stud('chest',sign*111,y,238,8)
        # The upper arm turns forward while aiming. Put ridges over the crown
        # and wrap the outer face so the guard also reads from the side.
        for k,(y,r,rx) in enumerate([(1464,126,131),(1530,151,153),(1595,157,159),(1653,146,141)]):
            def shell(scale,lift):
                ring = []
                for a in np.arange(16)*np.pi/8:
                    x = 191+rx*scale*np.cos(a)
                    z = -7+r*scale*np.sin(a)
                    ring.append((sign*x,y+lift-17*np.cos(a)-13*abs(np.sin(a)),z))
                return ring[::sign]
            rings = [shell(.82,-10),shell(1.04,0),shell(1.06,9),shell(1.025,17),shell(.88,49)]
            attach(arm,rings[0],rings[2])
            for a,b,tone in zip(rings,rings[1:],[rubber,iron,brass if k==1 else ash,olive]):
                bridge(b,a,tone,arm)
        panel(arm,mirror([(122,1665),(188,1702),(260,1662),(253,1594),(195,1558),(135,1594)]),
              105,57,ash)
        for j in range(2):
            y=1631+j*34
            panel(arm,mirror([(146,y+15),(191,y-5),(237,y+15),(234,y-1),(191,y-24),(146,y)]),
                  161,5,crimson if side=='l' else enamel,ash)
        for x in [146,237]:
            stud(arm,x*sign,1602,162,7)
    # Knee, shin splint and strapping.
    panel(leg,mirror([(44,618),(115,661),(189,618),(171,536),(121,486),(64,537)]),89,38,olive)
    panel(leg,mirror([(82,605),(116,628),(147,605),(120,520)]),126,15,ash)
    for y in (313,388,451):
        panel(leg,mirror([(53,y+23),(188,y+23),(182,y),(125,y-35),(64,y)]),91,23,ash)
    # The pouches belong to the webbing. Keep their flaps with that material.
    start = len(parts[0])
    panel('spine1',mirror([(43,1179),(111,1179),(110,1145),(76,1133),(44,1145)]),194,11,hide,rubber)
    stud('spine1',sign*76,1153,205,7)
    parts[1].extend(parts[0][start:])
    del parts[0][start:]

if not undead:
    panel('chest',[(-27,1502),(0,1530),(27,1502),(18,1365),(0,1311),(-18,1365)],218,32,ash)
    for y in range(1380,1501,31):
        panel('chest',[(-12,y+9),(12,y+9),(10,y-6),(-10,y-6)],249,6,crimson,rubber)
start = len(parts[0])
panel('spine1',[(-39,1184),(39,1184),(39,1116),(0,1102),(-39,1116)],153,40,ash,brass)


parts[1].extend(parts[0][start:])
del parts[0][start:]

# A vaulted groin plate, anchored to the pelvis. The shallow V at its
# upper edge tucks under the buckle. Thigh plates are separate rigid
# islands, each on the corresponding femur so the stride can open up.
def guard(bone, rows, tones):
    # y, half-width, outer depth, centre depth. Return down the inside
    # of each lip so the guard still has thickness at a grazing angle.
    loops = []
    for y, width, side, peak in rows:
        ridge = peak-side
        section = [(-1,side-13),(-1,side),(-.89,side+8),(-.78,side+11),
                   (-.36,peak-.16*ridge),(-.25,peak),(.25,peak),
                   (.36,peak-.16*ridge),(.78,side+11),(.89,side+8),(1,side),
                   (1,side-13),(0,side-17)]
        loop = [(x*width,y,z) for x,z in section]
        if loops:
            for j,tone in enumerate(tones):
                a,b = loops[-1],loop
                triangle([a[j-1],a[j],b[j]],tone,bone)
                triangle([a[j-1],b[j],b[j-1]],tone,bone)
        loops.append(loop)
    for loop in (loops[0],loops[-1][::-1]):
        for i in range(1,len(loop)-1):
            triangle([loop[0],loop[i],loop[i+1]],rubber,bone)
    mounts[joints[bone]] = [v for loop in loops for v in loop]


guard('hips', [(1120,76,134,172),(1086,96,140,182),(1059,89,139,188),
               (997,79,132,181),(946,60,113,157),(926,39,85,129),(918,23,74,114)],
      [rubber,ash,iron,brass,ash,olive,olive,olive,ash,brass,iron,ash,rubber])
for sign,leg in [(1,'thigh.l'),(-1,'thigh.r')]:
    if undead and sign < 0:
        continue
    # A short hinged tasset wraps around the outside of each leg.
    loops = []
    for y,inner,outer,z in [(1103,89,188,121),(1071,85,207,144),
                            (1035,91,220,147),(960,108,215,137),
                            (926,136,199,118),(918,145,181,111)]:
        loop = [(sign*(inner+u*(outer-inner)),y,d) for u,d in
                [(0,z-34),(0,z-8),(.08,z),(.46,z-4),(.83,z-37),(1,z-84),
                 (1,z-118),(.89,z-121),(.71,z-64),(.41,z-33)]][::sign]
        if loops:
            bridge(loops[-1],loop,[rubber,iron,olive,ash,brass][len(loops)-1],leg)
        loops.append(loop)
    for loop in (loops[0],loops[-1][::-1]):
        for i in range(1,len(loop)-1):
            triangle([loop[0],loop[i],loop[i+1]],rubber,leg)
    mounts[joints[leg]] = [v for loop in loops for v in loop]
    stud(leg,sign*121,1054,144,10)

assert [issued[0]+(2 if undead else 3),issued[1]] == [islands(rows) for rows in parts], "A trim detached from its carrier"

# Give the optional collar a single rigid chest-mounted draw. Keep it
# out of the plate islands so the toggle cannot change armor hit boxes.
if not undead:
    start = len(parts[0])
    gorget()
    parts.append(parts[0][start:])
    del parts[0][start:]
    assert islands(parts[2]) == 1
    assert all(int(v[6]) == joints['chest'] and v[10] == 1 for v in parts[2])
    base.append(dict(material=len(doc['materials'])))
    collar = copy.deepcopy(doc['materials'][0])
    collar.update(name='gorget', extras=dict(salvagePlate=True))
    doc['materials'].append(collar)

# Repack only the draw buffers. The original skin, nodes and inverse binds
# are consumed by the same animation and armor damage code as the issued kit.
bind = read(doc['skins'][0]['inverseBindMatrices'],'f',16)
data = bytearray()
doc['accessors'],doc['bufferViews'] = [],[]


def buffer(blob):
    views = doc['bufferViews']
    views.append(dict(buffer=0,byteOffset=len(data),byteLength=len(blob)))
    data.extend(blob)
    data.extend(bytes(-len(data)%4))
    return len(views)-1


def accessor(arr, shape, kind=5126, bounds=False):
    a = dict(bufferView=buffer(arr.astype({5126:'<f4',5123:'<u2'}[kind]).tobytes()),
             componentType=kind,count=len(arr),type=shape)
    if bounds:
        a.update(min=arr.min(0).tolist(),max=arr.max(0).tolist())
    doc['accessors'].append(a)
    return len(doc['accessors'])-1


doc['skins'][0]['inverseBindMatrices'] = accessor(bind,'MAT4')
for group, rows in enumerate(parts):
    v, indices = np.unique(np.array(rows,dtype='f'),axis=0,return_inverse=True)
    assert len(v)<65536 and np.isfinite(v).all()
    base[group].update(attributes=dict(
        POSITION=accessor(v[:,:3],'VEC3',bounds=True),
        NORMAL=accessor(v[:,3:6],'VEC3'),
        JOINTS_0=accessor(v[:,6:10],'VEC4',5123),
        WEIGHTS_0=accessor(v[:,10:14],'VEC4'),
        TEXCOORD_0=accessor(v[:,14:],'VEC2')),
        indices=accessor(indices.ravel(),'SCALAR',5123))
    print(doc['materials'][group]['name'],len(v),'vertices',len(rows)//3,'triangles')

doc['images'] = [dict(mimeType='image/png',bufferView=buffer(png)) for png in maps()]
doc['textures'] = [dict(source=0),dict(source=1)]
doc.pop('samplers',None)
doc['materials'][0]['extras'] = dict(salvagePlate=True)
for mat in doc['materials']:
    mat['normalTexture'] = dict(index=1,scale=.82)
    mat['pbrMetallicRoughness'].update(metallicFactor=.43,roughnessFactor=.52)
doc['buffers'] = [dict(byteLength=len(data))]
header = json.dumps(doc,separators=(',',':')).encode()
header += b' '*(-len(header)%4)
output = 'soldier-undead.glb' if undead else 'soldier-salvage.glb'
(LAB/output).write_bytes(
    struct.pack('<4sIII4s',b'glTF',2,28+len(header)+len(data),len(header),b'JSON')+
    header+struct.pack('<I4s',len(data),b'BIN\0')+data)
