# assets-source/windlass-kit/bore.py
#
# Bore's long bite, elbow cannon and exposed finger struts.
from pathlib import Path
exec(Path(__file__).with_name('parts.py').read_text())

import sys
variant = next((v for v in ('bristle','raker','orb','iris','augur') if v in sys.argv), 'bore')
bristle = variant != 'bore'
rays = finish('palp', (.29,.048,.038))
pupil = finish('pupil', (.004,.002,.003))
iris = finish('iris', (.52,.17,.026))
cloud = finish('pearl', (.36,.33,.28))
ivory = finish('boneplate', (.41,.365,.278))
ember = finish('ember', (.95,.104,.009))
winding_gear()


def nasal_eye():
    # The eye grows out of the muzzle. Set the lens proud of the fingers
    # and keep a dark limbus between the amber and the milky outer ring.
    y = 1.845
    def lens(label, depths, radii, mat):
        return pipe('skull|'+label, [bv(0,y,z) for z in depths], radii, mat, 24)
    lens('sclera', (.694,.757,.793,.818,.827), [.057,.079,.071,.054,.038], cloud)
    lens('limbus', (.798,.82,.831), [.051,.055,.046], pupil)
    lens('iris', (.816,.83,.838,.842), [.046,.048,.038,.024], iris)
    slit = lens('pupil', (.823,.846,.851), [.039,.035,.023], pupil)
    for v in slit.data.vertices:
        v.co.x *= .46
    pipe('skull|glint', [bv(-.016,y+.018,z) for z in (.835,.849,.854)],
         [.004,.008,.004], dentine, 8)
    for s in (-1,1):
        # Pinch into the corners like an eyelid, with the upper lid heavier.
        arc = [pi*i/14 for i in range(15)]
        pipe('skull|rim', [bv(.071*cos(t),y+s*.058*sin(t),.785+.022*sin(t)) for t in arc],
             [.012+(.006 if s>0 else .001)*sin(t) for t in arc], sinew, 10)
        for i in range(10):
            a = (i-4.5)*pi/10+.028*sin(7*i+s)
            dx,dy = cos(a),sin(a)
            span = (.122+.048*dx)*(.94+.107*sin(4.45*i+s))
            curl = .027*sin(3*i-2*s)
            # Twist from the cheek over the rim. Vary the tips in depth so
            # they separate in profile as well as when seen head-on.
            def ray(r,z,drift=0,drop=0):
                return bv(s*(r*dx-drift*dy),y+.90*r*dy+drift*dx-drop,z)
            pts = [ray(.057,.704), ray(.074,.773), ray(.085,.809),
                   ray(span*.83,.806+curl,.012), ray(span,.784+curl,.008,.012),
                   ray(span+.005,.77+curl,.004,.023)]
            pipe('skull|ray',pts,[.018,.019,.015,.009,.011,.004],rays,10)


if variant == 'iris':
    nasal_eye()

