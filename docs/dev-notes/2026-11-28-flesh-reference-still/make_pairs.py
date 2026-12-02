# docs/dev-notes/2026-11-28-flesh-reference-still/make_pairs.py
#
# FROM A CAPTURED FRAME TO (a) WHAT THE NETWORK IS GIVEN AND (b) WHAT THE OFFLINE RENDER IS GIVEN. Plain numpy.
#
# For every frame capture-set.mjs wrote (<set>/w*/c*/), this works out, a texel:
#
#   the network's inputs (ch.npz `x`, names in `names`): things a game could have at the hit. The shading normal and
#   the position in view space, the wound mask and two blurs of it, the depth under the skin, three noises read at
#   the body's own position, and a BLOOD LAYER (thickness and stain).
#   the material the path tracer shades (albedo, roughness, coat, scattering, two bumped normals): a hand-written
#   function of those inputs. render_teacher.py renders it; the network never sees it, only the rendered picture.
#
# THE BLOOD LAYER IS STUCK TO THE BODY. A network that sees one texel cannot decide where a run of blood goes, so the
# runs are laid out once a wound set, in the eye the shots were fired from (camera 0), lifted onto the surface as
# small discs in world space, and drawn into every other camera from there. In a game this would be a list a body
# carries, like its wounds.
#
#   python3 docs/dev-notes/2026-11-28-flesh-reference-still/make_pairs.py .lab-tmp/neural/set [set number]
import glob
import json
import math
import os
import sys

import numpy as np

NAMES = ['nx', 'ny', 'nz', 'cnx', 'cny', 'cnz', 'vx', 'vy', 'vz', 'wm', 'deep', 'halo', 'halo_wide', 'thick', 'stain',
         'grain', 'lob', 'mottle', 'fine', 'jitter']
MAX_DIST = 2.2


def blur(a, sigma):
    r = max(1, int(sigma * 3))
    k = np.exp(-0.5 * (np.arange(-r, r + 1) / sigma) ** 2)
    k /= k.sum()
    out = np.zeros_like(a)
    pad = np.pad(a, ((r, r), (0, 0)), mode='edge')
    for i, w in enumerate(k):
        out += w * pad[i:i + a.shape[0]]
    pad = np.pad(out, ((0, 0), (r, r)), mode='edge')
    out = np.zeros_like(a)
    for i, w in enumerate(k):
        out += w * pad[:, i:i + a.shape[1]]
    return out


def ss(x, lo, hi):
    t = np.clip((x - lo) / (hi - lo), 0, 1)
    return t * t * (3 - 2 * t)


def mix(a, b, f):
    """Colours (a 3-vector or an image of them) mixed by an image of factors."""
    f = np.asarray(f)[..., None]
    return np.asarray(a) * (1 - f) + np.asarray(b) * f


def mixs(a, b, f):
    return a * (1 - f) + b * f


def _hash(ix, iy, iz, seed):
    h = (ix.astype(np.uint64) * np.uint64(73856093)) ^ (iy.astype(np.uint64) * np.uint64(19349663)) ^ (iz.astype(np.uint64) * np.uint64(83492791)) ^ np.uint64(seed * 2654435761 % (1 << 32))
    h = (h ^ (h >> np.uint64(13))) * np.uint64(1274126177) & np.uint64(0xffffffff)
    h = h ^ (h >> np.uint64(16))
    return (h & np.uint64(0xffffff)).astype(np.float64) / float(0xffffff)


def noise3(p, scale, seed=0):
    """Value noise at world positions p (..., 3), 0..1. The same point gives the same value from every camera."""
    q = p * np.asarray(scale) + 1000.0
    i = np.floor(q).astype(np.int64)
    f = q - i
    f = f * f * (3 - 2 * f)
    out = 0.0
    for dx in (0, 1):
        for dy in (0, 1):
            for dz in (0, 1):
                w = (f[..., 0] if dx else 1 - f[..., 0]) * (f[..., 1] if dy else 1 - f[..., 1]) * (f[..., 2] if dz else 1 - f[..., 2])
                out = out + w * _hash(i[..., 0] + dx, i[..., 1] + dy, i[..., 2] + dz, seed)
    return out


