# Grotesque kit: bones and shoulder-skin lookups, exec'd by ../butcher-kit/build.py after kit_sculpt.py +
# butcher_common.py. skin.json (probe.ts beside this) holds the skin's radius round two centres, the withered LEFT
# shoulder and the HUMP over the club shoulder, at each (th, ph): th from +y, ph from the front toward the body's
# left. Re-run the probe whenever grotesque.blob's shoulders move, then rebuild the growths.
import json, math, os
from mathutils import Vector

SKIN = json.load(open(os.path.join(KIT_DIR, 'skin.json')))
B = {k: (Vector(v['head']), Vector(v['tail'])) for k, v in SKIN['bones'].items()}   # blob coords


def _lerp_table(xs, x):
    x = max(xs[0], min(xs[-1], x))
    for i in range(len(xs) - 1):
        if x <= xs[i + 1]:
            return i, (x - xs[i]) / (xs[i + 1] - xs[i])
    return len(xs) - 2, 1.0


def skin_r(region, th, ph):
    R = SKIN['regions'][region]['r']
    i, ft = _lerp_table(SKIN['ths'], th); j, fp = _lerp_table(SKIN['phs'], ph % 360)
    r0 = R[i][j] * (1 - fp) + R[i][j + 1] * fp; r1 = R[i + 1][j] * (1 - fp) + R[i + 1][j + 1] * fp
    return r0 * (1 - ft) + r1 * ft


def _dir(th, ph):
    t = math.radians(th); p = math.radians(ph)
    return Vector((math.sin(t) * math.sin(p), math.cos(t), math.sin(t) * math.cos(p)))


def skin_pt(region, th, ph, grow=0.0):
    """BLENDER-coord point on the skin of `region`, `grow` m proud of it along the ray."""
    c = Vector(SKIN['regions'][region]['centre'])
    return bv(*(c + _dir(th, ph) * (skin_r(region, th, ph) + grow)))


def skin_n(region, th, ph):
    """BLENDER-coord outward skin normal there (numeric, from the table)."""
    e = 1.5
    p = skin_pt(region, th, ph)
    du = skin_pt(region, th + e, ph) - skin_pt(region, th - e, ph)
    dv = skin_pt(region, th, ph + e) - skin_pt(region, th, ph - e)
    n = du.cross(dv).normalized()
    c = bv(*SKIN['regions'][region]['centre'])
    return n if n.dot(p - c) > 0 else -n
