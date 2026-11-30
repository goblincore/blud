# docs/dev-notes/2026-11-28-flesh-reference-still/net_looks.py
#
# NIGHTMARE TEACHERS (2026-11-30). The flesh net is taught by a path tracer wearing a material built from the network's
# own inputs (make_net_pairs.py, material()). Nothing says that material has to be flesh. Each look here is another
# material over the SAME inputs, so the same stored frames, the same renderer and the same trainer give another
# network, and the game picks one by name (?fleshnet=<look>, flesh-nets.ts).
#
# A look is a function of the features (H, W, 11; make_net_pairs.FEATURES) that returns
#   albedo (H, W, 3), params (H, W, 4: roughness, coat, subsurface weight, subsurface scale in metres),
#   extra  (H, W, 3: metallic, thin film thickness in nanometres, coat roughness)
# and a dict of whole-material constants for the renderer (render_net_teacher.py): radius = subsurface radius (rgb).
#
# What a look can draw with: the wound masks, the depth under the skin, the blood layer, and four patterns fixed to the
# body (grain, lob, mottle, fine). mottle and fine are everywhere; grain and lob only near a wound or blood. A look
# cannot place a detail anywhere in particular on the body: that needs the learnt texture, the next experiment.
import numpy as np

from make_net_pairs import FEATURES, material as flesh_material, mix, mixs, ss

c = lambda *v: np.array(v)


def unpack(feat):
    return {n: feat[..., i] for i, n in enumerate(FEATURES)}


def extra(like, metal=0.0, film=0.0, coat_rough=0.06):
    one = np.ones_like(like)
    return np.stack([one * metal, one * film, one * coat_rough], -1)


def flesh(feat):
    """The first teacher: skin, fat, muscle and blood."""
    albedo, params = flesh_material(feat)
    return albedo, params, extra(feat[..., 0]), dict(radius=(1.0, 0.32, 0.18))


def wax(feat):
    """A tallow figure: pale translucent wax, a net of violet veins under it, livid patches, and inside it only black.
    It bleeds a thin black ichor."""
    f = unpack(feat)
    m01, f01 = f['mottle'] * 0.5 + 0.5, f['fine'] * 0.5 + 0.5
    drn = f['depth'] + f['grain'] * 0.03 + f['fine'] * 0.02
    open_m = np.maximum(ss(drn, 0.01, 0.05), ss(f['wm'] + f['fine'] * 0.04, 0.33, 0.42) * 0.8)
    deep_m, blood_m = ss(drn, 0.08, 0.26), ss(f['thick'], 0.12, 0.3)
    # Lines where the mottle pattern crosses zero: a net of them, like the marbling of cold skin.
    vein = ss(1 - np.abs(f['mottle']), 0.90, 0.985)
    skin = mix(c(0.80, 0.72, 0.52), c(0.60, 0.47, 0.50), ss(m01, 0.6, 0.9) * 0.55)
    skin = mix(skin, c(0.15, 0.11, 0.30), vein * 0.75)
    skin = mix(skin, c(0.30, 0.15, 0.30), ss(f['wm'], 0.0, 0.3) * (1 - open_m) * 0.85)
    lip = mix(c(0.56, 0.43, 0.28), c(0.24, 0.13, 0.11), ss(f01, 0.35, 0.75))
    inner = mix(c(0.03, 0.02, 0.035), c(0.005, 0.004, 0.008), ss(f['depth'], 0.3, 0.9))
    col = mix(mix(skin, lip, open_m), inner, deep_m)
    col = mix(col, c(0.035, 0.03, 0.028), f['cm'] * 0.9)
    ichor = mix(c(0.03, 0.018, 0.04), c(0.004, 0.003, 0.006), ss(f['thick'], 0.25, 0.8))
    col = mix(mix(col, c(0.10, 0.06, 0.13), f['stain'] * 0.8), ichor, blood_m)
    dry = f['cm'] * (1 - blood_m)
    rough = mixs(mixs(mixs(mixs(0.38, 0.5, open_m), 0.15, deep_m), 0.03, blood_m), 0.7, dry)
    coat = mixs(mixs(mixs(0.35, 0.2, open_m), 1.0, deep_m), 1.0, blood_m) * (1 - 0.9 * dry)
    sssw = mixs(mixs(1.0, 0.6, deep_m), 0.05, blood_m)
    ssss = mixs(mixs(0.03, 0.01, deep_m), 0.002, blood_m)
    return np.clip(col, 0, 1), np.stack([rough, coat, sssw, ssss], -1), extra(rough), dict(radius=(1.0, 0.55, 0.25))