def load_frame(d):
    meta = json.load(open(f'{d}/meta.json'))
    W, H = meta['sizes']['base']['w'], meta['sizes']['base']['h']
    P = np.array(meta['projection'], dtype=np.float64).reshape(4, 4).T
    C = np.array(meta['camera'], dtype=np.float64).reshape(4, 4).T
    rd = lambda n: np.fromfile(f'{d}/{n}.f32', dtype=np.float32).reshape(H, W, 4).astype(np.float64)
    base, nrm = rd('base'), rd('normal')[..., :3]
    masks = rd('masks')[..., :3] - nrm
    depth = base[..., 3]
    viewz = -P[2, 3] / (depth + P[2, 2])
    hit = (depth < 1.0) & (-viewz < MAX_DIST)
    xs = ((np.arange(W) + 0.5) / W * 2 - 1)[None, :]
    ys = (1 - (np.arange(H) + 0.5) / H * 2)[:, None]
    pv = np.stack([np.broadcast_to(xs, (H, W)) / P[0, 0] * -viewz, np.broadcast_to(ys, (H, W)) / P[1, 1] * -viewz, viewz], -1)
    pw = pv @ C[:3, :3].T + C[:3, 3]
    nlen = np.linalg.norm(nrm, axis=-1, keepdims=True)
    f = dict(d=d, meta=meta, W=W, H=H, P=P, C=C, hit=hit, pv=pv, pw=pw, dist=-viewz, base=base[..., :3],
             n=nrm / np.maximum(nlen, 1e-9), wm=np.clip(masks[..., 0], 0, 1) * hit)
    # How deep under the skin: a smooth surface through the eye distance that ignores what lies behind it, and the
    # distance past it (the march's own depth under the skin is handed out at no stop).
    wgt = hit.astype(np.float64)
    ref = f['dist'].copy()
    sig = 20.0 / max(0.5, float(np.median(f['dist'][hit])) if hit.any() else 1.0)     # about the same width on the body at any range
    for _ in range(6):
        den = blur(wgt, sig)
        ref = np.where(den > 1e-4, blur(f['dist'] * wgt, sig) / np.maximum(den, 1e-4), f['dist'])
        wgt = hit * np.exp(-np.clip(f['dist'] - ref, 0, None) / 0.004)
    f['deep'] = np.clip((f['dist'] - ref) / 0.03, 0, 1) * hit * ss(f['wm'], 0.04, 0.15)
    f['px'] = 2 * f['dist'] / (P[0, 0] * W)                                           # metres a texel, at each texel
    return f


def flow_field(f):
    """Which way blood runs on the screen: gravity along the surface."""
    g = np.array([0.0, -1.0, 0.0])
    flow = g[None, None, :] - (f['n'] @ g)[..., None] * f['n']
    fv = flow @ f['C'][:3, :3]
    fx, fy = fv[..., 0] * f['P'][0, 0], -fv[..., 1] * f['P'][1, 1]
    fl = np.hypot(fx, fy) + 1e-9
    return fx / fl, fy / fl


def blood_stamps(f, rng):
    """Runs and spatter laid out in this frame's screen, returned as discs on the surface: (x, y, z, radius m, thickness)."""
    H, W, hit, wm, deep = f['H'], f['W'], f['hit'], f['wm'], f['deep']
    fx, fy = flow_field(f)
    out = []

    def put(x, y, r, t):
        xi, yi = int(round(x)), int(round(y))
        if 0 <= xi < W and 0 <= yi < H and hit[yi, xi]:
            out.append((*f['pw'][yi, xi], r * f['px'][yi, xi], t))

    lip = (wm > 0.3) & (np.roll(wm, -5, 0) < 0.18) & np.roll(hit, -5, 0)
    cand = np.argwhere(lip)
    taken = []
    if len(cand):
        for (sy, sx) in cand[rng.choice(len(cand), size=min(len(cand), 400), replace=False)]:
            if any(abs(sx - tx) < 7 and abs(sy - ty) < 30 for tx, ty in taken):
                continue
            if len(taken) >= 46:
                break
            taken.append((sx, sy))
            length = int(np.clip(rng.lognormal(math.log(55), 0.7), 14, 230))
            w0 = rng.uniform(1.5, 3.2)
            x, y, left = float(sx), float(sy), False
            for i in range(length):
                xi, yi = int(round(x)), int(round(y))
                if not (0 <= xi < W and 0 <= yi < H) or not hit[yi, xi]:
                    break
                if wm[yi, xi] < 0.15:
                    left = True
                elif left and deep[yi, xi] > 0.3:
                    break
                u = i / max(1, length - 1)
                width, t = w0 * (0.55 + 0.45 * (1 - u) ** 2), 0.75 - 0.25 * u
                if u > 0.86:
                    b = math.sin((u - 0.86) / 0.14 * math.pi)
                    width, t = w0 * (0.55 + 0.85 * b), 0.8 + 0.2 * b
                put(x, y, width, t)
                x += fx[yi, xi] + rng.normal(0, 0.06)
                y += max(0.35, fy[yi, xi])
    halo_wide = np.clip(blur(wm, 22.0) * 2.2, 0, 1) * hit
    cand = np.argwhere((halo_wide > 0.08) & hit & (wm < 0.25))
    if len(cand):
        for (sy, sx) in cand[rng.choice(len(cand), size=min(len(cand), 330), replace=False)]:
            put(sx, sy, rng.uniform(0.6, 2.4) * (1.6 if rng.random() < 0.08 else 1.0), rng.uniform(0.45, 0.9))
    return np.array(out, dtype=np.float64).reshape(-1, 5), len(taken)


