"""Local SD1.5 world renderer. Only one in-flight render across all tabs."""
import os
import random
os.environ.update(HF_HUB_OFFLINE='1', HF_HUB_DISABLE_PROGRESS_BARS='1')
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Lock
from time import perf_counter
import traceback
import numpy as np
from PIL import Image
from huggingface_hub import hf_hub_download
import torch
from diffusers import AutoencoderTiny, ControlNetModel, StableDiffusionControlNetImg2ImgPipeline, UniPCMultistepScheduler
from diffusers.models.attention_processor import AttnProcessor2_0

W, H = 448, 336
SIZES = {str(w*h*8): (w,h) for w,h in [(W,H), (640,480), (896,672), (1024,768), (448,640), (320,320), (512,512)]}
port = int(os.getenv('BLUD_SKIN_PORT', '5581'))
PROMPT = ('close up of a mob of decaying zombies, rotting latex prosthetic makeup, torn skin, blood and sweat, '
          'dim underexposed 1990s horror film still, grain, dread, live action, practical special effects, '
          'damp surfaces catching the light, dirty red light, deep black shadows, grimy 35mm film photograph')
NEG = 'text, watermark, logo, cartoon, anime, bright daylight, clean, cheerful, frame, border'
SOLDIER_PROMPT = ('infected undead infantryman, military flat top haircut, gaunt face, staring eyes, '
                  'rough mottled corpse skin, dirty sweat, bruised muscular arms, raised blue veins, '
                  'patches of dried blood, scratches, filthy olive drab fatigues, flashlight photograph, '
                  'grainy 1990s horror film still, detailed prosthetic makeup, deep shadows')
SOLDIER_NEG = NEG + (', empty eye sockets, bare skull, bald, mask, helmet, armor, gun, straps, '
                     'pouches, doll, smooth plastic, airbrushed skin, beauty portrait')
# Give the runtime grin an intact lip contour to work with. Leave the
# wide-open faces to the zombie cues and keep one toothier soldier take.
SOLDIER_FACES = {
    'Grim': 'closed mouth, chapped bruised lips pressed together, grim scowl, gaunt weathered cheeks',
    'Stare': 'cold dead stare, thin cracked lips slightly parted, clenched jaw, sunken temples, mottled pallor',
    'Snarl': 'restrained sneer, curled upper lip, glimpse of crooked yellow teeth, furrowed brow',
}
SOLDIER_FACE_PROMPT = ('closeup undead infantryman, dark flat top haircut, {}, bloodshot eyes, '
                       'patches of decayed skin, visible pores, sweat, dried blood, prosthetic makeup, '
                       'harsh frontal flash, grainy 1990s horror film still, deep shadows')
# Keep a single creature in the frame. The bind pose and depth supply
# the anatomy, the prompt supplies the clay finish and the damaged skin.
MAULER_PROMPT = ('grotesque hulking undead cyborg, hunched rippling shoulders, breathing hoses, '
                  'sinewy muscular arms, tiny red eyes, huge gaping black mouth, ivory fangs, '
                  'bruised grey decaying skin, carved muscle striations, veins, rusted metal jaw, '
                  'hand sculpted clay horror maquette, stop motion, dramatic overhead light, deep shadows')
WINDLASS_PROMPT = ('hulking horned biomechanical ogre, twisted knots of muscle, sinews under tension, '
                   'leathery ochre skin, tendons threaded around oily steel pistons, oxidized iron drill arm, '
                   'scarred tusked jaw, jagged teeth, red eyes, detailed hand sculpted clay horror miniature, '
                   'stop motion, deep crevices, dramatic overhead lighting, dirty shadows')
MAULER_NEG = NEG + ', human face, man, clothes, armor, multiple heads, extra limbs, smooth plastic, toy'
BACK_PROMPT = ('rear view from behind, massive biomechanical creature facing away, back of the neck, '
               'twisted back muscles, shoulder blades, scarred leathery russet skin wrapped around oily steel gears, '
               'cables threaded through spine, deep crevices, sculpted horror clay miniature, stop motion, dirty shadows')
