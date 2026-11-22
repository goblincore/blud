# Original hand cannon: a two-handed single-shot with a screw breech.
# Metres, muzzle -Y, Blender Z-up. Animation is driven by game-hand-cannon.ts.
# Run: /Applications/Blender.app/Contents/MacOS/Blender --background --python scripts/model_hand_cannon.py
import bpy, bmesh, math, json
from mathutils import Vector
from pathlib import Path
ROOT_DIR = Path(__file__).resolve().parent.parent
OUT = ROOT_DIR / 'public/assets/lab/hand-cannon.glb'
NOTES = ROOT_DIR / 'docs/dev-notes/2026-11-22-hand-cannon'
BLEND = ROOT_DIR / 'assets-source/weapons/hand-cannon.blend'
NOTES.mkdir(parents=True, exist_ok=True)
BLEND.parent.mkdir(parents=True, exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
col=bpy.data.collections.new('Cannon'); bpy.context.scene.collection.children.link(col)
def material(name, color, metal, rough):
    m=bpy.data.materials.new(name); m.use_nodes=True
    p=m.node_tree.nodes['Principled BSDF']
    p.inputs['Base Color'].default_value=(*color,1)
    p.inputs['Metallic'].default_value=metal
    p.inputs['Roughness'].default_value=rough
    return m
# Shinier and less blacked-out than the launcher (the shorty's direction).
MATS={
 'Steel': material('Cannon_Steel',(0.20,0.22,0.24),0.9,0.28),
 'Edge': material('Cannon_WornSteel',(0.36,0.37,0.38),0.92,0.26),
 'Brass': material('Cannon_Brass',(0.55,0.37,0.13),0.85,0.34),
 'Wood': material('Cannon_Walnut',(0.24,0.09,0.03),0,0.48),
 'Bore': material('Cannon_Bore',(0.009,0.012,0.014),0.15,0.88),
 'Case': material('Cannon_Case',(0.58,0.38,0.12),0.82,0.34),
 'Round': material('Cannon_Slug',(0.30,0.30,0.32),0.7,0.42),
}
def autosmooth(obj, deg=38.0):
    """Blender 5.x replacement for the old use_auto_smooth: smooth-shade only
    where the dihedral angle is below `deg`, so a lofted curve reads round while
    a machined edge stays sharp."""
    bpy.context.view_layer.objects.active = obj
    for p in obj.data.polygons: p.use_smooth = True
    try:
        bpy.ops.object.shade_smooth_by_angle(angle=math.radians(deg))
    except Exception:
        pass
    return obj

def put(me,name,mat,loc=(0,0,0),rot=(0,0,0),bevel=0.003,segs=3,smooth=False,
        mat_inner=None):
    o=bpy.data.objects.new(name,me); col.objects.link(o)
    o.location=loc; o.rotation_euler=rot
    bpy.context.view_layer.objects.active=o
    if bevel:
        b=o.modifiers.new('bv','BEVEL'); b.width=bevel; b.segments=segs
        b.limit_method='ANGLE'; b.angle_limit=math.radians(32); b.miter_outer='MITER_ARC'
        bpy.ops.object.modifier_apply(modifier='bv')
    o.data.materials.append(MATS[mat])
    if mat_inner:
        # Second slot for a tube's INNER wall: faces whose normal points at
        # the local axis. A chrome chamber bore mirrors the room, and from the
        # open breech that reads as angular junk inside the tube (owner,
        # 2026-09-04); a real chamber is dark and matte.
        o.data.materials.append(MATS[mat_inner])
        for pg in o.data.polygons:
            c=pg.center; n=pg.normal
            if abs(n.z) < 0.5 and (n.x*c.x + n.y*c.y) < 0:
                pg.material_index=1
    if smooth is True:
        for p in o.data.polygons: p.use_smooth=True
    elif smooth == 'auto':
        autosmooth(o)
    return o

def box(sx,sy,sz):
    bm=bmesh.new(); bmesh.ops.create_cube(bm,size=1.0)
    bmesh.ops.scale(bm,vec=(sx,sy,sz),verts=bm.verts)
    me=bpy.data.meshes.new('b'); bm.to_mesh(me); bm.free(); return me

def cyl(r,d,segs=32):
    bm=bmesh.new(); bmesh.ops.create_cone(bm,cap_ends=True,cap_tris=False,
        segments=segs,radius1=r,radius2=r,depth=d)
    me=bpy.data.meshes.new('c'); bm.to_mesh(me); bm.free(); return me

def tube(ro,ri,d,segs=32):
    bm=bmesh.new()
    for i in range(segs):
        a0=2*math.pi*i/segs; a1=2*math.pi*(i+1)/segs
        for (r,flip) in ((ro,False),(ri,True)):
            v=[bm.verts.new((r*math.cos(a),r*math.sin(a),z)) for a,z in
               ((a0,-d/2),(a1,-d/2),(a1,d/2),(a0,d/2))]
            bm.faces.new(v[::-1] if flip else v)
        for z in (-d/2,d/2):
            v=[bm.verts.new((r*math.cos(a),r*math.sin(a),z)) for r,a in
               ((ro,a0),(ro,a1),(ri,a1),(ri,a0))]
            bm.faces.new(v if z<0 else v[::-1])
    bmesh.ops.remove_doubles(bm,verts=bm.verts,dist=1e-6)
    me=bpy.data.meshes.new('t'); bm.to_mesh(me); bm.free(); return me

def outline_normals(pts):
    """Outward 2D normals for a CCW closed outline in the YZ plane."""
    n=len(pts); out=[]
    for i in range(n):
        (ya,za)=pts[i-1]; (yb,zb)=pts[(i+1)%n]
        ty,tz = yb-ya, zb-za
        L=math.hypot(ty,tz) or 1.0
        out.append((tz/L, -ty/L))     # CCW outline -> this points outward
    return out

def loft(pts, halfw, round_frac=0.95, sections=8, name='loft'):
    """Closed outline in YZ swept through a rounded cross-section across X.

    halfw is a CALLABLE of the outline point's y, so the solid can be wide at
    the breech and narrow at the grip in one continuous piece -- the thing a
    flat extrude cannot do.
    """
    # Signed area: outline_normals only points outward on a CCW loop, and a CW
    # one silently inverts every inset. v4's fore-end wedge was exactly this.
    a2 = sum(pts[i][0]*pts[(i+1) % len(pts)][1] - pts[(i+1) % len(pts)][0]*pts[i][1]
             for i in range(len(pts)))
    if a2 < 0: pts = pts[::-1]
    nrm = outline_normals(pts)
    rings=[]
    bm = bmesh.new()
    for j in range(sections+1):
        phi = -math.pi/2 + math.pi*j/sections
        ring=[]
        for i,(y,z) in enumerate(pts):
            hw = halfw(y)
            x = hw*math.sin(phi)
            inset = round_frac*hw*(1.0-math.cos(phi))
            ny,nz = nrm[i]
            ring.append(bm.verts.new((x, y-ny*inset, z-nz*inset)))
        rings.append(ring)
    n=len(pts)
    for j in range(sections):
        for i in range(n):
            k=(i+1)%n
            bm.faces.new((rings[j][i], rings[j][k], rings[j+1][k], rings[j+1][i]))
    bm.faces.new(rings[0][::-1]); bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    bmesh.ops.remove_doubles(bm, verts=bm.verts[:], dist=1e-6)
    me=bpy.data.meshes.new(name); bm.to_mesh(me); bm.free(); return me

def sweep_path(path, width, thick, closed=True, name='sweep'):
    """Closed 2D path in YZ swept with a RECTANGULAR section: `width` across X,
    `thick` along the path's own normal. This is what a trigger guard actually
    is -- a flat-sided strap -- and why the v3/v4 torus read as a cartoon hoop."""
    n=len(path); bm=bmesh.new(); rings=[]
    for i,(y,z) in enumerate(path):
        (ya,za)=path[i-1]; (yb,zb)=path[(i+1)%n]
        ty,tz=yb-ya, zb-za; L=math.hypot(ty,tz) or 1.0
        ny,nz = tz/L, -ty/L
        rings.append([bm.verts.new((sx*width/2, y+ny*sy*thick/2, z+nz*sy*thick/2))
                      for (sx,sy) in ((-1,-1),(1,-1),(1,1),(-1,1))])
    last = n if closed else n-1
    for i in range(last):
        a,b = rings[i], rings[(i+1)%n]
        for k in range(4):
            m=(k+1)%4
            bm.faces.new((a[k], a[m], b[m], b[k]))
    if not closed:
        bm.faces.new(rings[0][::-1]); bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    bmesh.ops.remove_doubles(bm, verts=bm.verts[:], dist=1e-6)
    me=bpy.data.meshes.new(name); bm.to_mesh(me); bm.free(); return me

def empty(name,loc=(0,0,0),parent=None):
    o=bpy.data.objects.new(name,None); col.objects.link(o); o.location=loc
    if parent:
        bpy.context.view_layer.update(); world=o.matrix_world.copy()
        o.parent=parent; o.matrix_world=world
    o.empty_display_size=.012
    return o

def attach(o,parent):
    bpy.context.view_layer.update(); world=o.matrix_world.copy()
    o.parent=parent; o.matrix_world=world
    return o

def mesh(name,geo,mat,loc=(0,0,0),rot=(0,0,0),parent=None,bevel=.001,mat_inner=None):
    o=put(geo,name,mat,loc,rot,bevel=bevel,segs=3,smooth='auto',mat_inner=mat_inner)
    uv=o.data.uv_layers.new(name='UVMap')
    for p in o.data.polygons:
        for li in p.loop_indices:
            vert=o.data.vertices[o.data.loops[li].vertex_index].co
            uv.data[li].uv=(vert.y*2.5,vert.z*5+vert.x*2)
    return attach(o,parent or frame)

def line(name,pts,mat='Brass',radius=.0007,parent=None):
    c=bpy.data.curves.new(name,'CURVE'); c.dimensions='3D'; c.bevel_depth=radius; c.bevel_resolution=2
    s=c.splines.new('POLY'); s.points.add(len(pts)-1)
    for p,co in zip(s.points,pts): p.co=(*co,1)
    o=bpy.data.objects.new(name,c); col.objects.link(o); o.data.materials.append(MATS[mat])
    bpy.context.view_layer.objects.active=o; o.select_set(True)
    bpy.ops.object.convert(target='MESH'); o.select_set(False)
    return attach(o,parent or frame)

# --- Layout (Blender coords). The chamber mouth is at y=BREECH; the plug sits behind it.
AXIS=.040; BREECH=0.0; MUZZLE=-.330
BORE_R=.0155; BARREL_R=.030; RING_R=.034; RING_LEN=.016   # thread ring = how far the plug must back out
PLUG_R=.0235; PLUG_LEN=.034; WITHDRAW=.018; SWING=math.radians(100)
HINGE_X=.040                                              # model +X: screen-left, the support hand's side
ROUND_ORIGIN=.039                                         # == CANNON.roundOriginM
CASE_R=.0145; CASE_LEN=.062; SLUG_LEN=.016               # round length .078 == CANNON.roundLengthM
assert WITHDRAW > RING_LEN, 'the plug must clear the thread ring before it swings'
X90=(math.pi/2,0,0)                                       # cylinder local Z -> bore axis (Y)

root=empty('CannonRoot')
frame=empty('Frame',parent=root)
barrel=empty('Barrel',parent=frame)                       # static; a contract node for future recoil work
# Hollow barrel, open at both ends, dark matte bore.
mesh('barrel_tube',tube(BARREL_R,BORE_R,.300,48),'Steel',(0,-.170,AXIS),X90,barrel,bevel=.002,mat_inner='Bore')
mesh('muzzle_crown',tube(BARREL_R+.003,BORE_R,.012,48),'Edge',(0,MUZZLE+.006,AXIS),X90,barrel,bevel=.002,mat_inner='Bore')
mesh('top_rib',box(.016,.300,.010),'Steel',(0,-.170,AXIS+BARREL_R+.003),parent=barrel,bevel=.002)
mesh('front_sight',box(.006,.014,.014),'Brass',(0,MUZZLE+.020,AXIS+BARREL_R+.012),parent=barrel,bevel=.001)
# Chamber and thread ring: hollow, so the round and the open breech read.
mesh('chamber',tube(RING_R,BORE_R,.040,48),'Steel',(0,BREECH-.020,AXIS),X90,frame,bevel=.002,mat_inner='Bore')
mesh('thread_ring',tube(RING_R,PLUG_R+.0005,RING_LEN,48),'Edge',(0,BREECH+RING_LEN/2,AXIS),X90,frame,bevel=.0015,mat_inner='Bore')
# Receiver slab under the chamber, slab-sided with rounded edges (bevel, never subsurf).
mesh('receiver',box(.050,.100,.034),'Steel',(0,-.005,AXIS-.040),parent=frame,bevel=.005)
mesh('hinge_rail',box(.010,.060,.008),'Edge',(HINGE_X,.022,AXIS-.036),parent=frame,bevel=.002)
# Slanted pistol grip (bottom further back) and a stubby fore-grip for the support hand.
mesh('grip',box(.032,.044,.115),'Wood',(0,.052,-.030),(math.radians(18),0,0),frame,bevel=.007)
mesh('fore_grip',box(.030,.034,.085),'Wood',(0,-.200,-.008),parent=frame,bevel=.007)
mesh('fore_band',tube(BARREL_R+.004,BARREL_R,.020,48),'Edge',(0,-.200,AXIS),X90,frame,bevel=.0015)
guard=[(.030,-.012),(.026,-.040),(.012,-.052),(-.020,-.052),(-.036,-.040),(-.036,-.012)]
mesh('trigger_guard',sweep_path(guard,.012,.005,closed=False),'Steel',bevel=.001)
trigger=empty('Trigger',(0,.005,-.018),frame)
mesh('trigger_blade',sweep_path([(.000,-.020),(-.002,-.032),(.003,-.042)],.006,.004,closed=False),'Edge',parent=trigger,bevel=.0006)
# Hammer below and behind the plug, clear of its swing.
hammer=empty('Hammer',(0,.030,AXIS-.034),frame)
mesh('hammer_body',box(.012,.020,.030),'Steel',(0,.036,AXIS-.030),parent=hammer,bevel=.003)
mesh('hammer_spur',box(.020,.016,.006),'Edge',(0,.048,AXIS-.016),parent=hammer,bevel=.002)
# Breech carrier: origin ON the hinge pin, level with the shut plug's centre.
# It slides back WITHDRAW along the bore, then swings about its vertical pin.
carrier=empty('BreechCarrier',(HINGE_X,BREECH+PLUG_LEN/2,AXIS),root)
mesh('hinge_knuckle',cyl(.007,.060,24),'Edge',(HINGE_X,BREECH+PLUG_LEN/2,AXIS),parent=carrier,bevel=.001)
mesh('carrier_arm',box(.044,.020,.008),'Steel',(HINGE_X/2,BREECH+PLUG_LEN/2,AXIS+PLUG_R+.005),parent=carrier,bevel=.002)
# The plug: origin on the bore axis at its own centre. It twists about the bore.
plug=empty('BreechPlug',(0,BREECH+PLUG_LEN/2,AXIS),carrier)
mesh('plug_body',cyl(PLUG_R,PLUG_LEN,48),'Steel',(0,BREECH+PLUG_LEN/2,AXIS),X90,plug,bevel=.002)
for k in range(3):   # interrupted-thread sectors, 120 degrees apart
    a=k*2*math.pi/3
    mesh('thread_sector',box(.010,PLUG_LEN*.8,.003),'Edge',
         (PLUG_R*math.cos(a),BREECH+PLUG_LEN/2,AXIS+PLUG_R*math.sin(a)),(0,-a+math.pi/2,0),plug,bevel=.0006)
mesh('firing_pin',cyl(.003,.004,16),'Brass',(0,BREECH+PLUG_LEN+.001,AXIS),X90,plug,bevel=.0004)
# Handle: a lever from the plug's rear face out to model +X and down, with a ball knob.
# Rotating about Y by +25 deg tips the lever's +X end DOWN, onto the knob below.
mesh('handle_lever',box(.040,.008,.008),'Steel',(.018,BREECH+PLUG_LEN+.005,AXIS-.008),(0,math.radians(25),0),plug,bevel=.002)
mesh('handle_knob',cyl(.008,.014,24),'Brass',(.036,BREECH+PLUG_LEN+.005,AXIS-.017),X90,plug,bevel=.003)
handle=empty('Handle',(.036,BREECH+PLUG_LEN+.005,AXIS-.017),plug)
# Chamber round: brass case + steel slug. Its origin sits ROUND_ORIGIN forward of the chamber mouth.
roundnode=empty('Round',(0,BREECH-ROUND_ORIGIN,AXIS),frame)
mesh('case',cyl(CASE_R,CASE_LEN,40),'Case',(0,BREECH-CASE_LEN/2,AXIS),X90,roundnode)
mesh('case_rim',cyl(CASE_R+.002,.003,40),'Brass',(0,BREECH-.0015,AXIS),X90,roundnode,bevel=.0004)
mesh('projectile',cyl(CASE_R-.0005,SLUG_LEN,40),'Round',(0,BREECH-CASE_LEN-SLUG_LEN/2+.002,AXIS),X90,roundnode,bevel=.006)
for name,loc,parent in [('Muzzle',(0,MUZZLE,AXIS),barrel),('Breech',(0,BREECH,AXIS),frame),
                        ('Grip_Hand',(0,.058,-.040),frame),('Fore_Hand',(0,-.200,-.030),frame)]:
    empty(name,loc,parent)

bpy.ops.object.select_all(action='DESELECT')
for o in col.objects: o.select_set(True)
bpy.context.view_layer.objects.active=root
bpy.ops.export_scene.gltf(filepath=str(OUT),export_format='GLB',use_selection=True,export_apply=True,export_yup=True)
required=['CannonRoot','Frame','Barrel','BreechCarrier','BreechPlug','Handle','Round','Hammer','Trigger',
          'Muzzle','Breech','Grip_Hand','Fore_Hand']
assert all(bpy.data.objects.get(n) for n in required)
assert bpy.data.objects['BreechPlug'].parent==carrier
assert bpy.data.objects['Handle'].parent==plug
assert bpy.data.objects['Round'].parent==frame
tris=sum(len(o.data.loop_triangles) for o in col.objects if o.type=='MESH' and not o.data.calc_loop_triangles())
assert tris < 32000, tris
report={'triangles':tris,'bytes':OUT.stat().st_size,'nodes':required,'bore_diameter_m':2*BORE_R,
        'length_m':round(.058-MUZZLE+.03,3),'withdraw_m':WITHDRAW,'swing_deg':100,'twist_deg':90}
(NOTES/'model-gate.json').write_text(json.dumps(report,indent=2)+'\n')
print('[cannon]',json.dumps(report))
scene=bpy.context.scene; scene.render.engine='CYCLES'; scene.cycles.samples=32
scene.render.resolution_x=1200; scene.render.resolution_y=800; scene.render.resolution_percentage=100
scene.world=bpy.data.worlds.new('StudioWorld'); scene.world.use_nodes=True
scene.world.node_tree.nodes['Background'].inputs[0].default_value=(.12,.15,.19,1)
scene.world.node_tree.nodes['Background'].inputs[1].default_value=.5
scene.view_settings.view_transform='AgX'
def lamp(name,loc,energy,size,color):
    data=bpy.data.lights.new(name,'AREA'); data.energy=energy; data.shape='DISK'; data.size=size; data.color=color
    o=bpy.data.objects.new(name,data); scene.collection.objects.link(o); o.location=loc
    o.rotation_euler=(Vector((0,-.10,.02))-o.location).to_track_quat('-Z','Y').to_euler()
lamp('Key',(.35,-.28,.65),65,.75,(1,.87,.68))
lamp('Fill',(-.45,.10,.3),40,.65,(.62,.77,1))
lamp('Rim',(.08,.55,.45),60,.4,(1,.94,.82))
cam=bpy.data.objects.new('PreviewCamera',bpy.data.cameras.new('PreviewCamera')); scene.collection.objects.link(cam); scene.camera=cam
cam.data.type='ORTHO'; cam.data.ortho_scale=.55
rest_y=carrier.location.y
for name,eye,target in [('model-threequarter',(.55,.40,.30),(0,-.10,.01)),
                        ('model-profile',(.70,-.10,.06),(0,-.10,.01)),
                        ('model-open',(.30,.45,.28),(0,-.02,.03))]:
    opened = name=='model-open'
    # Same motions, same signs as the view: back WITHDRAW along +Y (rear), swing -SWING about Z, twist about Y.
    carrier.location.y = rest_y + (WITHDRAW if opened else 0)
    carrier.rotation_euler.z = -SWING if opened else 0
    plug.rotation_euler.y = -math.pi/2 if opened else 0
    cam.location=eye; cam.rotation_euler=(Vector(target)-cam.location).to_track_quat('-Z','Y').to_euler()
    scene.render.filepath=str(NOTES/(name+'.png')); bpy.ops.render.render(write_still=True)
carrier.location.y=rest_y; carrier.rotation_euler.z=0; plug.rotation_euler.y=0
bpy.ops.wm.save_as_mainfile(filepath=str(BLEND))
