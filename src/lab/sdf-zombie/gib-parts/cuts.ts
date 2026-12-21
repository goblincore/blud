// src/lab/sdf-zombie/gib-parts/cuts.ts
//
// Find shared cut planes, seal adjacent capsules and carve matching faces for detached pieces.

import type { Primitive, Vec3 } from '../types';
import { add, dot, len, normalize, scale, sub } from '../vec';
import type { GibCut } from './contract';

/** Cut-plane geometry, all in metres. */
export const GIB_CUT = {
  /**
   * Cut-sphere radius as a multiple of the PIECE's own reach. The carve is
   * only flat to about t²/2R across the face (t = distance from the piece's
   * axis), so R must clear the piece by a good margin: at 12x a 0.15 m piece
   * cuts flat to 1 mm. Large R is free — a `sub` prim never enters an extent.
   */
  radiusK: 12,
  /** Never smaller than this, so a tiny piece still cuts on a flat-enough arc. */
  minRadius: 0.6,
  /** smax fillet where the cut meets the skin. Sub-centimetre: a razor edge
   *  reads as a cut, not a chamfer. */
  blendK: 0.003,
  /** Overhang (see GibCut) as a multiple of the cut's own blend radius. */
  overhangK: 2,
} as const;

/**
 * The cut plane between two adjacent groups: through the MIDPOINT of the
 * closest endpoint pair (those two capsule ends are what has to meet), with the
 * normal running from the first group to the second. A limb supplies its own
 * direction this way; the torso, whose blobs are single points sharing no
 * endpoint, uses the body's cranial axis instead.
 */
export function cutBetween(a: Primitive[], b: Primitive[], axis: Vec3 | null): GibCut | null {
  let best = Infinity;
  let pa: Vec3 | null = null;
  let pb: Vec3 | null = null;
  let blend = 0;
  for (const p of a) for (const q of b) for (const ea of [p.a, p.b]) for (const eb of [q.a, q.b]) {
    const d = len(sub(ea, eb));
    if (d < best) { best = d; pa = ea; pb = eb; blend = Math.max(p.blendK, q.blendK); }
  }
  if (!pa || !pb) return null;
  const at: Vec3 = [(pa[0] + pb[0]) / 2, (pa[1] + pb[1]) / 2, (pa[2] + pb[2]) / 2];
  const raw = sub(pb, pa);
  const n = len(raw) > 1e-5 ? normalize(raw) : (axis ?? [0, 1, 0]);
  return { at, n, overhang: blend * GIB_CUT.overhangK };
}

/**
 * Everything this piece keeps is on the `keep` side of the cut: seal the
 * boundary across to the plane, then cap it.
 *
 * SEAL — extend the one prim whose endpoint is nearest the plane along its own
 * axis until it reaches the plane. Along the axis, not straight at the plane:
 * a capsule extended sideways turns into a bulge, and what is wanted here is
 * the same tube, longer. Near-parallel prims (a rib authored almost in the
 * plane) fall back to a straight move, because `-d/dot(dir, n)` walks to
 * infinity as the axis turns parallel to the plane.
 *
 * CAP — one `sub` blob centred `radius` past the plane on the side being
 * removed. It is a sphere, so its carve of the flat face is a very shallow
 * concave arc (t²/2R), which is also what keeps the two neighbours from
 * z-fighting at exactly the same plane.
 */
export function capAt(prims: Primitive[], cut: GibCut, keep: 1 | -1, radius: number): Primitive[] {
  // `n` runs from group i toward group i+1. keep = -1 means this piece is group
  // i (it keeps the -n side) — so its carve sits on the +n side and the
  // endpoint it seals is the one with the SMALLEST shortfall on the keep side.
  const s = keep;
  // Both the seal and the carve work against the plane pushed `overhang` past
  // the nominal cut, so they agree on where the material ends.
  const plane: GibCut = {
    at: add(cut.at, scale(cut.n, -s * cut.overhang)),
    n: cut.n, overhang: cut.overhang,
  };
  // `short > 0` means "on this piece's own side of the plane, that far short of
  // it"; negative means the endpoint is already through and the cap cuts it.
  // Taking the MINIMUM positive shortfall picks the endpoint nearest the plane.
  // (Taking the MAXIMUM seals the endpoint deepest inside the piece — which
  // drags the far end of an arm bar up to the plane and deletes the bar. It
  // cost 21% of the body's interior on the first build of this file.)
  let bestIdx = -1;
  let bestEnd: 'a' | 'b' = 'a';
  let bestShort = Infinity;
  for (let i = 0; i < prims.length; i++) {
    const p = prims[i]!;
    if (p.op === 'sub') continue;
    for (const e of ['a', 'b'] as const) {
      const short = dot(sub(p[e], plane.at), cut.n) * s;
      if (short > 0 && short < bestShort) { bestShort = short; bestIdx = i; bestEnd = e; }
    }
  }
  const out = prims.map(p => ({ ...p }));
  if (bestIdx >= 0) {
    out[bestIdx] = extendToPlane(out[bestIdx]!, bestEnd, plane);
  }
  const centre = add(plane.at, scale(cut.n, -s * radius));
  out.push({
    limb: prims[0]?.limb ?? 'torso',
    cluster: prims[0]?.cluster ?? 0,
    op: 'sub',
    a: centre, b: centre,
    radius,
    scale: [1, 1, 1],
    blendK: GIB_CUT.blendK,
  });
  return out;
}

/**
 * Slide one endpoint of a prim onto the cut plane, along the prim's axis.
 *
 * SIDE-BLIND ON PURPOSE: the endpoint's signed distance to the plane may be
 * either sign — the piece above the cut reaches it from -n, the piece below
 * from +n — and both want the same thing, the endpoint AT the plane. Solving
 * `d + t·dot(axis, n) = 0` does that for either sign, so there is no branch to
 * get backwards. (There WAS one, and it was: the +n side's endpoint reads as
 * "already past the plane" by raw sign while actually being 15 mm short of it,
 * which left every joint in the body open by exactly that much.)
 *
 * PERPENDICULAR FALLBACK when the axis runs parallel to the plane: a point prim
 * (a == b — every torso blob) has no axis at all, and `-d / dot(axis, n)` walks
 * to infinity as the axis turns parallel. Moving the endpoint straight at the
 * plane turns such a blob into a stubby capsule reaching the cut, which is the
 * same shape the extend was for.
 */
function extendToPlane(p: Primitive, end: 'a' | 'b', cut: GibCut): Primitive {
  const e = p[end];
  const d = dot(sub(e, cut.at), cut.n);
  const axis = sub(p.b, p.a);
  const axisLen = len(axis);
  const dn = axisLen < 1e-6 ? 0 : dot(scale(axis, 1 / axisLen), cut.n);
  const moved: Vec3 = Math.abs(dn) > 0.25
    ? add(e, scale(axis, -d / (dn * axisLen)))
    : add(e, scale(cut.n, -d));
  return end === 'a' ? { ...p, a: moved } : { ...p, b: moved };
}
