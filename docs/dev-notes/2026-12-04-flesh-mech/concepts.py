# docs/dev-notes/2026-12-04-flesh-mech/concepts.py
#
# CONCEPT ART FOR A NEW ENEMY (2026-12-04): the flesh mech. Owner's brief: "a completely open ended new enemy type,
# like ... a western mecha but its made out of fleshy masses though of course some metal bits n stuff". A heavy
# bipedal war walker (boxy hunched torso, cockpit, missile racks or cannon arms, maybe reverse-jointed legs) BUILT
# FROM swollen flesh, muscle, bone and sinew, with rusted plates, pistons, cables and exhausts bolted in.
#
# Plain SD 1.5 text-to-image: no ControlNet, no body to paint over (there is no character yet). The weights are the
# ones the dream look test and the generated skins already use (look_tables.SD), read offline; nothing downloads.
# Not assets: pictures to choose a direction from before a character is built.
#
#   <venv python> docs/dev-notes/2026-12-04-flesh-mech/concepts.py .lab-tmp/flesh-mech/r2 [--round 2] [--looks a,b] [--seeds 0,1]
#   <venv python> docs/dev-notes/2026-12-04-flesh-mech/concepts.py --sheet <out.jpg> <dir> [<dir> ...] [--cols 4]
#
# CLIP reads only 77 tokens, so each LOOK comes first and short and the style trails it; the script prints each
# prompt's token count and flags any that run past the cut. No game or franchise names in the prompts.
import argparse
import glob
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '2026-11-30-dream-look-test'))
from look_tables import SD  # noqa: E402

ROOT = os.environ.get('SD_ROOT', os.path.expanduser('~/.cache/blud-sd'))

NEG = ('anime, sleek, clean, shiny, chrome, glossy, cartoon, toy, plastic, text, watermark, logo, '
       'signature, people, person, pilot, human face, cropped, out of frame, blurry, scenery, city, multiple robots')

# Round 1 (kept as the record; superseded by ROUND2): six directions on the brief, each naming the walker's FORM and
# what it is MADE OF, with the flesh words leading. The first image (strider seed 0) was a red flesh quadruped beast
# with no machine in it: the flesh words won, the "flesh war machine" suffix added more of them, and the negative
# "mecha anime" pushed away from mechs. Stopped after one image.
R1_STYLE = ', flesh war machine, horror game enemy concept art, full body, three-quarter view, plain grey background'
ROUND1 = {
    # The classic reverse-jointed walker: a box on two bird legs, made of meat.
    'strider': 'a reverse-jointed bipedal war walker made of swollen red muscle and sinew, boxy hunched flesh torso, '
               'rusted missile racks on its shoulders, bone pistons in the legs',
    # Heavy humanoid walking tank: barrel chest, cannon arms, plates bolted into grey meat.
    'juggernaut': 'a heavy humanoid walking tank built from swollen grey flesh, rusted iron plates bolted into the meat, '
                  'two huge cannon arms, exhaust pipes on its back',
    # The cockpit is a ribcage: a bone frame cradling a cockpit, muscle hydraulics.
    'ossuary': 'a giant bipedal war machine with a huge ribcage for a torso, a glass cockpit inside the ribs, legs of '
               'bone and muscle hydraulics, cables and rusted pipes',
    # A lumpy tumour mass on thick legs with a turret growing out of it.
    'tumour': 'a lumbering two-legged war walker, a lumpy tumorous mass of flesh on thick elephant legs, a rusted gun '
              'turret growing out of its back, veins and cables',
    # Flayed muscle over a steel skeleton: the most "machine" of the six.
    'flayed': 'a bipedal battle mech of flayed red muscle fibres stretched over a rusted steel frame, tendons as '
              'pistons, autocannon arms, smokestacks, dripping blood',
    # Stitched hide plates over meat; bone missile pods; a riveted iron cockpit hatch.
    'hide': 'a hulking walking war machine of stitched leather hide plates over raw meat, riveted iron cockpit hatch, '
            'bone missile pods on its shoulders, digitigrade legs',
}

