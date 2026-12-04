# The trooper's grafted carapace: bone grown over a dead conscript's chest and back (the owner's "grafted" concept,
# docs/dev-notes/2026-12-03-trooper/). One fused part on `chest`.
#   front - a breastplate of bone 12 mm off the skin, coming to a point over the belly (the V), notched at the
#           throat, kept off the armpits so the hanging arms clear it; a double sternum crest, chevron ribs raking
#           down and out from it (the concept's ribbed chest), rolled lips, sutures;
#   back  - a plate over the trap hump with a spinal crest and vertebral spines raking up and back.
import bpy, math
from mathutils import Vector

try:
    PARTS
except NameError:
    PARTS = {'carapace'}

CLEAR = 0.012       # off the skin
THICK = 0.012


def shell_N(P):
    """Outward normal for a torso surface patch: numeric, flipped away from the torso axis."""
    def N(u, v):
        e = 1e-3
        du = P(min(1, u + e), v) - P(max(0, u - e), v); dv = P(u, min(1, v + e)) - P(u, max(0, v - e))
        n = du.cross(dv).normalized(); p = P(u, v)
        y = p.z; ax = bv(0, y, zc(y))   # blender z is blob y
        return n if n.dot(p - ax) > 0 else -n
    return N


def plate(name, ybot, ytop, span, centre=0.0, nu=40, nv=80):
    """A torso plate: lateral s in -1..1 maps to angle centre + s*span(y); its bottom and top edges are ybot(s) and
    ytop(s), so the outline can come to points."""
    def P(u, v):
        s = 2 * v - 1; y = ybot(s) + (ytop(s) - ybot(s)) * u
        return bv(*torso_pt(y, centre + s * span(y), CLEAR))
    N = shell_N(P)
    surface_solid(name, P, N, nu, nv, THICK)
    return P, N


if 'carapace' in PARTS:
    drop(['chest|carapace']); clear_work()

    # ---- front: the breastplate ----
    # 90 deg high, 106 low: v1's 72 read as a narrow bib on the barrel chest. Still short of the armpit
    fspan = lambda y: 90 + 16 * max(0.0, min(1.0, (1.44 - y) / 0.14))
    fbot = lambda s: 1.235 + 0.075 * abs(s) ** 1.3                                        # the V over the belly
    ftop = lambda s: 1.548 + 0.022 * abs(s) - 0.028 * g(s, 0, 0.22)                       # throat notch
    P, N = plate('front', fbot, ftop, fspan)
    edge_lips(P, N, 0.0065, n=90, which=('u0', 'u1', 'v0', 'v1'), inset=0.004)

    def fpt(y, s, grow):
        return bv(*torso_pt(y, s * fspan(y), CLEAR + grow))

    # sternum crest: a base ridge and a blade on it, from the throat notch to the V's point
    S = [i / 40 for i in range(41)]
    ys = [ftop(0) - 0.01 - (ftop(0) - fbot(0) - 0.02) * s for s in S]
    tube('crest', [fpt(y, 0, 0.004) for y in ys], [0.006 + 0.006 * sn(s) for s in S])
    tube('crest2', [fpt(y, 0, 0.010 + 0.006 * sn(s) ** 0.5) for y, s in zip(ys, S)], [0.0018 + 0.0035 * sn(s) for s in S])
    # chevron ribs: from beside the crest, raking DOWN and out round the body to the plate's edge (level bands read
    # as a barrel, biomech-style.md). Five a side, the top ones longest.
    for side in (1, -1):
        for k in range(5):
            y0 = 1.525 - 0.056 * k
            R = [i / 30 for i in range(31)]
            pts = []; rad = []
            for u in R:
                # raked HARD: 12 cm of drop across the plate (v1's 5.5 cm read as level barrel bands)
                y = y0 - 0.12 * u ** 1.25
                s = side * (0.05 + 0.80 * u)   # stop short of the side: past ~95 deg they ran under the hanging arm
                if y < fbot(s) + 0.012 or y > ftop(s) - 0.010: continue
                pts.append(fpt(y, s, 0.003)); rad.append(0.0040 + 0.0065 * sn(0.15 + 0.85 * u))
            if len(pts) > 4: tube(f'rib{side}{k}', pts, rad, segs=8)
    # knuckle bosses where each rib leaves the crest
    for side in (1, -1):
        for k in range(5):
            ball(f'boss{side}{k}', fpt(1.525 - 0.056 * k, side * 0.06, 0.004), 0.010, 1.0, 1.0, 0.7)

    # ---- back: over the trap hump ----
    bspan = lambda y: 70 + 25 * max(0.0, min(1.0, (1.42 - y) / 0.12))
    bbot = lambda s: 1.285 + 0.05 * abs(s) ** 1.5
    # the hump's shield: high in the middle, falling away at the sides so it does not stand up as a collar
    btop = lambda s: 1.655 - 0.17 * abs(s) ** 1.3
    Pb, Nb = plate('back', bbot, btop, bspan, centre=180.0)
    edge_lips(Pb, Nb, 0.0065, n=90, which=('u0', 'u1', 'v0', 'v1'), inset=0.004)

    def bpt(y, s, grow):
        return bv(*torso_pt(y, 180 + s * bspan(y), CLEAR + grow))
    ys = [btop(0) - 0.012 - (btop(0) - bbot(0) - 0.03) * s for s in S]
    tube('spine', [bpt(y, 0, 0.005) for y in ys], [0.008 + 0.005 * sn(s) for s in S])
    # vertebral spines raking up and back off the crest, longest over the hump
    for k, (y, L) in enumerate(((1.62, 0.075), (1.56, 0.085), (1.50, 0.070), (1.44, 0.055), (1.38, 0.040))):
        base = bpt(y, 0, 0.008)
        horn(f'vert{k}', base, bv(0, 0.75, -1.0), bv(1, 0, 0), L * 1.3, 0.017, curl=0.55)
    # paired ribs off the spine, raking down and out
    for side in (1, -1):
        for k, y0 in enumerate((1.60, 1.53, 1.46, 1.39)):
            pts = []; rad = []
            for i in range(25):
                u = i / 24; y = y0 - 0.10 * u ** 1.25; s = side * (0.05 + 0.88 * u)
                if y < bbot(s) + 0.012 or y > btop(s) - 0.012: continue
                pts.append(bpt(y, s, 0.003)); rad.append(0.004 + 0.006 * sn(0.15 + 0.85 * u))
            if len(pts) > 4: tube(f'brib{side}{k}', pts, rad, segs=8)

    sut = [zigzag(lambda s, sd=sd: fpt(1.48 - 0.16 * s, sd * 0.55, 0.0), 0.005, 7, lambda s: bv(1, 0, 0)) for sd in (1, -1)]
    o = fuse('carapace', voxel=0.0024)
    press_lines(o, sut)
    decimate(o, 22000); bake_ao(o); install(o, 'chest|carapace'); clear_work()
