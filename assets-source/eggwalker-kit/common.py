# Egg walker kit: joints, the egg, materials. exec()'d by ../butcher-kit/build.py after butcher_common.py:
#   Blender -b assets-source/eggwalker-kit/eggwalker-kit.blend --python assets-source/butcher-kit/build.py -- \
#       make_legs.py make_frame.py make_weapons.py --export --preview .lab-tmp/eggwalker/kit-preview
# then: npx tsx scripts/blender-kit.ts eggwalker assets-source/eggwalker-kit/eggwalker-parts.glb
#
# THE LOOK (characters/eggwalker.blob's header; the owner's concept milky55-s7, docs/dev-notes/2026-12-04-flesh-mech/):
# the machine is BLACKENED SCRAP gripped and overgrown by ROOTS and sinew, the late-80s cyberpunk body horror the
# owner named (scrap metal invading flesh, cables bursting through), not the demon skull's clean bone-metal. So:
#   iron  blackened scrap: the leg struts, gear-toothed hubs, plates, the claw frame, the cannon and its mounts
#   hose  dark wet sinew/root: the roots wound round the legs and crawling over the egg (kit-overlay LOOK `hose`)
#   gore  wet red flesh: the launcher pod (LOOK `gore`)
#   chrome  piston rods
# Joints are eggwalker.blob's rest skeleton (blob coords; re-read with a buildBody dump if the skeleton moves). The egg
# is egg-shell-look.ts EGGWALKER_SHELL in world terms: centre = pelvis head (0, 1.39, 0) + (0, 0.51, 0.01).
import bpy, math
from mathutils import Vector

J = {
    'hip': (0.240, 1.430, 0.000), 'knee': (0.240, 1.016, 0.290), 'hock': (0.240, 0.517, -0.099), 'toe': (0.240, 0.028, 0.031),
    'pelvis': (0.0, 1.390, 0.0), 'hips': (0.0, 1.430, 0.0),
}
JV = {k: bv(*v) for k, v in J.items()}
EGG_C = (0.0, 1.90, 0.01)
EGG_R = (0.36, 0.35, 0.72)


# The egg's imperfect shape: egg-shell-look.ts EGGWALKER_SHELL.shape, and egg_at below is shellSurfacePoint's twin.
# Change both together, or the claws float off (or sink into) the shell.
EGG_SHAPE = dict(taper=0.04, sag=0.14, flatTop=0.0, droop=0.05, bend=0.07, lumps=0.035,
                 blunt=0.22, bluntRear=0.15, hump=0.32, humpAt=-0.12, humpWidth=0.5)


def egg_lumps(u):
    return 0.6 * math.sin(3.1 * u[0] + 2.6 * u[2] + 0.7) * math.sin(2.3 * u[1] + 2.7 * u[2] + 1.9) \
        + 0.4 * math.sin(5.3 * u[2] + 1.7 * u[0] + 2.2 * u[1] + 4.1)


def egg_at(zf, ang, s=1.0):
    """A point on the egg's surface (blender coords), scaled out from its centre by `s`: zf -1 (rear) .. 1 (nose) along
    the long axis, `ang` round it from the top (0) through the +x side (90 deg) to the bottom (180)."""
    k = math.sqrt(max(0.0, 1 - zf * zf))
    u = (k * math.sin(ang), k * math.cos(ang), zf)
    sh = EGG_SHAPE
    b = u
    bl = sh['blunt'] if u[2] > 0 else sh['bluntRear']
    if u[2] != 0 and bl > 0:                                      # bluntDirection: each end toward a superellipse
        e = 1 - bl; r = math.hypot(u[0], u[1])
        f = r ** e / r if r > 1e-9 else 0.0
        b = (u[0] * f, u[1] * f, math.copysign(abs(u[2]) ** e, u[2]))
    zn = b[2]
    x, y, z = b[0] * EGG_R[0], b[1] * EGG_R[1], zn * EGG_R[2]
    t = 1 - sh['taper'] * zn
    x *= t; y *= t
    y *= (1 - sh['sag']) if y < 0 else (1 - sh['flatTop'])
    y += sh['hump'] * EGG_R[1] * math.exp(-((zn - sh['humpAt']) / sh['humpWidth']) ** 2) * max(b[1], 0.0) ** 2
    y -= sh['droop'] * EGG_R[1] * max(zn, 0.0) ** 2
    x += sh['bend'] * EGG_R[0] * zn * zn
    g = 1 + sh['lumps'] * egg_lumps(u)
    return bv(EGG_C[0] + x * g * s, EGG_C[1] + y * g * s, EGG_C[2] + z * g * s)


MATS = {'iron': (0.050, 0.050, 0.056), 'hose': (0.085, 0.030, 0.028), 'gore': (0.42, 0.05, 0.05),
        'chrome': (0.55, 0.55, 0.58), 'void': (0.012, 0.010, 0.010)}
for name, c in MATS.items():
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    m.use_fake_user = True; m.diffuse_color = (*c, 1.0)
    m.use_nodes = True
    bsdf = m.node_tree.nodes.get('Principled BSDF')
    if bsdf: bsdf.inputs['Base Color'].default_value = (*c, 1.0)


def teeth_ring(name, c, axis, r, n, size):
    """Gear teeth round a hub: n knobs on a ring of radius r round `axis` through c (the r8 concept's gear-like knees)."""
    axis = axis.normalized()
    ref = Vector((0, 0, 1)) if abs(axis.z) < 0.9 else Vector((0, 1, 0))
    e1 = (ref - axis * ref.dot(axis)).normalized(); e2 = axis.cross(e1)
    for k in range(n):
        a = 2 * math.pi * k / n
        d = e1 * math.cos(a) + e2 * math.sin(a)
        ball(f'{name}{k}', c + d * r, 1.0, size, size, size)


def wobble_path(a, b, n, amp, seed, lift=None):
    """A root's path from a to b: a line with a slow random wobble, optionally lifted by lift(u) (a Vector)."""
    import random
    rnd = random.Random(seed)
    ph = [rnd.uniform(0, 6.28) for _ in range(4)]
    d = (b - a); side = d.cross(Vector((0, 0, 1)))
    if side.length < 1e-6: side = d.cross(Vector((1, 0, 0)))
    side.normalize(); up = side.cross(d).normalized()
    pts = []
    for i in range(n + 1):
        u = i / n
        w = math.sin(math.pi * u)
        p = a.lerp(b, u) + side * (amp * w * math.sin(5.1 * u + ph[0]) + 0.4 * amp * w * math.sin(11.3 * u + ph[1])) \
            + up * (amp * w * math.sin(4.3 * u + ph[2]))
        if lift: p = p + lift(u)
        pts.append(p)
    return pts
