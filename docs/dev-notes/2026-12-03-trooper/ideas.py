# docs/dev-notes/2026-12-03-trooper/ideas.py
#
# ROUND 2 CONCEPTS (2026-12-04). The owner looked at the first bone kit (a37bac99f) and wanted to change the armour,
# and to try SD 1.5 for ideas; the face (still the soldier's sheet) is to be replaced too. Not assets: pictures to
# choose from before the kit is rebuilt and the face sheet painted.
#
#   armour  painted over the TROOPER's own bare rest body (skin-views.ts trooper: the brute proportions, front and
#           side), loose (strength 0.88, depth held 0.55) so plates can be invented on the mannequin. Every look
#           keeps the olive trousers (the soldier at a glance) and steers away from the knight-in-chrome read the
#           first kit had.
#   face    painted over the trooper's head render in the face sheet's own coordinates (the soldier's sheet frame,
#           `decal 1`), held to the head's depth (0.8) so the sockets, nose and jaw stay the SDF's. A picked one
#           becomes the sheet through ../2026-11-30-dream-look-test/dream_face.py's path.
#
#   npx tsx docs/dev-notes/2026-12-01-generated-skins/skin-views.ts trooper <views>      (the views; it stops at the
#        missing trooper-body-n.json AFTER writing them, which is all this needs)
#   <venv python> docs/dev-notes/2026-12-03-trooper/ideas.py <views> <out> [armour|face ...] [--seeds 0,1] [--side]
import argparse
import os
import sys

from PIL import Image

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '2026-12-01-generated-skins'))
from skin_common import load_pipe  # noqa: E402

ROOT = os.environ.get('SD_ROOT', os.path.expanduser('~/.cache/blud-sd'))

# Round 2 (the first armour round painted fur sleeves and bare bodybuilders): CLIP reads only 77 tokens, and the
# long style prefix pushed most of each look past the cut. So the LOOK comes first and short, the style trails it,
# the mannequin is held more loosely (it is a smooth body, and held hard SD paints muscle or fabric onto it), and
# fur, sleeves and bodybuilders are negatives.
A_STYLE = ', hulking undead soldier, olive army trousers, horror game concept art, full body, grey background'
A_NEG = ('fur, fuzzy, hairy, wool, sleeves, jacket, sweater, bodybuilder, healthy skin, tan skin, text, watermark, '
         'cartoon, anime, clean, shiny, chrome, silver, knight, sci-fi, robot, gun, weapon, cape, blurry, cropped, '
         'multiple people, scenery')
ARMOUR = {
    'ossuary': 'yellowed bone armour, a human ribcage fused over his chest, skulls on his shoulders, grey dead skin',
    'eruption': 'jagged bone spikes erupting through torn grey skin on his shoulders and forearms, bloody skin edges',
    'chitin': 'black brown insect carapace plates grown over chest and shoulders, segmented chitin, grey flesh',
    'trench': 'bone plates riveted on with rusted iron and leather straps, ammunition bandolier, grey rotting skin',
    'horned': 'one huge horned bone growth over his left shoulder, bone collar behind his head, grey dead skin',
    'hide': 'bone plates stitched into grey dead skin with thick black cord, leather straps, hooks, bone gorget',
}

# Round 3 (owner: round 2's armour "feels like accessories/clothes ... melded into the character", not parts that
# sit on top). Two fixes. The prompts name SEPARATE pieces with thickness, edges and the gaps and shadows between
# plate and flesh. And SD is given room: --base bare holds the bare body's depth only through the early steps
# (--cend), so the pose is fixed but plates can grow past the silhouette; --base kitted paints over the current
# kit merged into the body's depth (kit_views.py + kit_merge.py), so the volumes already stand off the body.
P_STYLE = ', armoured hulking undead soldier, olive army trousers, game character concept art, full body, grey background'
P_NEG = A_NEG + ', clothes, shirt, tattoo, body paint, skin-tight'
PIECES = {
    'ossuary': 'thick separate bone armour pieces strapped over grey skin, ribcage breastplate, skull pauldrons, bone greaves, deep shadows under the plates',
    'trench': 'rusted iron and bone armour pieces buckled on with leather straps, riveted breastplate, bone pauldrons, ammunition bandolier',
    'ironbone': 'bone plates bolted onto a rusted iron frame, heavy strapped pauldrons, ribbed bone breastplate, leather buckles, grey skin',
    'chitin': 'thick black chitin shell plates over grey skin, layered carapace pauldrons, segmented breastplate, plates lifting off the flesh',
    'eruption': 'massive bone plates and spikes bursting out of grey skin, thick bone pauldrons, bone spurs on the forearms',
}

