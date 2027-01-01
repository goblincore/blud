# The CLAWED HAND both imps wear (owner, 2027-01-01, of the burning sockets and their cables: "needs a rethink like just
# give them proper clawed hands (mesh?)"). One sculpt, sized per character: a bony palm with a heel, four knuckled fingers
# and a thumb, half open as if something round were lying in it (the fireball builds there, ember-ball.ts), each ending in
# a long hooked claw. exec()d by imp-kit/make_hands.py and kiln-kit/make_hands.py after imp_common.py.
#   hand.l|hand   the flesh: material `clawskin`, redrawn in game with the character's own flesh shading (kit-flesh.ts);
#                 its vertex colours are a TINT on that flesh (baked AO, darkening toward the fingertips)
#   hand.l|claws  keratin (horn)
#
# THE FRAME, from the wrist (the hand bone's head): u along the bone, p out of the palm, t toward the thumb. The palm faces
# BACK and a little inward in the rest pose. So with the hand brought forward and laid on the floor it faces down, and with
# the arm swung up behind the head it faces forward: the two things these hands do.
import bpy, math
from mathutils import Vector, Matrix


def hand_frame(palm_in=0.55):
    h, tl = BONE['hand.l']
    u = (tl - h).normalized()
    p = Vector((-palm_in, 1.0, 0.0))            # blender: +y is back, -x is inward on the left
    p = (p - u * p.dot(u)).normalized()
    return h, u, p, p.cross(u).normalized()


# Digit: name, root (u, t, p), splay toward the thumb (deg), phalanx lengths, flexion at each joint (deg), radius.
DIGITS = (
    ('index', (0.094, 0.0300, -0.002), 13, (0.050, 0.034, 0.024), (10, 34, 26), 0.0128),
    ('middle', (0.100, 0.0098, -0.005), 3, (0.055, 0.038, 0.026), (14, 36, 28), 0.0134),
    ('ring', (0.096, -0.0108, -0.004), -7, (0.050, 0.035, 0.024), (18, 38, 30), 0.0124),
    ('little', (0.085, -0.0295, 0.000), -19, (0.040, 0.027, 0.020), (22, 40, 30), 0.0108),
)
# The thumb leaves the heel, out and across the palm, facing the fingers.
THUMB = ('thumb', (0.030, 0.0300, 0.006), (0.050, 0.036), 0.0150)


