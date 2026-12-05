# docs/dev-notes/2026-12-03-trooper/warp.py
#
# A MALFORMED TROOPER FOR SD TO PAINT ON (2026-12-04). The owner picked "warp the whole body" after the tumour round,
# where growths stuck on a clean body read as berry clusters on a plain man. Instead the BODY is deformed, in the SDF
# itself: trooper.blob copied, every mirrored arm and leg prim split into its own left and right copy (`side=l|r`)
# at different sizes, deformities added as blended flesh (wide `blend=`, so it fuses like goo rather than stacking
# spheres), and the METAL added as real shapes, so SD paints pipes and plates that are there instead of inventing
# them: pipes are thin `bar`s with a `tip=`, plate shards are flattened `hard` blobs (no blend: a crisp edge).
# Concept scaffolds only: never registered, never shipped.
#
#   python3 docs/dev-notes/2026-12-03-trooper/warp.py <out dir>
#   SKIN_BLOB=<out>/warp-<n>.blob npx tsx docs/dev-notes/2026-12-01-generated-skins/skin-views.ts trooper <views>/w<n> body
# (+x is the body's LEFT, the picture's right in the front view; offsets are in the bone's frame.)
import os
import re
import sys

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', '..')
SRC = open(os.path.join(ROOT, 'src/lab/sdf-zombie/characters/trooper.blob')).read()


def split_sides(src, l_scale, r_scale):
    """Each `... mirror` arm/leg line becomes a side=l and a side=r line, radii scaled per side and limb."""
    out = []
    for line in src.splitlines():
        m = re.match(r'^(\s*)(blob|bar)\s+(arm|leg)\s+(.*)\smirror(\s.*)?$', line)
        if not m:
            out.append(line); continue
        ind, kind, limb, mid, tail = m.group(1), m.group(2), m.group(3), m.group(4), m.group(5) or ''
        for side, sc in (('l', l_scale[limb]), ('r', r_scale[limb])):
            body = re.sub(r'\b(r2?)=([0-9.]+)', lambda q: f'{q.group(1)}={float(q.group(2)) * sc:.4f}', mid)
            out.append(f'{ind}{kind} {limb} {body} side={side}{tail}')
    return '\n'.join(out)


def add_to_body(src, extra):
    """Append prims at the end of the `body` block (before `bones`)."""
    i = src.index('\nbones\n')
    return src[:i] + '\n  # ---- warp.py: deformities and metal ----\n' + extra.strip('\n') + '\n' + src[i:]


