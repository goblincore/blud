# docs/dev-notes/2026-11-28-flesh-reference-still/make_net_pairs.py
#
# THE FLESH NET'S MATERIAL. Reads a frame capture-net.mjs wrote (the network's inputs as the game's shader works them
# out) and writes ch.npz beside it: those inputs, the surface, and the layered flesh-and-blood material the offline
# teacher (render_net_teacher.py) is rendered with. The material is a hand-written function of the inputs alone, so
# what the teacher shows can be told from what the network is given.
#
# A frame's raw buffers are 61 MB; --prune deletes them once ch.npz is written (it keeps the old shading inside).
#
#   python3 docs/dev-notes/2026-11-28-flesh-reference-still/make_net_pairs.py .lab-tmp/neural/netset [set number] [--prune]
import glob
import json
import os
import sys

import numpy as np

# The network's material inputs, in the shader's order (flesh-net.wgsl.ts FLESH_NET_INPUTS, the first eleven).
FEATURES = ['wm', 'wmRim', 'wmCav', 'cm', 'depth', 'thick', 'stain', 'grain', 'lob', 'mottle', 'fine']
MAX_DIST = 2.6
SKIN = (0.60, 0.42, 0.39)            # the zombie's base colour (0.82, 0.44, 0.46) pulled toward a paler skin


def ss(x, lo, hi):
    t = np.clip((x - lo) / (hi - lo), 0, 1)
    return t * t * (3 - 2 * t)


def mix(a, b, f):
    f = np.asarray(f)[..., None]
    return np.asarray(a) * (1 - f) + np.asarray(b) * f


def mixs(a, b, f):
    return a * (1 - f) + b * f


def load_frame(d):
    meta = json.load(open(f'{d}/meta.json'))
    W, H = meta['sizes']['f0']['w'], meta['sizes']['f0']['h']
    P = np.array(meta['projection'], dtype=np.float64).reshape(4, 4).T
    C = np.array(meta['camera'], dtype=np.float64).reshape(4, 4).T
    rd = lambda n: np.fromfile(f'{d}/{n}.f32', dtype=np.float32).reshape(H, W, 4).astype(np.float64)
    f0, f1, f2, f3, nb, nc = (rd(n) for n in ('f0', 'f1', 'f2', 'f3', 'nb', 'nc'))
    depth = f0[..., 3]
    viewz = -P[2, 3] / (depth + P[2, 2])
    hit = (depth < 1.0) & (-viewz < MAX_DIST)
    xs = ((np.arange(W) + 0.5) / W * 2 - 1)[None, :]
    ys = (1 - (np.arange(H) + 0.5) / H * 2)[:, None]
    pv = np.stack([np.broadcast_to(xs, (H, W)) / P[0, 0] * -viewz, np.broadcast_to(ys, (H, W)) / P[1, 1] * -viewz, viewz], -1)
    pw = pv @ C[:3, :3].T + C[:3, 3]
    feat = np.concatenate([f0[..., :3], f1[..., :3], f2[..., :3], f3[..., :2]], -1)
    unit = lambda v: v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-9)
    return dict(W=W, H=H, P=P, C=C, hit=hit, pw=pw, feat=feat, gate=f3[..., 2], nb=unit(nb[..., :3]), nc=unit(nc[..., :3]),
                old=np.clip(rd('old')[..., :3], 0, 16))