def clawed_hand(K=1.0, girth=1.0, wrist=0.030, claw=0.078, skin_tint=(1, 1, 1), tip_tint=(0.30, 0.24, 0.22), palm_in=0.55,
                tris=4200, claw_tris=1600, horn_tint=((0.035, 0.030, 0.027), (0.34, 0.28, 0.21))):
    """K scales every length, girth the thickness; `wrist` is the radius (m, unscaled) where it meets the SDF forearm."""
    O, U, P, T = hand_frame(palm_in)
    at = lambda u, t, p: O + (U * u + T * t + P * p) * K
    g = K * girth
    claws, tips = [], []
    drop(['hand.l|', 'hand.r|']); clear_work()

    # Palm: metacarpals fanned from the carpus, a slab of meat between them, thumb and little-finger heels.
    tube('wrist', [O - U * 0.030, O - U * 0.008, at(0.012, 0, 0), at(0.032, 0, 0.001)],
         [wrist * 0.90, wrist * 0.96, 0.0250 * g, 0.0230 * g], segs=20)
    for k, (n, (ru, rt, rp), *_r) in enumerate(DIGITS):
        r = _r[-1]
        pts = [at(0.012, rt * 0.45, rp), at(0.045, rt * 0.75, rp - 0.003), at(ru, rt, rp)]
        tube(f'meta{k}', pts, [0.0150 * g, 0.0135 * g, r * 1.02 * g], segs=14)
        # The tendon standing off the back of the hand, and the knuckle it runs over.
        tube(f'tend{k}', [at(0.004, rt * 0.35, -0.017 * girth), at(0.045, rt * 0.75, -0.0155 * girth), at(ru, rt, rp - r * 1.02 * girth)],
             [0.0026 * g, 0.0036 * g, 0.0042 * g], segs=8)
        ball(f'kn{k}', at(ru - 0.002, rt, rp - r * 0.42 * girth), r * 1.02 * g)
    ball('meat', at(0.055, 0.002, 0.004), 1.0, 0.030 * g, 0.030 * g, 0.030 * g)
    ball('thenar', at(0.040, 0.021, 0.012), 0.0195 * g)
    ball('hypo', at(0.044, -0.020, 0.010), 0.0170 * g)
    # Webs: the skin between the finger roots.
    for a, b in zip(DIGITS, DIGITS[1:]):
        m = [(x + y) / 2 for x, y in zip(a[1], b[1])]
        ball('web' + a[0], at(m[0] + 0.004, m[1], m[2] + 0.002), 0.0092 * g)

    def digit(n, root, d, flex, lens, angles, r):
        """Walk the phalanges: d the first direction, flex the axis that turns it toward the palm."""
        q = root.copy(); dirs = []
        for j, L in enumerate(lens):
            d = (Matrix.Rotation(D(angles[j]), 3, flex) @ d).normalized(); dirs.append(d)
            e = q + d * (L * K)
            back = -d.cross(flex).normalized()
            if back.dot(-P) < 0: back = -back
            r0, r1 = r * (1 - 0.13 * j), r * (1 - 0.13 * (j + 1))
            # Waisted between the joints: bone ends under skin, not sausages.
            tube(f'{n}{j}', [q, q.lerp(e, 0.28), q.lerp(e, 0.62), e], [r0 * 0.98 * g, r0 * 0.86 * g, r1 * 0.90 * g, r1 * 0.98 * g], segs=14)
            ball(f'{n}pad{j}', q.lerp(e, 0.52) - back * (r0 * 0.34 * g), r0 * 0.74 * g)
            if j:
                ball(f'{n}kn{j}', q + back * (r0 * 0.30 * g), r0 * 0.90 * g)
            q = e
        ball(f'{n}tip', q, r1 * 0.94 * g)
        # The cuticle: a fold of skin the claw grows out of.
        ring(f'{n}cut', q + d * (r1 * 0.55 * g), d, r1 * 0.66 * g, r1 * 0.30 * g, segs=20)
        tips.append((q, d))
        claws.append((n, q - d * 0.004 * K, d, flex, r1))

    for n, (ru, rt, rp), splay, lens, angles, r in DIGITS:
        d = (Matrix.Rotation(D(splay), 3, P) @ U).normalized()
        if d.dot(T) * splay < 0: d = (Matrix.Rotation(D(-splay), 3, P) @ U).normalized()
        flex = d.cross(P).normalized()          # right-hand turn about d x P carries d toward P
        digit(n, at(ru, rt, rp), d, flex, lens, angles, r)
    n, (ru, rt, rp), lens, r = THUMB
    d = (T * 0.86 + U * 0.55 + P * 0.30).normalized()
    inward = (U * 0.72 + P * 0.62 - T * 0.55).normalized()     # where it bends: over the palm, toward the fingers
    flex = d.cross(inward).normalized()
    tube('thumbroot', [at(0.018, 0.012, 0.004), at(ru, rt, rp)], [0.017 * g, r * 1.08 * g], segs=14)
    digit(n, at(ru, rt, rp), d, flex, lens, (6, 30), r)

    o = fuse('hand', voxel=0.0015, smooth=(0.55, 5), noise=0.0016, noise_scale=0.018)
    decimate(o, tris)
    bake_ao(o, 'clawskin', gain=1.08, gamma=1.25, tint=(1, 1, 1), ao_dist=0.03)
    roots = [at(*x[1]) for x in DIGITS] + [at(*THUMB[1])]
    def tint(co):
        near = min((co - q).length for q, _ in tips) / (0.095 * K)
        w = min(1.0, max(0.0, near)) ** 0.8
        return tuple(a * (b + (1 - b) * w) for a, b in zip(skin_tint, tip_tint))
    tint_ao(o, tint)
    install(o, 'hand.l|hand'); mirror_to_r(o, 'hand.r|hand'); clear_work()

    croots = []
    for n, q, d, flex, r in claws:
        L = claw * K * (0.80 if n in ('little', 'thumb') else 1.0)
        horn(f'cl{n}', q, d, flex, L + 0.004 * K, r * 0.80 * g, curl=1.05)
        croots.append(q)
    o = fuse('claws', voxel=0.0011, smooth=(0.5, 2), noise=0.0005, noise_scale=0.012)
    decimate(o, claw_tris)
    bake_ao(o, 'horn', gain=1.0, gamma=1.1, tint=(1, 1, 1), ao_dist=0.03)
    a, b = horn_tint
    tint_ao(o, lambda co: (lambda u: tuple(x + (y - x) * u for x, y in zip(a, b)))(
        min(1.0, min((co - r).length for r in croots) / (claw * K)) ** 1.3))
    install(o, 'hand.l|claws'); mirror_to_r(o, 'hand.r|claws'); clear_work()
    c = at(0.085, 0.004, 0.050)
    print('PALM CENTRE blob', [round(v, 4) for v in (c.x, c.z, -c.y)], 'from wrist', [round(v, 4) for v in (c - O)])
