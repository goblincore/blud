# The trooper's limb armour, all grown bone (skullmetal), built on the LEFT and mirrored:
#   pauldron (upperarm.l) - a cap over the deltoid, tilted out, low on the outside and high on the inside so it
#                           clears the neck; pointed fore and aft, two lames below, a crest, chevron ribs and a
#                           horn raking back off the top (the concept's bone pauldrons);
#   bracer   (forearm.l)  - a ribbed sleeve with a point over the elbow and spines down its outer ridge;
#   greave   (shin.l)     - shin to ankle, its front rising to a point over the knee, with a horned knee cop;
#   boot     (foot.l)     - the foot itself (trooper.blob has no flesh foot): a hoofed bone boot with toe talons and
#                           a heel spur.
# Radii come from trooper.blob's prims (docs/dev-notes/2026-12-03-trooper/probe.ts prints them), plus clearance.
import bpy, math
from mathutils import Vector, Matrix

try:
    PARTS
except NameError:
    PARTS = {'pauldron', 'bracer', 'greave', 'boot'}

R = math.radians

# ---------------- pauldron ----------------
if 'pauldron' in PARTS:
    drop(['upperarm.l|pauldron', 'upperarm.r|pauldron']); clear_work()
    C = J['shoulderL'] + Vector((0.020, -0.006, 0.0))
    tl = R(22)                                        # the cap's pole leans out
    UP = Vector((math.sin(tl), math.cos(tl), 0)); OUT = Vector((math.cos(tl), -math.sin(tl), 0)); FW = Vector((0, 0, 1))
    # out, fore-aft, up semi-axes. v1 (0.142/0.146/0.132, deltoid + 14-18 mm) sat on TOP of the deltoid like a cap
    # and its lames cut into the upper arm; a brute's pauldron swallows the whole shoulder ball.
    A_, B_, C_ = 0.170, 0.168, 0.150

    def ell(th, ph, grow=0.0, a=A_, b=B_, c=C_, cen=None):
        cen = C if cen is None else cen
        return bv(*(cen + UP * ((c + grow) * math.cos(th)) + OUT * ((a + grow) * math.sin(th) * math.cos(ph))
                    + FW * ((b + grow) * math.sin(th) * math.sin(ph))))

    # edge: ph 0 = out, +-90 = front/back, 180 = in (toward the neck). Low outside, high inside, pointed fore/aft.
    def th1(ph):
        return (R(74) + R(28) * math.cos(ph) + R(14) * g(abs(ph), R(92), R(16)) - R(6) * g(abs(ph), R(45), R(14)))

    def P(u, v):
        ph = 2 * math.pi * v - math.pi; return ell(max(1e-3, th1(ph) * u), ph)

    def N(u, v):
        ph = 2 * math.pi * v - math.pi; th = max(1e-3, th1(ph) * u)
        return (ell(th, ph, 0.001) - ell(th, ph)).normalized()
    surface_solid('cap', P, N, 30, 140, 0.013, closed_v=True)
    tube('lip', [P(1, i / 160) - N(1, i / 160) * 0.004 for i in range(162)], [0.0068] * 162, segs=10)
    # two lames cascading below the outer edge, each tucked under the one above
    # NO lames: on the hanging arm every lame (two in v2, one short one in v3) stood off the bicep as a blade-like
    # sliver in the 3/4 views. The cap itself comes lower instead (th1).
    for k in ():
        cen = C - UP * (0.030 * k) + OUT * (0.010 * k)
        a, b, c = A_ + 0.010 * k, B_ + 0.002 * k, C_ + 0.010 * k
        m = R(58)
        lo = lambda ph, k=k: th1(0) + R(4) + R(13) * k + R(6) * (1 - math.cos(ph))
        hi = lambda ph, lo=lo, m=m: lo(ph) + R(15) * max(0.05, 1 - (abs(ph) / m) ** 2)

        def PL(u, v, lo=lo, hi=hi, m=m, a=a, b=b, c=c, cen=cen):
            ph = -m + 2 * m * v; return ell(lo(ph) + (hi(ph) - lo(ph)) * (1 - u), ph, 0, a, b, c, cen)

        def NL(u, v, PL=PL):
            p = PL(u, v); return (p - bv(*cen)).normalized()
        surface_solid(f'lame{k}', PL, NL, 10, 60, 0.010)
        tube(f'llip{k}', [PL(0, i / 60) for i in range(61)], [0.0055 * max(0.3, 1 - abs(i / 30 - 1) ** 3) for i in range(61)], segs=8)
    # crest over the pole, from the inner edge to the outer, with a blade
    S = [i / 40 for i in range(41)]
    def crest_pt(s, grow):
        a = -th1(math.pi) * 0.92 + (th1(math.pi) * 0.92 + th1(0) * 0.9) * s   # <0: inner half, >0: outer
        return ell(abs(a) + 1e-3, 0.0 if a > 0 else math.pi, grow)
    tube('crest', [crest_pt(s, 0.004) for s in S], [0.006 + 0.006 * sn(s) for s in S])
    tube('crest2', [crest_pt(s, 0.010 + 0.010 * sn(s) ** 0.5) for s in S], [0.002 + 0.004 * sn(s) for s in S])
    # chevron ribs raking down and away from the crest, front and back
    for sgn in (1, -1):
        for k, th0 in enumerate((0.30, 0.55, 0.80)):
            Rr = [i / 20 for i in range(21)]
            pts = [ell(th0 + 0.35 * u, sgn * (0.35 + 1.15 * u ** 0.9), 0.002) for u in Rr]
            tube(f'rib{sgn}{k}', pts, [0.0028 + 0.0040 * sn(u) for u in Rr], segs=8)
    # the horn: off the top, raking back and up, curling out
    base = ell(0.35, -R(70), 0.004)
    horn('horn', base, bv(0.35, 0.80, -0.65), bv(0, 0, 1), 0.16, 0.024, curl=1.0)
    for k, ph in enumerate((R(40), R(-30))):
        ball(f'knob{k}', ell(0.9, ph, 0.004), 0.008)
    sut = [zigzag(lambda s: ell(0.25 + 0.6 * s, R(130), 0.0), 0.004, 6, lambda s: bv(0, 1, 0))]
    o = fuse('pauldron', voxel=0.0022); press_lines(o, sut)
    decimate(o, 9000); bake_ao(o); install(o, 'upperarm.l|pauldron'); mirror_to_r(o, 'upperarm.r|pauldron'); clear_work()

