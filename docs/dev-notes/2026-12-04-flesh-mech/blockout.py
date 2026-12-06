# docs/dev-notes/2026-12-04-flesh-mech/blockout.py
#
# A flat colour block-out of the flesh mech's LAYOUT for concepts.py --over to paint over (round 8). The owner's
# picture of what "flesh mech" means: the classic heavy walker, an elongated cockpit pod on two reverse-jointed
# (bird) legs, a box launcher on top and an arm cannon, but the POD a swollen fleshy egg, the LEGS mechanical and
# the WEAPONS biomechanical. Text alone cannot say WHERE each material goes (every text round melted flesh and metal
# into one creature), so this drawing puts flesh pink where the pod is and dark steel where the legs are, and SD
# paints the surfaces at part strength. Drawn from scratch here; no outside image is used.
#
#   <venv python> docs/dev-notes/2026-12-04-flesh-mech/blockout.py <out.png> [--tilt 8] [--seed 0]
import argparse
import math

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

W, H = 512, 640
BG = (138, 138, 140)
FLESH = np.array([176, 72, 70], np.float32)
STEEL, STEEL_FAR, JOINT = (72, 76, 82), (50, 53, 58), (38, 40, 44)
BONE, COLLAR, POD = (206, 188, 160), (150, 46, 50), (140, 62, 58)


def egg(img, cx, cy, a, b, tilt, rng, flesh=True):
    """An egg-shaped pod (fatter at the rear, nose to the left), shaded as a lit wet ellipsoid. With `flesh`, lumps,
    skin folds and veins over it: a SMOOTH pod painted over came back as glossy red painted metal (round 8's first
    pass), so the drawing itself has to read as meat."""
    px = np.asarray(img).astype(np.float32)
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    t = math.radians(tilt)
    dx, dy = xx - cx, yy - cy
    u = (dx * math.cos(t) + dy * math.sin(t)) / a
    bu = b * (1 + 0.22 * np.clip(u, -1, 1))                    # the rear (u > 0) is fatter
    v = (-dx * math.sin(t) + dy * math.cos(t)) / bu
    r2 = u * u + v * v
    m = r2 < 1
    z = np.sqrt(np.clip(1 - r2, 0, 1))
    n = np.stack([u, v, z], -1)
    n /= np.linalg.norm(n, axis=-1, keepdims=True)
    light = np.array([-0.45, -0.6, 0.66]); light /= np.linalg.norm(light)
    d = np.clip(n @ light, 0, 1)
    spec = np.clip(n @ (light + np.array([0, 0, 1])) / np.linalg.norm(light + np.array([0, 0, 1])), 0, 1) ** 30
    col = FLESH[None, None] * (0.3 + 0.8 * d[..., None]) + 255 * 0.55 * spec[..., None]
    if flesh:
        lumps = np.zeros_like(u)
        for _ in range(26):                                     # swollen lumps: lighter domes, dark rims
            bu_, bv_, s = rng.uniform(-0.9, 0.9), rng.uniform(-0.8, 0.8), rng.uniform(0.08, 0.22)
            g = np.exp(-((u - bu_) ** 2 + (v - bv_) ** 2) / (2 * s * s))
            lumps += g - 0.6 * np.exp(-((u - bu_) ** 2 + (v - bv_) ** 2) / (2 * (1.6 * s) ** 2))
        folds = np.sin(11 * u + 2.5 * np.sin(6 * v)) * np.sin(4 * v + 1.3 * np.sin(7 * u))
        shade = 0.85 + 0.35 * np.clip(lumps, -1, 1) - 0.22 * np.clip(folds, 0, 1) ** 3
        tint = np.stack([np.ones_like(u), 0.9 + 0.2 * lumps.clip(-1, 1), 0.95 + 0.15 * lumps.clip(-1, 1)], -1)
        col = col * shade[..., None] * tint
    px[m] = np.clip(col[m], 0, 255)
    out = Image.fromarray(px.astype(np.uint8))
    if flesh:                                                   # veins: dark purple random walks inside the pod
        dr = ImageDraw.Draw(out)
        ys, xs = np.nonzero(m)
        for _ in range(16):
            i = rng.integers(len(xs))
            p = [(float(xs[i]), float(ys[i]))]
            ang = rng.uniform(0, 2 * math.pi)
            for _ in range(rng.integers(6, 14)):
                ang += rng.normal(0, 0.5)
                q = (p[-1][0] + 12 * math.cos(ang), p[-1][1] + 12 * math.sin(ang))
                qi, qj = int(q[1]), int(q[0])
                if not (0 <= qi < H and 0 <= qj < W and m[qi, qj]):
                    break
                p.append(q)
            if len(p) > 2:
                dr.line(p, fill=(78, 22, 44), width=int(rng.integers(2, 5)), joint='curve')
    return out


