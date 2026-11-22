// src/lab/sdf-zombie/webgpu/game-hand-cannon.ts
//
// THE HAND CANNON's timing (spec docs/superpowers/specs/2026-11-22-hand-cannon-design.md):
// a two-handed single-shot whose SCREW BREECH is twisted, backed out of its
// threads and swung aside after every shot. Metres / degrees / seconds; no
// renderer dependency — game-hand-cannon-view.ts applies these numbers to the
// Blender nodes. Deliberately its own module, not a variant of the launcher's
// break-action (owner, 2026-11-22: every weapon has its own mechanical action).

export const CANNON = {
  /** Recoil settles before the support hand leaves the fore-grip. */
  fireLeadSec: 0.30,
  reloadSec: 1.55,
  /** Support hand on the breech handle. */
  reachSec: 0.14,
  /** Handle turned: the interrupted threads are unlocked. */
  twistSec: 0.26,
  /** Plug backed straight out of the threads. */
  withdrawSec: 0.36,
  /** Plug swung aside on its hinge: chamber open. */
  swingSec: 0.52,
  /** The extractor has backed the case out; it is flying from here. */
  ejectSec: 0.60,
  /** Hand below the frame, holding the fresh round. */
  fetchSec: 0.78,
  /** Round at the chamber mouth, bore-aligned. */
  stageSec: 0.98,
  /** Round seated. */
  seatSec: 1.10,
  /** Hand back on the handle. */
  regripSec: 1.16,
  /** Plug swung back in line with the bore. */
  shutSec: 1.28,
  /** Plug pushed home into the threads. */
  pushSec: 1.34,
  /** Handle turned back: locked. */
  lockSec: 1.44,
  twistRad: Math.PI / 2,
  withdrawM: 0.018,
  swingRad: 100 * Math.PI / 180,
  roundLengthM: 0.078,
  caseLengthM: 0.062,
  /** The Round node's origin sits this far forward of the Breech marker (model script ROUND_ORIGIN). */
  roundOriginM: 0.039,
  stageGapM: 0.012,
} as const;

export interface CannonState {
  loaded: boolean;
  spent: boolean;
  fireAge: number;
  reloadAge: number;
  shots: number;
}
export function makeCannonState(): CannonState {
  return { loaded: true, spent: false, fireAge: Infinity, reloadAge: Infinity, shots: 0 };
}
export function cannonReady(s: CannonState): boolean {
  return s.loaded && s.reloadAge === Infinity && s.fireAge >= CANNON.fireLeadSec;
}
/** Identity on refusal, so callers emit shot effects only for an accepted shot. */
export function fireCannon(s: CannonState): CannonState {
  return cannonReady(s) ? { ...s, loaded: false, spent: true, fireAge: 0, shots: s.shots + 1 } : s;
}
/** R on a loaded gun cycles a LIVE round (spent stays false), as the launcher does. */
export function reloadCannon(s: CannonState): CannonState {
  if (s.reloadAge !== Infinity || s.fireAge < CANNON.fireLeadSec) return s;
  return { ...s, loaded: false, reloadAge: 0 };
}
/** Spend the step across fire → reload → ready, including one slow frame. */
export function stepCannon(s: CannonState, dt: number): CannonState {
  if (!(dt > 0) || !Number.isFinite(dt)) return s;
  const fireAge = s.fireAge + dt;
  let reloadAge = s.reloadAge;
  if (reloadAge !== Infinity) reloadAge += dt;
  else if (!s.loaded && fireAge >= CANNON.fireLeadSec) reloadAge = fireAge - CANNON.fireLeadSec;
  if (reloadAge !== Infinity && reloadAge >= CANNON.reloadSec) {
    return { ...s, fireAge, reloadAge: Infinity, loaded: true, spent: false };
  }
  return { ...s, fireAge, reloadAge };
}

export type CannonBeat = 'ready' | 'fire' | 'reach' | 'twist' | 'withdraw' | 'swing' | 'extract' | 'fetch'
  | 'carry' | 'insert' | 'regrip' | 'shut' | 'push' | 'lock' | 'settle';
export function cannonBeat(s: CannonState): CannonBeat {
  const t = s.reloadAge;
  if (t === Infinity) return s.loaded ? 'ready' : 'fire';
  if (t < CANNON.reachSec) return 'reach';
  if (t < CANNON.twistSec) return 'twist';
  if (t < CANNON.withdrawSec) return 'withdraw';
  if (t < CANNON.swingSec) return 'swing';
  if (t < CANNON.ejectSec) return 'extract';
  if (t < CANNON.fetchSec) return 'fetch';
  if (t < CANNON.stageSec) return 'carry';
  if (t < CANNON.seatSec) return 'insert';
  if (t < CANNON.regripSec) return 'regrip';
  if (t < CANNON.shutSec) return 'shut';
  if (t < CANNON.pushSec) return 'push';
  if (t < CANNON.lockSec) return 'lock';
  return 'settle';
}

export function cannonSmooth(a: number, b: number, t: number): number {
  const u = Math.min(1, Math.max(0, (t - a) / (b - a)));
  return u * u * (3 - 2 * u);
}

/** The breech's three motions, each 0 (shut) → 1 (open). They never overlap:
 *  the plug backs out only once fully unlocked and swings only once clear of
 *  the threads, and closing runs the same order backwards. */
export interface CannonBreech { twist: number; withdraw: number; swing: number }
export function cannonBreech(t: number): CannonBreech {
  if (!Number.isFinite(t) || t <= 0) return { twist: 0, withdraw: 0, swing: 0 };
  const s = cannonSmooth;
  return {
    twist: s(CANNON.reachSec, CANNON.twistSec, t) - s(CANNON.pushSec, CANNON.lockSec, t),
    withdraw: s(CANNON.twistSec, CANNON.withdrawSec, t) - s(CANNON.shutSec, CANNON.pushSec, t),
    swing: s(CANNON.withdrawSec, CANNON.swingSec, t) - s(CANNON.regripSec, CANNON.shutSec, t),
  };
}

