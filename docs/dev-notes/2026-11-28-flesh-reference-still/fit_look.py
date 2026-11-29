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
REGIONS = {'skin': 'baseColor', 'lip': 'baseColor', 'fat': 'fatColor', 'muscle': 'deepColor', 'deep': 'visceraColor'}


def load(d):
    m = json.load(open(f'{d}/meta.json'))
    w, h = m['size']['w'], m['size']['h']
    rd = lambda n: np.frombuffer(open(f'{d}/{n}.f32', 'rb').read(), np.float32).reshape(h, w, 4)
    f0, f1, f3 = rd('f0'), rd('f1'), rd('f3')
    wm, depth, thick, gate = f0[..., 0], f1[..., 1], f1[..., 2], f3[..., 2]
    hit = (f3[..., 3] > 0) & (gate > 0.5)
    reg = {'skin': hit & (wm < 0.01) & (thick < 0.02),
           'lip': hit & (wm > 0.03) & (wm < 0.25) & (thick < 0.02),
           'fat': hit & (wm > 0.3) & (depth > 0.06) & (depth < 0.22) & (thick < 0.1),
           'muscle': hit & (depth > 0.3) & (depth < 0.6) & (thick < 0.1),
           'deep': hit & (depth > 0.75) & (thick < 0.1)}
    return m, {k: np.clip(rd(k)[..., :3], 0, 16) for k in ('old', 'look', 'net')}, reg, hit


if __name__ == '__main__':
    sums = {r: {k: np.zeros(3) for k in ('old', 'look', 'net')} | {'n': 0} for r in REGIONS}
    err = {k: [0.0, 0] for k in ('old', 'look')}
    base = LOOK = None
    for d in sorted(glob.glob(f'{sys.argv[1]}/s*-c*')):
        m, img, reg, hit = load(d)
        base, LOOK = m['base'], m.get('values')
        for r, mask in reg.items():
            for k in ('old', 'look', 'net'):
                sums[r][k] += img[k][mask].sum(0)
            sums[r]['n'] += int(mask.sum())
        for k in err:
            e = (np.sqrt(img[k][hit]) - np.sqrt(img['net'][hit])) ** 2
            err[k][0] += e.sum(); err[k][1] += e.size
    f = lambda v: '(' + ', '.join(f'{x:.3f}' for x in v) + ')'
    for r, key in REGIONS.items():
        n = max(sums[r]['n'], 1)
        old, look, net = (sums[r][k] / n for k in ('old', 'look', 'net'))
        line = f'{r:7s} {sums[r]["n"]:7d} px  old {f(old)}  look {f(look)}  net {f(net)}  look-net {f(look - net)}'
        if LOOK and key in LOOK:
            a1, a2 = np.array(base[key]), np.array(LOOK[key])
            D = (look - old) / np.where(np.abs(a2 - a1) < 1e-3, np.nan, a2 - a1)
            S = old - a1 * D
            want = np.clip((net - S) / D, 0.004, 1.0)
            line += f'\n          {key} {f(a1)} -> shot {f(a2)} -> asks {f(np.nan_to_num(want, nan=-1))}   D {f(D)} S {f(S)}'
        print(line)
    for k in err:
        mse = err[k][0] / max(err[k][1], 1)
        print(f'{k:5s} against the network over the flesh: {-10 * np.log10(mse):.1f} dB (sqrt domain)')