for s, side in [(1,'l'),(-1,'r')]:
    # Worn horn bosses follow the slope of the crown. The mouth extends
    # almost to the eyes, with a smaller broken row behind the long teeth.
    barb('skull|boss',[(s*.117,1.981,.5),(s*.231,2.05,.419),
         (s*.242,1.994,.318),(s*.181,1.944,.263)],.075,keratin,16,True)
    for j in range(0 if variant in ('orb','augur') else 3):
        x = .015+j*.029
        barb('skull|brow',[(s*x,1.921,.667),(s*(x+.028),2.044,.658),
             (s*(x+.069),2.113,.55),(s*(x+.071),2.07,.436)],.025,sinew,7)
    if variant in ('iris','augur'):
        # Three folds pull back from the nose to the horn root, with the
        # thickest crossing the cheek just above the steel jaw hinge.
        for i in range(3):
            high = i-1
            x = .075 if variant == 'iris' else .046
            y = 1.852 if variant == 'iris' else 1.829
            pts = [bv(s*x,y+.03*high,.759),
                   bv(s*(.112-.011*high),y+.033*high,.719),
                   bv(s*(.164-.009*high),1.868+.037*high,.673),
                   bv(s*(.194-.01*high),1.903+.041*high,.601),
                   bv(s*.189,1.954+.036*high,.52),
                   bv(s*.154,1.975+.018*high,.472)]
            pipe('skull|levator',pts,[.013,.02,.026,.028,.022,.01],sinew,10)
    if variant == 'augur':
        pipe('skull|bridge',[bv(s*.033,1.898,.639),bv(s*.04,1.873,.689),
             bv(s*.029,1.859,.728),bv(s*.021,1.842,.767)],
             [.019,.029,.024,.012],sinew,10)
    if variant in ('raker','augur'):
        # Five long lateral fingers, broad drooping lower rays, a small
        # inner pair folded over the septum. Leave an asymmetrical gap
        # between the two fans. A pad on each tip catches the clay light.
        for i in range(10):
            angle = (i-4.5)*.307+.038*sin(i*7+s)
            dx,dy = cos(angle),sin(angle)
            span = (.103+.041*dx)*(.88+.129*sin(4.45*i+s))
            z = .766+.015*sin(3*i-2*s)
            points = [bv(s*.023,1.842,.703),
                      bv(s*(.023+.036*dx),1.842+.038*dy,.782),
                      bv(s*(.023+.065*dx),1.842+.062*dy,.792),
                      bv(s*(.021+span*dx*.68+.009*sin(5*i+s)),1.846+span*dy*.71,z+.025),
                      bv(s*(.018+span*dx*.91),1.839+span*dy*.94,z),
                      bv(s*(.017+span*dx),1.821+span*dy+.006*cos(i+s),z+.012*sin(i))]
            if variant == 'augur':
                for p in points:
                    p.z = 1.817+.77*(p.z-1.842)
            pipe('skull|ray',points,[.012,.015,.012,.008,.009,.003],rays,9)
        y = 1.817 if variant == 'augur' else 1.842
        pipe('skull|nares',[bv(s*.022,y-.022,.786),bv(s*.021,y,.80),
             bv(s*.022,y+.014,.786)],[.004,.01,.003],pupil,10)
    if variant == 'raker':
        pipe('skull|blind',[bv(s*.141,1.95,.584),bv(s*.145,1.951,.615),
             bv(s*.143,1.955,.621)],[.019,.015,.007],cloud,10)
        pipe('skull|lid',[bv(s*.108,1.954,.62),bv(s*.144,1.963,.609),
             bv(s*.181,1.96,.573)],[.006,.012,.004],sinew,9)
    elif variant in ('orb','augur'):
        # One hooded eye. Fold the socket into both temples so the brow
        # doesn't accidentally describe two eye sockets.
        pipe('skull|hood',[bv(s*x,y,z) for x,y,z in [
            (0,2.057,.618),(.063,2.041,.624),(.122,1.981,.609),(.18,1.926,.535)]],
            [.028,.038,.038,.009],sinew,10)
        pipe('skull|lid',[bv(s*x,y,z) for x,y,z in [
            (0,1.903,.651),(.061,1.912,.645),(.092,1.945,.628),(.104,1.982,.594)]],
            [.015,.02,.014,.009],sinew,8)
        if s == 1:
            pipe('skull|sclera',[bv(0,1.967,z) for z in (.566,.623,.659,.674)],
                 [.06,.081,.061,.034],cloud,18)
            pipe('skull|iris',[bv(0,1.965,z) for z in (.646,.671,.68)],
                 [.05,.046,.037],iris,20)
            pipe('skull|pupil',[bv(.002,1.963,z) for z in (.67,.686,.69)],
                 [.024,.026,.016],pupil,16)
    if variant == 'orb':
        pipe('skull|well',[bv(s*.029,1.81,.72),bv(s*.036,1.824,.737),
             bv(s*.041,1.847,.727)],[.009,.017,.007],pupil,10)
        pipe('skull|nostril',[bv(s*.019,1.803,.722),bv(s*.045,1.801,.725),
             bv(s*.069,1.821,.706),bv(s*.061,1.852,.704)],[.005,.01,.012,.006],sinew,8)
    elif variant == 'bristle':
        # Rolled edges and inset dark wells on a blunt, upturned rooting pad.
        for j in range(3):
            z = .643+j*.028
            pipe('skull|fold',[bv(0,1.943-j*.009,z),bv(s*.07,1.931-j*.009,z-.008),
                 bv(s*.13,1.89-j*.017,z-.036)],[.012,.014,.004],sinew,8)
        ring = [bv(s*(.055+.026*cos(t)+.014*sin(t)),1.869+.043*sin(t),
                   .790-.012*cos(t)-.007*sin(t)) for t in [2*pi*j/16 for j in range(17)]]
        pipe('skull|nostril',ring,[.005+.006*sin(j*pi/16) for j in range(17)],sinew,8)
        pipe('skull|well',[bv(s*.044,1.837,.793),bv(s*.051,1.853,.793),
             bv(s*.061,1.88,.79),bv(s*.071,1.905,.783)],[.009,.021,.023,.008],keratin,10)
        pipe('skull|snout',[bv(s*x,y,z) for x,y,z in [
            (0,1.808,.767),(.07,1.813,.748),(.124,1.846,.709),(.141,1.864,.65)]],
             [.011,.018,.021,.009],sinew,9)
    if bristle:
        pipe('skull|lip',[bv(s*x,y,z) for x,y,z in [
            (0,1.792,.721),(.059,1.787,.715),(.119,1.779,.677),(.158,1.8,.616)]],
            [.023,.029,.03,.018],sinew)
        for i in range(5 if variant == 'bristle' else 3):
            x = .014+.026*i
            z = .719-2.92*x*x
            k = sin(i*2.28+s)
            barb('skull|fang',[(s*x,1.79,z-.014),(s*x,1.77,z+.01),
                 (s*(x+.008*k),1.751,z+.011),(s*x,1.739+.009*k,z)],.013,dentine,6)
        if variant in ('orb','bristle'):
            barb('skull|tusk',[(s*.151,1.762,.623),(s*.193,1.779,.681),
             (s*.224,1.798,.699),(s*.257,1.851+s*.017,.674)],.024,dentine,12)
        # A dark hide cuff interrupts the silhouette on each side of the lip.
        pipe('skull|jowl',[bv(s*x,y,z) for x,y,z in [
            (.078,1.666,.699),(.14,1.697,.672),(.179,1.753,.643),(.178,1.819,.565)]],
             [.008,.021,.034,.013],sinew,9)
    else:
        # Uneven sockets trail down the long canines like dried roots.
        for j in range(4):
            x = .017+j*.036
            z = .687-2.47*x*x
            pipe('skull|root',[bv(s*(x-.012),1.954,z-.046),bv(s*x,1.92,z),
                 bv(s*(x+.009),1.868+.009*sin(s+j),z+.003)],[.014,.022,.006],sinew,7)
        pipe('skull|gum',[bv(s*x,y,z) for x,y,z in [
            (0,1.911,.676),(.057,1.905,.666),(.116,1.9,.639),(.164,1.88,.579)]],
            [.024,.029,.038,.029],sinew)
        pipe('skull|lower gum',[bv(s*x,y,z) for x,y,z in [
            (0,1.619,.699),(.073,1.622,.687),(.125,1.64,.641),(.171,1.684,.578)]],
            [.027,.029,.032,.017],sinew)
        for i in range(7):
            x = .011+.021*i
            z = .681-2.77*x*x
            k = sin(i*2.28+s)
            h = 1.913+.007*k
            end = 1.745+.032*k+.021*cos(4*i+s)
            barb('skull|fang',[(s*x,h,z-.014),(s*(x+.007*k),h-.04,z+.015),
                 (s*(x-.01*k),end+.044,z+.027),(s*(x-.007*k),end,z+.004)],
                 .012+.003*k,dentine,7)
            barb('skull|incisor',[(s*x,1.607+x*.24,z-.002),(s*(x+.008),1.643,z+.026),
                 (s*x,1.68,z+.017),(s*(x+.009*k),1.712+.024*sin(i*5+s),z+.009)],.014,dentine,6)
            if i in (1,3,4,6):
                barb('skull|splinter',[(s*x,1.91,z-.027),(s*x,1.875,z-.009),
                     (s*(x-.009),1.819,z-.001),(s*(x-.006),1.793+k*.021,z-.012)],.012,dentine,5)
        # Each cheek carries one continuous ivory rail cupping the lower jaw.
        barb('skull|tusk',[(s*.016,1.591,.686),(s*.242,1.574,.744),
             (s*.246,1.796,.697),(s*.164,1.921,.626)],.034,dentine,18)
    pipe('skull|strap',[bv(s*x,y,z) for x,y,z in [
        (.174,1.899,.485),(.216,1.79,.534),(.193,1.71 if bristle else 1.659,.598),(.105,1.673 if bristle else 1.594,.663)]],
        [.013,.028,.034,.008],iron)
    ferrule('skull|hinge',bv(s*.235,1.792,.533),bv(s,.017,.48),.031,.021,brass,8)
    # Hooves carry the shin cleft down to the ground.
    for toe in (-1,1):
        pts = [bv(s*.24+toe*x,y,z) for x,y,z in [
            (.031,.141,.044),(.05,.109,.126),(.064,.078,.195),(.073,.047,.259)]]
        shoe = pipe('foot.'+side+'|toe',pts,[.048,.081,.079,.056],keratin,10,False)
        for v in shoe.data.vertices:
            v.co.z = max(.002,v.co.z)
        pipe('foot.'+side+'|grain',[p+Y*y for p,y in zip(pts,(.042,.076,.073,.051))],
             [.019,.017,.012,.003],sinew,6)
    barb('foot.'+side+'|heel',[(s*.24,.13,-.012),(s*.25,.128,-.079),
         (s*.252,.066,-.126),(s*.25,.014,-.134)],.071,keratin,6)

