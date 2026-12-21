// src/lab/sdf-zombie/rig-bind/morphed-rest.ts
//
// Move rest anchors for morphed and squashed surfaces so skin noise follows the face.

import type { Primitive } from '../types';
import { morphOf, type MorphWeights } from '../morph';
import { SQUASH_CENTRE_AT, squashAxes, squashPoint } from '../squash';
import { add, scale as vscale, sub } from '../vec';
import type { HeadRigid } from './contract';

/**
 * THE MORPHED REST (goblin expressions Task 16): the rest body with every morphed prim's endpoints moved by its morph, for the
 * rest-space noise anchor ONLY (packBody's `rest`, the restA/restB rows). The shader maps each surface sample into its DOMINANT
 * prim's rest frame; a morphed prim's posed midpoint is its rest midpoint plus the morph's move, so against the bare rest body
 * the skin noise (the normal bump, the grain, the mottle) jumped by that move wherever the dominant prim changed from a morphed
 * prim to an unmoved neighbour: a thin dark seam traced the brow ridge's outline when it dropped, and the grin's corners and
 * lower lip. Anchoring to the morphed rest makes the two frames agree at every boundary (the skin texture stays put in the
 * head's frame while the prim moves under it, which reads as the same flesh). Returns `rest` ITSELF when no prim has a live
 * morph, so every body without weights uploads exactly as before.
 */
export function morphedRest<B extends { prims: Primitive[] }>(
  rest: B, weights: MorphWeights | undefined, head: HeadRigid | null = null,
): B {
  if (!weights) return rest;
  let prims: Primitive[] | null = null;
  rest.prims.forEach((p, i) => {
    const m = p.morphs ? morphOf(p.morphs, weights) : null;
    if (!m) return;
    prims ??= rest.prims.slice();
    prims[i] = { ...p, a: add(p.a, m.da), b: add(p.b, m.db) };
  });
  // THE SQUASH (Task 18, squash.ts) moves every head prim, so the anchor follows it the same way: each head prim's (morphed) rest
  // endpoints squashed about the head centre, in the rest body's own frame (the centre = the prim's rest point minus its
  // pivot-relative bind point, plus the pivot-relative centre). Without it the noise jumped by the squash's move between
  // neighbouring prims, the morph seam again. Pass the bound's head; without one (or without a squash weight) nothing here moves.
  const s = head ? squashAxes(weights.squash) : null;
  if (s && head) {
    const c = vscale(head.restTip, SQUASH_CENTRE_AT);
    head.prims.forEach((bind, i) => {
      const p = (prims ?? rest.prims)[i];
      if (!p) return;
      const cw = add(sub(rest.prims[i]!.a, bind.a), c);
      prims ??= rest.prims.slice();
      prims[i] = { ...p, a: squashPoint(p.a, cw, s), b: squashPoint(p.b, cw, s) };
    });
  }
  return prims ? { ...rest, prims } : rest;
}
