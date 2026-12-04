# The trooper's skull helmet: a bone cap grown over the cranium, the concept's "horned skull helmet". It covers the
# crown, temples and the back of the head down to the nape, and stops in a heavy brow over the eyes, so the face
# (the decal, later the SD 1.5 face) stays bare beneath it. A sagittal crest, chevron ribs raking back, sutures and
# two ram horns curling back from the temples. Fitted to the head skin by probe (skin.json `head`), 12 mm off it.
import bpy, math
from mathutils import Vector

try:
    PARTS
except NameError:
    PARTS = {'helmet'}

R = math.radians
CLEAR = 0.016   # 12 mm read as a skull cap too small for the brute's head


def rim(ph_deg):
    """The cap's edge as theta from the crown, by angle ph (0 front, 90 the left temple, 180 the nape)."""
    a = abs(((ph_deg + 180) % 360) - 180)
    return (56 + 60 * ((1 - math.cos(R(a))) / 2) ** 0.9            # 56 at the brow, 116 at the nape
            + 14 * g(a, 62, 14))                                    # cheek points below the temples


def hp(th, ph, grow=0.0):
    return bv(*head_pt(th, ph, CLEAR + grow))


if 'helmet' in PARTS:
    drop(['skull|helmet']); clear_work()

    def P(u, v):
        ph = 360 * v - 180; return hp(max(0.5, rim(ph) * u), ph)

    def N(u, v):
        ph = 360 * v - 180; th = max(0.5, rim(ph) * u)
        return (hp(th, ph, 0.002) - hp(th, ph)).normalized()
    surface_solid('cap', P, N, 36, 144, 0.011, closed_v=True)
    tube('lip', [P(1, i / 160) - N(1, i / 160) * 0.004 for i in range(162)], [0.0065] * 162, segs=10)
    # the BROW: a heavy ledge over the eyes, thickest over each eye, dipping at the nose (a scowl)
    S = [i / 48 for i in range(49)]
    brow = [hp(rim(-70 + 140 * s) - 3, -70 + 140 * s, 0.006 - 0.004 * g(s, 0.5, 0.08)) for s in S]
    tube('brow', brow, [0.008 + 0.006 * (g(s, 0.3, 0.12) + g(s, 0.7, 0.12)) for s in S])
    # sagittal crest, brow to nape, with a blade
    A = [i / 60 for i in range(61)]
    def mid(s, grow):
        th = -50 + 160 * s                                  # negative: the front half
        return hp(abs(th) + 0.5, 0 if th < 0 else 180, grow)
    tube('crest', [mid(s, 0.004) for s in A], [0.005 + 0.007 * sn(s) for s in A])
    tube('crest2', [mid(s, 0.010 + 0.014 * sn(s) ** 0.5) for s in A], [0.0018 + 0.0045 * sn(s) for s in A])
    # chevron ribs raking back and down from the crest
    for side in (1, -1):
        for k, th0 in enumerate((22, 40, 58, 76)):
            Rr = [i / 20 for i in range(21)]
            pts = []
            for u in Rr:
                ph = side * (20 + 120 * u ** 0.9); th = th0 + 30 * u
                if th > rim(ph) - 4: break
                pts.append(hp(th, ph, 0.001))
            if len(pts) > 4: tube(f'rib{side}{k}', pts, [0.0022 + 0.0034 * sn(i / (len(pts) - 1)) for i in range(len(pts))], segs=8)
    # ram horns from the temples: out, back, then curling down and forward
    for side in (1, -1):
        base = hp(62, side * 82, 0.004)
        # curl axis -x (blender) on both sides: up -> back -> down -> forward, the ram's spiral in the y-z plane
        horn(f'horn{side}', base, bv(side * 0.80, 0.50, -0.45), Vector((-1, 0, 0)), 0.24, 0.034, curl=2.5)
        for k, ph in enumerate((48, 112)):                  # rivet bosses
            ball(f'boss{side}{k}', hp(rim(side * ph) - 8, side * ph, 0.003), 0.007)
    sut = [zigzag(lambda s, sd=sd: hp(18 + 45 * s, sd * 55, 0.0), 0.004, 7, lambda s: bv(0, 1, 0)) for sd in (1, -1)]
    o = fuse('helmet', voxel=0.0018); press_lines(o, sut)
    decimate(o, 10000); bake_ao(o); install(o, 'skull|helmet'); clear_work()
