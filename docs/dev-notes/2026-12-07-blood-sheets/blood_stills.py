# Blood look diagnostic: the lab's spray captures through SD1.5 img2img + depth ControlNet (after look_test.py).
import os, sys, time
ROOT, CAP = sys.argv[1], sys.argv[2]
os.environ['HF_HOME'] = os.path.expanduser('~/.cache/blud-sd/hf')
import numpy as np, torch
from diffusers import ControlNetModel, StableDiffusionControlNetImg2ImgPipeline, UniPCMultistepScheduler
from PIL import Image
from transformers import pipeline
SD, CN, DEPTH = 'stable-diffusion-v1-5/stable-diffusion-v1-5', 'lllyasviel/control_v11f1p_sd15_depth', 'depth-anything/Depth-Anything-V2-Small-hf'
W, H, STEPS = 640, 480, 24
PROMPT = ('thick glossy fake blood flung through the air, viscous corn syrup stage blood, stringy stretched liquid membranes '
          'and ligaments, translucent thin sheets with holes, bright sharp specular highlights, wet shiny, dark thick cores, '
          'high speed macro photograph, practical effects from a 1980s horror film, dark background')
NEG = 'text, watermark, cartoon, anime, matte, dry, powder, smoke, fabric, cloth, petals, flowers, meat, organs, face, person'
# frame: crop box (x0, y0, x1, y1) in the 800x600 capture
FRAMES = {'baseline-mid': (120, 150, 520, 450), 'dense-mid': (120, 150, 520, 450), 'dense-landing': (60, 300, 460, 600),
          'dense-curl-landing': (60, 300, 460, 600), 'crossing-dense': (200, 150, 600, 450)}
# look: (strength, depth hold, seed)
LOOKS = {'hold': (0.5, 1.0, 7), 'loose': (0.72, 0.6, 7), 'free': (1.0, 0.0, 19)}
dev = 'mps' if torch.backends.mps.is_available() else 'cpu'
depth_of = pipeline('depth-estimation', model=DEPTH, device=dev)
cn = ControlNetModel.from_pretrained(CN, variant='fp16', torch_dtype=torch.float16)
pipe = StableDiffusionControlNetImg2ImgPipeline.from_pretrained(SD, controlnet=cn, variant='fp16', torch_dtype=torch.float16,
        safety_checker=None, feature_extractor=None, requires_safety_checker=False)
pipe.scheduler = UniPCMultistepScheduler.from_config(pipe.scheduler.config)
pipe = pipe.to(dev); pipe.enable_attention_slicing(); pipe.set_progress_bar_config(disable=True)
rows = []
for name, box in FRAMES.items():
    src = Image.open(f'{CAP}/{name}.png').convert('RGB').crop(box).resize((W, H), Image.LANCZOS)
    depth = depth_of(src)['depth'].convert('RGB').resize((W, H))
    tiles = [np.asarray(src)]
    for k, (strength, hold, seed) in LOOKS.items():
        if k == 'free' and name not in ('dense-mid', 'dense-landing'):
            tiles.append(np.zeros((H, W, 3), np.uint8)); continue
        t0 = time.time()
        img = pipe(prompt=PROMPT, negative_prompt=NEG, image=src, control_image=depth, strength=strength,
                   controlnet_conditioning_scale=hold, num_inference_steps=STEPS, guidance_scale=7.5,
                   generator=torch.Generator('cpu').manual_seed(seed)).images[0]
        img.save(f'{ROOT}/out/{name}-{k}.png'); tiles.append(np.asarray(img))
        print(f'{name} {k}: {time.time() - t0:.0f} s', flush=True)
    src.save(f'{ROOT}/out/{name}-src.png'); depth.save(f'{ROOT}/out/{name}-depth.png')
    rows.append(np.concatenate(tiles, 1))
    Image.fromarray(np.concatenate(rows, 0)).save(f'{ROOT}/sheet.jpg', quality=90)
print('done')
