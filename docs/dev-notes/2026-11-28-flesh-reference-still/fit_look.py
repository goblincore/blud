# docs/dev-notes/2026-11-28-flesh-reference-still/fit_look.py
#
# WHERE THE 'pale' FLESH LOOK'S NUMBERS COME FROM, and how near it gets (flesh-look.ts; frames from capture-look.mjs).
# The body is cut into regions by the network's own masks (skin, the bruised lip, fat, muscle, the deep cavity). In
# each, the old shading is close to  colour = albedo * D + S  (D the diffuse light there, S the highlight and scatter),
# so two frames with two known materials give D and S, and the albedo that would land on the network's mean follows.
# Prints, per region, the three means (old, look, network), the look's distance from the network, and the material
# colour that region asks for. The last line is the whole-frame score.
#
#   python3 docs/dev-notes/2026-11-28-flesh-reference-still/fit_look.py .lab-tmp/neural/look
import glob, json, sys
import numpy as np
sys.path.insert(0, __file__.rsplit('/', 1)[0])

# region -> the material colour that mostly sets it
REGIONS = {'skin': 'baseColor', 'stain': None, 'blood': None, 'lip': 'baseColor', 'fat': 'fatColor', 'muscle': 'deepColor', 'deep': 'visceraColor'}
# old shading, old + look, the plain flesh shader, plain shader + look, plain shader + the corpse skin
# (?fleshshader=corpse, capture-look.mjs LOOK_CORPSE=1), the network
KEYS = ('old', 'look', 'hand', 'handlook', 'corpse', 'net')


def load(d):
    m = json.load(open(f'{d}/meta.json'))
    w, h = m['size']['w'], m['size']['h']
    rd = lambda n: np.frombuffer(open(f'{d}/{n}.f32', 'rb').read(), np.float32).reshape(h, w, 4)
    f0, f1, f3 = rd('f0'), rd('f1'), rd('f3')
    wm, depth, thick, gate = f0[..., 0], f1[..., 1], f1[..., 2], f3[..., 2]
    hit = (f3[..., 3] > 0) & (gate > 0.5)
    stain = rd('f2')[..., 0]
    reg = {'skin': hit & (wm < 0.01) & (thick < 0.02) & (stain < 0.02),
           'stain': hit & (wm < 0.01) & (thick < 0.05) & (stain > 0.3),
           'blood': hit & (thick > 0.35),
           'lip': hit & (wm > 0.03) & (wm < 0.25) & (thick < 0.02),
           'fat': hit & (wm > 0.3) & (depth > 0.06) & (depth < 0.22) & (thick < 0.1),
           'muscle': hit & (depth > 0.3) & (depth < 0.6) & (thick < 0.1),
           'deep': hit & (depth > 0.75) & (thick < 0.1)}
    import os
    keys = [k for k in KEYS if os.path.exists(f'{d}/{k}.f32')]
    wound = hit & ((wm > 0.01) | (thick > 0.02) | (stain > 0.02))
    return m, {k: np.clip(rd(k)[..., :3], 0, 16) for k in keys}, reg, hit, wound


if __name__ == '__main__':
    sums = {r: {k: np.zeros(3) for k in KEYS} | {'n': 0} for r in REGIONS}
    err = {k: [0.0, 0, 0.0, 0] for k in KEYS if k != 'net'}
    base = LOOK = None
    have = KEYS
    for d in sorted(glob.glob(f'{sys.argv[1]}/s*-c*')):
        m, img, reg, hit, wound = load(d)
        have = tuple(k for k in KEYS if k in img)
        base, LOOK = m['base'], m.get('values')
        for r, mask in reg.items():
            for k in have:
                sums[r][k] += img[k][mask].sum(0)
            sums[r]['n'] += int(mask.sum())
        for k in err:
            if k not in img:
                continue
            for j, mask in ((0, hit), (2, wound)):
                e = (np.sqrt(img[k][mask]) - np.sqrt(img['net'][mask])) ** 2
                err[k][j] += e.sum(); err[k][j + 1] += e.size
    f = lambda v: '(' + ', '.join(f'{x:.3f}' for x in v) + ')'
    for r, key in REGIONS.items():
        n = max(sums[r]['n'], 1)
        mean = {k: sums[r][k] / n for k in have}
        print(f'{r:7s} {sums[r]["n"]:7d} px  ' + '  '.join(f'{k} {f(mean[k])}' for k in have))
        if LOOK and key in LOOK:
            old, look, net = mean['old'], mean['look'], mean['net']
            a1, a2 = np.array(base[key]), np.array(LOOK[key])
            D = (look - old) / np.where(np.abs(a2 - a1) < 1e-3, np.nan, a2 - a1)
            S = old - a1 * D
            want = np.clip((net - S) / D, 0.004, 1.0)
            print(f'          {key} {f(a1)} -> shot {f(a2)} -> asks {f(np.nan_to_num(want, nan=-1))}   D {f(D)} S {f(S)}')
    for k in err:
        if k not in have:
            continue
        db = lambda s, n: -10 * np.log10(s / max(n, 1))
        print(f'{k:8s} against the network: {db(err[k][0], err[k][1]):.1f} dB over the flesh, {db(err[k][2], err[k][3]):.1f} dB over the wounded part (sqrt domain)')
