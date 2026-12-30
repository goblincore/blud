# assets-source/windlass-kit/yoke.py
#
# Yoke's broken bite, short elbow press and folded steel fingers.
from pathlib import Path
exec(Path(__file__).with_name('parts.py').read_text())

pewter = finish('skullmetal-worn', (.30,.277,.215))
winding_gear()

for s, side in [(1,'l'),(-1,'r')]:
    # The split temple curls backwards below the nape. Let the teeth and
    # cheek hooks dominate the face even at the size of a sprite.
    barb('skull|burr',[(s*.123,1.943,.421),(s*.24,2.05,.427),
         (s*.237,2.065,.264),(s*.158,2.073,.23)],.071,keratin,14,True)
    pipe('skull|nostril',[bv(s*.012,1.878,.605),bv(s*.027,1.852,.618),
         bv(s*.039,1.844,.608)], [.005,.014,.006],rubber,7)
    pipe('skull|lip',[bv(s*x,y,z) for x,y,z in [
         (0,1.811,.591),(.043,1.809,.597),(.092,1.812,.567),(.139,1.831,.51)]],
         [.012,.017,.024,.008],sinew)
    for i,length in enumerate((.08,.066,.09,.055,.102,.064)):
        x = .009+.0187*i
        z = .595-3*x*x
        l = length+.018*sin(8*i+s)
        barb('skull|fang',[(s*x,1.82+.009*sin(8*i+s),z),(s*x,1.787,z+.013),
             (s*(x+.004),1.778,z+.015),(s*(x+.009*s),1.806-l,z-.004)],.0128,dentine,6)
        x += .004
        barb('skull|tooth',[(s*x,1.654,z-.011),(s*x,1.687,z+.013),
             (s*(x-.003),1.713,z+.004),(s*(x-.005),1.734+.018*cos(i*4+s),z-.003)],.011,dentine,5)
    tusk = [(s*.039,1.652,.589),(s*.219,1.622,.649),
            (s*.209,1.802,.623),(s*.143,1.869,.583)]
    barb('skull|ivory',tusk,.039,dentine,16)
    pipe('skull|jaw',[bv(s*x,y,z) for x,y,z in [
         (.154,1.822,.439),(.174,1.724,.456),(.134,1.65,.529),(.062,1.644,.58)]],
         [.014,.031,.032,.023],iron)
    ferrule('skull|hinge',bv(s*.184,1.727,.464),bv(s,.02,.6),.028,.026,pewter,8)

    # Broad, cloven welt. The raised inner edges meet above the split.
    for toe in (-1,1):
        x = s*.24+toe*.063
        pts = [bv(x+toe*dx,y,z) for dx,y,z in [
            (-.029,.129,.052),(-.013,.125,.118),(-.004,.099,.162),(.002,.067,.22),
            (.014,.046,.271)]]
        hoof = pipe('foot.'+side+'|hoof',pts,[.044,.073,.081,.079,.057],keratin,10,False)
        for v in hoof.data.vertices:
            v.co.z = max(.002,v.co.z)
        pipe('foot.'+side+'|welt',[pts[i]+Y*h+X*toe*.017 for i,h in enumerate((.039,.061,.075,.069,.039))],
             [.005,.016,.018,.01,.001],sinew,6)
    barb('foot.'+side+'|heel',[(s*.24,.132,-.019),(s*.25,.123,-.081),
         (s*.252,.062,-.128),(s*.255,.008,-.123)],.072,keratin,6)

