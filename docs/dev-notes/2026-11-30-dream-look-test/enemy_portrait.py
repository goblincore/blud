# docs/dev-notes/2026-11-30-dream-look-test/enemy_portrait.py
#
# A REFERENCE PICTURE OF AN ENEMY (2026-12-02), for steady_clip.py's `ref` arm. The teacher paints an enemy as a
# different creature on every frame. A reference picture, fed to SD 1.5 beside the prompt (IP-Adapter), steers
# every painting of the enemy toward ONE creature. This makes candidates for that picture: it takes the captured
# frame where an enemy stands largest, cuts a square round it, paints the square with the look's own teacher
# (16 steps under the depth ControlNet, as teach_pairs.py does, several seeds), and lays each painting over plain
# grey outside the enemy's outline, so the reference is the creature and not the room behind it.
#
#   .lab-tmp/dream/venv/bin/python docs/dev-notes/2026-11-30-dream-look-test/enemy_portrait.py .lab-tmp/dream \
#     <frames dir> --out <dir> [--look flesh] [--frame <file>] [--id <actor id>] [--seeds 4] [--steps 16]
#     [--part body|head] [--kind <character>] [--ref <picture>] [--ref-scale 0.6] [--strength <the look's own>]
#
# --part head makes a portrait of THE HEAD ALONE (views.jsonl's `head` discs), for steady_clip.py's --ref-head: the
# body's portrait is mostly flesh, and a face needs a picture of a face. --ref steers these paintings toward a
# picture already chosen (the body's portrait), so the head belongs to the same creature. --kind keeps to one
# character ('soldier', 'flayer', ...: views.jsonl's `kind`), for ONE PORTRAIT A TYPE OF ENEMY (steady_clip.py's
# --ref-heads <dir> takes <dir>/<kind>.png). --strength paints further from the game's own picture.
#
# <frames dir> holds views.jsonl with `bodies` (scripts/sdf-demo-views.mjs). Writes <out>/portrait-<k>.png
# (512 x 512, on grey), <out>/painted-<k>.png (the whole square as painted) and <out>/sheet.jpg (the game's square,
# then the portraits).
import json
import os
import sys

ROOT, FRAMES = sys.argv[1], sys.argv[2]
arg = lambda name, default: type(default)(sys.argv[sys.argv.index(name) + 1]) if name in sys.argv else default
OUT, LOOK, FRAME, ID, SEEDS, STEPS = arg('--out', 'portrait'), arg('--look', 'flesh'), arg('--frame', ''), arg('--id', -1), arg('--seeds', 4), arg('--steps', 16)
PART, REF, REF_SCALE, KIND, OWN_STRENGTH = arg('--part', 'body'), arg('--ref', ''), arg('--ref-scale', 0.6), arg('--kind', ''), arg('--strength', 0.0)
KEY, ROOM = ('head', 1.15) if PART == 'head' else ('discs', 1.3)      # which discs, and how much room round them
os.environ['HF_HOME'] = os.path.abspath(os.environ.get('DREAM_HF', f'{ROOT}/hf'))
import torch
import torch.nn.functional as F
from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from look_tables import CN, DEPTH, LOOKS, NEG, SD

S = 512
dev = 'cuda' if torch.cuda.is_available() else 'mps' if torch.backends.mps.is_available() else 'cpu'
DT = torch.float32 if dev == 'cpu' else torch.float16
PROMPT, STRENGTH, HOLD, SEED = LOOKS[LOOK]
if OWN_STRENGTH: STRENGTH = OWN_STRENGTH