BRISTLE_PROMPT = ('hulking biomechanical wild boar ogre, broad flat pig snout with two dark nostrils, '
                  'small red eyes, closed mouth, short tusks at cheeks, interlocked russet muscle and sinew, '
                  'rusty cannon arm, oily machinery, sculpted horror clay miniature, stop motion, deep shadows')
RAKER_PROMPT = ('hulking biomechanical star-nosed mole monster, tiny milky blind eyes, '
                'short fleshy pink tendrils radiating around its nose, wrinkled muzzle, '
                'knotted muscle and stringy sinews, scarred russet hide, oxidized steel cannon arm, '
                'sculpted horror clay miniature, dramatic overhead lighting, deep crevices')
ORB_PROMPT = ('cyclops monster with one large amber eye in the middle of the forehead, small boar snout, '
              'twisted knots of muscle, scarred russet hide, oily steel pistons, oxidized iron cannon arm, '
              'sculpted horror clay miniature, dramatic overhead lighting, deep crevices')
CYCLOPS_PROMPT = ('hulking biomechanical star-nosed mole cyclops, a single amber eye nestled among '
                  'short fleshy pink sensory tendrils, wrinkled muzzle, knotted muscle and sinew, '
                  'scarred russet hide, oxidized iron cannon arm, sculpted horror clay miniature, '
                  'dramatic overhead lighting, deep crevices')
IRIS_FACES = {
    'Sinew': 'raw maroon muscle fibres twisting into the eyelid, exposed sinews',
    'Ivory': 'cracked pale bone ridges, scarred leathery skin, wet red creases',
    'Veins': 'swollen purple veins, translucent pink cartilage, mottled rust skin',
}
MAULER_FACES = {
    'Gums': 'raw gums, crooked yellow fangs, folds of purplish flesh',
    'Scars': 'deep scars, cracked ashen hide, knotted sinews, flared nostrils',
    'Rot': 'necrotic cheek, torn muscle, pitted bruised skin, thick saliva',
}
torch.set_num_threads(3)
torch.set_grad_enabled(False)
if not torch.backends.mps.is_available():
    raise RuntimeError('The local skin generator requires PyTorch MPS on macOS.')
if Path('paths').is_file():
    sd, cn = Path('paths').read_text().splitlines()
else:
    # Only the fp16 weights and configuration files need to be cached.
    def snapshot(repo, filename, revision):
        return str(Path(hf_hub_download(repo, filename, revision=revision, local_files_only=True)).parent)

    sd = snapshot('stable-diffusion-v1-5/stable-diffusion-v1-5', 'model_index.json',
                  '451f4fe16113bff5a5d2269ed5ad43b0592e9a14')
    cn = snapshot('lllyasviel/control_v11f1p_sd15_depth', 'config.json',
                  '539f99181d33db39cf1af2e517cd8056785f0a87')
args = dict(use_safetensors=True, variant='fp16', torch_dtype=torch.float16, local_files_only=True)
control = ControlNetModel.from_pretrained(cn, **args)
tiny = AutoencoderTiny.from_pretrained('madebyollin/taesd', revision='614f76814bbe30edbe2e627ace1c2234c81a2c0e',
                                      use_safetensors=True, torch_dtype=torch.float16, local_files_only=True)
pipe = StableDiffusionControlNetImg2ImgPipeline.from_pretrained(
    sd, controlnet=control, vae=tiny, safety_checker=None, feature_extractor=None, requires_safety_checker=False, **args)
pipe.to('mps')
pipe.set_progress_bar_config(disable=True)
for model in (pipe.unet, control):
    model.set_attn_processor(AttnProcessor2_0())