# Round 4 (owner: rounds 1-3 "feel a bit generic ... the original soldier is more sci-fi than medieval, though I
# don't mind a little gothic medieval"). The soldier is a bulky green power-armour grunt: rounded plates, big
# pauldrons, a chest plate, heavy boots, bare arms. Every earlier negative pushed AWAY from that ("sci-fi, robot"),
# so the knights were ours. Now: his military sci-fi armour, corrupted by bone and dead flesh, with gothic ornament;
# medieval and fantasy are the negatives.
S_STYLE = ', hulking undead space soldier, horror game character concept art, full body, grey background'
S_NEG = ('medieval, knight, fantasy, chainmail, leather tunic, tabard, fur, sleeves, clothes, text, watermark, '
         'cartoon, anime, clean, chrome, robot face, gun, weapon, cape, blurry, cropped, multiple people, scenery')
SCIFI = {
    'marine': 'bulky olive green sci-fi power armour, scratched and blood smeared, bone growing through the cracked plates, bare grey dead arms',
    'biomech': 'biomechanical sci-fi armour fused into his flesh, ribbed black plating, tubes and cables plugged into grey skin, gothic',
    'gothic': 'gothic sci-fi power armour, blackened steel and olive plates, skull emblem on the chest plate, heavy rounded pauldrons, chains',
    'rotted': 'military exo-armour rotting into flesh, cracked green plates, sinew and veins between the plates, bone spikes, a tube into the neck',
    'hazard': 'heavy sci-fi trooper armour, olive plates with worn hazard stripes, armoured collar, vented chest plate, cables, gore',
    'reliquary': 'sci-fi armour with a chest plate shaped like a ribcage in blackened steel, skull pauldrons, gothic ornament, pipes, olive under-suit',
    # The owner, on the too-mech marine: "it would be interesting to see some kind of 'flesh mech'". Power armour's
    # bulk and plate layout, grown from bone, hide and muscle instead of built.
    'fleshmech': 'a flesh mech, bulky power armour grown from muscle and bone, plates of thick callused hide over raw red muscle, sinew hydraulics',
    'meatsuit': 'hulking armour made of meat, stitched slabs of grey flesh as heavy armour plates, bone rivets, veins as cables, olive straps',
    'organic': 'organic power armour, bone plates and wet pink muscle pistons, tendons as cables, a sealed bone collar, biomechanical horror',
    'grown': 'power armour grown into a living body, bone plates rooted in swollen grey flesh, veins as tubes, blood weeping at the seams',
}

# Round 7 (owner: "all a bit too generic. they need to be more body horror and asymmetrical even, or less rigid and
# more gooey and tumorous"). Painted over growths.py's lopsided bodies (--base growA|growB|growC), so the asymmetry is
# in the volumes SD starts from, not only in the words. He stays the soldier through SCRAPS of his olive armour
# sinking into the flesh, not a suit of it.
H_STYLE = ', asymmetrical body horror, horror game enemy concept art, full body, grey background'
H_NEG = ('symmetrical, armour suit, robot, mech, knight, medieval, clean, dry, clothes, text, watermark, cartoon, anime, '
         'chrome, gun, weapon, blurry, cropped, multiple people, scenery')