# The tendons emerge from the palm, then turn into steel knuckles.
for i in range(4):
    x = .506+.062*i
    z = .408-.016*(i-1.3)**2
    h = .674+.013*(i-1.3)**2
    pts = [bv(x+.032,.957,z-.051),bv(x+.034,.819,z+.059),
           bv(x+.011,h+.075,z+.086),bv(x-.019,h+.015,z+.054)]
    pipe('foreArm.l|flexor',pts,[.011,.029,.036,.027],sinew,9)
    ferrule('foreArm.l|ring',pts[2],pts[3]-pts[1],.041,.046,iron,8)
    pipe('foreArm.l|gauntlet',[pts[2],pts[3],bv(x-.042,h,z),bv(x-.057,h+.037,z-.046)],
         [.032,.036,.033,.024],steel,8,False)
    barb('foreArm.l|hook',[(x-.042,h,z),(x-.081,h,z-.082),
         (x-.079,h+.068,z-.112),(x-.064,h+.127,z-.092)],.03,iron,6)
barb('foreArm.l|thumb',[(.522,.819,.427),(.397,.802,.441),
     (.421,.673,.527),(.516,.689,.52)],.048,steel,9)

# Two curved wishbones sweep from the triceps past a recessed elbow
# bearing. The press necks down abruptly to a ribbed, hollow-faced die.
arm = 'foreArm.r|'
elbow = bv(-.657,1.282,.072)
axis = bv(.051,-.412,.280).normalized()
right = axis.cross(Z).normalized()
up = axis.cross(right)


def ram(t):
    return elbow + axis*t


pipe(arm+'socket',[ram(t) for t in (-.046,.014,.086,.164,.247,.32,.489,.534)],
     [.07,.099,.126,.111,.067,.061,.053,.042],iron,16)
for t,r,w,mat in [(.065,.132,.051,steel),(.111,.127,.024,rust),(.232,.092,.045,pewter),
                  (.274,.082,.026,iron),(.327,.069,.032,pewter),(.378,.081,.026,iron),
                  (.414,.089,.035,pewter),(.462,.082,.025,iron),(.541,.078,.046,steel)]:
    ferrule(arm+'gland',ram(t),axis,r,w,mat,16)
for s in (-1,1):
    for f in (-1,1):
        pts = [ram(t)+right*(s*r)+up*(f*h) for t,r,h in [
            (-.088,.077,.046),(.01,.112,.067),(.083,.109,.091),(.16,.094,.079),
            (.216,.057,.068),(.248,.014,.067)]]
        pipe(arm+'yoke',pts,[.003,.027,.043,.034,.021,.007],pewter)
        ferrule(arm+'pin',pts[2]+up*(.036*f),up,.021,.018,iron,8)
    d = right*s
    ferrule(arm+'bearing',ram(.086)+d*.121,d,.086,.052,steel,14)
    ferrule(arm+'race',ram(.086)+d*.148,d,.054,.023,rubber)
    ferrule(arm+'nut',ram(.086)+d*.16,d,.033,.024,pewter,6)
    pipe(arm+'stay',[ram(.133)+d*.105,ram(.23)+d*.091,ram(.396)+d*.074],
         [.023,.014,.011],steel,7)
for t in (.156,.181,.205,.301,.348,.465):
    r = .208-.55*t if t < .21 else .064
    ferrule(arm+'seal',ram(t),axis,r,.013,rubber,16)
for i in range(12):
    d = right*cos(i*pi/6)+up*sin(i*pi/6)
    pipe(arm+'spline',[ram(t)+d*r for t,r in [(.44,.059),(.481,.069),(.552,.075),(.581,.062)]],
         [.007,.011,.011,.009],pewter,6,False)
ferrule(arm+'die',ram(.565),axis,.074,.036,pewter,16)
ferrule(arm+'bore',ram(.581),axis,.049,.009,rubber,16)
hose('upperArm.r',[(-.507,1.733,.089),(-.749,1.735,-.107),
     (-.857,1.355,-.097),(-.674,1.294,.061)],.029,30)
hose('foreArm.r',[(-.67,1.245,.068),(-.737,1.192,-.133),
     (-.731,.992,.098),(-.67,.962,.257)],.022,24)

out = root / '.lab-tmp/windlass-yoke-parts.glb'
out.parent.mkdir(exist_ok=True)
bpy.ops.export_scene.gltf(filepath=str(out), export_format='GLB', export_vertex_color='ACTIVE')