scheduler = pipe.scheduler = UniPCMultistepScheduler.from_config(pipe.scheduler.config)
mauler_positive, mauler_negative = pipe.encode_prompt(MAULER_PROMPT, 'mps', 1, True, negative_prompt=MAULER_NEG)
windlass_positive = pipe.encode_prompt(WINDLASS_PROMPT, 'mps', 1, False)[0]
creature_prompts = {
    'mauler': (mauler_positive, mauler_negative),
    'windlass': (windlass_positive, mauler_negative),
    'bristle': pipe.encode_prompt(BRISTLE_PROMPT, 'mps', 1, True,
                                  negative_prompt=MAULER_NEG + ', gaping mouth, large teeth, ivory ring, nose ring'),
    'raker': pipe.encode_prompt(RAKER_PROMPT, 'mps', 1, True,
                                negative_prompt=MAULER_NEG + ', large eyes, pig, gaping mouth, large teeth, tusks'),
    'orb': pipe.encode_prompt(ORB_PROMPT, 'mps', 1, True,
                              negative_prompt=MAULER_NEG + ', two eyes, many eyes, gaping mouth, large teeth, nose ring'),
    'cyclops': pipe.encode_prompt(CYCLOPS_PROMPT, 'mps', 1, True,
                                  negative_prompt=MAULER_NEG + ', multiple eyes, pig, tusks, gaping mouth, large teeth'),
    'back': pipe.encode_prompt(BACK_PROMPT, 'mps', 1, True,
                               negative_prompt=MAULER_NEG + ', face, eyes, teeth, mouth, front view, portrait'),
}
iris_faces = {
    label: pipe.encode_prompt('close up of a star-nosed mole cyclops, single staring amber eye with a slit pupil '
                              'in the center of a ring of fleshy sensory tendrils, ' + cue + ', '
                              'hand sculpted clay horror miniature, dramatic overhead light, deep shadows',
                              'mps', 1, False)[0]
    for label, cue in IRIS_FACES.items()
}
mauler_faces = {
    label: pipe.encode_prompt('close up snarling monster face, ' + cue + ', huge black maw, sharp fangs, '
                              'glowing red eyes, bruised grey skin, iron jaw, hand sculpted clay horror maquette, '
                              'dramatic overhead light, deep shadows', 'mps', 1, False)[0]
    for label, cue in MAULER_FACES.items()
}
soldier_positive, soldier_negative = pipe.encode_prompt(SOLDIER_PROMPT, 'mps', 1, True, negative_prompt=SOLDIER_NEG)
soldier_face_negative = pipe.encode_prompt(
    SOLDIER_NEG + ', screaming, wide open mouth, huge teeth, bleeding gums', 'mps', 1, False)[0]
soldier_faces = {
    label: pipe.encode_prompt(SOLDIER_FACE_PROMPT.format(cue), 'mps', 1, False)[0]
    for label, cue in SOLDIER_FACES.items()
}
positive, negative = pipe.encode_prompt(PROMPT, 'mps', 1, True, negative_prompt=NEG)
# One design suggestion per close-up. The open take stays closest to the
# first pass. Eye/feature takes push harder but share the same film treatment.
FACE_CUES = {
    'Open': ('a decaying zombie, distinctive facial features', 3.5),
    'Red eyes': ('glowing red eyes, bright red pupils staring from a decaying zombie face', 6.5),
    'Clouded eyes': ('milky white eyes, blind stare, cloudy corneas on a zombie face', 6.0),
    'One eye': ('one staring human eye, other eye scarred shut, asymmetric zombie face', 5.5),
    'Snarl': ('snarling zombie face, curled lip, exposed jagged fangs', 5.5),
    'Stitches': ('zombie face with thick black sutures across the mouth, stitched lips', 5.5),
}
FACE_PROMPT = ('close up of {}, rotting latex prosthetic makeup, torn skin, blood and sweat, '
               'underexposed horror film still, live action, practical effects, deep shadows, grimy 35mm photograph')
portraits = {
    label: (pipe.encode_prompt(FACE_PROMPT.format(cue), 'mps', 1, False)[0], scale)
    for label, (cue, scale) in FACE_CUES.items()
}


def shuffled_cues(choices):
    # Requests are serialized by gate. Avoid repeating the last take on reshuffle.
    last = None
    labels = list(choices)
    while True:
        random.shuffle(labels)
        if labels[0] == last:
            labels[0], labels[1] = labels[1], labels[0]
        yield from labels
        last = labels[-1]


face_cues = shuffled_cues(FACE_CUES)
mauler_cues = shuffled_cues(MAULER_FACES)
iris_cues = shuffled_cues(IRIS_FACES)
soldier_cues = shuffled_cues(SOLDIER_FACES)
original = pipe.get_timesteps


