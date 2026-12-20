// src/lab/sdf-zombie/collapse/state.ts
//
// Accumulate damage and advance a body from standing through falling to settled.
//
// DAMAGE METER: a monotonic 0..1 accumulator. Every wound adds its profile
// radius × meterRadiusWeight (blast 0.13 weighs the most per hit, pellet
// 0.055 the least, burn 0.08 in between); a full limb sever adds
// severedLimbWeight (severed limbs weigh heavily). The meter never decays —
// under sustained fire it only climbs, which is exactly the "sustained fire
// kills" scenario.
//
// TRIGGER MATRIX (from 'standing'):
//   - BOTH legs severed  → collapse instantly, regardless of meter. (The
//     signal's missing flags come from the cluster alive flags — full severs
//     only; a mid-limb distal cut leaves the cluster alive and does NOT
//     count as a missing leg.)
//   - meter ≥ meterThreshold → collapse.
//   - forced (the K key hook) → collapse.
//   One leg severed ⇒ hop-limp (the output's hop flag / the gait's missing
//   skew), NOT collapse — but it only blocks the LEG trigger. The meter and
//   forced triggers fire regardless of how many legs remain.
//
// THE FALL: the output's restPull ramps 1 → 0 over fallReleaseTime — the
// wiring multiplies stepRig's restStiffness by it, so the rest-pose pull
// releases smoothly and gravity takes the rig particles. The output's ropes
// are ONE-SIDED joint-limit constraints to relax after stepRig
// each frame via relaxRopeConstraints — see ropes.ts. The
// corpse phase is terminal ('standing' → 'falling' → 'settled'); there is no
// despawn semantics here, just state — a settled corpse keeps its wounds and
// stays fully shootable/severable/gibable.

import type { LimbId } from '../types';
import type { Wound } from '../damage';
import { WOUND_PROFILES } from '../damage';
import type { RopeLimit } from './ropes';
import { clamp01, COLLAPSE_TUNING } from './tuning';

/** Standing → falling → settled. The last two are terminal. */
export type CollapsePhase = 'standing' | 'falling' | 'settled';

/** PER-CHARACTER TOUGHNESS (owner 2026-10-27, on the teratoma: "too easy to kill — they should be beefier and take
 *  more hits"). A DIVISOR on what each kind of hit adds to the meter: 2 means twice the hits to reach the threshold.
 *  `pellet` is a shotgun pellet's wound, `blast` a slug's wound (it stamps the blast profile) and every direct meter
 *  credit (an explosion that does not gib, a melee head hit), `burn` a burn, `sever` a limb shot off. Absent (or a
 *  kind absent) = 1, the shared rule exactly. The meter, the threshold and the gib rule (explosion-aoe.ts, damage vs
 *  GIB_THRESHOLD, which never reads the meter) are untouched, so a tough body still gibs to a close blast. */
export type CollapseToughness = Partial<Record<Wound['type'] | 'sever', number>>;

/** The divisor for one kind of hit: the profile's, else 1. A non-positive or non-finite value is ignored (1). */
export function toughnessFor(t: CollapseToughness | null | undefined, kind: keyof CollapseToughness): number {
  const k = t?.[kind];
  return k !== undefined && Number.isFinite(k) && k > 0 ? k : 1;
}

/** A wound's own meter weight (Wound.meterScale: a far pellet's range falloff, pellet-falloff.ts): unset, negative or
 *  non-finite = 1. */
export function woundMeterScale(w: Pick<Wound, 'meterScale'>): number {
  const k = w.meterScale;
  return k !== undefined && Number.isFinite(k) && k >= 0 ? k : 1;
}

/** Currently missing limbs — from the body's cluster alive flags. */
export interface MissingLimbs {
  legL: boolean;
  legR: boolean;
  armL: boolean;
  armR: boolean;
}