HORROR = {
    'tumour': 'a soldier swallowed by tumours, lopsided swollen masses of wet grey and pink flesh bursting from his shoulder, olive armour scraps sinking into the goo',
    'melt': 'a melting undead soldier, flesh sloughing and dripping like wax, one arm grossly swollen, olive armour plates half absorbed, glistening slime',
    'graft': 'a mutated soldier, a mass of extra flesh, teeth and eyes growing over one side of his body, pustules, veins, a cracked olive chest plate in the meat',
    'bloat': 'a bloated mutant soldier covered in lumpy cysts and tumours, one huge swollen club arm, slick wet skin, tubes and armour scraps in the flesh',
    'split': 'a soldier split open by growths, ribcage bursting outward on one side, strands of sinew, oozing yellow goo, scraps of olive power armour',
    'colony': 'a soldier overgrown by a flesh colony, clusters of bulbous sacs and polyps on one shoulder and side, dripping slime, olive armour shards',
    # The owner's visual reference (2026-12-04): the 1989 body-horror film of a man turning into scrap metal. Described,
    # not named: rusted scrap, cables and pipes erupting through wet torn flesh, grimy, often grainy black and white.
    'scrap': 'a soldier whose flesh erupts with rusted scrap metal, pipes, wires and machine parts bursting through torn skin on one side, oily black fluid',
    'cables': 'an undead soldier overgrown by tangled cables, wires and rusted pipes growing out of his flesh, a drill in place of one hand, grimy',
    'fused': 'flesh and scrap iron fused together, rusted gears and bolts in swollen wet skin, metal spikes splitting his back, oozing, olive armour scraps',
    'grainy': 'grainy black and white photograph, a man mutating into scrap metal, cables and pipes bursting from his body, rust, oil, harsh light',
}

F_STYLE = ('extreme close-up front view of the whole face filling the frame, centred, flat even light, plain white '
           'background, horror film practical effects, photograph, ')
F_NEG = ('text, watermark, logo, cartoon, anime, drawing, painting, illustration, hands, hat, helmet, hair, beard, '
         'hard shadows, dramatic lighting, frame, border, blurry, handsome, healthy skin, clean skin, mannequin, '
         'porcelain, plastic, toy')
FACE = {
    'bonejaw': 'a dead soldier face, bone plates growing out through grey skin over the cheeks and jaw, lipless bared '
               'teeth, sunken dark eye sockets',
    'browridge': 'a brutish dead face, a heavy bony brow ridge growing out of the forehead, skin split around the '
                 'bone, deep shadowed eye sockets, a scowl, broken teeth',
    'stitched': 'a dead conscript face stitched together with wire and metal staples, one eye sewn shut, grey bruised '
                'skin, a torn lip',
    'brute': 'a thick-jawed brutish undead face, flattened broken nose, scarred grey skin, an underbite with tusk-like '
             'bone teeth, small sunken eyes',
    'skullgraft': 'a face half grown over by bone, the left half a bare bony skull plate fused into the grey skin, the '
                  'right half rotting flesh, bared teeth',
}

ap = argparse.ArgumentParser()
ap.add_argument('views'); ap.add_argument('out'); ap.add_argument('what', nargs='*', default=['armour', 'face'])
ap.add_argument('--seeds', default='0,1'); ap.add_argument('--side', action='store_true')
ap.add_argument('--looks', default='')
ap.add_argument('--far', type=float, default=0.95); ap.add_argument('--hold', type=float, default=0.45)
ap.add_argument('--cend', type=float, default=1.0); ap.add_argument('--base', default='bare')
a = ap.parse_args()
os.makedirs(a.out, exist_ok=True)
import torch  # noqa: E402
pipe = load_pipe(ROOT)
seeds = list(map(int, a.seeds.split(',')))
pick = set(a.looks.split(',')) if a.looks else None


def run(prompt, neg, lit, depth, far, hold, seed, path, cend=1.0):
    img = pipe(prompt=prompt, negative_prompt=neg, image=lit, control_image=depth, strength=far,
               controlnet_conditioning_scale=hold, control_guidance_end=cend, num_inference_steps=24, guidance_scale=7.5,
               generator=torch.Generator('cpu').manual_seed(seed)).images[0]
    img.save(path); print(path, flush=True)


if 'armour' in a.what:
    for k in ((0, 1) if a.side else (0,)):
        lit = Image.open(f'{a.views}/trooper-view{k}-lit.png').convert('RGB')
        depth = Image.open(f'{a.views}/trooper-view{k}-depth.png').convert('RGB')
        for look, text in ARMOUR.items():
            if pick and look not in pick: continue
            for s in seeds:
                run(text + A_STYLE, A_NEG, lit, depth, a.far, a.hold, s, f'{a.out}/armour-{look}-{s}-view{k}.png')
