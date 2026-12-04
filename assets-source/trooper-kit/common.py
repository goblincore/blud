# Trooper kit: joints and skin lookups, exec'd by ../butcher-kit/build.py after kit_sculpt.py + butcher_common.py.
# Everything is FITTED to trooper.blob's marched skin: skin.json holds the torso's radius from its axis at each
# height and angle, and the head's radius from its centre at each (theta, phi), written by
#   npx tsx docs/dev-notes/2026-12-03-trooper/probe.ts trooper --json
# Re-run that whenever trooper.blob's flesh moves, then rebuild every part.
import json, math, os
from mathutils import Vector

SKIN = json.load(open(os.path.join(KIT_DIR, 'skin.json')))
B = {k: (Vector(v['head']), Vector(v['tail'])) for k, v in SKIN['bones'].items()}   # blob coords
J = {
    'pelvis': B['pelvis'][0], 'chestH': B['chest'][0], 'chestT': B['chest'][1], 'neckH': B['neck'][0],
    'skullH': B['skull'][0], 'skullT': B['skull'][1], 'head': Vector(SKIN['headCentre']),
    'shoulderL': B['upperarm.l'][0], 'elbowL': B['upperarm.l'][1], 'wristL': B['forearm.l'][1],
    'hipL': B['thigh.l'][0], 'kneeL': B['shin.l'][0], 'ankleL': B['shin.l'][1], 'toeL': B['foot.l'][1],
}
JV = {k: bv(*v) for k, v in J.items()}


def _lerp_table(xs, x):
    x = max(xs[0], min(xs[-1], x))
    for i in range(len(xs) - 1):
        if x <= xs[i + 1]:
            return i, (x - xs[i]) / (xs[i + 1] - xs[i])
    return len(xs) - 2, 1.0


def zc(y):
    z = SKIN['zc']; return z['base'] + max(0.0, y - z['from']) * z['k']


def torso_r(y, a_deg):
    """The torso skin's radius from (0, y, zc(y)) at angle a (deg; 0 front, +90 the body's left), mirrored."""
    a = abs(((a_deg + 180) % 360) - 180)
    i, fy = _lerp_table(SKIN['ys'], y); j, fa = _lerp_table(SKIN['as'], a)
    T = SKIN['torso']
    r0 = T[i][j] * (1 - fa) + T[i][j + 1] * fa; r1 = T[i + 1][j] * (1 - fa) + T[i + 1][j + 1] * fa
    return r0 * (1 - fy) + r1 * fy


def torso_pt(y, a_deg, grow=0.0):
    """Blob-coord point on the torso skin, `grow` m proud of it (radially)."""
    r = torso_r(y, a_deg) + grow; a = math.radians(a_deg)
    return Vector((r * math.sin(a), y, zc(y) + r * math.cos(a)))


def head_r(th_deg, ph_deg):
    i, ft = _lerp_table(SKIN['ths'], th_deg); j, fp = _lerp_table(SKIN['phs'], ph_deg % 360)
    H = SKIN['head']
    r0 = H[i][j] * (1 - fp) + H[i][j + 1] * fp; r1 = H[i + 1][j] * (1 - fp) + H[i + 1][j + 1] * fp
    return r0 * (1 - ft) + r1 * ft


def head_pt(th_deg, ph_deg, grow=0.0):
    """Blob-coord point on the head skin (th from +y, ph from the front toward +x), `grow` m proud."""
    r = head_r(th_deg, ph_deg) + grow; t = math.radians(th_deg); p = math.radians(ph_deg)
    return J['head'] + Vector((r * math.sin(t) * math.sin(p), r * math.cos(t), r * math.sin(t) * math.cos(p)))


g = lambda x, c, w: math.exp(-((x - c) / w) ** 2)
