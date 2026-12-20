// src/lab/sdf-zombie/webgpu/skeleton-spike/renderer/visibility.ts
//
// Decide which live segments need a draw for visible actors, exposed bone and organ reach.

import { organReached, type ReachSphere } from '../organ-reach';

/** The per-segment draw decision of the visual-actor cull (pure, exported
 *  for vitest — see mesh-renderer.test.ts). A segment is drawn when its
 *  contract sever rule says it is live AND — when the caller passes `shown`
 *  (the visual-actor set) — its owner is in that set. With no `shown`, the
 *  owner test is skipped, which is the pre-cull behaviour exactly.
 *  Ownership only: slot indexing is untouched (entries stay one per actor,
 *  in actor order); a hidden segment keeps its mesh and just skips the
 *  pose writes, the same path a severed (non-live) segment takes. */
export function segmentDrawn(live: boolean, owner: unknown, shown?: ReadonlySet<unknown>): boolean {
  if (shown && !shown.has(owner)) return false;
  return live;
}

/** BONE EXPOSURE CULL (optimisation pass, 2026-09-26): bone shows only where a wound carve
 *  reached it (the header's smax-then-min rule), so an owner with nothing exposed draws only the
 *  segments that carry something visible through intact flesh: the eyes. `exposed` omitted =
 *  every owner is exposed (the pre-cull behaviour). Night Train: ~250 draws a frame were whole
 *  skeletons hidden inside unwounded bodies. */
export function segmentNeeded(owner: unknown, hasEyes: boolean, exposed?: ReadonlySet<unknown>): boolean {
  return !exposed || exposed.has(owner) || hasEyes;
}

/** The organ segment's draw decision (organs as mesh, 2026-10-06): the owner is exposed (as a bone segment's, with no
 *  eye clause), AND one of its wounds' exposure spheres reaches the segment's posed bound (organ-reach.ts). `spheres`
 *  undefined = no reach test (every exposed owner's organs draw); null or empty = nothing reaches. */
export function organNeeded(
  owner: unknown, exposed: ReadonlySet<unknown> | undefined, spheres: ReadonlyArray<ReachSphere> | null | undefined,
  centre: readonly [number, number, number], radius: number,
): boolean {
  if (exposed && !exposed.has(owner)) return false;
  if (spheres === undefined) return true;
  return spheres !== null && organReached(spheres, centre, radius);
}