def two_steps(count, strength, device):
    # Match the 24-step img2img noise level, then shorten only the denoising tail.
    ticks, n = original(count, strength, device)
    assert n == 13 and int(ticks[0]) == 541
    start = count - n
    times = torch.tensor([541, 270])
    a = scheduler.alphas_cumprod.cpu()
    sigmas = ((1 - a) / a).sqrt()[times]
    scheduler.timesteps = torch.cat([scheduler.timesteps[:start], times.to(device)])
    scheduler.sigmas = torch.cat([scheduler.sigmas[:start], sigmas, scheduler.sigmas[-1:]])
    scheduler.num_inference_steps = len(scheduler.timesteps)
    scheduler.set_begin_index(start)
    return scheduler.timesteps[start:], 2


pipe.get_timesteps = two_steps


@torch.inference_mode()
def render(rgb, depth, cue=None, soldier=False, mauler=False):
    gen = torch.Generator('cpu').manual_seed(random.randrange(2**31) if cue or soldier or mauler else 37)
    if mauler:
        # More denoising steps than the live two-step world preview. Keep
        # depth tight on the body, loosen it for the separate mouth study.
        pipe.get_timesteps = original
        try:
            creature_pos, creature_neg = creature_prompts[mauler]
            faces = iris_faces if mauler == 'cyclops' else mauler_faces
            return pipe(prompt_embeds=faces[cue] if cue else creature_pos,
                        negative_prompt_embeds=creature_neg, image=rgb, control_image=depth,
                        strength=.64 if cue else .57, controlnet_conditioning_scale=.79 if cue else .96,
                        num_inference_steps=16, guidance_scale=7.5, generator=gen).images[0]
        finally:
            pipe.get_timesteps = two_steps
    if cue and rgb.size == (512, 512):
        # The gate serializes requests. Give the small face crop a longer
        # denoising pass and enough freedom to change the expression.
        pipe.get_timesteps = original
        try:
            embedding = soldier_faces[cue] if soldier else portraits[cue][0]
            return pipe(prompt_embeds=embedding, negative_prompt_embeds=soldier_face_negative if soldier else negative,
                        image=rgb, control_image=depth, strength=0.69, controlnet_conditioning_scale=0.66,
                        num_inference_steps=16, guidance_scale=7.5, generator=gen).images[0]
        finally:
            pipe.get_timesteps = two_steps
    embedding, guidance = portraits[cue] if cue else (soldier_positive if soldier else positive, 7.)
    # Same noise as the reference experiment, including its discarded posterior sample.
    torch.randn((1, 4, rgb.height // 8, rgb.width // 8), dtype=torch.float16, generator=gen)
    return pipe(prompt_embeds=embedding, negative_prompt_embeds=soldier_negative if soldier else negative,
                image=rgb, control_image=depth,
                strength=0.55, controlnet_conditioning_scale=0.9, num_inference_steps=24,
                guidance_scale=guidance, generator=gen).images[0]


def studio_eyes(rgb, offset, cue):
    # The two-step model tends to keep black sockets even on eye prompts.
    # Only the fixed frontal studio crop has a predictable eye line. Seed
    # soft highlights there before diffusion, never on the final texture.
    if offset is None or cue not in ('Red eyes', 'Clouded eyes', 'One eye'):
        return rgb
    y, x = np.ogrid[:320, :320]
    red = cue == 'Red eyes'
    color = (255, 32, 12) if red else (215, 221, 193)
    image = rgb.copy()
    for side in (-1, 1) if cue != 'One eye' else (random.choice((-1, 1)),):
        cx = 160 + offset + side * 18
        # Find the darkest part of each socket. Skip already lit features.
        window = rgb[126:154, cx-10:cx+10].mean(axis=2)
        weights = np.maximum(0, 85 - window)
        if weights.mean() < 12:
            continue
        dx = x - (cx - 10 + np.average(np.arange(20), weights=weights.sum(axis=0)))
        dy = y - (126 + np.average(np.arange(28), weights=weights.sum(axis=1)))
        radius = (dx / 10)**2 + (dy / 8)**2
        strength = np.exp(-radius * (1.25 if red else 0.85))
        tint = np.minimum(255, color + 150 * np.exp(-radius[..., None] * 8))
        image[:] = image + (tint - image) * strength[..., None]
    return image


def from_game(body, width, height, cue=None, offset=None, soldier=False, mauler=False):
    # Each pixel carries sRGB and a float inverse view distance, in metres^-1.
    rows = np.frombuffer(body, dtype=[('rgba','u1',4), ('inv','<f4')]).reshape(height,width)
    z = rows['inv']
    near = max(float(np.percentile(z, 99.5)), .12)
    depth = Image.fromarray(np.clip(z * (245 / near), 0, 255).astype('uint8')).convert('RGB')
    rgb = Image.fromarray(studio_eyes(rows['rgba'][:, :, :3], offset, cue))
    result = render(rgb, depth, cue, soldier, mauler)
    return result.convert('RGBA').tobytes()


gate = Lock()
origin = f'http://127.0.0.1:{port}'
creature_paths = {'/' + name for name in creature_prompts}


class Handler(BaseHTTPRequestHandler):
    def reply(self, status, body=b'', cue=None):
        self.send_response(status)
        self.send_header('Access-Control-Allow-Origin', origin)
        self.send_header('Access-Control-Allow-Methods', 'POST')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type, X-Studio-Offset')
        if cue:
            self.send_header('Access-Control-Expose-Headers', 'X-Face-Cue')
            self.send_header('X-Face-Cue', cue)
        self.send_header('Content-Type', 'application/octet-stream')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        self.reply(204 if self.headers.get('Origin') == origin else 403)

    def do_POST(self):
        if (self.path not in creature_paths | {'/world', '/soldier'} or self.headers.get('Origin') != origin or
                self.headers.get('Host') != f'127.0.0.1:{port+1}' or
                self.headers.get('Content-Type') != 'application/octet-stream' or
                self.headers.get('Content-Length') not in SIZES):
            return self.reply(403)
        soldier = self.path == '/soldier'
        mauler = self.path[1:] if self.path in creature_paths else None
        width, height = SIZES[self.headers['Content-Length']]
        if mauler and (width, height) in ((320, 320), (448, 640)):
            return self.reply(403)
        if soldier and width not in (512, 640, 896, 1024):
            return self.reply(403)
        if not gate.acquire(False):
            return self.reply(429)
        try:
            self.connection.settimeout(5)
            data = self.rfile.read(width * height * 8)
            start = perf_counter()
            cue = next(face_cues) if (width, height) == (320, 320) else None
            if width == 512:
                choices = iris_cues if mauler == 'cyclops' else mauler_cues
                cue = next(choices if mauler else soldier_cues if soldier else face_cues)
            shift = self.headers.get('X-Studio-Offset')
            offset = int(shift) if cue and shift in {str(i) for i in range(-32, 33, 8)} else None
            pixels = from_game(data, width, height, cue, offset, soldier, mauler)
            print('render ms', round(1000 * (perf_counter() - start)), flush=True)
            self.reply(200, pixels, cue)
        except Exception:
            traceback.print_exc()
            self.reply(500)
        finally:
            gate.release()


if __name__ == '__main__':
    # Reuse the original reference check when the optional study is installed.
    def sample(key, resample):
        return Image.open(f'separate/06-{key}.png').convert('RGB').resize((W,H), resample)
    if Path('short/448-2-06-world.png').is_file():
        image = render(sample('world', Image.Resampling.LANCZOS), sample('depth', Image.Resampling.BICUBIC))
        ref = Image.open('short/448-2-06-world.png').convert('RGB')
        error = np.abs(np.asarray(image, dtype=float) - np.asarray(ref)).mean()
        print('Reference MAE', error, flush=True)
        assert error < .5
    else:
        blank = Image.new('RGB', (W, H), (96, 96, 96))
        render(blank, blank)
    server = ThreadingHTTPServer(('127.0.0.1', port+1), Handler)
    print(f'Ready at 127.0.0.1:{port+1}', flush=True)
    server.serve_forever()
