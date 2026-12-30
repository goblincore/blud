# assets-source/windlass-kit/build.py
#
# Windlass's ratchet, split press, horn sheaths and grasping digits.
# Run in background Blender from the repo root. Coordinates in rest metres.
from pathlib import Path
exec(Path(__file__).with_name('parts.py').read_text())

for s, side in [(1,'l'),(-1,'r')]:
    # Recurved pruning hooks. The high split leaves negative space above
    # the brow and exposes the coarse rings even behind the creature.
    barb('skull|crook',[(s*.121,1.952,.361),(s*.387,1.99,.205),
         (s*.411,2.263,.228),(s*.23,2.302,.467)],.091,keratin,22,True)
    barb('skull|spur',[(s*.242,1.999,.297),(s*.33,2.028,.271),
         (s*.514,2.075,.187),(s*.522,2.18,.149)],.046,keratin,10)
    ferrule('skull|root',bv(s*.189,1.972,.326),bv(s,.42,-.37),.094,.036,iron)
    ferrule('skull|inlay',bv(s*.212,1.981,.317),bv(s,.49,-.34),.091,.014,brass)
    # Narrow split snout, broken comb and two long ivory shears. Root
    # just below the cheek, curve out past the lips, turn back at the eye.
    pipe('skull|nostril',[bv(s*.012,1.883,.612),bv(s*.026,1.85,.63),
         bv(s*.031,1.824,.624)], [.007,.017,.01],rubber,7)
    for i,l in enumerate((.054,.049,.042,.069)):
        x = .012+.023*i
        z = .62-2.15*x*x
        barb('skull|incisor',[(s*x,1.823,z),(s*x,1.791,z+.01),
             (s*(x+.006),1.789,z+.007),(s*(x+.007),1.823-l,z-.003)],.014,dentine,5)
    barb('skull|shear',[(s*.081,1.709,.564),(s*.178,1.72,.657),
         (s*.171,1.848,.678),(s*.123,1.879,.656)],.035,dentine,10)
    pipe('skull|cheek',[bv(s*x,y,z) for x,y,z in [
        (.145,1.9,.461),(.176,1.848,.485),(.149,1.762,.528),(.094,1.696,.587),(.023,1.69,.598)]],
        [.031,.046,.026,.032,.016],iron)
    ferrule('skull|pin',bv(s*.185,1.85,.504),bv(s,.07,.65),.034,.025,brass,7)

    # A claw-like, flattened two-toed shoe. The inboard walls stay apart.
    for toe in (-1,1):
        x = s*.24+toe*.077
        pts = [bv(x+toe*dx,y,z) for dx,y,z in [
            (-.027,.124,.009),(-.013,.12,.092),(-.004,.114,.158),(.001,.094,.225),
            (.015,.061,.301),(.021,.043,.333)]]
        shoe = pipe('foot.'+side+'|toe',pts,[.054,.088,.094,.094,.078,.053],keratin,9,False)
        for v in shoe.data.vertices:
            v.co.z = max(.002,v.co.z)
        # A polished ridge runs down each toe from a buried root.
        pipe('foot.'+side+'|ridge',[pts[j]+Y*h for j,h in enumerate((.041,.072,.091,.09,.067,.042))],
             [.009,.021,.016,.014,.011,.001],iron,6)
    barb('foot.'+side+'|heel',[(s*.24,.167,-.019),(s*.25,.16,-.092),
         (s*.256,.057,-.149),(s*.257,.012,-.139)],.084,keratin,6)

# Left grasp. Keep the fingers individually flexed and the thumb opposed.
for i in range(3):
    x = .537+.075*i
    z = .368+.028*sin(i*1.9)
    y = .561+.034*abs(i-1)
    p = [bv(x,.832,z),bv(x+.012,.753,z+.042),bv(x-.019,.681,z+.078),bv(x-.054,y,z+.035)]
    pipe('foreArm.l|digit',p,[.048,.049,.038,.031],sinew,8)
    ferrule('foreArm.l|knuckle',p[2],p[3]-p[1],.044,.036,iron,8)
    barb('foreArm.l|hook',[(x-.044,y+.03,z+.045),(x-.062,y-.067,z+.016),
         (x-.107,y-.068,z-.067),(x-.138,y+.014,z-.098)],.034)
barb('foreArm.l|thumb',[(.495,.834,.419),(.421,.771,.446),(.39,.681,.401),(.446,.648,.354)],.044)
# The fingers fold into a dorsal plate with long, separated metacarpals.
for i in (-1,0,1):
    pipe('foreArm.l|metacarpal',[bv(.623+.033*i,1.022,.311),bv(.625+.056*i,.889,.412),
         bv(.611+.073*i,.797,.465-.025*abs(i)),bv(.595+.077*i,.709,.469-.024*abs(i))],
         [.009,.025,.034,.004],iron,7)