/** The collapse clock: phase, the monotonic meter, and the fall's age. */
export interface CollapseState {
  phase: CollapsePhase;
  /** Accumulated damage meter, clamped 0..1. */
  meter: number;
  /** Seconds since the fall started (only meaningful while not standing). */
  fallAge: number;
}

/** A fresh standing state with an empty meter. */
export function makeCollapseState(): CollapseState {
  return { phase: 'standing', meter: 0, fallAge: 0 };
}

/** Per-frame input from the damage/sever/keyboard wiring. */
export interface CollapseSignal {
  /** Wounds ADDED this frame (the new pushWound results). */
  wounds: readonly Wound[];
  /** Limbs whose cluster went DEAD this frame (severLimb results). */
  severed: readonly LimbId[];
  /** Currently missing limbs — the wiring's cluster-alive mapping. */
  missing: MissingLimbs;
  /** Forced collapse — the K key hook. */
  forced: boolean;
  /** The body's rope set (collapseRopes output), echoed in the step while
   *  collapsed so the wiring can feed it to stepRig/relaxRopeConstraints. */
  ropes: readonly RopeLimit[];
  /** The body's toughness (MotionProfile.toughness): divides each wound's and sever's meter gain. Absent = 1. */
  toughness?: CollapseToughness;
}

/** One collapse step — the mode + data the wiring turns into a physical fall. */
export interface CollapseStep {
  state: CollapseState;
  phase: CollapsePhase;
  /** True when exactly one leg is missing — hop-limp gait, NOT collapse.
   *  Meaningful while standing; the gait already derives hop from its own
   *  missing skew, so this is the explicit contract for the wiring. While
   *  collapsed (any phase) hop is false — a horizontal corpse has no gait. */
  hop: boolean;
  /** Rest-pose pull multiplier (0..1): multiply stepRig's restStiffness by
   *  this. 1 while standing; ramps to 0 over fallReleaseTime; 0 after. */
  restPull: number;
  /** The added one-sided joint-limit constraints to relax after stepRig each
   *  frame (relaxRopeConstraints). Empty while standing. */
  ropes: RopeLimit[];
  /** True once the corpse has been down fallSettleTime — a state flag only;
   *  the corpse stays interactive. */
  settled: boolean;
}

/**
 * One collapse step: accumulates the meter from fresh wounds/severs, checks
 * the trigger matrix, and advances the fall. Pure and deterministic — same
 * (state, signal, dt) always yields the same step.
 */
export function stepCollapse(state: CollapseState, sig: CollapseSignal, dt: number): CollapseStep {
  const T = COLLAPSE_TUNING;

  let meter = clamp01(state.meter);
  const tough = sig.toughness;
  for (const w of sig.wounds) meter = clamp01(meter + WOUND_PROFILES[w.type].radius * T.meterRadiusWeight * woundMeterScale(w) / toughnessFor(tough, w.type));
  for (const limb of sig.severed) meter = clamp01(meter + T.severedLimbWeight / toughnessFor(tough, 'sever'));

  let { phase, fallAge } = state;

  if (phase === 'standing') {
    const bothLegsGone = sig.missing.legL && sig.missing.legR;
    if (bothLegsGone || meter >= T.meterThreshold || sig.forced) {
      phase = 'falling';
      fallAge = 0;
    }
  }

  if (phase !== 'standing') {
    fallAge += Math.max(dt, 0);
    if (phase === 'falling' && fallAge >= T.fallSettleTime) phase = 'settled';
  }

  const collapsed = phase !== 'standing';
  const restPull = collapsed ? Math.max(0, 1 - fallAge / T.fallReleaseTime) : 1;

  return {
    state: { phase, meter, fallAge },
    phase,
    hop: phase === 'standing' && (sig.missing.legL !== sig.missing.legR),
    restPull,
    ropes: collapsed ? sig.ropes.map(r => ({ a: r.a, b: r.b, max: r.max })) : [],
    settled: phase === 'settled',
  };
}
