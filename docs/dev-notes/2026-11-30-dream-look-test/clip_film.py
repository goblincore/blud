# docs/dev-notes/2026-11-30-dream-look-test/clip_film.py
#
# THE STEADY CLIP AS A FILM (2026-12-02): steady_clip.py's arms side by side, each with its name and its "changed
# beyond the motion" number, as one mp4 (needs ffmpeg on the path).
#
#   python docs/dev-notes/2026-11-30-dream-look-test/clip_film.py <clip dir> <film.mp4> <arm,arm,...> \
#     [--cols 3] [--fps 15] [--cell 384x288]
import json
import os
import subprocess
import sys
import tempfile

from PIL import Image, ImageDraw

DIR, FILM, ARMS = sys.argv[1], sys.argv[2], sys.argv[3].split(',')
arg = lambda name, default: type(default)(sys.argv[sys.argv.index(name) + 1]) if name in sys.argv else default
COLS, FPS = arg('--cols', 3), arg('--fps', 15)
CW, CH = map(int, arg('--cell', '384x288').split('x'))
report = json.load(open(f'{DIR}/clip.json'))
n = min(len(os.listdir(f'{DIR}/{a}')) for a in ARMS)
rows = -(-len(ARMS) // COLS)
with tempfile.TemporaryDirectory() as tmp:
    for i in range(n):
        sheet = Image.new('RGB', (COLS * CW, rows * CH))
        draw = ImageDraw.Draw(sheet)
        for j, a in enumerate(ARMS):
            x, y = (j % COLS) * CW, (j // COLS) * CH
            sheet.paste(Image.open(f'{DIR}/{a}/{i:04d}.jpg').convert('RGB').resize((CW, CH), Image.LANCZOS), (x, y))
            label = f'{a}  {report[a]["steady"]:.3f}'
            draw.rectangle((x, y, x + 8 + 7 * len(label), y + 16), fill=(0, 0, 0))
            draw.text((x + 4, y + 2), label, fill=(255, 255, 0))
        sheet.save(f'{tmp}/{i:04d}.png')
    subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-framerate', str(FPS), '-i', f'{tmp}/%04d.png', '-c:v', 'libx264',
                    '-pix_fmt', 'yuv420p', '-crf', '16', FILM], check=True)
print('FILM', FILM, n, 'frames', f'{COLS * CW} x {rows * CH}')