# Spindle's four long, pale fingers curling into the palm. Split metal
# ends and dark knuckles make them read independently from the arm.
for i in range(4):
    x = .553+.072*i
    z = .454-.016*(i-1.44)**2
    h = .511+.027*(i-1.34)**2
    a = bv(x,.813,z+.019)
    b = bv(x-.02,h+.12,z+.06)
    c = bv(x-.063,h+.036,z+.045)
    d = bv(x-.086,h,z-.036)
    pipe('foreArm.l|sinew',[bv(x+.022,1.035,z-.113),bv(x+.017,.882,z+.009),a,a*.61+b*.39],
         [.007,.029,.037,.024],sinew)
    pipe('foreArm.l|finger',[a,b,c,d],[.024,.024,.021,.03],ivory,8,False)
    for p in (b,d):
        ferrule('foreArm.l|joint',p,X,.027,.046,iron,9)
    barb('foreArm.l|claw',[(x-.074,h+.009,z-.021),(x-.092,h-.031,z-.063),
         (x-.12,h+.024,z-.128),(x-.121,h+.098,z-.128)],.031,steel)
barb('foreArm.l|thumb',[(.573,.846,.464),(.454,.76,.489),(.432,.63,.433),(.54,.604,.415)],.048,ivory)

# The articulated socket and the mouth of the cannon are both wider
# than the wrist. Tilt the bore forward so its opening survives foreshortening.
arm = 'foreArm.r|'
elbow = bv(-.709,1.288,.064)
axis = bv(-.009,-.267,.424).normalized()
up = axis.cross(X).normalized()
right = up.cross(axis)