PIPE = 'r=0.016 hard'
VARIANTS = {
    # 1. THE CLUB ARM: the right arm swollen into a fused club of flesh twice its size, the left withered; the hump
    #    slid over the right shoulder and swallowing that side of the neck; pipes out of the left shoulder blade; a
    #    shard of his old chest plate sunk into the left breast.
    1: ({'arm': 0.75, 'leg': 1.0}, {'arm': 1.55, 'leg': 1.08}, '''
  blob arm on forearm at=0.55 offset=(0,0,0.02) r=0.15 wide=1.1 deep=1.2 blend=0.05 side=r
  blob arm on upperarm at=0.45 offset=(-0.03,0,-0.03) r=0.13 blend=0.05 side=r
  blob arm on hand at=0.40 r=0.13 wide=1.2 blend=0.05 side=r
  blob torso on spine2 at=0.70 offset=(-0.11,0.02,-0.05) r=0.15 wide=1.2 tall=1.1 blend=0.06
  blob torso on neck at=0.60 offset=(-0.07,0,0.01) r=0.09 blend=0.05
  blob torso on chest at=0.25 offset=(-0.08,0,0.10) r=0.10 deep=0.8 blend=0.05
  bar torso on chest from=0.85 to=0.85 offset=(0.09,0,-0.12) tip=(0.24,0.20,-0.20) bend=(0.02,0.05,-0.02) ''' + PIPE + '''
  bar torso on chest from=0.75 to=0.75 offset=(0.06,0,-0.13) tip=(0.16,0.26,-0.18) ''' + PIPE + '''
  blob torso on chest at=0.65 offset=(0.08,0,0.15) r=0.09 wide=1.3 tall=1.0 deep=0.22 hard
'''),
    # 2. THE LOPSIDED GUT: the left side of the torso swollen into a hanging mass that drags the belly down and over
    #    the left hip, the left thigh swollen to match, the left arm half sunk into the side; the right side lean.
    #    Metal: a fan of pipes out of the spine, a plate shard on the right shoulder.
    2: ({'arm': 0.95, 'leg': 1.3}, {'arm': 0.8, 'leg': 0.88}, '''
  blob torso on chest at=0.35 offset=(0.19,0,0.05) r=0.17 wide=1.1 tall=1.3 blend=0.06
  blob torso on spine1 at=0.30 offset=(0.20,-0.08,0.08) r=0.17 tall=1.4 blend=0.06
  blob torso on pelvis at=0.30 offset=(0.18,-0.14,0.06) r=0.14 tall=1.3 blend=0.05
  blob torso on chest at=0.75 offset=(0.16,0.02,-0.02) r=0.13 blend=0.06
  blob torso on neck at=0.50 offset=(0.08,0,0.03) r=0.09 blend=0.05
  blob leg on thigh at=0.35 offset=(0.03,0,0.02) r=0.15 blend=0.05 side=l
  bar torso on chest from=0.80 to=0.80 offset=(0,0,-0.13) tip=(0.05,0.30,-0.22) ''' + PIPE + '''
  bar torso on chest from=0.60 to=0.60 offset=(-0.02,0,-0.14) tip=(-0.10,0.24,-0.26) ''' + PIPE + '''
  bar torso on chest from=0.40 to=0.40 offset=(0.01,0,-0.14) tip=(0.12,0.12,-0.28) ''' + PIPE + '''
  blob arm on upperarm at=0.10 offset=(0,0,0) r=0.11 wide=1.3 tall=1.0 deep=0.30 hard side=r
'''),
    # 3. THE MELT: everything sags. Sacks hang off the jaw, the chest and the belly; the left arm is fused to the
    #    torso down its length by a web of flesh; drips off both forearms. A pipe impaling the gut, out both sides.
    3: ({'arm': 1.0, 'leg': 1.0}, {'arm': 1.15, 'leg': 1.0}, '''
  bar torso on chest from=0.20 to=0.95 offset=(0.22,0,0.00) r=0.07 r2=0.10 blend=0.07
  blob torso on spine1 at=0.40 offset=(0.21,-0.02,0.02) r=0.10 tall=1.4 blend=0.07
  blob torso on neck at=0.10 offset=(0.03,-0.09,0.07) r=0.085 tall=1.9 blend=0.05
  blob torso on chest at=0.10 offset=(-0.07,-0.10,0.12) r=0.10 tall=1.9 blend=0.05
  blob torso on spine1 at=0.10 offset=(-0.02,-0.16,0.13) r=0.13 tall=1.8 blend=0.06
  blob arm on forearm at=0.95 offset=(0,-0.06,0) r=0.07 tall=2.0 blend=0.05 side=r
  blob arm on forearm at=0.70 offset=(0,-0.05,0.02) r=0.06 tall=1.8 blend=0.05 side=l
  bar torso on spine1 from=0.60 to=0.60 offset=(-0.22,-0.04,0.12) tip=(0.20,0.10,0.30) ''' + PIPE + '''
  blob torso on chest at=0.75 offset=(-0.10,0,0.13) r=0.08 wide=1.2 tall=0.9 deep=0.22 hard
'''),
}

out = sys.argv[1]
os.makedirs(out, exist_ok=True)
for n, (ls, rs, extra) in VARIANTS.items():
    open(os.path.join(out, f'warp-{n}.blob'), 'w').write(add_to_body(split_sides(SRC, ls, rs), extra))
    print(f'warp-{n}.blob')