# Round 2: the MACHINE leads every prompt ("walking war mech robot", its legs, cockpit, guns), and the flesh is what
# its hull is MADE OF, second. The suffix names the machine too, not the flesh.
STYLE = ', heavy war mech, rusted metal and flesh, horror game concept art, full body, three-quarter view, grey background'
ROUND2 = {
    'strider': 'a giant two-legged walking war mech robot with reverse-jointed legs, its boxy hunched cockpit body made '
               'of raw red muscle and flesh, rusted missile racks',
    'juggernaut': 'a heavy humanoid walking tank robot, its hull made of swollen grey flesh with rusted iron plates '
                  'bolted on, two big cannon arms, exhaust pipes',
    'ossuary': 'a giant bipedal mech robot whose torso is a huge bone ribcage around a glass cockpit, muscle and '
               'hydraulic pistons in the legs, rusted pipes',
    'tumour': 'a two-legged walker robot carrying a rusted tank gun turret, its body a lumpy swollen mass of tumorous '
              'flesh on thick legs, cables',
    'flayed': 'a rusted steel battle mech robot covered in flayed red muscle fibres, tendons as pistons, autocannon '
              'arms, smokestacks, blood',
    'hide': 'a hulking war mech robot with a riveted iron cockpit hatch, armour plates of stitched leather hide over '
            'raw meat, bone missile pods, digitigrade legs',
}
R2_STYLE = STYLE

# Round 3. Round 2 swung to the machine: boxy rust-orange walkers, but nearly no flesh (the "rusted" suffix turned
# every surface one orange-brown, so flesh and metal could not separate), and every one stood on 3-4 legs like an
# animal. ossuary (a skull and ribs over a corroded hull, half-bone lattice legs) was the closest. Owner: "they
# aren't fleshy enough, there needs to be a strong element of body horror". So: BODY HORROR leads every prompt and
# flesh is the main material (skin stretched over the frame, veins, teeth, eyes, guts as cables); the machine keeps
# only its anchors (two legs, a cockpit, guns, a few dark steel plates bolted INTO the meat). Dark steel instead of
# rust, so wet red flesh contrasts with it; "two legs" said outright; quadrupeds are negatives.
STYLE = ', body horror war machine, flesh and steel, horror game concept art, full body, two legs, grey background'
NEG3 = NEG + ', four legs, quadruped, horse, dog, dinosaur, rust, clean robot, metal body'
ROUND3 = {
    'strider': 'grotesque body horror mech of raw wet human flesh, two backward-bending legs of skinned red muscle, '
               'a swollen meat cockpit with steel plates bolted into it, missile pods',
    'juggernaut': 'grotesque body horror walking tank, a hunched torso of bloated pink human flesh and stretched skin, '
                  'veins, a few steel plates screwed into the meat, cannon arms',
    'ossuary': 'body horror war mech, a giant human ribcage torso with raw red organs inside, skinned muscle legs, '
               'steel pistons through the flesh, rows of teeth, a skull',
    'tumour': 'body horror walker, a bloated sack of tumorous human flesh covered in eyes and mouths, on two '
              'skinned muscle legs, a steel tank cannon growing out of it',
    'flayed': 'body horror battle mech of flayed human bodies fused together, skinned red muscle, steel bolts and '
              'clamps through the meat, intestines as cables, autocannon arms',
    'hide': 'body horror war mech, stitched human skin stretched over raw meat, a steel cockpit hatch sewn into the '
            'chest, bone missile pods, weeping wounds, two muscle legs',
}
R3_STYLE = STYLE

# Round 4. Round 3 was fleshy but painted humanoid flesh BRUTES (a skinned hulk with a toothy face), with no machine
# at all: "torso", "arms" and "body horror" pull SD to a man-shaped monster. Round 2's VEHICLE words (hull, cockpit,
# walker) gave the war-machine silhouette but its "rusted robot" suffix made it all metal. So: vehicle words for the
# SHAPE, round 3's body horror for the MATERIAL, nothing humanoid in the prompt and humanoids in the negatives.
STYLE = ', a vehicle made of meat, body horror, horror game concept art, full body side view, grey background'
NEG4 = NEG3 + ', humanoid, man, muscular, hulk, bodybuilder, arms, hands, human face, head'
ROUND4 = {
    'strider': 'a two-legged walking war machine, a boxy cockpit hull of raw skinned flesh on backward-bending walker '
               'legs of red muscle, missile pods, steel bolts in the meat',
    'juggernaut': 'a heavy walking tank on two thick legs, its armoured hull made of bloated stretched skin and veins, '
                  'a steel cannon turret on top, exhaust pipes',
    'ossuary': 'a two-legged walker machine whose hull is a giant ribcage full of raw red organs, a glass cockpit '
               'canopy, steel pistons in skinned muscle legs',
    'tumour': 'a bipedal walker vehicle, its hull a bloated sack of tumorous flesh covered in eyes and teeth, a steel '
              'tank gun, thick meat legs with steel feet',
    'flayed': 'a walking war machine, a chassis of flayed red muscle clamped in a steel frame, intestines as cables, '
              'twin autocannons, two walker legs',
    'hide': 'a two-legged war walker, a boxy hull of stitched skin over raw meat, a steel cockpit hatch, bone missile '
            'pods, weeping wounds, walker legs',
}
ROUNDS = {'1': (ROUND1, R1_STYLE, NEG), '2': (ROUND2, R2_STYLE, NEG), '3': (ROUND3, R3_STYLE, NEG3),
          '4': (ROUND4, STYLE, NEG4)}