def splat(f, stamps):
    """The discs drawn into this frame's screen: thickness, 0..1."""
    H, W, P, C = f['H'], f['W'], f['P'], f['C']
    thick = np.zeros((H, W))
    if not len(stamps):
        return thick
    pv = (stamps[:, :3] - C[:3, 3]) @ C[:3, :3]
    z = -pv[:, 2]
    sx = (pv[:, 0] * P[0, 0] / z * 0.5 + 0.5) * W - 0.5
    sy = (0.5 - pv[:, 1] * P[1, 1] / z * 0.5) * H - 0.5
    rp = stamps[:, 3] * P[0, 0] * W / (2 * z)
    for cx, cy, r, t, zz in zip(sx, sy, rp, stamps[:, 4], z):
        xi, yi = int(round(cx)), int(round(cy))
        if zz <= 0 or not (0 <= xi < W and 0 <= yi < H) or not f['hit'][yi, xi] or abs(f['dist'][yi, xi] - zz) > 0.02:
            continue                                  # off the screen, or round the back of the body from here
        r = max(r, 0.6)
        x0, x1 = int(max(0, cx - 2 * r)), int(min(W, cx + 2 * r + 2))
        y0, y1 = int(max(0, cy - 2 * r)), int(min(H, cy + 2 * r + 2))
        yy, xx = np.mgrid[y0:y1, x0:x1]
        d2 = ((xx - cx) ** 2 + (yy - cy) ** 2) / (r * r)
        np.maximum(thick[y0:y1, x0:x1], t * np.clip(1.25 - d2, 0, 1) ** 0.6, out=thick[y0:y1, x0:x1])
    return thick


def bumped(f, h):
    """The shading normal with a height field (metres) pressed into it: a bump map, worked out on the screen."""
    pw, n, hit = f['pw'], f['n'], f['hit']
    dpx = np.zeros_like(pw); dpy = np.zeros_like(pw); dhx = np.zeros_like(h); dhy = np.zeros_like(h)
    dpx[:, 1:-1] = (pw[:, 2:] - pw[:, :-2]) * 0.5; dpy[1:-1] = (pw[2:] - pw[:-2]) * 0.5
    dhx[:, 1:-1] = (h[:, 2:] - h[:, :-2]) * 0.5; dhy[1:-1] = (h[2:] - h[:-2]) * 0.5
    ok = hit.copy()
    ok[:, 1:-1] &= hit[:, 2:] & hit[:, :-2]; ok[1:-1] &= hit[2:] & hit[:-2]
    ok &= (np.linalg.norm(dpx, axis=-1) < 4 * f['px']) & (np.linalg.norm(dpy, axis=-1) < 4 * f['px'])   # not across a silhouette
    rx, ry = np.cross(dpy, n), np.cross(n, dpx)
    det = (dpx * rx).sum(-1)
    grad = dhx[..., None] * rx + dhy[..., None] * ry
    nb = np.abs(det)[..., None] * n - np.sign(det)[..., None] * grad
    nb /= np.maximum(np.linalg.norm(nb, axis=-1, keepdims=True), 1e-12)
    return np.where(ok[..., None], nb, n)