def porcelain(feat):
    """A glazed doll: white porcelain crazed with hairline cracks, a matte broken edge where it is shot through, and
    under the shell ordinary meat. Its blood is bright against the white."""
    f = unpack(feat)
    m01, f01 = f['mottle'] * 0.5 + 0.5, f['fine'] * 0.5 + 0.5
    meat_col, meat_par = flesh_material(feat)
    drn = f['depth'] + f['grain'] * 0.03 + f['fine'] * 0.02
    edge_m = np.maximum(ss(drn, 0.005, 0.03), ss(f['wm'] + f['fine'] * 0.04, 0.30, 0.40) * 0.9)
    meat_m, blood_m = ss(drn, 0.06, 0.15), ss(f['thick'], 0.12, 0.3)
    # Crazing: fine lines everywhere, thicker toward a wound; a few long cracks on the mottle pattern.
    near = ss(f['wmRim'], 0.0, 0.6)
    craze = ss(1 - np.abs(f['fine']), mixs(0.95, 0.86, near), 0.995)
    crack = ss(1 - np.abs(f['mottle']), 0.965, 0.995)
    glaze = mix(c(0.86, 0.85, 0.80), c(0.74, 0.78, 0.84), ss(m01, 0.4, 0.85) * 0.45)
    glaze = mix(glaze, c(0.16, 0.11, 0.09), np.maximum(craze * 0.55, crack * 0.9))
    bisque = mix(c(0.72, 0.68, 0.61), c(0.52, 0.47, 0.42), ss(f01, 0.3, 0.8))
    col = mix(mix(glaze, bisque, edge_m), meat_col, meat_m)
    col = mix(col, c(0.035, 0.03, 0.028), f['cm'] * 0.9)
    blood = mix(c(0.36, 0.004, 0.004), c(0.05, 0.0, 0.0), ss(f['thick'], 0.25, 0.8))
    # Blood stains the white only where it is not glazed over: thin on the glaze, full on the broken edge and the meat.
    col = mix(mix(col, c(0.30, 0.01, 0.012), f['stain'] * mixs(0.45, 0.8, edge_m)), blood, blood_m)
    lines = np.maximum(craze, crack)
    dry = f['cm'] * (1 - blood_m)
    rough = mixs(mixs(mixs(mixs(mixs(0.07, 0.5, lines * 0.6), 0.9, edge_m), meat_par[..., 0], meat_m), 0.035, blood_m), 0.7, dry)
    coat = mixs(mixs(mixs(1.0, 0.0, edge_m), meat_par[..., 1], meat_m), 1.0, blood_m) * (1 - 0.9 * dry)
    sssw = mixs(mixs(mixs(0.25, 0.0, edge_m), meat_par[..., 2], meat_m), 0.1, blood_m)
    ssss = mixs(mixs(0.004, meat_par[..., 3], meat_m), 0.002, blood_m)
    return np.clip(col, 0, 1), np.stack([rough, coat, sssw, ssss], -1), extra(rough, coat_rough=0.03), dict(radius=(1.0, 0.8, 0.7))


def carapace(feat):
    """An insect's shell: dark metal with an oil film that changes colour with the angle, pitted, and under it pale
    wet grub flesh. It bleeds yellow-green."""
    f = unpack(feat)
    m01, f01, g01 = f['mottle'] * 0.5 + 0.5, f['fine'] * 0.5 + 0.5, f['grain'] * 0.5 + 0.5
    drn = f['depth'] + f['grain'] * 0.03 + f['fine'] * 0.02
    edge_m = np.maximum(ss(drn, 0.005, 0.03), ss(f['wm'] + f['fine'] * 0.04, 0.30, 0.40) * 0.9)
    grub_m, blood_m = ss(drn, 0.05, 0.14), ss(f['thick'], 0.12, 0.3)
    pit = ss(f01, 0.72, 0.9)
    shell = mix(c(0.42, 0.42, 0.46), c(0.30, 0.34, 0.30), m01)
    shell = mix(shell, c(0.05, 0.05, 0.05), pit * 0.7)
    chitin = mix(c(0.50, 0.38, 0.17), c(0.22, 0.13, 0.05), ss(f01, 0.3, 0.8))
    grub = mix(c(0.80, 0.74, 0.56), c(0.62, 0.50, 0.40), ss(g01, 0.3, 0.75))
    grub = mix(grub, c(0.20, 0.13, 0.10), ss(f['depth'], 0.55, 1.0) * 0.8)
    col = mix(mix(shell, chitin, edge_m), grub, grub_m)
    col = mix(col, c(0.035, 0.03, 0.028), f['cm'] * 0.9)
    lymph = mix(c(0.42, 0.44, 0.05), c(0.12, 0.14, 0.01), ss(f['thick'], 0.25, 0.8))
    col = mix(mix(col, c(0.30, 0.32, 0.07), f['stain'] * 0.7), lymph, blood_m)
    dry = f['cm'] * (1 - blood_m)
    covered = np.maximum(np.maximum(edge_m, blood_m), f['stain'] * 0.7)
    rough = mixs(mixs(mixs(mixs(mixs(0.2, 0.55, pit), 0.6, edge_m), 0.25, grub_m), 0.04, blood_m), 0.7, dry)
    coat = mixs(mixs(mixs(0.4, 0.0, edge_m), 0.8, grub_m), 1.0, blood_m) * (1 - 0.9 * dry)
    sssw = mixs(mixs(0.0, 1.0, grub_m), 0.3, blood_m)
    ssss = mixs(mixs(0.002, 0.012, grub_m), 0.003, blood_m)
    metal = (1 - covered) * (1 - f['cm'])
    # The film is thicker in the mottle's highs, so its colour drifts over the body as well as with the angle.
    film = (330 + 260 * m01) * metal
    return (np.clip(col, 0, 1), np.stack([rough, coat, sssw, ssss], -1), np.stack([metal, film, np.full_like(metal, 0.08)], -1),
            dict(radius=(1.0, 0.7, 0.4)))


LOOKS = {'flesh': flesh, 'wax': wax, 'porcelain': porcelain, 'carapace': carapace}