def at(t):
    return elbow+axis*t


def collar(label, profile, mat, n=24):
    # Closed annular sweep. Turn the inner wall back into the barrel so
    # the rim shows real depth in a three-quarter view.
    bm = bmesh.new()
    rings = [[bm.verts.new(at(t)+(right*cos(2*pi*i/n)+up*sin(2*pi*i/n))*r)
              for i in range(n)] for t,r in profile]
    for a,b in zip(rings,rings[1:]+rings[:1]):
        for i in range(n):
            bm.faces.new((a[i-1],a[i],b[i],b[i-1]))
    bmesh.ops.recalc_face_normals(bm,faces=bm.faces)
    surface(mkobj(arm+label,bm),mat,n,len(profile),False)


pipe(arm+'chamber',[at(t) for t in (-.112,-.028,.071,.18,.263,.36,.476,.586)],
     [.066,.152,.179,.166,.141,.139,.148,.128],iron,20)
for t,r,w,mat in [(.029,.194,.083,steel),(.076,.191,.023,brass),(.284,.163,.069,rust),
                  (.342,.168,.026,steel),(.453,.179,.082,iron),(.522,.183,.038,brass),
                  (.577,.195,.075,steel),(.622,.173,.024,rubber)]:
    ferrule(arm+'band',at(t),axis,r,w,mat,20)
