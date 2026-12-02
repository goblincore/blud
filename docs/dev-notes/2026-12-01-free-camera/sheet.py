"""Side-by-side sheet: the same replayed frames drawn by two builds (before | after), from sdf-demo-behind-sheet.mjs.

    python3 docs/dev-notes/2026-12-01-free-camera/sheet.py <beforeDir> <afterDir> <out.png> [frame,frame,...]

Without a frame list it takes the frames where the after build drew more of the bodies behind the player than the
before build did (behind.jsonl), up to six. Each row: before | after, labelled with the frame and the counts.
"""
import json, sys
from pathlib import Path
from PIL import Image, ImageDraw

before, after, out = Path(sys.argv[1]), Path(sys.argv[2]), sys.argv[3]
rows = lambda d: {r["frame"]: r for r in map(json.loads, (d / "behind.jsonl").read_text().splitlines())}
b, a = rows(before), rows(after)
if len(sys.argv) > 4:
    frames = [int(f) for f in sys.argv[4].split(",")]
else:
    frames = [f for f in sorted(a) if f in b and a[f]["behindDrawn"] > b[f]["behindDrawn"]][:6]
W, H, S = 400, 300, 26
sheet = Image.new("RGB", (2 * W, len(frames) * (H + S) + S), "black")
d = ImageDraw.Draw(sheet)
d.text((8, 6), "BEFORE (culls on, sim and draw share one view)", fill="white")
d.text((W + 8, 6), "AFTER (sim from the player's view, draw from the capture camera)", fill="white")
for i, f in enumerate(frames):
    y = S + i * (H + S)
    for j, (src, r) in enumerate(((before, b[f]), (after, a[f]))):
        sheet.paste(Image.open(src / f"f{f:06d}.png").convert("RGB").resize((W, H)), (j * W, y + S))
        d.text((j * W + 8, y + 6), f"frame {f}, looking behind: {r['behindDrawn']} of {r['behind']} bodies behind drawn", fill="yellow")
sheet.save(out)
print(out, frames)
