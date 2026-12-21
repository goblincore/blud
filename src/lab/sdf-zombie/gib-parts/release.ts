// src/lab/sdf-zombie/gib-parts/release.ts
//
// Carry the last drawn geometry, moving pivots, offsets and spin into detached chunks.

import type { Primitive, Vec3 } from '../types';
import { add, type Quat } from '../vec';
import type { GibPiece } from './contract';
import { extentOf } from './pieces';

/**
 * Move every region of a plan by its own offset AND attach the region's
 * displayed orientation/angular velocity. PURE: the plan is not mutated, and
 * every prim of a region — flesh, bone and the `sub` caps that have no source
 * index — is translated together, so the caps stay welded to the cut plane they
 * cap.
 *
 * THE PRIMS ARE NOT ROTATED HERE, ON PURPOSE (body-to-gib task 4). The chunk
 * view's `reset` subtracts the chunk position and `chunkPoint` then rotates by
 * the chunk quaternion; if this function also baked the region rotation into
 * the vertices, the chunk would apply it a second time. `quats`/`angVels` ride
 * the piece instead (`spinQuat`/`spinAngVel`), with the region's own `origin`
 * as the shared pivot — the exact same pivot `rupturePosed` rotates the drawn
 * body about, so the drawn region and the spawned chunk are one transform.
 *
 * `quats`/`angVels` are optional so the sever/melt callers and tests that only
 * need the translation keep working unchanged.
 */
export function displaceGibPieces(
  pieces: readonly GibPiece[],
  offsets: readonly Vec3[],
  quats?: readonly Quat[],
  angVels?: readonly Vec3[],
): GibPiece[] {
  return pieces.map((g, i) => {
    const o = offsets[i] ?? [0, 0, 0] as Vec3;
    const q = quats?.[i];
    const w = angVels?.[i];
    const moved = o[0] !== 0 || o[1] !== 0 || o[2] !== 0;
    const spun = q !== undefined && !(q[0] === 0 && q[1] === 0 && q[2] === 0 && q[3] === 1);
    if (!moved && !spun && w === undefined) return g;
    const t = (p: Primitive): Primitive => ({ ...p, a: add(p.a, o), b: add(p.b, o) });
    const out: GibPiece = {
      ...g,
      prims: g.prims.map(t),
      bones: g.bones.map(t),
      origin: add(g.origin, o),
      tornAt: g.tornAt.map(p => add(p, o)),
    };
    if (spun || w !== undefined) {
      if (q !== undefined) out.spinQuat = q;
      if (w !== undefined) out.spinAngVel = w;
    }
    return out;
  });
}

/**
 * CARRY each piece's pivot (`origin`, `tornAt`) by the pose's per-region travel since the plan was cut
 * (gib-tear.ts `regionDrift`; the `beat` step's shoved body). The prims are not touched: on the rupture path
 * they are already the drawn geometry (`retargetGibPieces`). No drift: the pieces unchanged.
 */
export function carryGibPieces(pieces: readonly GibPiece[], drift?: readonly Vec3[]): GibPiece[] {
  if (!drift) return pieces as GibPiece[];
  return pieces.map((g, i) => {
    const d = drift[i];
    if (!d || (d[0] === 0 && d[1] === 0 && d[2] === 0)) return g;
    return { ...g, origin: add(g.origin, d), tornAt: g.tornAt.map(p => add(p, d)) };
  });
}

/**
 * RE-TARGET a plan's pieces onto the geometry the body was LAST DRAWN with.
 *
 * WHY THIS EXISTS (2026-09-16, the non-rigid slough). The rupture no longer
 * moves whole regions rigidly: it deforms the flesh ENDPOINTS, so the shape on
 * screen at release is not the clean plan's shape. Spawning the plan's own
 * (clean) prims would snap every piece back to the intact pose on the frame the
 * chunks appear — the "no return to the original pose" contract. The caller
 * passes the rupture frame's per-region sloughed prim arrays and this maps each
 * piece's SOURCED prims through them by index.
 *
 * THE CAPS ARE THE ONE EXCEPTION. `GibPiece.prims`/`bones` are [sourced...,
 * cap] and `srcPrims`/`srcBones` name only the sourced rows, so any trailing
 * `sub` cap (or an unsourced organ/bone row) has no index and keeps its own
 * geometry. Caps are subtractive cut spheres welded to the region's cut plane;
 * the region's own rigid transform carries them with the flesh, which is the
 * same residual relationship the capped partition already documents.
 *
 * `radius` is recomputed from the drawn geometry because it feeds the live
 * chunk's broad-phase extent and support. The origin is NOT recomputed: it is
 * the region pivot the drawn rotation and the chunk rotation share.
 */
export function retargetGibPieces(
  pieces: readonly GibPiece[],
  flesh: readonly Primitive[],
  bones: readonly Primitive[],
): GibPiece[] {
  return pieces.map(g => {
    const prims = g.prims.map((p, j) => {
      const src = g.srcPrims?.[j];
      return src !== undefined && flesh[src] ? { ...flesh[src]! } : { ...p };
    });
    const nextBones = g.bones.map((p, j) => {
      const src = g.srcBones?.[j];
      return src !== undefined && bones[src] ? { ...bones[src]! } : { ...p };
    });
    const solid = [...prims, ...nextBones].filter(p => p.op !== 'sub');
    return {
      ...g,
      prims,
      bones: nextBones,
      radius: solid.length > 0 ? extentOf(solid, g.origin) : g.radius,
    };
  });
}