# Round 4's one image (strider) was a skinned-muscle ANIMAL, cropped, no machine. NEG4 also ran to 91 tokens, so CLIP
# cut its anti-humanoid tail: the script now counts the negative too. Three rounds show SD 1.5 will not hold "war
# machine" and "raw flesh" in ONE text prompt: the stronger side wins outright.

# Round 5 (--over): two passes. Round 2's text-to-image mechs have the silhouette; img2img over each one with a
# body-horror MATERIAL prompt at part strength keeps the shape and turns the surface to meat. Still plain SD 1.5,
# painting over its own pictures (no ControlNet, no outside image).
OVER = ('a giant walking war machine made of raw skinned red flesh and swollen muscle, stretched skin, veins, wet meat '
        'bulging between dark steel plates, body horror, horror game concept art, grey background')
OVER_NEG = ('humanoid, man, hulk, human face, anime, clean, shiny, chrome, cartoon, toy, plastic, text, watermark, '
            'logo, people, cropped, blurry, scenery, rust orange')

# Round 6 (--over with --prompt attach): the other way round. The owner liked round 4's strider seed 0 (a shiny,
# wet, skinned red-muscle walker, no machine): "the look of that is quite ideal in terms of the shininess and
# fleshiness ... maybe with some attachments it could be [a mech]". So: img2img over THAT picture at low strength,
# keeping its flesh, with machine parts named: steel plates bolted in, a cockpit hull, missile pods, pistons.
ATTACH = ('a walking war machine of shiny wet raw red muscle, dark steel armour plates bolted into the flesh, a steel '
          'cockpit hull on its back, missile pods, pistons and cables, body horror, horror game concept art, grey background')
ATTACH_NEG = ('rust, clean robot, humanoid, human face, anime, cartoon, toy, text, watermark, logo, people, blurry, '
              'scenery, dry, matte')
# Round 7 (--over with --prompt render): the owner liked round 3's juggernaut seed 0 as a DESIGN (a massive torso on
# little stub legs, a huge cut-off right arm) but not its rendering ("looks more like a 2d sketch ... I like it when
# it's more shiny rendering looking", the strider's wet gloss). Every negative up to here banned "shiny, glossy" (to
# keep the metal off anime mecha), which flattened the flesh too. So: re-render the picked design at part strength
# as a glossy 3D render, with sketch and matte as the negatives.
RENDER = ('a hulking body horror creature of wet glossy raw red muscle and stretched skin, a massive torso on short '
          'stub legs, a huge arm, 3d render, subsurface scattering, studio lighting, grey background')
RENDER_NEG = ('sketch, drawing, lineart, pencil, ink, illustration, flat, matte, dry, cartoon, anime, text, watermark, '
              'logo, blurry, cropped, scenery')
# Round 8 (--over blockout.py's drawing, --prompt egg). The owner's reference for "flesh mech" was the classic heavy
# walker: an elongated cockpit pod on two reverse-jointed legs, a box launcher on top, an arm cannon. Theirs: the pod
# "a fleshy elongated egg-like flesh thing sitting on top of mechanical legs with biomechanical weapons attached".
# Every text round melted flesh and metal into one material; this one needs them in DIFFERENT places, so a drawn
# block-out (flesh pink pod, dark steel legs) sets where each goes and SD paints the surfaces, glossy as asked.
EGG = ('a walking war machine, a swollen glossy egg-shaped pod of veined raw pink-red flesh sitting on two '
       'reverse-jointed dark steel mechanical legs, a bone cannon, a fleshy missile pod, 3d render, studio lighting')
EGG_NEG = ('humanoid, animal, horse, head, face, eyes, four legs, sketch, drawing, flat, cartoon, anime, toy, text, '
           'watermark, logo, blurry, cropped, rust orange, scenery')