def material(feat):
    """Albedo and (roughness, coat, subsurface weight, subsurface scale) from the network's inputs."""
    wm, cm, depth, thick, stain, grain, lob, mottle, fine = (feat[..., FEATURES.index(n)] for n in
                                                              ('wm', 'cm', 'depth', 'thick', 'stain', 'grain', 'lob', 'mottle', 'fine'))
    c = lambda *v: np.array(v)
    g01, m01, f01 = grain * 0.5 + 0.5, mottle * 0.5 + 0.5, fine * 0.5 + 0.5
    drn = depth + grain * 0.03 + fine * 0.02
    # Layers by how deep the crater has dug: torn raw skin at its lip, a band of fat, then muscle.
    raw_m = np.maximum(ss(drn, 0.01, 0.05), ss(wm + fine * 0.04, 0.33, 0.42) * 0.8)
    fat_m, muscle_m, blood_m = ss(drn, 0.06, 0.15), ss(drn, 0.24, 0.4), ss(thick, 0.12, 0.3)
    bruise = ss(wm, 0.03, 0.3) * (1 - raw_m)
    skin = mix(SKIN, c(0.42, 0.30, 0.36), ss(m01, 0.45, 0.8) * 0.45)
    skin = mix(skin, c(0.50, 0.16, 0.20), ss(wm, 0.0, 0.15) * 0.35)
    skin = mix(skin, c(0.16, 0.04, 0.09), bruise * 0.8)
    raw = mix(c(0.50, 0.10, 0.10), c(0.30, 0.03, 0.04), ss(f01, 0.35, 0.75))
    # lob is 1 on the seams between fat lobules.
    fat = mix(mix(c(0.80, 0.52, 0.18), c(0.88, 0.70, 0.38), m01), c(0.62, 0.22, 0.10), ss(lob, 0.8, 0.97))
    muscle = mix(c(0.20, 0.008, 0.012), c(0.52, 0.045, 0.04), ss(g01, 0.3, 0.75))
    muscle = mix(muscle, c(0.06, 0.0, 0.004), ss(depth, 0.6, 1.0) * 0.75)
    blood = mix(c(0.17, 0.003, 0.003), c(0.018, 0.0, 0.0), ss(thick, 0.25, 0.8))
    col = mix(mix(mix(skin, raw, raw_m), fat, fat_m), muscle, muscle_m)
    col = mix(col, c(0.035, 0.03, 0.028), cm * 0.9)                                   # char
    col = mix(mix(col, c(0.15, 0.006, 0.008), stain * 0.8), blood, blood_m)
    rough = mixs(mixs(mixs(mixs(0.46, 0.3, raw_m), 0.24, fat_m), 0.2, muscle_m), 0.035, blood_m)
    rough = mixs(mixs(rough, 0.2, stain * 0.5), 0.7, cm * (1 - blood_m))
    coat = mixs(mixs(mixs(mixs(0.08, 0.5, raw_m), 0.6, fat_m), 0.9, muscle_m), 1.0, blood_m) * (1 - 0.9 * cm * (1 - blood_m))
    sssw = mixs(mixs(1.0, 0.9, muscle_m), 0.1, blood_m)
    ssss = mixs(mixs(mixs(0.011, 0.014, fat_m), 0.005, muscle_m), 0.002, blood_m)
    return np.clip(col, 0, 1), np.stack([rough, coat, sssw, ssss], -1)


if __name__ == '__main__':
    root = sys.argv[1]
    only = sys.argv[2] if len(sys.argv) > 2 and not sys.argv[2].startswith('--') else '*'
    for d in sorted(glob.glob(f'{root}/w{only}/c*')):
        if not os.path.exists(f'{d}/nc.f32'):
            continue
        f = load_frame(d)
        hit = f['hit']
        albedo, params = material(f['feat'])
        h16 = lambda a: (a * (hit[..., None] if a.ndim == 3 else hit)).astype(np.float16)
        np.savez_compressed(f'{d}/ch.npz', feat=h16(f['feat']), names=np.array(FEATURES), hit=hit, gate=h16(f['gate']),
                            pw=(f['pw'] * hit[..., None]).astype(np.float32), nb=h16(f['nb']), nc=h16(f['nc']),
                            albedo=h16(albedo), params=h16(params), old=h16(f['old']), C=f['C'], P=f['P'])
        if '--prune' in sys.argv:
            for p in glob.glob(f'{d}/*.f32'):
                os.remove(p)
        print(d, flush=True)
