// src/lab/sdf-zombie/webgpu/chainsaw/contract.ts
//
// Define the chainsaw inputs, live weapon API and diagnostic snapshot.

import type { Vec3 } from '../../types';
import type { Wound } from '../../damage';
import type { AimPoint } from '../free-aim';
import type { ZombieActor } from '../game-actor';
import type { SawContact, SawTrace } from './contact';
import type { BoneResponse } from './drift';
import type { SawPhase } from './pose';
import type { SawSliceDebug } from './slice';

export interface ChainsawDeps {
  eye(): Vec3;
  /** The aim ray's direction (world, unit): through the free-aim reticle (game-weapon-rig aimDir). */
  aimDir(ignoreSawPull?: boolean): Vec3;
  /** A straight ray capped at `reach` (game-hit-trace traceMeleeHitFrom). */
  traceMelee: SawTrace;
  /** Blood for a saw cut at the bar's contact: `incoming` is the way the chain runs there (game-bleed registerCutBleed). */
  bleed(a: ZombieActor, wound: Wound, point: Vec3, incoming: Vec3): void;
  /** One throw of flesh off the open cut `wound` at the bar's contact; `chain` is the way the chain runs there
   *  (game-bleed throwSawFlesh). Absent: none. */
  flesh?(a: ZombieActor, wound: Wound, point: Vec3, chain: Vec3): void;
  /** The flesh (m) under the bar on the open cut's prim `primIdx`, from the skin point `point` along `bar` (world):
   *  cut.ts fleshThickness's reading (0: none there; SAW_THROUGH.maxThick: not a limb). Absent: marched on the
   *  posed body with only that prim's cluster in it (a test fake has no field to march). */
  thickness?(a: ZombieActor, primIdx: number, point: Vec3, bar: Vec3): number;
}

export interface ChainsawDebug {
  drift: AimPoint;
  bone: BoneResponse;
  phase: SawPhase; rev: number; bite: number; held: boolean;
  /** This tick's contact, null when the bar is in nothing. */
  contact: SawContact | null;
  /** Bites started (a new bite: contact after none, or on another actor). */
  bites: number;
  /** The chain texture's U offset (repeats run since boot). */
  chainU: number;
  /** The bite's open cut: whose, the ring wound's event id (-1: none on the ring), its depth and length (m), the
   *  blade plane's normal (world) and the cuts this bite has stamped. Null with no bite on a body in the world. */
  cut: { actorId: number; eventId: number; depth: number; len: number; normal: Vec3; cuts: number } | null;
  /** Cut wounds the saw has stamped since boot. */
  cutsTotal: number;
  /** Seconds the bite in progress has been on its body (0 with none). */
  biteSec: number;
  /** Blood on the bar and chain, 0 clean to 1 soaked (blood.ts). */
  blood: number;
  /** Flesh throws asked of the dep since boot. */
  fleshThrown: number;
  /** The open cut's flesh under the bar as last measured (m; 0: no cut, or none measured; SAW_THROUGH.maxThick: not a
   *  limb, or the body refused), and how near through it is (cut.ts nearThrough, 0..1). */
  thick: number; near: number;
  /** Cuts that went through since boot, and what the last one took off (null: none yet). */
  throughs: number; lastThrough: 'limb' | 'head' | 'split' | 'torso' | null;
  slice: SawSliceDebug | null;
  /** Where the drawn saw is (world, gate readback only), whether the GLB is in, and how many hands are on it. */
  rig: { grip: Vec3; tip: Vec3; visible: boolean; glb: boolean; hands: number };
}

export interface ChainsawHarness {
  readonly drift: AimPoint;
  onMouseDown(button: number): boolean;
  onMouseUp(button: number): void;
  tick(dt: number): void;
  updateRig(): void;
  syncFill(): void;
  refreshLights(): void;
  /** Seams (gates): hold and let go without pointer lock. `press` returns whether it took. */
  press(): boolean;
  release(): void;
  /** The forward move intent the bite adds to the player's (0..1 of walk speed; game-tick): SAW_CUT.pull times how
   *  far the bar is in the flesh, while a body further than SAW_CUT.pullStop is being cut. */
  pull(): number;
  /** Seam (gates, tuning): one settled saw cut on `actorId` along a→b (world), seen along `view`, `depth` m deep
   *  (default 0.08). Returns the wounds stamped (0: no such actor). */
  cut(actorId: number, a: Vec3, b: Vec3, view: Vec3, depth?: number): number;
  /** Seam (gates): force the bite's open cut on `actorId` through now, whatever its depth and age, at the bar's
   *  last contact. What came off, or null (no open cut on that body under the bar, or the body refused). */
  through(actorId: number): 'limb' | 'head' | 'split' | null;
  /** Gate and tuning seam: set the blood level (clamped to 0..1). */
  setBlood(level: number): void;
  /** Measurement seam: false stops the flesh throws (the clock still runs); true, the default, as played. */
  setFlesh(on: boolean): void;
  /** True for good once slot 9 has been asked for (the switch's first tick): the saw's meat pool is warmed from then
   *  on, not before (game-meat-gib.ts MeatGibDeps.sawEquipped). */
  everEquipped(): boolean;
  debug(): ChainsawDebug;
  dispose(): void;
}