/** Whole-gun offset from rest. Degrees and metres, in the gun's parent (rig) space. */
export interface CannonPose { pitch: number; yaw: number; roll: number; dx: number; dy: number; dz: number }
const REST: CannonPose = { pitch: 0, yaw: 0, roll: 0, dx: 0, dy: 0, dz: 0 };
// The breech is the end nearest the camera and sits below the frame at rest. To
// show it, the muzzle DIPS (negative pitch lifts the breech) while the gun rises,
// moves in toward the centre and away from the eye, turned and rolled so the
// support hand works the plug beside it rather than in front of it. Tuned on the
// runtime captures (a muzzle-up present hid the whole breech below the frame).
const OPEN: CannonPose = { pitch: -14, yaw: 24, roll: -16, dx: -0.020, dy: 0.070, dz: -0.090 };
const KEYS: readonly ({ t: number } & CannonPose)[] = [
  { t: 0, ...REST },
  { t: CANNON.reachSec, pitch: -5, yaw: 8, roll: -6, dx: 0.000, dy: 0.025, dz: -0.030 },
  { t: CANNON.swingSec, ...OPEN },
  { t: CANNON.regripSec, ...OPEN },
  { t: CANNON.lockSec, pitch: 3, yaw: 5, roll: -3, dx: 0.004, dy: 0.004, dz: -0.004 },
  { t: CANNON.reloadSec, ...REST },
];
export function cannonReloadPose(t: number): CannonPose {
  if (!Number.isFinite(t) || t <= 0) return { ...REST };
  for (let i = 1; i < KEYS.length; i++) {
    const a = KEYS[i - 1]!, b = KEYS[i]!;
    if (t <= b.t) {
      const u = cannonSmooth(a.t, b.t, t);
      const mix = (x: number, y: number) => x + (y - x) * u;
      return { pitch: mix(a.pitch, b.pitch), yaw: mix(a.yaw, b.yaw), roll: mix(a.roll, b.roll),
        dx: mix(a.dx, b.dx), dy: mix(a.dy, b.dy), dz: mix(a.dz, b.dz) };
    }
  }
  return { ...REST };
}
/** A big muzzle climb and shove back, settled to exactly zero at fireLeadSec. */
export function cannonRecoil(t: number): CannonPose {
  if (!Number.isFinite(t) || t < 0 || t >= CANNON.fireLeadSec) return { ...REST };
  const k = cannonSmooth(0, 0.04, t) * (1 - cannonSmooth(0.04, CANNON.fireLeadSec, t));
  return { pitch: 14 * k, yaw: 0, roll: 2.5 * k, dx: 0, dy: -0.012 * k, dz: 0.085 * k };
}

export interface CannonCartridge {
  seated: boolean;
  /** How far the extractor has backed the round/case out along the bore. */
  extractM: number;
  carry: number | null;
  insert: number | null;
  /** Displacement from the fully extracted centre in the bore's out/side/up basis. */
  eject: { out: number; side: number; up: number; spin: number } | null;
}
export function cannonCartridge(t: number, spent: boolean): CannonCartridge {
  const length = spent ? CANNON.caseLengthM : CANNON.roundLengthM;
  const extractM = cannonSmooth(CANNON.swingSec, CANNON.ejectSec, t) * length;
  const dt = t - CANNON.ejectSec;
  return {
    seated: t < CANNON.ejectSec || t >= CANNON.seatSec,
    extractM,
    carry: t >= CANNON.fetchSec && t < CANNON.stageSec ? cannonSmooth(CANNON.fetchSec, CANNON.stageSec, t) : null,
    insert: t >= CANNON.stageSec && t < CANNON.seatSec ? cannonSmooth(CANNON.stageSec, CANNON.seatSec, t) : null,
    // Out of the breech, hard to the side and up: the breech is beside the face.
    eject: dt >= 0 && dt < 0.52 ? { out: dt * 0.55, side: dt * 0.9, up: dt * 1.7 - 3.4 * dt * dt, spin: dt * 11 } : null,
  };
}

export type CannonV3 = readonly [number, number, number];
export function cannonMix(a: CannonV3, b: CannonV3, u: number): [number, number, number] {
  return [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u];
}
/** Support-hand path. `handle` is the LIVE handle position, so between two
 *  handle keys the hand rides the twisting, swinging plug exactly. */
export function cannonSupportHand(t: number, fore: CannonV3, handle: CannonV3, stage: CannonV3, seat: CannonV3): CannonV3 {
  if (!Number.isFinite(t) || t <= 0) return fore;
  const fetch: CannonV3 = [fore[0] - 0.06, fore[1] - 0.22, fore[2] + 0.12];
  const keys: readonly { t: number; p: CannonV3 }[] = [
    { t: 0, p: fore },
    { t: CANNON.reachSec, p: handle }, { t: CANNON.swingSec, p: handle },
    { t: CANNON.fetchSec, p: fetch },
    { t: CANNON.stageSec, p: stage }, { t: CANNON.seatSec, p: seat },
    { t: CANNON.regripSec, p: handle }, { t: CANNON.lockSec, p: handle },
    { t: CANNON.reloadSec, p: fore },
  ];
  for (let i = 1; i < keys.length; i++) {
    const a = keys[i - 1]!, b = keys[i]!;
    if (t <= b.t) {
      if (a.p === b.p) return a.p;
      return cannonMix(a.p, b.p, cannonSmooth(a.t, b.t, t));
    }
  }
  return fore;
}