if 'pieces' in a.what:
    stem = {'bare': 'trooper', 'kitted': 'trooper-kitted', 'nohelm': 'trooper-nohelm'}.get(a.base, f'trooper-{a.base}')
    for k in ((0, 1) if a.side else (0,)):
        lit = Image.open(f'{a.views}/{stem}-view{k}-lit.png').convert('RGB')
        depth = Image.open(f'{a.views}/{stem}-view{k}-depth.png').convert('RGB')
        for look, text in PIECES.items():
            if pick and look not in pick: continue
            for s in seeds:
                run(text + P_STYLE, P_NEG, lit, depth, a.far, a.hold, s, f'{a.out}/{a.base}-{look}-{s}-view{k}.png', a.cend)
if 'scifi' in a.what:
    stem = {'bare': 'trooper', 'kitted': 'trooper-kitted', 'nohelm': 'trooper-nohelm'}.get(a.base, f'trooper-{a.base}')
    for k in ((0, 1) if a.side else (0,)):
        lit = Image.open(f'{a.views}/{stem}-view{k}-lit.png').convert('RGB')
        depth = Image.open(f'{a.views}/{stem}-view{k}-depth.png').convert('RGB')
        for look, text in SCIFI.items():
            if pick and look not in pick: continue
            for s in seeds:
                run(text + S_STYLE, S_NEG, lit, depth, a.far, a.hold, s, f'{a.out}/{a.base}-{look}-{s}-view{k}.png', a.cend)
if 'horror' in a.what:
    if a.base.startswith('w'):
        # warp.py's malformed bodies (views/<w1|w2|w3>/, rendered from their own .blob): the plain grey lit picture
        # mottled and tinted to dead flesh first, so SD does not keep it as smooth plastic (growths.py's lesson).
        import numpy as np
        from PIL import ImageFilter
        lit0 = np.asarray(Image.open(f'{a.views}/{a.base}/trooper-view0-lit.png').convert('L'), np.float32) / 255
        rng = np.random.default_rng(3); h, w = lit0.shape; f = np.zeros((h, w), np.float32)
        for sc, amp in ((24, 0.30), (6, 0.15)):
            nz = Image.fromarray((rng.random((h // sc + 2, w // sc + 2)) * 255).astype(np.uint8)).resize((w, h), Image.BICUBIC)
            f += (np.asarray(nz.filter(ImageFilter.GaussianBlur(2)), np.float32) / 255 - 0.5) * 2 * amp
        on = lit0 < 0.999
        col = np.where(on[..., None], (lit0 * (0.85 + f))[..., None] * np.array([0.62, 0.52, 0.50]), 1.0)
        lit = Image.fromarray((np.clip(col, 0, 1) * 255).astype(np.uint8))
        depth = Image.open(f'{a.views}/{a.base}/trooper-view0-depth.png').convert('RGB')
    else:
        stem = f'trooper-{a.base}' if a.base.startswith('grow') else 'trooper'
        lit = Image.open(f'{a.views}/{stem}-view0-lit.png').convert('RGB')
        depth = Image.open(f'{a.views}/{stem}-view0-depth.png').convert('RGB')
    for look, text in HORROR.items():
        if pick and look not in pick: continue
        for s in seeds:
            run(text + H_STYLE, H_NEG, lit, depth, a.far, a.hold, s, f'{a.out}/{a.base}-{look}-{s}.png', a.cend)
if 'face' in a.what:
    lit = Image.open(f'{a.views}/trooper-head-lit.png').convert('RGB')
    depth = Image.open(f'{a.views}/trooper-head-depth.png').convert('RGB')
    for look, text in FACE.items():
        if pick and look not in pick: continue
        for s in seeds:
            run(F_STYLE + text, F_NEG, lit, depth, 0.92, 0.8, 300 + s, f'{a.out}/face-{look}-{s}.png')
print('IDEAS-DONE', flush=True)