# Splayed pale trusses straddle the black shoulder of the barrel.
for i in range(6):
    a = i*pi/3
    radial = right*cos(a)+up*sin(a)
    across = axis.cross(radial)
    points = [at(t)+radial*r+across*lean for t,r,lean in [
        (-.107,.116,-.072),(-.018,.183,-.04),(.076,.194,-.021),
        (.21,.174,.014),(.313,.152,.025),(.407,.148,.039)]]
    pipe(arm+'rib',points,[.007,.033,.042,.028,.019,.007],ivory,9)
    ferrule(arm+'fastener',points[2]+radial*.039,radial,.022,.016,iron,7)
    pipe(arm+'rod',[at(.267)+radial*.143,at(.492)+radial*.154],[.019,.02],steel,9)
    for j in range(2):
        u=a+j*pi/6
        e=right*cos(u)+up*sin(u)
        pipe(arm+'fin',[at(t)+e*r for t,r in [(.442,.158),(.491,.182),(.576,.184),(.653,.177)]],
             [.006,.017,.019,.006],iron,7,False)
for s in (-1,1):
    v = right*s
    for r,depth,w,mat in [(.118,.174,.067,iron),(.094,.209,.036,steel),
                          (.061,.227,.021,rubber),(.039,.24,.029,brass)]:
        ferrule(arm+'pivot',at(.091)+v*depth,v,r,w,mat,12)
# A black, recessed throat with a thin red-hot seam beneath the lip.
charcoal = finish('charcoal', (.004,.002,.001))
collar('throat',[(.574,.154),(.784,.161),(.794,.123),(.772,.105),(.58,.102)],charcoal)
ferrule(arm+'dark',at(.659),axis,.117,.013,charcoal,24)
collar('heat',[(.685,.116),(.719,.115),(.717,.099),(.69,.098)],ember)
collar('muzzle',[(.61,.171),(.648,.194),(.75,.201),(.79,.183),(.802,.158),
                  (.799,.115),(.776,.107),(.752,.134),(.617,.142)],iron)
collar('rim',[(.741,.197),(.755,.207),(.784,.198),(.802,.173),(.805,.151),(.788,.155)],steel)
for i in range(8):
    v = right*cos(i*pi/4)+up*sin(i*pi/4)
    ferrule(arm+'stud',at(.797)+v*.143,axis,.012,.015,brass,7)
    pipe(arm+'flute',[at(t)+v*r for t,r in [(.623,.175),(.661,.194),(.731,.2),(.761,.199)]],
         [.004,.016,.017,.003],steel,7)
hose('upperArm.r',[(-.511,1.79,.153),(-.816,1.779,-.124),
     (-.945,1.339,-.155),(-.704,1.281,.072)],.042,32)
hose('foreArm.r',[(-.721,1.265,.061),(-1.084,1.232,-.094),
     (-1.065,.937,.317),(-.787,1.005,.516)],.031,32)
hose('foreArm.r',[(-.692,1.292,.029),(-.757,1.031,-.173),
     (-.777,.857,.244),(-.718,.96,.413)],.037,32)

out = root / '.lab-tmp' / f'windlass-{variant}-parts.glb'
out.parent.mkdir(exist_ok=True)
bpy.ops.export_scene.gltf(filepath=str(out), export_format='GLB', export_vertex_color='ACTIVE')
