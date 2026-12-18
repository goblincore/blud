// src/lab/sdf-zombie/plane-sever.ts
//
// The chainsaw's sever: a limb cut square across at a point along one of its prims, not at a joint. The live body
// keeps every prim in place (sever.ts: the fold is order-sensitive); the struck prim is shortened where it stands.

import type { BuildResult } from './build-body';
import type { Wound } from './damage';
import { woundFrame, woundWorldPos, worldDirToWoundLocal } from './damage';
import { chainOrder } from './connectivity';
import { severDistal, severLimb, splitBonesAtPlane, toLocalApprox, type SeverResult } from './sever';
import type { LimbId, Primitive, Vec3 } from './types';
import { add, dot, len, lerp, scale, sub } from './vec';

export const PLANE_SEVER = {
  /** Neither half of the struck prim is shorter than this share of it. */
  minT: 0.15,
  /** The shortest prim that is cut across (m). A prim shorter than this, or a cut that would leave the body less
   *  than half of it, takes the prim off at its joint instead (severDistal; severLimb for the chain's first prim): a
   *  saw held on a stub must not take slice after slice off it. */
  minLen: 0.06,
  /** Each half's new endpoint is pulled back from the cut by this many radii (a capsule's end reaches one radius
   *  past its endpoint; 1 would put the round end's tip exactly on the cut). Never by more than half the length of
   *  the shorter half, so a pulled-back end cannot pass the end it is pulled toward. */
  pullBack: 0.6,
  /** The stump crater, in radii of the limb at the cut. */
  stumpRadius: 1.0, stumpDepth: 0.25,
} as const;

export interface PlaneCut { limb: LimbId; primIdx: number; /** 0 at the prim's `a`, 1 at its `b`. */ t: number }

const NOTHING = (body: BuildResult, limb: LimbId): SeverResult =>
  ({ body, chunk: { limb, prims: [], bones: [], origin: [0, 0, 0], tornAt: [] }, stumpWound: null });
const mid = (p: Primitive): Vec3 => lerp(p.a, p.b, 0.5);
/** Where along the prim a cut asked for at `t` is made. */
const clampT = (t: number): number => Math.min(1 - PLANE_SEVER.minT, Math.max(PLANE_SEVER.minT, t));

/**
 * Cut `cut.limb` square across at `cut.t` along prim `cut.primIdx`, on the rest body like every sever. The struck
 * prim keeps its index and loses its far part (it becomes a `stub`, rig-bind.ts); the later prims of the chain go
 * dead; the far part and those prims come back as the chunk. A prim with no length (a shoulder ball, a fist) is cut
 * at its joint instead, and so is one too short to cut again (PLANE_SEVER.minLen). Nothing is cut, and the body comes back as given, for the torso, a dead cluster, and a prim
 * that is dead, a carve, or not a live prim of that limb.
 */
