// src/lab/sdf-zombie/gib-tear/offsets.ts
//
// Separate neighbouring regions along their cuts and keep the head attached as the body recoils.

import type { Vec3 } from '../types';
import { add, dot, len, normalize, scale, sub } from '../vec';
import type { RupturePlan, TearState } from './contract';
import { ruptureProgress } from './progress';
import { TEAR_TUNING, type TearTuning } from './tuning';

const TAU = Math.PI * 2;
/** Golden angle, in radians — spreads consecutive regions' shudder phases as
 *  evenly as any constant can, with no RNG (this path must stay deterministic:
 *  the capture rigs compare runs). */
const PHASE_STEP = 2.399963229728653;

/**
 * The SEAM's own ramp, deliberately sharper than the global push. The push
 * opens on an ease-out (an impulse that settles), which is right for the body's
 * travel but reads as inflation if the CUTS open at the same rate: the two sides
 * of a cut separate by almost the same amount late in the window. sqrt(p) is
 * 0.5 at p=0.25 and 0.71 at p=0.5, so the gap between chest and abdomen is
 * already legible around 67 ms while the overall silhouette stays coherent.
 */
function seamProgress(p: number): number {
  return Math.sqrt(Math.max(0, Math.min(1, p)));
}

export const ZERO: Vec3 = [0, 0, 0];

/**
 * The rigid offset of every region at the current age. Pure and deterministic:
 * the same (plan, tear, tuning) always gives the same offsets, and progress 0
 * gives the zero vector for every region (so the body is its own pose).
 *
 * Every region is pushed away from the blast with the falloff weight, shuddered
 * by its own phase and lagged on bones. Then each cut adds a symmetric ±n
 * separation to its two sides, which is what actually opens the seam between
 * two neighbours the blast pushes almost equally. Finally the head is RE-ATTACHED
 * to the upper torso (`headFollow` + `neckGapM`) so the chest cannot overtake it,
 * and the whole body takes the uniform root recoil.
 */
