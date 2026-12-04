# docs/dev-notes/2026-12-03-trooper/kit_views.py
#
# THE KIT IN THE BODY VIEWS' FRAME (2026-12-04, armour concepts round 3). The owner: the SD armour "didn't really make
# armour that feels like parts that sit on top ... more like accessories/clothes melded into the character". The
# depth ControlNet held SD to the BARE body's surface, so it could only paint on the skin. This casts the current
# bone kit (assets-source/trooper-kit/trooper-kit.blend, `mech`, rest pose) through the same orthographic pixels as
# skin-views.ts's front and side views, so ideas.py can merge it into the body's depth and paint plates that stand
# OFF the body.
#
#   Blender -b assets-source/trooper-kit/trooper-kit.blend --python docs/dev-notes/2026-12-03-trooper/kit_views.py \
#     -- <views dir> [mpp y0 x0]
# KIT_SKIP='skull|helmet,...' leaves parts out (the owner: the helmet need not be there at all); KIT_STEM names the
# output (default trooper-kit).
# Writes <views>/trooper-kit-view{0,1}.npy: (H, W, 4) = the hit's coordinate along the view axis (blob z front, blob
# x side; NaN off the kit) and its normal in the view's frame (right, up, toward camera), the frame skin-views uses.
import os
import sys

import bmesh
import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

argv = sys.argv[sys.argv.index('--') + 1:]
OUT = argv[0]
# The views' pixel mapping, fitted from trooper-view{0,1}.npy (skin-views.ts: one mpp, mid y; side view centred on z).
MPP, Y0, ZC1 = (float(v) for v in argv[1:4]) if len(argv) >= 4 else (0.00251723, 0.95990217, 0.04512052)
W, H = 512, 768
SKIP = set(filter(None, os.environ.get('KIT_SKIP', '').split(',')))
STEM = os.environ.get('KIT_STEM', 'trooper-kit')

bm = bmesh.new()
dg = bpy.context.evaluated_depsgraph_get()
for o in bpy.data.collections['mech'].all_objects:
    if o.type != 'MESH' or o.name in SKIP: continue
    m = o.evaluated_get(dg).to_mesh(); m.transform(o.matrix_world); bm.from_mesh(m); o.evaluated_get(dg).to_mesh_clear()
tree = BVHTree.FromBMesh(bm)

for k in (0, 1):
    out = np.full((H, W, 4), np.nan, np.float32)
    for py in range(H):
        y = (H / 2 - py - 0.5) * MPP + Y0
        for px in range(W):
            u = (px + 0.5 - W / 2) * MPP
            if k == 0:   # front: camera at blob +z, right +x. blob (x, y, z) -> blender (x, -z, y)
                org, d = Vector((u, -5.0, y)), Vector((0, 1, 0))
            else:        # right side: camera at blob +x, right = blob -z, so blob z = ZC1 - u
                org, d = Vector((5.0, -(ZC1 - u), y)), Vector((-1, 0, 0))
            hit, n, _, _ = tree.ray_cast(org, d, 20.0)
            if hit is None: continue
            if n.dot(d) > 0: n = -n
            nb = (n.x, n.z, -n.y)                       # blender normal -> blob
            if k == 0:
                out[py, px] = (-hit.y, nb[0], nb[1], nb[2])
            else:
                out[py, px] = (hit.x, -nb[2], nb[1], nb[0])
    np.save(f'{OUT}/{STEM}-view{k}.npy', out)
    print(f'kit view {k}: {int(np.isfinite(out[..., 0]).sum())} px on the kit', flush=True)
