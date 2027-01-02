"""Contact sheet: wound-look-sheet.py out.jpg <columns> <cell px> label=path [label=path ...]; crops each still to its middle square."""
import sys
from PIL import Image, ImageDraw
out, cols, cell, items = sys.argv[1], int(sys.argv[2]), int(sys.argv[3]), [a.split('=', 1) for a in sys.argv[4:]]
rows = -(-len(items) // cols)
sheet = Image.new('RGB', (cols * cell, rows * (cell + 20)), (18, 18, 18))
draw = ImageDraw.Draw(sheet)
for i, (label, path) in enumerate(items):
    x, y = (i % cols) * cell, (i // cols) * (cell + 20)
    im = Image.open(path).convert('RGB'); w, h = im.size; s = int(min(w, h) * 0.86)
    im = im.crop(((w - s) // 2, (h - s) // 2, (w + s) // 2, (h + s) // 2)).resize((cell, cell), Image.LANCZOS)
    sheet.paste(im, (x, y + 20)); draw.text((x + 6, y + 4), label, fill=(235, 235, 235))
sheet.save(out, quality=90)
