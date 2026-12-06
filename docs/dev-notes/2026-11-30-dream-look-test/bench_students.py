# docs/dev-notes/2026-11-30-dream-look-test/bench_students.py
#
# HOW FAST COULD A DISTILLED STUDENT RUN HERE? (2026-12-01.) Before any training is paid for: how long one step of
# a cut-down Stable Diffusion 1.5 U-Net takes on this machine. A network's speed does not depend on its weights, so
# every shape below is built UNTRAINED from SD 1.5's own configuration (nothing is downloaded) and timed. Each
# shape is one a student could be distilled into; "keeps" says whether the blocks that remain could start from
# SD 1.5's own weights (block removal, the BK-SDM way) or not (a narrower network cannot).
#
# The step is timed with what the student would be fed: the frame's latent and its depth joined to the noise at the
# input (9 channels, the InstructPix2Pix way, no ControlNet), and a fixed look embedding in place of a text encoder
# (77 x 768, the same cost as a prompt). The tiny autoencoder (TAESD) is timed beside it for the whole picture.
#
# RUN IT WITH NOTHING ELSE ON THE GPU. Two runs beside another session's painting and headless game were wrong by up
# to three times and inconsistent (a cut-down shape "slower" than the full model); even clean runs move by about 20%.
#
#   .lab-tmp/dream/venv/bin/python docs/dev-notes/2026-11-30-dream-look-test/bench_students.py .lab-tmp/dream [--runs 20]
import os
import sys
import time

ROOT = sys.argv[1]
RUNS = int(sys.argv[sys.argv.index('--runs') + 1]) if '--runs' in sys.argv else 20
os.environ['HF_HOME'] = os.path.abspath(os.environ.get('DREAM_HF', f'{ROOT}/hf'))
os.environ.setdefault('HF_HUB_OFFLINE', '1')
import torch
from diffusers import AutoencoderTiny, UNet2DConditionModel

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from look_tables import SD

dev = 'cuda' if torch.cuda.is_available() else 'mps' if torch.backends.mps.is_available() else 'cpu'
DT = torch.float32 if dev == 'cpu' else torch.float16
sync = (lambda: torch.mps.synchronize()) if dev == 'mps' else (lambda: torch.cuda.synchronize()) if dev == 'cuda' else (lambda: None)
base = dict(UNet2DConditionModel.load_config(SD, subfolder='unet'))
base['in_channels'] = 9
CA, DN, UP_CA, UP = 'CrossAttnDownBlock2D', 'DownBlock2D', 'CrossAttnUpBlock2D', 'UpBlock2D'

# name, keeps SD 1.5's weights in what remains?, changes to SD 1.5's configuration
SHAPES = [
    ('SD 1.5 as it is', 'all', {}),
    ('one block a level (was two)', 'yes', {'layers_per_block': 1}),
    ('  + no middle block (BK-SDM-Small)', 'yes', {'layers_per_block': 1, 'mid_block_type': None}),
    ('  + no attention at the top level', 'yes', {'layers_per_block': 1, 'mid_block_type': None,
                                                  'down_block_types': (DN, CA, CA, DN), 'up_block_types': (UP, UP_CA, UP_CA, UP)}),
    ('  + attention only at the deepest two', 'yes', {'layers_per_block': 1, 'mid_block_type': None,
                                                      'down_block_types': (DN, DN, CA, DN), 'up_block_types': (UP, UP_CA, UP, UP)}),
    ('BK-SDM-Tiny: three levels, attention at each', 'yes', {'layers_per_block': 1, 'mid_block_type': None,
                                                           'block_out_channels': (320, 640, 1280),
                                                           'down_block_types': (CA, CA, CA), 'up_block_types': (UP_CA, UP_CA, UP_CA)}),
    ('  the same without top-level attention', 'yes', {'layers_per_block': 1, 'mid_block_type': None,
                                                   'block_out_channels': (320, 640, 1280),
                                                   'down_block_types': (DN, CA, CA), 'up_block_types': (UP_CA, UP_CA, UP)}),
    ('half as wide, two blocks a level', 'no', {'block_out_channels': (160, 320, 640, 640), 'attention_head_dim': 8}),
    ('half as wide, one block, no top attention', 'no', {'block_out_channels': (160, 320, 640, 640), 'attention_head_dim': 8,
                                                         'layers_per_block': 1, 'mid_block_type': None,
                                                         'down_block_types': (DN, CA, CA, DN), 'up_block_types': (UP, UP_CA, UP_CA, UP)}),
]
SIZES = [(384, 288), (320, 240), (256, 192)]


def timed(fn):
    for _ in range(3): fn()
    sync()
    ms = []
    for _ in range(RUNS):
        t = time.perf_counter(); fn(); sync(); ms.append((time.perf_counter() - t) * 1000)
    return min(ms)   # the quickest run: another job on the GPU only ever adds time


tae = AutoencoderTiny.from_pretrained('madebyollin/taesd', torch_dtype=DT).to(dev).eval()
look = torch.randn(1, 77, 768, device=dev, dtype=DT)
step = torch.tensor([999], device=dev)
print(f'{dev}, quickest of {RUNS} runs, ms. Sizes: ' + ', '.join(f'{w}x{h}' for w, h in SIZES))
with torch.no_grad():
    codec = []
    for w, h in SIZES:
        px, lat = torch.randn(1, 3, h, w, device=dev, dtype=DT), torch.randn(1, 4, h // 8, w // 8, device=dev, dtype=DT)
        codec.append(timed(lambda: tae.encode(px)) + timed(lambda: tae.decode(lat)))
    print(f'{"tiny autoencoder, in and out":44s} {"":>6s} {"":>5s} ' + ' '.join(f'{c:7.1f}' for c in codec))
    print(f'{"U-Net shape":44s} {"M wts":>6s} {"keeps":>5s} ' + ' '.join(f'{f"{w}x{h}":>7s}' for w, h in SIZES) + '   whole picture at each size')
    for name, keeps, change in SHAPES:
        net = UNet2DConditionModel.from_config({**base, **change}).to(dev, DT).eval()
        weights = sum(p.numel() for p in net.parameters()) / 1e6
        ms = []
        for w, h in SIZES:
            x = torch.randn(1, 9, h // 8, w // 8, device=dev, dtype=DT)
            ms.append(timed(lambda: net(x, step, encoder_hidden_states=look).sample))
        print(f'{name:44s} {weights:6.0f} {keeps:>5s} ' + ' '.join(f'{m:7.1f}' for m in ms)
              + '   ' + ' '.join(f'{m + c:5.0f}' for m, c in zip(ms, codec)), flush=True)
        del net