# ---------------- bracer ----------------
if 'bracer' in PARTS:
    drop(['forearm.l|bracer', 'forearm.r|bracer']); clear_work()
    F = BoneFrame(JV['elbowL'], JV['wristL'])
    OUTPH = -math.pi / 2                               # s points INWARD on a down bone (biomech-style.md gotchas)
    rad = lambda t: 0.094 + (0.062 - 0.094) * max(0.0, min(1.0, (t - 0.05) / 0.9)) + 0.012
    t0 = lambda ph: 0.16 - 0.14 * g(ph, OUTPH, R(35))  # a point up over the elbow, on the outside
    t1 = lambda ph: 0.86 + 0.04 * math.cos(ph)
    _, P, N = bone_shell('sleeve', F, t0, t1, -math.pi + R(12), math.pi - R(12), rad, rad, 0.010, nu=30, nv=80)
    edge_lips(P, N, 0.0055, n=80, which=('u0', 'u1'), inset=0.004)
    # chevron ribs: from the outer ridge, raking toward the wrist round both sides
    for k in range(4):
        tc = 0.26 + 0.15 * k
        for sgn in (1, -1):
            Rr = [i / 16 for i in range(17)]
            pts = [F.at(tc + 0.10 * u, OUTPH + sgn * R(10 + 120 * u), rad(tc) + 0.002, rad(tc) + 0.002) for u in Rr]
            tube(f'rib{k}{sgn}', pts, [0.0025 + 0.0035 * sn(u) for u in Rr], segs=8)
    # spines down the outer ridge, raking toward the elbow (back along the swing)
    for k in range(4):
        tc = 0.25 + 0.17 * k
        base = F.at(tc, OUTPH, rad(tc) + 0.004, rad(tc) + 0.004)
        horn(f'sp{k}', base, F.s * -1.0 - F.u * 0.8, F.f, 0.045 - 0.006 * k, 0.010, curl=0.5)
    ring('wrist', F.h + F.u * (F.L * 0.86), F.u, rad(0.86) + 0.004, 0.006)
    o = fuse('bracer', voxel=0.0020)
    decimate(o, 6000); bake_ao(o); install(o, 'forearm.l|bracer'); mirror_to_r(o, 'forearm.r|bracer'); clear_work()

