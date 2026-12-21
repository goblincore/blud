// src/lab/sdf-zombie/gib-tear/frame.ts
//
// Combine flesh deformation, pose drift and rigid motion into the displayed body and release transforms.

import type { BuildResult } from '../build-body';
import { refitClusters } from '../rig-bind';
import type { Primitive, Vec3 } from '../types';
import { add, qFromAxisAngle, scale, type Quat } from '../vec';
import type { RuptureFrame, RupturePlan, TearState } from './contract';
import { ruptureOffsets, ZERO } from './offsets';
import { ruptureProgress } from './progress';
import { sloughPrim } from './slough';
import { rotatePrimAbout, ruptureSpins } from './spin';
import { TEAR_TUNING, type TearTuning } from './tuning';

const IDENTITY_Q: Quat = [0, 0, 0, 1];
const isIdentityQ = (q: Quat): boolean =>
  q[0] === 0 && q[1] === 0 && q[2] === 0 && q[3] === 1;

/**
 * How far each region's SOURCED geometry has travelled: the mean midpoint of its source prims in `prims` (the
 * body's current posed prims) minus the same in `ref` (the posed prims the plan was cut from; same indexing). A
 * region with no sourced flesh rows (a bone-only piece) takes the mean drift of the rest. Zero for a body that
 * has not moved since the plan was made. Pure.
 */
export function regionDrift(plan: RupturePlan, prims: readonly Primitive[], ref: readonly Primitive[]): Vec3[] {
  const out: (Vec3 | null)[] = plan.pieces.map(piece => {
    let n = 0, dx = 0, dy = 0, dz = 0;
    for (const i of piece.srcPrims ?? []) {
      const now = prims[i], was = ref[i];
      if (!now || !was) continue;
      dx += (now.a[0] + now.b[0] - was.a[0] - was.b[0]) / 2;
      dy += (now.a[1] + now.b[1] - was.a[1] - was.b[1]) / 2;
      dz += (now.a[2] + now.b[2] - was.a[2] - was.b[2]) / 2;
      n++;
    }
    return n > 0 ? [dx / n, dy / n, dz / n] : null;
  });
  const known = out.filter((v): v is Vec3 => v !== null);
  const mean: Vec3 = known.length
    ? [known.reduce((s, v) => s + v[0], 0) / known.length, known.reduce((s, v) => s + v[1], 0) / known.length,
      known.reduce((s, v) => s + v[2], 0) / known.length]
    : [0, 0, 0];
  return out.map(v => v ?? mean);
}

/**
 * Bend a POSED body away from the blast: first the NON-RIGID SLOUGH deforms
 * each flesh endpoint, then every planned region rotates rigidly about its own
 * origin and translates. Pure: `posed` is not mutated. Returns the posed body
 * itself (and identity regions) when the window has not started, so progress 0
 * is bit-identical to the pre-blast frame — the exact onset silhouette the
 * contract requires.
 *
 * THE PIVOT IS `region.origin`, the same centre `spawnChunkPiece` makes the
 * chunk's position (gib-parts.ts) and the same frame `chunkPoint` rotates
 * about. That shared pivot is what makes the drawn region and the spawned chunk
 * one continuous transform rather than two approximations of each other.
 *
 * Every upload goes through here, so the cull bounds have to cover the moved
 * prims or the march CULLS them (an under-covering bound does not draw a wrong
 * shape, it deletes geometry — see refitClusters).
 */
export function rupturePosed(
  posed: BuildResult,
  plan: RupturePlan,
  tear: TearState,
  tuning: TearTuning = TEAR_TUNING,
): RuptureFrame {
  const offsets = ruptureOffsets(plan, tear, tuning);
  const spins = ruptureSpins(plan, tear, tuning);
  const spinAge = Math.max(0, Math.min(tear.age, tuning.sec));
  const quats: Quat[] = new Array(spins.length);
  const angVels: Vec3[] = new Array(spins.length);
  let moved = false;
  for (let r = 0; r < spins.length; r++) {
    const s = spins[r]!;
    const angle = s.rate * spinAge;
    quats[r] = angle === 0 ? IDENTITY_Q : qFromAxisAngle(s.axis, angle);
    angVels[r] = s.rate === 0 ? ZERO : scale(s.axis, s.rate);
    const o = offsets[r]!;
    if (o[0] !== 0 || o[1] !== 0 || o[2] !== 0 || angle !== 0) moved = true;
  }

  const baseBones = posed.bonePrims ?? [];
  // The slough's own progress/falloff are needed BEFORE the region maps, so the
  // untouched onset frame returns the posed body with no map allocation.
  const p = ruptureProgress(tear.age, tuning.sec);
  const fall = Math.max(0, Math.min(1, tear.falloff));
  const sloughing = p > 0 && fall > 0;
  if (!moved && !sloughing) {
    return { body: posed, offsets, quats, angVels, deformedPrims: posed.prims, deformedBones: baseBones };
  }

  const primRegion = new Int32Array(posed.prims.length).fill(-1);
  const boneRegion = new Int32Array(baseBones.length).fill(-1);
  for (let r = 0; r < plan.pieces.length; r++) {
    const region = plan.pieces[r]!;
    for (const i of region.srcPrims ?? []) if (i >= 0 && i < primRegion.length) primRegion[i] = r;
    for (const i of region.srcBones ?? []) if (i >= 0 && i < boneRegion.length) boneRegion[i] = r;
  }

  // ——— THE NON-RIGID SLOUGH, before any rigid motion ————————————————————
  const deformedPrims: readonly Primitive[] = sloughing
    ? posed.prims.map((q, i) => sloughPrim(q, primRegion[i]!, plan.pieces, tear, tuning, p))
    : posed.prims;
  const deformedBones: readonly Primitive[] = sloughing
    ? baseBones.map((q, i) => sloughPrim(q, boneRegion[i]!, plan.pieces, tear, tuning, p))
    : baseBones;

  const shift = (q: Primitive, o: Vec3): Primitive => ({ ...q, a: add(q.a, o), b: add(q.b, o) });
  const drift = tuning.followPose && tear.refPrims ? regionDrift(plan, posed.prims, tear.refPrims) : undefined;
  const place = (q: Primitive, r: number): Primitive => {
    const rot = quats[r]!;
    const moved2 = isIdentityQ(rot)
      ? q
      : rotatePrimAbout(q, rot, drift ? add(plan.pieces[r]!.origin, drift[r]!) : plan.pieces[r]!.origin);
    return shift(moved2, offsets[r]!);
  };
  const prims = deformedPrims.map((q, i) => {
    const r = primRegion[i]!;
    return r >= 0 ? place(q, r) : q;
  });
  const bonePrims = deformedBones.map((q, i) => {
    const r = boneRegion[i]!;
    return r >= 0 ? place(q, r) : q;
  });
  // Only the detached fields can contain cut caps. In the actor's shared
  // field a cap would also subtract the neighbouring piece. Stretching
  // the flesh away from the bones exposes the ribs during the preview.
  return {
    body: { ...posed, prims, bonePrims, clusters: refitClusters(prims, posed.clusters) },
    offsets,
    quats,
    angVels,
    deformedPrims,
    deformedBones,
    ...(drift ? { drift } : {}),
  };
}