def milky_egg(img, cx, cy, a, b, tilt, rng):
    """Round 10's pod: a translucent milky sac lit from within, with a dark blurry shape curled inside that cannot
    quite be made out, red veins over the membrane. Owner (2026-12-04): "the egg pod as kinda translucent, like you
    can kind of make out what's in it but not really ... a dark shadow thing inside the sac". KIN to the Night Train
    ending's egg (spec 2026-09-30-night-train-egg-ending-design.md: veined shell, milky inner, a soft dark figure),
    but "not the same egg per se, it might have to be tweaked": so no teal spots and no nested shells here."""
    px = np.asarray(img).astype(np.float32)
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    t = math.radians(tilt)
    dx, dy = xx - cx, yy - cy
    u = (dx * math.cos(t) + dy * math.sin(t)) / a
    bu = b * (1 + 0.22 * np.clip(u, -1, 1))
    v = (-dx * math.sin(t) + dy * math.cos(t)) / bu
    r2 = u * u + v * v
    m = r2 < 1
    z = np.sqrt(np.clip(1 - r2, 0, 1))
    rim = np.clip(1 - z, 0, 1) ** 2                             # the membrane thickens (darker, redder) at the rim
    glow = np.clip(z, 0, 1) ** 0.7                              # lit from within: brightest through the middle
    col = (np.array([228, 178, 160], np.float32) * (0.45 + 0.6 * glow[..., None])
           + np.array([255, 196, 140], np.float32) * 0.25 * glow[..., None] ** 3)
    col = col * (1 - 0.45 * rim[..., None]) + np.array([120, 30, 34], np.float32) * 0.45 * rim[..., None]
    dens = np.zeros_like(u)                                     # the shape inside: soft blobs, a curled body
    for bu_, bv_, s in ((0.05, 0.12, 0.30), (-0.32, -0.12, 0.16), (0.32, -0.18, 0.2), (-0.1, 0.4, 0.14),
                        (0.28, 0.36, 0.12)):
        dens += np.exp(-((u - bu_) ** 2 + (v - bv_) ** 2) / (2 * s * s))
    dens = np.clip(dens * (0.75 + 0.5 * rng.random(u.shape)), 0, 1)
    col = col * (1 - 0.62 * dens[..., None])
    px[m] = np.clip(col[m], 0, 255)
    out = Image.fromarray(px.astype(np.uint8))
    # blur only the pod's interior so the shape is a smudge, then draw veins crisp on the membrane
    soft = out.filter(ImageFilter.GaussianBlur(5))
    out.paste(soft, mask=Image.fromarray((m * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(2)))
    dr = ImageDraw.Draw(out)
    ys, xs = np.nonzero(m)
    for _ in range(14):
        i = rng.integers(len(xs))
        p = [(float(xs[i]), float(ys[i]))]
        ang = rng.uniform(0, 2 * math.pi)
        for _ in range(rng.integers(6, 14)):
            ang += rng.normal(0, 0.5)
            q = (p[-1][0] + 12 * math.cos(ang), p[-1][1] + 12 * math.sin(ang))
            qi, qj = int(q[1]), int(q[0])
            if not (0 <= qi < H and 0 <= qj < W and m[qi, qj]):
                break
            p.append(q)
        if len(p) > 2:
            dr.line(p, fill=(150, 34, 42), width=int(rng.integers(2, 4)), joint='curve')
    return out


def leg(dr, hip, knee, ankle, toe_x, colour, w=40):
    """A reverse-jointed mechanical leg: thigh down-forward to the knee, shin back down to the ankle, a flat foot."""
    dr.line([hip, knee], fill=colour, width=w)
    dr.line([knee, ankle], fill=colour, width=int(w * 0.8))
    fy = ankle[1] + 52
    dr.polygon([(ankle[0] - 30, ankle[1] + 8), (ankle[0] + 34, ankle[1] + 8), (toe_x[1], fy), (toe_x[0], fy)],
               fill=colour)
    for p, r in ((hip, 34), (knee, 30), (ankle, 24)):
        dr.ellipse([p[0] - r, p[1] - r, p[0] + r, p[1] + r], fill=JOINT)
    # a piston behind the shin
    dr.line([(knee[0] + 14, knee[1] + 12), (ankle[0] + 16, ankle[1] - 20)], fill=(110, 112, 116), width=12)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('out'); ap.add_argument('--tilt', type=float, default=8); ap.add_argument('--seed', type=int, default=0)
    ap.add_argument('--smooth', action='store_true', help='the plain shaded pod (round 8 first pass)')
    ap.add_argument('--milky', action='store_true', help='the translucent pod with a shape inside (round 10)')
    a = ap.parse_args()
    img = Image.new('RGB', (W, H), BG)
    dr = ImageDraw.Draw(img)
    # the far leg, darker, set back
    leg(dr, (305, 278), (258, 385), (330, 520), (270, 410), STEEL_FAR, 54)
    dr.rectangle([222, 262, 330, 300], fill=JOINT)              # the hip block under the pod
    rng = np.random.default_rng(a.seed)
    if a.milky:
        img = milky_egg(img, 245, 205, 178, 84, a.tilt, rng)
    else:
        img = egg(img, 245, 205, 178, 84, a.tilt, rng, not a.smooth)  # the flesh pod
    dr = ImageDraw.Draw(img)
    # the launcher on top: a fleshy seed pod with a grid of missile holes on its front face
    dr.rounded_rectangle([280, 92, 372, 158], 14, fill=POD)
    for i in range(3):
        for j in range(4):
            x, y = 292 + j * 20, 104 + i * 18
            dr.ellipse([x - 6, y - 6, x + 6, y + 6], fill=(40, 18, 18))
    # the arm cannon under the nose: a bone barrel in a flesh collar
    dr.line([(232, 268), (92, 284)], fill=BONE, width=30)
    dr.ellipse([84, 270, 104, 298], fill=(30, 26, 24))          # the muzzle
    dr.ellipse([200, 248, 252, 292], fill=COLLAR)
    # the near leg, over the pod's underside
    leg(dr, (252, 282), (190, 392), (262, 535), (186, 340), STEEL, 60)
    px = np.asarray(img.filter(ImageFilter.GaussianBlur(1.5))).astype(np.float32)
    px += rng.normal(0, 6, px.shape)
    Image.fromarray(np.clip(px, 0, 255).astype(np.uint8)).save(a.out)
    print(a.out)


if __name__ == '__main__':
    main()