# The body to portray: the one asked for, else the one whose discs reach furthest across a frame.
views = [json.loads(line) for line in open(f'{FRAMES}/views.jsonl')]
found = [(v, b) for v in views for b in v.get('bodies', []) if (not FRAME or v['file'] == FRAME) and (ID < 0 or b['id'] == ID) and (not KIND or b.get('kind') == KIND) and b.get(KEY)]
if not found: sys.exit('no such body in views.jsonl')
extent = lambda d: max(v + r for v, r in zip(d[1::3], d[2::3])) - min(v - r for v, r in zip(d[1::3], d[2::3]))
view, body = max(found, key=lambda vb: extent(vb[1][KEY]))
img = Image.open(f'{FRAMES}/{view["file"]}').convert('RGB')
w, h = img.size
u, v, r = (body[KEY][k::3] for k in range(3))
x0, x1 = min(a * w - c * h for a, c in zip(u, r)), max(a * w + c * h for a, c in zip(u, r))
y0, y1 = min(a * h - c * h for a, c in zip(v, r)), max(a * h + c * h for a, c in zip(v, r))
side = min(max(x1 - x0, y1 - y0) * ROOM, w, h)                # a square round it, a little room to spare
cx, cy = min(max((x0 + x1) / 2, side / 2), w - side / 2), min(max((y0 + y1) / 2, side / 2), h - side / 2)
box = (cx - side / 2, cy - side / 2, cx + side / 2, cy + side / 2)
src = img.crop(tuple(round(b) for b in box)).resize((S, S), Image.LANCZOS)
print(f'{view["file"]} body {body["id"]} ({body.get("kind", "?")}): a square of {side:.0f} of {w} x {h} pixels', flush=True)

# The body's outline inside the square, soft-edged.
ys, xs = torch.meshgrid(torch.arange(S).float() + 0.5, torch.arange(S).float() + 0.5, indexing='ij')
mask = torch.zeros((S, S))
for a, b, c in zip(u, v, r):
    px, py, pr = (a * w - box[0]) * S / side, (b * h - box[1]) * S / side, c * h * S / side
    mask = torch.maximum(mask, ((xs - px) ** 2 + (ys - py) ** 2 <= pr ** 2).float())
mask = F.avg_pool2d(mask[None, None], 15, 1, 7)[0, 0]
alpha = Image.fromarray((mask.numpy() * 255).round().astype('uint8'))

from diffusers import ControlNetModel, StableDiffusionControlNetImg2ImgPipeline, UniPCMultistepScheduler
from transformers import pipeline

depth = pipeline('depth-estimation', model=DEPTH, device=dev)(src)['depth'].convert('RGB').resize((S, S))
pipe = StableDiffusionControlNetImg2ImgPipeline.from_pretrained(
    SD, controlnet=ControlNetModel.from_pretrained(CN, variant='fp16', torch_dtype=DT), variant='fp16', torch_dtype=DT,
    safety_checker=None, feature_extractor=None, requires_safety_checker=False)
pipe.scheduler = UniPCMultistepScheduler.from_config(pipe.scheduler.config)
pipe = pipe.to(dev)
pipe.set_progress_bar_config(disable=True)
extra = {}
if REF:
    pipe.load_ip_adapter('h94/IP-Adapter', subfolder='models', weight_name='ip-adapter-plus_sd15.safetensors')
    pipe.set_ip_adapter_scale(REF_SCALE)
    extra = dict(ip_adapter_image=Image.open(REF).convert('RGB'))

os.makedirs(OUT, exist_ok=True)
grey = Image.new('RGB', (S, S), (127, 127, 127))
sheet = Image.new('RGB', (S * (SEEDS + 1), S * 2))
sheet.paste(src, (0, 0))
sheet.paste(Image.composite(src, grey, alpha), (0, S))
for k in range(SEEDS):
    pic = pipe(prompt=PROMPT, negative_prompt=NEG, image=src, control_image=depth, strength=STRENGTH, controlnet_conditioning_scale=HOLD,
               num_inference_steps=STEPS, guidance_scale=7.0, generator=torch.Generator('cpu').manual_seed(SEED + k), **extra).images[0]
    pic.save(f'{OUT}/painted-{k}.png')
    Image.composite(pic, grey, alpha).save(f'{OUT}/portrait-{k}.png')
    sheet.paste(pic, (S * (k + 1), 0))
    sheet.paste(Image.composite(pic, grey, alpha), (S * (k + 1), S))
    print(f'portrait {k}', flush=True)
sheet.resize((sheet.width // 2, sheet.height // 2), Image.LANCZOS).save(f'{OUT}/sheet.jpg', quality=90)
print('PORTRAITS done', OUT)