def channels(f, stamps):
    hit, wm, deep, pw = f['hit'], f['wm'], f['deep'], f['pw']
    scale = 1.0 / np.maximum(f['px'], 1e-6) * 0.00185        # blur widths in texels that cover the same skin at any range
    s = float(np.median(scale[hit])) if hit.any() else 1.0
    halo = np.clip(blur(wm, 9.0 * s) * 1.6 - wm * 0.2, 0, 1) * hit
    halo_wide = np.clip(blur(wm, 22.0 * s) * 2.2, 0, 1) * hit
    grain = noise3(pw + (noise3(pw, 28.0, 5) - 0.5)[..., None] * np.array([0.02, 0.0, 0.02]), (300.0, 12.0, 300.0), 1)
    lob = ss(np.abs(noise3(pw, 130.0, 2) - 0.5) * 2, 0.0, 0.3)
    mottle = 0.65 * noise3(pw, 9.0, 3) + 0.35 * noise3(pw, 21.0, 4)
    fine = noise3(pw, 260.0, 6)
    jitter = noise3(pw, 120.0, 7)
    pool = ss(deep, 0.3, 0.7) * ss(f['n'][..., 1], 0.0, 0.45) * (0.55 + 0.45 * noise3(pw, 60.0, 8))
    thick = blur(np.maximum(splat(f, stamps), pool * 0.9) * hit, 0.7)
    stain = np.clip(blur(thick, 5.0 * s) * 1.7 + halo * 0.55 * noise3(pw, 40.0, 9), 0, 1) * hit

    # ---- the material: a hand-written function of the above
    wmn = wm + (jitter - 0.5) * 0.16
    drn = deep + (fine - 0.5) * 0.14
    muscle_m, fat_m, raw_m, blood_m = ss(drn, 0.16, 0.32), ss(drn, 0.03, 0.1), ss(wmn, 0.14, 0.32), ss(thick, 0.12, 0.3)
    c = lambda *v: np.array(v)
    skin = mix(f['base'], c(0.60, 0.50, 0.42), np.full_like(wm, 0.55))
    skin = mix(skin, c(0.42, 0.30, 0.36), ss(mottle, 0.45, 0.8) * 0.45)
    skin = mix(skin, c(0.50, 0.16, 0.20), halo_wide * 0.35)
    skin = mix(skin, c(0.16, 0.04, 0.09), ss(halo, 0.25, 0.95) * 0.8)
    raw = mix(c(0.50, 0.10, 0.10), c(0.30, 0.03, 0.04), ss(jitter, 0.35, 0.75))
    fat = mix(c(0.66, 0.30, 0.12), mix(c(0.80, 0.52, 0.18), c(0.88, 0.70, 0.38), mottle), lob)
    muscle = mix(c(0.20, 0.008, 0.012), c(0.52, 0.045, 0.04), ss(grain, 0.3, 0.75))
    muscle = mix(muscle, c(0.06, 0.0, 0.004), ss(deep, 0.55, 1.0) * 0.75)
    blood = mix(c(0.17, 0.003, 0.003), c(0.018, 0.0, 0.0), ss(thick, 0.25, 0.8))
    col = mix(mix(mix(skin, raw, raw_m), fat, fat_m), muscle, muscle_m)
    col = mix(mix(col, c(0.15, 0.006, 0.008), stain * 0.8), blood, blood_m)
    rough = mixs(mixs(mixs(mixs(0.46, 0.3, raw_m), 0.24, fat_m), 0.2, muscle_m), 0.035, blood_m)
    rough = mixs(rough, 0.2, stain * 0.5)
    coat = mixs(mixs(mixs(mixs(0.08, 0.5, raw_m), 0.6, fat_m), 0.9, muscle_m), 1.0, blood_m)
    sssw = mixs(mixs(1.0, 0.9, muscle_m), 0.1, blood_m)
    ssss = mixs(mixs(mixs(0.011, 0.014, fat_m), 0.005, muscle_m), 0.002, blood_m)
    h_coat = 0.0022 * thick
    h_base = h_coat + 0.00012 * fine * (1 - raw_m) + 0.0006 * lob * fat_m * (1 - muscle_m) + 0.0006 * grain * muscle_m
    nb, nc = bumped(f, h_base), bumped(f, h_coat)

    R = f['C'][:3, :3]
    x = np.concatenate([nb @ R, nc @ R, f['pv'], np.stack([wm, deep, halo, halo_wide, thick, stain, grain, lob, mottle, fine, jitter], -1)], -1)
    x = x * hit[..., None]
    return dict(x=x.astype(np.float32), names=np.array(NAMES), hit=hit, pw=pw.astype(np.float32), nb=nb.astype(np.float32),
                nc=nc.astype(np.float32), albedo=np.clip(col, 0, 1).astype(np.float32),
                params=np.stack([rough, coat, sssw, ssss], -1).astype(np.float32), C=f['C'], P=f['P'])


if __name__ == '__main__':
    root = sys.argv[1]
    only = sys.argv[2] if len(sys.argv) > 2 else '*'          # one wound set, by number
    for wset in sorted(glob.glob(f'{root}/w{only}/'), key=lambda p: int(os.path.basename(p.rstrip('/'))[1:])):
        rng = np.random.default_rng(1000 + int(os.path.basename(wset.rstrip('/'))[1:]))
        stamps, runs = blood_stamps(load_frame(f'{wset}c0'), rng)
        for d in sorted(glob.glob(f'{wset}c*'), key=lambda p: int(os.path.basename(p)[1:])):
            f = load_frame(d)
            np.savez_compressed(f'{d}/ch.npz', **channels(f, stamps))
        print(f'{wset}: {runs} runs, {len(stamps)} discs', flush=True)