# First pass (--smooth block-out, EGG): the LAYOUT held at 0.55 and 0.65, but the pod came back glossy red painted
# metal, a rocket nose on a tripod stand: a smooth shaded ellipse plus "3d render, studio lighting" read as a product
# shot. Second pass (egg2): the block-out pod drawn lumpy, folded and veined; the prompt leads with the meat; the
# product words and "war machine" are gone, painted metal and engines are negatives.
EGG2 = ('a giant egg-shaped sac of wet glistening raw flesh, veins, skin folds and swollen lumps, carried on two '
        'reverse-jointed dark steel mechanical walker legs, a bone cannon, body horror, grey background')
EGG2_NEG = ('painted metal, metallic pod, smooth, plastic, rocket, engine, product photo, clean, humanoid, animal, '
            'head, face, four legs, sketch, cartoon, anime, toy, text, watermark, blurry, cropped')
# Round 9 (the egg-walker block-out, --prompt scrap / scrapfilm). Owner: "egg walker flesh body horror [heavy walker]
# essentially ... also think the Japanese cyberpunk horror movie [late-80s, iron-man body horror]". That film's horror
# is scrap INVADING flesh, not plates bolted on it: rusted pipes, wires and cables bursting out through skin, bolts
# and gears grown into wet oily meat, industrial junk, grainy black-and-white 16mm. Described here, never named.
SCRAP = ('a giant egg-shaped sac of wet raw flesh fused with scrap metal, rusted pipes, wires and cables bursting out '
         'through the skin, bolts grown into the meat, on two reverse-jointed scrap metal walker legs, cyberpunk body horror')
SCRAP_NEG = ('clean, smooth, painted metal, plastic, rocket, product photo, humanoid, animal, head, face, four legs, '
             'cartoon, anime, toy, text, watermark, blurry, cropped')
SCRAPFILM = SCRAP + ', grainy black and white 16mm film still'
# Round 10 (blockout.py --milky, --prompt milky): NOT RUN YET (stopped: the machine was under load). The owner picked
# r8's egg-walker-flesh-egg265 as "the most interesting one yet" and wants the pod TRANSLUCENT, "a dark shadow thing
# inside the sac you can't quite make out", on a "biomechanical walker mech thing". Kin to the Night Train egg but
# "not the same egg per se". The legs take round 9's scrap-and-sinew (the late-80s iron-man body horror).
MILKY = ('a biomechanical walker, a huge translucent milky egg sac with red veins, a dark blurry shape curled inside, '
         'glowing from within, on two reverse-jointed legs of scrap metal and sinew, body horror, grey background')
MILKY_NEG = ('opaque, painted metal, smooth plastic, rocket, clean, sharp figure, human face, humanoid, animal, head, '
             'four legs, cartoon, anime, toy, text, watermark, blurry legs, cropped')
OVER_PROMPTS = {'flesh': (OVER, OVER_NEG), 'attach': (ATTACH, ATTACH_NEG), 'render': (RENDER, RENDER_NEG),
                'egg': (EGG, EGG_NEG), 'egg2': (EGG2, EGG2_NEG), 'scrap': (SCRAP, SCRAP_NEG),
                'scrapfilm': (SCRAPFILM, SCRAP_NEG), 'milky': (MILKY, MILKY_NEG)}