# ---------------- greave + knee ----------------
if 'greave' in PARTS:
    drop(['shin.l|greave', 'shin.r|greave']); clear_work()
    F = BoneFrame(JV['kneeL'], JV['ankleL'])
    rad = lambda t: 0.086 + (0.060 - 0.086) * max(0.0, min(1.0, (t - 0.08) / 0.92)) + 0.012
    t0 = lambda ph: 0.34 - 0.30 * g(ph, 0.0, R(40)) + 0.06 * g(abs(ph), math.pi, R(50))   # rises to a point at the knee
    t1 = lambda ph: 0.97 + 0.02 * math.cos(ph)
    _, P, N = bone_shell('shell', F, t0, t1, -math.pi + R(8), math.pi - R(8), rad, rad, 0.011, nu=34, nv=90)
    edge_lips(P, N, 0.006, n=90, which=('u0', 'u1'), inset=0.004)
    # shin crest down the front
    S = [i / 30 for i in range(31)]
    tube('crest', [F.at(0.08 + 0.85 * s, 0, rad(0.08 + 0.85 * s) + 0.004, 0) for s in S], [0.005 + 0.005 * sn(s) for s in S])
    # chevron ribs raking down and round
    for k in range(5):
        tc = 0.24 + 0.13 * k
        for sgn in (1, -1):
            Rr = [i / 16 for i in range(17)]
            pts = [F.at(tc + 0.08 * u, sgn * R(8 + 110 * u), rad(tc) + 0.002, rad(tc) + 0.002) for u in Rr]
            tube(f'rib{k}{sgn}', pts, [0.0028 + 0.004 * sn(u) for u in Rr], segs=8)
    # knee cop: a bony boss over the kneecap with a curled horn thrusting forward and down
    kc = F.at(0.02, 0, 0.104, 0)
    ball('cop', kc, 0.040, 1.05, 0.75, 1.15)
    ring('copring', kc + F.f * 0.012, F.f, 0.034, 0.006)
    horn('kneehorn', kc + F.f * 0.026, F.f + F.u * 0.35, F.s, 0.075, 0.017, curl=0.7)
    o = fuse('greave', voxel=0.0022)
    decimate(o, 8000); bake_ao(o); install(o, 'shin.l|greave'); mirror_to_r(o, 'shin.r|greave'); clear_work()

# ---------------- boot ----------------
if 'boot' in PARTS:
    drop(['foot.l|boot', 'foot.r|boot']); clear_work()
    X0 = J['ankleL'].x
    Z0, Z1 = -0.075, 0.215                             # heel to toe tip (the foot bone runs z 0 -> 0.156)

    def prof(u):
        """height (top above the floor) and half-width at u along the boot (0 heel, 1 toe)."""
        top = 0.215 - 0.155 * max(0.0, min(1.0, (u - 0.28) / 0.55)) ** 0.8
        w = 0.058 + 0.008 * g(u, 0.62, 0.2) - 0.030 * max(0.0, (u - 0.80) / 0.2)
        env = math.sin(math.pi * min(1.0, max(0.0, u))) ** 0.35
        return top, w * env + 0.004, env

    def P(u, v):
        top, w, env = prof(u); a = 2 * math.pi * v
        yc = 0.5 * top; ry = 0.5 * top * env + 0.004
        x = X0 + w * math.sin(a); y = max(0.004, yc + ry * math.cos(a)); z = Z0 + (Z1 - Z0) * u
        return bv(x, y, z)

    def N(u, v):
        top, w, env = prof(u); c = bv(X0, 0.5 * top, Z0 + (Z1 - Z0) * u); return (P(u, v) - c).normalized()
    surface_solid('foot', P, N, 48, 48, 0.020, closed_v=True)
    # the shaft: the top of the boot climbing the shin, inside the greave's lower edge
    ring('cuff', bv(X0, 0.205, -0.004), bv(0, 1, 0), 0.060, 0.010)
    # instep chevrons
    for k in range(4):
        u0 = 0.40 + 0.11 * k; top, w, env = prof(u0)
        pts = []
        for i in range(17):
            a = -R(80) + R(160) * i / 16
            top2, w2, _ = prof(u0 - 0.05 * abs(a) / R(80))
            pts.append(bv(X0 + (w2 + 0.003) * math.sin(a), 0.5 * top2 + (0.5 * top2 + 0.003) * math.cos(a), Z0 + (Z1 - Z0) * (u0 - 0.05 * abs(a) / R(80))))
        tube(f'chev{k}', pts, [0.0035 + 0.003 * sn(i / 16) for i in range(17)], segs=8)
    # toe talons curling down, and a heel spur raking back
    for k, dx in enumerate((-0.026, 0.0, 0.026)):
        base = bv(X0 + dx, 0.030, Z1 - 0.018 - 0.008 * abs(dx) / 0.026)
        horn(f'talon{k}', base, bv(dx * 4, 0.15, 1.0), bv(1, 0, 0) * -1, 0.050, 0.013, curl=1.1)
    horn('spur', bv(X0, 0.050, Z0 + 0.010), bv(0, 0.3, -1.0), bv(1, 0, 0), 0.055, 0.016, curl=-0.6)
    o = fuse('boot', voxel=0.0022)
    for v in o.data.vertices:                          # a flat sole on the floor
        if v.co.z < 0.0: v.co.z = 0.0
    o.data.update()
    decimate(o, 7000); bake_ao(o); install(o, 'foot.l|boot'); mirror_to_r(o, 'foot.r|boot'); clear_work()