export function ruptureOffsets(
  plan: RupturePlan,
  tear: TearState,
  tuning: TearTuning = TEAR_TUNING,
): Vec3[] {
  const p = ruptureProgress(tear.age, tuning.sec);
  const fall = Math.max(0, Math.min(1, tear.falloff));
  const n = plan.pieces.length;
  if (p <= 0) return new Array(n).fill(ZERO);
  const phase0 = TAU * tuning.jiggleHz * tear.age;
  const sp = seamProgress(p);
  const up: Vec3 = plan.up && len(plan.up) > 1e-6 ? normalize(plan.up) : [0, 1, 0];
  // ——— ROOT RECOIL ——————————————————————————————————————————————————————————
  // A blast JOLTS the body, it does not merely open seams in place. The owner's
  // "clear recoil" is that jolt: one bounded displacement of every region along
  // the body's own direction away from the epicentre, on the same ease-out as
  // the push and NOT relaxing back at the end (the old window's return to the
  // clean pose was the "it just becomes chunks" bug). Uniform across regions, so
  // it adds no relative motion and cannot reintroduce inflation.
  let recoil: Vec3 = ZERO;
  if (tuning.recoilM > 0) {
    let cx = 0, cy = 0, cz = 0;
    for (const piece of plan.pieces) {
      cx += piece.origin[0]; cy += piece.origin[1]; cz += piece.origin[2];
    }
    const inv = 1 / Math.max(1, plan.pieces.length);
    const centre: Vec3 = [cx * inv, cy * inv, cz * inv];
    const away = sub(centre, tear.at);
    const awayLen = len(away);
    const awayDir: Vec3 = awayLen < 1e-5 ? up : scale(away, 1 / awayLen);
    recoil = scale(awayDir, tuning.recoilM * fall * p);
  }
  const offsets: Vec3[] = new Array(n);
  for (let r = 0; r < n; r++) {
    const region = plan.pieces[r]!;
    const off = sub(region.origin, tear.at);
    const dist = len(off);
    // A region sitting exactly ON the blast point has no outward direction.
    // The body's up is the only axis that means anything there, and it only has
    // to be stable — a division by zero would put a NaN in the prim rows and
    // blank the body rather than move it.
    const dir: Vec3 = dist < 1e-5 ? up : scale(off, 1 / dist);
    // The shudder is never negative enough to reverse the push (jiggleAmp < 1),
    // so the flesh is driven OUT, never sucked in.
    const shudder = 1 + tuning.jiggleAmp * Math.sin(phase0 + r * PHASE_STEP);
    let mag = tuning.amplitudeM * Math.exp(-dist / tuning.falloffM) * fall * p * shudder;
    if (region.kind === 'bone') mag *= tuning.boneLag;
    if (region.limb === 'head') mag *= tuning.headDamp;
    let v = scale(dir, mag);
    for (const cut of plan.cuts) {
      if (cut.a !== r && cut.b !== r) continue;
      const cw = Math.exp(-len(sub(cut.at, tear.at)) / tuning.falloffM) * fall;
      const s = tuning.seamM * cw * sp;
      v = cut.a === r ? add(v, scale(cut.n, -s)) : add(v, scale(cut.n, s));
    }
    offsets[r] = add(v, recoil);
  }
  // ——— THE HEAD RIDES THE UPPER TORSO (owner report 2026-09-16) ——————————————
  // THE DEFECT: the chest band gets a full blast push PLUS an independent 0.3 m
  // cranial peel, while the head was damped to 0.3 of its own push and had no
  // peel — so the chest out-travelled the head by ~0.3 m and rose INTO it, which
  // read as a swollen/enveloped head. A damped head is the wrong model: the head
  // is ATTACHED to the upper torso, so it must travel with the upper torso's
  // recoil and cranial displacement while the neck holds, and only then carry
  // its own transform into flight. `headFollow` is that attachment; `neckGapM`
  // then opens the joint along the body's own axis as a guaranteed MINIMUM, so
  // whatever the blast direction and however hard the chest peels, the head is
  // never left underneath it. The residual `headDamp` push keeps the head from
  // being perfectly welded (so it does not read as one rigid slab).
  const headIdx = plan.pieces.findIndex(x => x.limb === 'head');
  if (headIdx >= 0 && n > 1 && (tuning.headFollow > 0 || tuning.neckGapM > 0)) {
    const parentIdx = headAttachParent(plan, headIdx);
    if (parentIdx >= 0) {
      const follow = Math.max(0, Math.min(1, tuning.headFollow));
      const own = offsets[headIdx]!;
      const parent = offsets[parentIdx]!;
      let head = add(scale(parent, follow), scale(own, 1 - follow));
      const want = tuning.neckGapM * fall * sp;
      const relUp = dot(sub(head, parent), up);
      if (relUp < want) head = add(head, scale(up, want - relUp));
      offsets[headIdx] = head;
    }
  }
  return offsets;
}

/**
 * The region the head hangs from: the ribcage-bearing chest band when the plan
 * has one (`gibBlastPlan`/`gibPlan`), otherwise the region whose own origin is
 * nearest the head's. The nearest-origin fallback is what makes the attachment
 * work on the `clusters` tier too, where the torso is one whole piece labelled
 * `torso` rather than split into `torso.chest`.
 */
function headAttachParent(plan: RupturePlan, headIdx: number): number {
  const chest = plan.pieces.findIndex((x, i) => i !== headIdx && x.part === 'torso.chest');
  if (chest >= 0) return chest;
  const headOrigin = plan.pieces[headIdx]!.origin;
  let best = -1, bestD = Infinity;
  for (let i = 0; i < plan.pieces.length; i++) {
    if (i === headIdx) continue;
    if (plan.pieces[i]!.limb === 'head') continue;
    const d = len(sub(plan.pieces[i]!.origin, headOrigin));
    if (d < bestD) { bestD = d; best = i; }
  }
  return best;
}