def sheet(out, dirs, cols=4):
    """A labelled contact sheet of every png in `dirs`, each picture labelled <dir>/<name>."""
    from PIL import Image, ImageDraw
    ps = [p for d in dirs for p in sorted(glob.glob(f'{d}/*.png'))]
    ims = [Image.open(p).convert('RGB') for p in ps]
    w, h = ims[0].size
    rows = (len(ims) + cols - 1) // cols
    s = Image.new('RGB', (cols * w, rows * (h + 28)), (20, 20, 20))
    dr = ImageDraw.Draw(s)
    for i, (p, im) in enumerate(zip(ps, ims)):
        x, y = (i % cols) * w, (i // cols) * (h + 28)
        s.paste(im, (x, y + 28))
        label = os.path.basename(os.path.dirname(p)) + '/' + os.path.basename(p).rsplit('.', 1)[0]
        dr.text((x + 8, y + 6), label, fill=(230, 230, 230), font_size=20)
    s.thumbnail((2400, 2400))
    s.save(out, quality=88)
    print(out)


def load_t2i():
    """Plain SD 1.5 text-to-image, offline, fp16 on the GPU if there is one."""
    os.environ['HF_HOME'] = os.path.abspath(os.environ.get('DREAM_HF', f'{ROOT}/hf'))
    os.environ.setdefault('HF_HUB_OFFLINE', '1')
    import torch
    from diffusers import StableDiffusionPipeline, UniPCMultistepScheduler
    dev = 'cuda' if torch.cuda.is_available() else 'mps' if torch.backends.mps.is_available() else 'cpu'
    dt = torch.float32 if dev == 'cpu' else torch.float16
    pipe = StableDiffusionPipeline.from_pretrained(SD, variant='fp16', torch_dtype=dt, safety_checker=None,
                                                   feature_extractor=None, requires_safety_checker=False)
    pipe.scheduler = UniPCMultistepScheduler.from_config(pipe.scheduler.config)
    pipe = pipe.to(dev)
    pipe.set_progress_bar_config(disable=True)
    return pipe


def main():
    if len(sys.argv) > 1 and sys.argv[1] == '--sheet':
        sp = argparse.ArgumentParser()
        sp.add_argument('--sheet', required=True); sp.add_argument('dirs', nargs='+'); sp.add_argument('--cols', type=int, default=4)
        s = sp.parse_args()
        sheet(s.sheet, s.dirs, s.cols)
        return
    ap = argparse.ArgumentParser()
    ap.add_argument('out')
    ap.add_argument('--looks', default='')
    ap.add_argument('--seeds', default='0,1')
    ap.add_argument('--steps', type=int, default=28)
    ap.add_argument('--guide', type=float, default=7.5)
    ap.add_argument('--size', default='512x640')
    ap.add_argument('--round', default='4')
    ap.add_argument('--over', default='', help='img2img over every png in this dir (round 5)')
    ap.add_argument('--far', default='0.55,0.7', help='--over strengths')
    ap.add_argument('--prompt', default='flesh', choices=list(OVER_PROMPTS), help='--over prompt')
    a = ap.parse_args()
    os.makedirs(a.out, exist_ok=True)
    import torch
    pipe = load_t2i()

    def count(name, text):
        n = len(pipe.tokenizer(text).input_ids)
        print(f'{name}: {n} tokens' + ('  PAST THE 77 CUT' if n > 77 else ''), flush=True)

    if a.over:
        from diffusers import StableDiffusionImg2ImgPipeline
        from PIL import Image
        i2i = StableDiffusionImg2ImgPipeline(**pipe.components)
        prompt, neg = OVER_PROMPTS[a.prompt]
        count(a.prompt, prompt); count(a.prompt + ' neg', neg)
        seeds = list(map(int, a.seeds.split(',')))
        bases = [a.over] if a.over.endswith('.png') else sorted(glob.glob(f'{a.over}/*.png'))
        for s in seeds:
            for p in bases:
                base = Image.open(p).convert('RGB')
                for far in map(float, a.far.split(',')):
                    tag = f'{a.prompt}{int(far * 100)}' + (f'-s{s}' if s else '')
                    path = f'{a.out}/{os.path.basename(p)[:-4]}-{tag}.png'
                    if os.path.exists(path):
                        continue
                    img = i2i(prompt=prompt, negative_prompt=neg, image=base, strength=far,
                              num_inference_steps=a.steps, guidance_scale=a.guide,
                              generator=torch.Generator('cpu').manual_seed(2000 + s)).images[0]
                    img.save(path)
                    print(path, flush=True)
        print('CONCEPTS-DONE', flush=True)
        return
    looks, style, neg = ROUNDS[a.round]
    w, h = map(int, a.size.split('x'))
    seeds = list(map(int, a.seeds.split(',')))
    pick = [k for k in a.looks.split(',') if k] or list(looks)
    count('negative', neg)
    for look in pick:
        count(look, looks[look] + style)
    # Seed-major, so the first pass shows every look once before any look gets its second seed.
    for s in seeds:
        for look in pick:
            path = f'{a.out}/{look}-{s}.png'
            if os.path.exists(path):
                continue
            img = pipe(prompt=looks[look] + style, negative_prompt=neg, width=w, height=h, num_inference_steps=a.steps,
                       guidance_scale=a.guide, generator=torch.Generator('cpu').manual_seed(1000 + s)).images[0]
            img.save(path)
            print(path, flush=True)
    print('CONCEPTS-DONE', flush=True)


if __name__ == '__main__':
    main()