# Counter-brace on the opposite leg. A hooked shin keel and offset
# compression rod disappear into the calf, leaving the back exposed.
knee = bv(.283,.625,.190)
ankle = bv(.240,.137,-.008)
shank = (ankle-knee).normalized()
front = shank.cross(X).normalized()
for t,r,w,mat in [(.08,.134,.067,iron),(.127,.13,.026,brass),(.461,.111,.079,steel),(.503,.11,.021,iron)]:
    ferrule('shin.l|brace',knee+shank*t,shank,r,w,mat,14)
for s in (-1,1):
    side = front*.068+X*(.083*s)
    pipe('shin.l|tie',[knee+shank*t+side*k for t,k in [(.032,1.03),(.15,1.21),(.31,1.11),(.471,.89)]],
         [.042,.036,.022,.021],steel,8)
    ferrule('shin.l|seal',knee+shank*.253+side*1.155,shank,.038,.033,iron,8)
pipe('shin.l|keel',[knee+shank*t+front*r for t,r in [(-.119,.106),(-.018,.121),(.069,.128),(.171,.119),(.369,.091)]],
     [.001,.07,.077,.047,.002],iron,8)
ferrule('shin.l|pin',knee+front*.178,front,.039,.025,brass,7)


# Forearm press. Two guide rods slide past the fluted, swelling casing
# into an articulated socket. The stake emerges between four hooked jaws.
arm = 'foreArm.r|'
elbow = bv(-.657,1.282,.072)
axis = bv(.051,-.412,.280).normalized()
right = axis.cross(Z).normalized()
up = axis.cross(right)
def ram(t):
    return elbow + axis*t


pipe(arm+'socket',[ram(t) for t in (-.052,.023,.096,.161,.237,.332,.428,.466)],
     [.069,.116,.145,.163,.157,.112,.109,.082],iron,16)
for t,r,w,mat in [(.054,.147,.054,rust),(.103,.163,.025,brass),
                  (.32,.14,.044,iron),(.456,.144,.062,steel),(.496,.129,.019,brass)]:
    ferrule(arm+'gland',ram(t),axis,r,w,mat,16)
for i in range(6):
    a = i*pi/3
    d = right*cos(a)+up*sin(a)
    e = axis.cross(d)
    # Swept ridges hook up around the elbow rather than ending in a band.
    pts = [ram(t)+d*r+e*k for t,r,k in [(-.07,.111,-.085),(.074,.138,-.04),
           (.145,.154,-.012),(.238,.139,.007),(.32,.121,.019),(.381,.099,.046)]]
    pipe(arm+'flute',pts,[.002,.034,.055,.048,.024,.002],steel,8)
    ferrule(arm+'stud',pts[2]+d*.052,d,.023,.018,brass,7)
    pipe(arm+'guide',[ram(.265)+d*.12,ram(.463)+d*.12],[.021,.021],steel,8)
for i in range(4):
    d = right*cos(i*pi/2)+up*sin(i*pi/2)
    pts = [ram(t)+d*r for t,r in [(.425,.097),(.505,.104),(.582,.114),(.66,.103),(.738,.054)]]
    pipe(arm+'jaw',pts,[.035,.044,.036,.024,.001],iron,8)
pipe(arm+'shaft',[ram(t) for t in (.405,.515,.648,.703,.912)],[.078,.074,.065,.058,.002],steel,8,False)
ferrule(arm+'stop',ram(.632),axis,.078,.047,rust)
# Umbilicals sink into the long head of the triceps above the press.
hose('upperArm.r',[(-.49,1.823,.121),(-.879,1.921,-.058),
     (-.846,1.364,-.13),(-.677,1.327,.06)],.038,32)
hose('foreArm.r',[(-.669,1.225,.06),(-.948,1.42,-.132),(-.996,.97,.161),(-.699,.916,.322)],.031,32)

winding_gear()

# A split chest anchor, with flexible lines disappearing under the pecs.
for s in (-1,1):
    hose('spine',[(s*.038,1.365,.272),(s*.193,1.463,.353),
         (s*.293,1.226,.264),(s*.192,1.079,.112)],.028,26)
    pipe('spine|stay',[bv(s*x,y,z) for x,y,z in [(.132,1.495,.414),(.061,1.444,.413),
         (.025,1.389,.358),(.036,1.298,.315),(.081,1.21,.217)]],[.002,.021,.026,.018,.003],iron,8)
ferrule('spine|clutch',bv(0,1.388,.346),Z,.062,.052,steel,10)
ferrule('spine|nut',bv(0,1.388,.376),Z,.032,.025,brass,6)

out = root / '.lab-tmp/windlass-parts.glb'
out.parent.mkdir(exist_ok=True)
bpy.ops.export_scene.gltf(filepath=str(out), export_format='GLB', export_vertex_color='ACTIVE')