export function planeSever(body: BuildResult, cut: PlaneCut): SeverResult {
  const cluster = body.clusters.find(c => c.limb === cut.limb);
  const src = body.prims[cut.primIdx];
  if (!cluster || !cluster.alive || cut.limb === 'torso' || !src || src.dead || (src.op && src.op !== 'add')) return NOTHING(body, cut.limb);
  const order = chainOrder(body, cluster);
  const pos = order.indexOf(cut.primIdx);
  if (pos < 0) return NOTHING(body, cut.limb);
  const axis = sub(src.b, src.a), L = len(axis);
  const atJoint = (): SeverResult => pos === 0 ? severLimb(body, cut.limb) : severDistal(body, { limb: cut.limb, fromPrim: cut.primIdx });
  if (L < PLANE_SEVER.minLen) return atJoint();

  // Which end leaves: the one nearer the next prim of the chain, or the one farther from the previous.
  const next = order[pos + 1], prev = order[pos - 1];
  const bDistal = next !== undefined
    ? len(sub(src.b, mid(body.prims[next]!))) <= len(sub(src.a, mid(body.prims[next]!)))
    : prev !== undefined ? len(sub(src.b, mid(body.prims[prev]!))) >= len(sub(src.a, mid(body.prims[prev]!))) : true;

  const t = clampT(cut.t);
  if ((bDistal ? t : 1 - t) * L < PLANE_SEVER.minLen / 2) return atJoint();
  const r0 = src.radius, r1 = src.radiusB ?? src.radius, rCut = r0 + (r1 - r0) * t;
  const at = lerp(src.a, src.b, t);
  const u = scale(axis, 1 / L);                                  // a -> b
  const out = bDistal ? u : scale(u, -1);                        // toward the side that leaves
  const back = Math.min(rCut * PLANE_SEVER.pullBack, Math.min(t, 1 - t) * L * 0.5);
  const nearEnd = add(at, scale(out, -back)), farEnd = add(at, scale(out, back));
  const tFar = bDistal ? t + back / L : t - back / L;

  const stub: Primitive = bDistal
    ? { ...src, b: nearEnd, radiusB: rCut, bend: undefined, stub: true }
    : { ...src, a: nearEnd, radius: rCut, bend: undefined, stub: true };
  // The piece is not rigged: it carries no stub mark, even when it is the far part of an earlier stub.
  const farHalf: Primitive = bDistal
    ? { ...src, a: farEnd, radius: rCut, bend: undefined, stub: undefined, dead: false }
    : { ...src, b: farEnd, radiusB: rCut, bend: undefined, stub: undefined, dead: false };

  const distal = order.slice(pos + 1);
  const gone = new Set(distal);
  const prims = body.prims.map((p, i) => i === cut.primIdx ? stub : gone.has(i) ? { ...p, dead: true } : p);
  const chunkPrims = [farHalf, ...distal.map(i => ({ ...body.prims[i]!, dead: false }))];
  // The bones, at the cut itself (not the pulled-back ends). The piece the body keeps of a bone the plane crossed
  // ends mid-limb exactly as the flesh stub does, so it rides its bone the same way.
  const bones = splitBonesAtPlane(body, body.clusters.indexOf(cluster), at, out);
  const bodyBones = bones.body.slice();
  for (const i of bones.sourceBoneIndices) if (!bodyBones[i]!.dead) bodyBones[i] = { ...bodyBones[i]!, stub: true };

  let o: Vec3 = [0, 0, 0];
  for (const p of chunkPrims) o = add(o, mid(p));
  // The stump: a crater on the stub at the cut, capped along the limb and wearing the crown's wall.
  const stumpWound: Wound = {
    injuryIgnored: true, primIdx: cut.primIdx, local: toLocalApprox(stub, at),
    radius: rCut * PLANE_SEVER.stumpRadius, type: 'blast', ageSec: 0,
    carveDepth: rCut * PLANE_SEVER.stumpDepth, crown: true,
  };
  // The cap's inward normal is prim-local, in the wound's own frame (damage.ts frame): up the limb, away from the cut.
  stumpWound.carveN = worldDirToWoundLocal(prims, stumpWound, scale(out, -1), 0);
  return {
    body: { ...body, prims, bonePrims: bodyBones },
    chunk: {
      limb: cut.limb, prims: chunkPrims, bones: bones.chunk,
      sourceIndices: [cut.primIdx, ...distal], sourceBoneIndices: bones.sourceBoneIndices,
      sourceSpans: [bDistal ? [tFar, 1] : [0, tFar], ...distal.map(() => null)],
      origin: scale(o, 1 / chunkPrims.length), tornAt: [at],
    },
    stumpWound,
  };
}

/**
 * The wounds that sat on the prim a plane cut shortened. The ones on the half that left are dropped. The ones on the
 * kept half stay where they were: a wound's frame hangs off the prim's `a`, so when `a` is the end that left, their
 * `local` gives up the distance `a` moved. The frame itself does not turn (the stub lies on the old prim's line), so
 * this is exact for a wound with a stamp axis (Wound.axis0) too. Wounds on other prims pass through.
 * `before` and `after` are the rest bodies planeSever took and gave; `t` is the cut as asked for (clamped here as
 * planeSever clamps it).
 */
export function woundsAfterPlane(wounds: readonly Wound[], before: BuildResult, after: BuildResult, primIdx: number, t: number): Wound[] {
  const src = before.prims[primIdx], stub = after.prims[primIdx];
  if (!src || !stub) return wounds.slice();
  const axis = sub(src.b, src.a), L2 = dot(axis, axis) || 1;
  const moved = sub(stub.a, src.a);
  const keptLow = len(moved) < 1e-9;                             // `a` did not move: the kept half is below the cut
  const tc = clampT(t);
  return wounds.flatMap(w => {
    if (w.primIdx !== primIdx) return [w];
    const tw = dot(sub(woundWorldPos(before.prims, w, 0), src.a), axis) / L2;
    if (keptLow ? tw > tc : tw < tc) return [];
    if (keptLow) return [w];
    const f = woundFrame(src, 0, w.axis0);
    return [{ ...w, local: [w.local[0] - dot(moved, f.u), w.local[1] - dot(moved, f.v), w.local[2] - dot(moved, f.w)] as Vec3 }];
  });
}
