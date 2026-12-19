// src/lab/sdf-zombie/webgpu/game-actor.ts
//
// The zombie actor record for the game page, its combat and navigation step, damage handling, and furniture avoidance helpers.
//
// One wandering zombie in the game page: the lab's motion pipeline
// (stepMotion -> stepRig -> applyRig -> view.update) wrapped per body, minus
// everything this page does not do — no wounds, no chunks, no blood, no
// collapse triggers. The lab's wiring (lab-main.ts ~2330) is the reference;
// this is the same drive with empty damage signals.
//
// crowd-alive has NOT landed at the time of writing, so there is no per-actor
// record to reuse — this wrapper IS the actor record for the game page. It
// imports the shared building blocks; it does not touch lab-main.
//
// ROOM CLAMP. stepWander already clamps to the injected bounds (the room
// interior, inset). Furniture is a second constraint the bounds cannot
// express, so the wrapper rejects it post-step: a wanderer whose new position
// lands inside a furniture AABB (fattened by the body radius) is put back and
// its target is dropped, so the next step picks a fresh heading. A clamp,
// not navigation.

import { splashCrowns } from './crown-rule';
import type { EncounterNavigation } from './encounter-navigation';
import type { EncounterOrder } from './encounter-director';
import type { BuildResult } from '../build-body';
import { bindRig, applyRig, headQuatOf, impulseAt, pinTips, type BoundRig } from '../rig-bind';
import {
  TEAR_TUNING, ruptureGore, rupturePosed, ruptureProgress,
  type RuptureFrame, type RupturePlan, type TearState, type TearTuning,
} from '../gib-tear';
import {
  applyMelt, applyMeltOrgans, meltFrameOf, meltInitBody, progressAt, remeltClusters, stepMelt as advanceMelt, MELT_TUNING_BODY,
  MELT_TUNING, type MeltBodyTuning, type MeltFrame, type MeltState,
} from '../melt';
import {
  groupCentroid, meltGroupOf, groupReleaseProgress, limbOfGroup, meltBoneSpawnVel, mulberry32,
  partitionBones, releaseOrder, releaseThreshold, type BoneGroup,
} from '../melt-bones';
import { constrainRigBends, stepRig, type RigPoint } from '../rig';
import { joystickSwell } from '../joystick';
import { surfaceTable, type ArcDrive } from '../brain-arcs';
import { sdBody } from '../validate';
import { ageJiggle, boneEndPoints, jiggleBulk, jiggleFlesh, kickJiggle, type JiggleKick } from '../flesh-jiggle';
import { ANKLE_LIMITS, BODY_COLLIDE, carryFeet, CORPSE_POINT_R, floorGrip, FOOT_CARRY, FOOT_PLANT, HIP_LIMITS, SPINE_CONES, plantFeet, relaxAnkles, relaxBodyCollisions, relaxBraces, relaxHipCones, relaxRopeConstraints, relaxSpineCones, releaseFeet, toughnessFor } from '../collapse';
import { addToVolley, BLOW_AIR_DAMPING, BLOW_AIR_SEC, EMPTY_VOLLEY, planBlowAway, VOLLEY_SEC, type KillVolley } from '../blow-away';
import { addSpin, deathThrowVelocities, launchPoints, planDeath, type DeathPlan } from '../soft-death';
import { CORPSE_SHOVE, DEATH_FALL, pickBurnFall, pickDeathFall, type DeathFallChoice } from '../death-fall';
import { BLOW_THROW } from '../blow-away';
import { applyDeathState, hasDeathState } from '../death-state';
import { inflateHead, SWELL_SEC } from '../head-pop';
import {
  MAX_WOUNDS, lipsAfterSever, pushWound, unwarpHit, WOUND_PROFILES, woundCarveNormal, woundWorldPos, clothDecal, wetLipWound,
  type Wound, type WoundType,
} from '../damage';
import type { SplitWarp } from '../head-split';
import { burstTuning } from '../head-burst';
import { GUN_WET_LIP, gunWetLipFor } from '../torn-lips';
import { severLimb, severDistal, type SeverResult } from '../sever';
import { planeSever, woundsAfterPlane } from '../plane-sever';
import { cutAlong } from './saw-cut';
import { soldierInjury, soldierArmCutAllowed, injuryPoints, SOLDIER_INJURY_TUNING } from '../soldier-damage';
import { blastPlates, freshPlates, hitPlate, isShed, restHitPoint, shedPlates, type PlateState } from '../plate-armor';
import { posedDetachedChunk } from '../detached-pose';
import { cutLimbs, cutChains, chainOrder, jointPoint, midJointCut, JOINT_TOUGHNESS, SOLDIER_TOUGHNESS } from '../connectivity';
import type { LimbId, Primitive, Vec3 } from '../types';
import { SECTOR_BODY_RADIUS_M, SECTOR_STEP_M } from './sector-def';
import { createFloater, type FloaterSpace } from './floater-move';
import {
  woundFromPellet, woundFromSlug, woundFromSplash,
} from './game-weapon';
import {
  makeMotionJoints, makeMotionState, stepMotion, planSubSteps, SUBSTEP_TUNING,
  applyFloorContact, corpseLift, FALL_DROP_M, MOTION_TUNING, STANDING_RIG, releasedRestScale,
  type MotionJoints, type MotionState, type MotionSignals,
} from '../motion';
import { makeRng, headingDir, type Rng, type WanderBounds } from '../wander';
import { rotateYaw } from '../gait';
import { BRAIN_TUNING, type BrainPlayer } from '../brain';
import { makeZombieMind, type EnemyMind } from './enemy-mind';
import { mergeMaxRadiusFor, scaleGunCrater, type GoreTuning } from '../gore-tuning';
import { pelletFalloffAt, pelletFalloffWound } from '../pellet-falloff';
import { isGoreBody, isSoldierFamily, resolveBurnTier, wantsTorsoGuards, ZOMBIE_PROFILE, type MotionProfile } from '../motion-profile';
import { BARREL_REST, INDEX_REST, barrelsDriven, stepBarrelIndex, stepBarrelSpin, type BarrelIndex, type BarrelSpin } from '../barrel-spin';
import { lightsModeFor, statusLights, type StatusLights } from '../status-lights';
import { judderLevel, type MotionFrame } from '../motion';
import type { SwingVariant } from '../attack';
import { SWORD_TUNING } from '../sword-swing';
import { HOUND_TUNING } from '../hound-attack';
import type { MissingLimbs } from '../collapse';
import {
  CORPSE_CONTACT, clearOfBoxes, clearOfSegs, pushOutOfBodies, pushOutOfBoxes, pushOutOfSegs,
  type BodyHit, type BodyObstacle, type ContactBox, type ContactSeg,
} from '../corpse-contact';
import type { ZombieGpuView } from './zombie-gpu';
import { createWoundRing, WOUND_RING_CAP, type CharacterView, type WoundPointTransform } from './character-view';
import { createTorsoWounds } from '../shared-wounds/torso';
import { soldierVisualWounds } from '../soldier-wounds';
import { meltWoundPoint, meltWoundRows } from '../melt-wounds';
import { soldierStaggerDuration } from '../soldier-stagger';
import type { Aabb } from './game-level';
import { GUN_GRIP, gunPoint } from '../carry';
import { add, cross, normalize, qMul, qRotate, sub } from '../vec';
import { planSlump, slumpVelocities } from '../slump-death';
import { skinDetailFor } from './march/body/blocks/light/skin-detail-proto';
import { layerOn } from './light-layers';
import { createBurnPanic, stepBurnPanic, type BurnPanicState } from '../burn-behaviour';
import type { LevelGround } from './level-ground';

/** Signals for an undamaged wanderer — every frame, verbatim. */
const CALM: Omit<MotionSignals, 'dt'> = {
  shot: null,
  fire: false,
  wounded: { armL: false, armR: false, legL: false, legR: false },
  severed: [],
  missing: { legL: false, legR: false, armL: false, armR: false },
  headAlive: true,
  forcedCollapse: false,
  freshWounds: [],
};

/** Wound-type ids the shader expects — same mapping as lab-main's TYPE_ID. */
/** A panicking burner moving slower than this (m/s) for this long (s) is blocked: it turns. */
const BURN_STUCK_MPS = 0.25;
const BURN_STUCK_SEC = 0.3;
const TYPE_ID: Record<WoundType, number> = { pellet: 0, blast: 1, burn: 2 };

/** Hit shove along the shot direction, PER WOUND PROFILE — the defect this
 *  file shipped with was one constant (0.05) for everything, so a slug
 *  stamped a blast-profile wound and then shoved like a single pellet. The
 *  baseline is the lab's own scale (lab-main.ts: blast 0.16, pellet 0.06,
 *  burn 0.04); the slug path rides 'blast' because woundFromSlug stamps the
 *  blast calibre. Raised slightly above the lab for first-person range —
 *  the lab's numbers were tuned for a god-cam further out (see the lab's
 *  "scaled up in the motion-polish pass" note). */
const IMPULSE: Record<WoundType, number> = { pellet: 0.07, blast: 0.18, burn: 0.04 };

/** Stagger amplitude multiplier sent with a SLUG's motion signal — the slug
 *  is a hand-cannon round and should lurch harder than the lab's tuned
 *  blast response (stagger.ts StaggerHit.gain; default 1 = lab amplitudes).
 *  Pellets send no gain: eight arrive together and re-flinch the body. */
const SLUG_GAIN = 1.3;
/** A round his armour stopped shoves the rig this fraction of IMPULSE: the
 *  plate takes the hit, the man barely rocks (the juggernaut). */
const ARMOR_SHOVE = 0.35;

/** SOFT TARGETS (MotionProfile.soft — the cultist; owner playtest 2026-09-24,
 *  second pass). Trigger pulls to kill; the range (m) inside which a slug
 *  severs (an arm) or pops a head. 6 m: across a small room — eyeballed. */
export const SOFT_TUNING = { hitsToKill: 2, severRange: 6 } as const;

/** Heavy-hit root knockback: initial ground-plane speed (m/s) along the
 *  shot's horizontal direction — the body's ROOT actually travels back
 *  (a real stumble, not just a joint offsets), decaying at BLAST_KNOCK_DECAY
 *  per second. ∫ v0·e^(−kt) ≈ v0/k metres of total travel. */
const BLAST_KNOCK_MPS = 1.2;
const BLAST_KNOCK_DECAY = 7;
/** A death this soon after the last volley (sim s) is that volley's kill: it may blow him away (blow-away.ts). */
const KILL_VOLLEY_SEC = 0.5;
/**
 * A THROWN CORPSE KNOCKS THE BODY IT HITS (owner playtest 2026-11-12: "a thrown body cant like knock or displace
 * another body"). A corpse joint that meets a standing body at `minSpeed` (m/s into it) or faster gives that body the
 * blast-class reaction (stagger.ts lurch; a soldier's medium stagger) and a root knock along the blow of `knockPerMps`
 * of the joint's speed, capped at `knockMax` (m/s; it decays at BLAST_KNOCK_DECAY, so 3 m/s is 43 cm of travel).
 * `gain` scales the stagger from `minSpeed` to `fullSpeed`. One knock a `cooldown` (sim s), and a corpse strikes a
 * body only in the step it arrives (`arrival`, s: noteBodyHit). No wound, no meter: it staggers, it does not hurt.
 * Probe (a zombie shot dead by double-barrel volleys 0.6-1.6 m in front of another, ragdoll and authored fall, 60 Hz
 * and bullet time): the first joints arrive at 3-7 m/s, one knock of 1-2.4 m/s a throw (15-35 cm of travel), the
 * same at both step sizes; a corpse settling against a body's shins is under 2 m/s.
 */
export const BODY_KNOCK = {
  minSpeed: 3, fullSpeed: 12, gain: [0.6, 1.2], knockPerMps: 0.35, knockMax: 3, cooldown: 0.6, arrival: 0.3,
} as const;

/**
 * THE BLAST SIGNAL'S DIRECTION MUST BE A UNIT VECTOR, and handing it a VELOCITY
 * is what tore bodies in half.
 *
 * `stagger.ts` turns the shot signal into a pose reaction by SCALING its `dir`
 * by metre-valued amplitudes (`lurchAmp` 0.26 m, `flinchAmp` 0.085 m) and
 * writing the result into `rootOffset` plus `offsets.chest`/`offsets.neck`/the
 * shoulders. Every one of those is a METRE offset, so `dir` has to be unit —
 * the module's own header calls it "the shot direction".
 *
 * `blast()` passed `impulse.vel` — the resolver's concussion VELOCITY, 2.0 m/s
 * at the launch floor and 25.2 point-blank — so the lurch became
 * `0.26 x 25.2 x 1.3(gain) = 8.5 m` of chest and neck offset. MEASURED
 * intra-body chest-to-foot span after a point-blank blast: 0.667 m -> **8.23 m**
 * in five frames, easing back to 0.67 m over the next half second. That is the
 * owner's "the upper torso/arms/head fly off leaving just the legs and then they
 * rubberband back to the body", to the metre — and it is also the same defect
 * behind the earlier "teleported outside the screen then animated backwards",
 * of which the `impulseAt` unit bug was the smaller half.
 *
 * The two facts are separate and both are needed: the DIRECTION of the reaction
 * (unit) and HOW HARD (a velocity, which only the root knock uses, and which
 * never displaces a joint relative to its neighbours).
 */
function unitOrZero(v: Vec3): Vec3 {
  const l = Math.hypot(v[0], v[1], v[2]);
  return l > 1e-6 ? [v[0] / l, v[1] / l, v[2] / l] : [0, 0, 0];
}

/** A detached piece, placed in WORLD space where the rendered limb hung.
 *  game-main turns this into a ballistic chunk + SDF view. */
export interface DetachedPiece {
  limb: LimbId;
  origin: Vec3;
  prims: Primitive[];
  tornAt: Vec3[];
  /** The piece's BONE prims (gore r3 refinement 6). Empty for sub-limb
   *  fragments, where a bone would have to be split across the cut. */
  bones: Primitive[];
  /** The launch a weapon asked for (world, m/s; the chainsaw's push along the chain). Absent: the spawner's own. */
  vel?: Vec3;
}

/** How far outside a furniture AABB a wanderer's centre must stay. */
const FURNITURE_MARGIN = 0.55;

// ---- chase routing (ground-plane, furniture-aware) ------------------------
// Pure helpers behind the actor's chase-target wiring. brain.ts stays pure
// geometry (self/player/room only), so obstacle knowledge lives HERE, next
// to the furniture rejection that already lives here.

/** Does the ground-plane segment p→q cross this furniture box, fattened by
 *  `margin` (the same fattening insideFurniture rejects at)? 2D slab test on
 *  x/z; y is ignored — bodies walk on the plane. Conservative: a segment
 *  that only TOUCHES the fattened boundary counts as crossing, so routing
 *  keeps a step of slack instead of shaving the corner. */
export function segmentCrossesBox(
  p: Vec3, q: Vec3, box: Aabb, margin = FURNITURE_MARGIN,
): boolean {
  let t0 = 0;
  let t1 = 1;
  const axes: [number, number, number, number][] = [
    [p[0], q[0] - p[0], box.min[0] - margin, box.max[0] + margin],
    [p[2], q[2] - p[2], box.min[2] - margin, box.max[2] + margin],
  ];
  for (const [a, d, lo, hi] of axes) {
    if (Math.abs(d) < 1e-9) {
      if (a < lo || a > hi) return false;   // parallel, outside the slab
      continue;
    }
    let ta = (lo - a) / d;
    let tb = (hi - a) / d;
    if (ta > tb) [ta, tb] = [tb, ta];
    t0 = Math.max(t0, ta);
    t1 = Math.min(t1, tb);
    if (t0 > t1) return false;
  }
  return true;
}

/** Swept-body clearance for a short directed combat move. */
export function clearCombatMove(from: Vec3, target: Vec3, furniture: readonly Aabb[]): boolean {
  // The push-out solver can leave the centre exactly on the padded face.
  // A tenth-mm tolerance permits tangential/away motion from that contact.
  return firstBlockingBox(from, target, furniture, FURNITURE_MARGIN - 1e-4) === null;
}

/** Segment versus solid level geometry, including vertical clearance. */
export function segmentHitsBox(from: Vec3, to: Vec3, box: Aabb): boolean {
  let enter = 0, leave = 1;
  for (let axis = 0; axis < 3; axis++) {
    const d = to[axis]! - from[axis]!;
    if (Math.abs(d) < 1e-9) {
      if (from[axis]! < box.min[axis]! || from[axis]! > box.max[axis]!) return false;
    } else {
      const a = (box.min[axis]! - from[axis]!) / d;
      const b = (box.max[axis]! - from[axis]!) / d;
      enter = Math.max(enter, Math.min(a, b));
      leave = Math.min(leave, Math.max(a, b));
      if (enter > leave) return false;
    }
  }
  return true;
}

/** Push a position that ended up inside a fattened furniture box back out
 *  along its shallowest axis, per box in injection order. Depths here are
 *  sub-step-sized (the rejection fires per 1/60 s step), so this is a
 *  slide-to-the-face, not a teleport — which is the point: a body pressing
 *  a face keeps the TANGENTIAL component of its step and slides along it,
 *  and that slide is what lets the chase router round a corner. */
export function pushOutOfFurniture(
  p: Vec3, furniture: readonly Aabb[], margin = FURNITURE_MARGIN,
): Vec3 {
  let x = p[0]!;
  let z = p[2]!;
  for (const f of furniture) {
    const minX = f.min[0] - margin, maxX = f.max[0] + margin;
    const minZ = f.min[2] - margin, maxZ = f.max[2] + margin;
    if (x <= minX || x >= maxX || z <= minZ || z >= maxZ) continue;
    const west = x - minX, east = maxX - x;
    const north = maxZ - z, south = z - minZ;
    const min = Math.min(west, east, north, south);
    if (min === west) x = minX;
    else if (min === east) x = maxX;
    else if (min === north) z = maxZ;
    else z = minZ;
  }
  return [x, p[1], z];
}

/** The first furniture box the segment p→q crosses (injection order), or
 *  null when the way is clear. */
export function firstBlockingBox(
  p: Vec3, q: Vec3, furniture: readonly Aabb[], margin = FURNITURE_MARGIN,
): Aabb | null {
  for (const f of furniture) {
    if (segmentCrossesBox(p, q, f, margin)) return f;
  }
  return null;
}

/** How far to the side of the goal the avoid way-point aims (m). Must exceed
 *  the level's widest furniture half-extent (room 2's crate: 0.9) plus the
 *  body margin (0.55), so the way-point sits outside the box's shadow along
 *  the avoid axis and the arc can actually round the blocker. */
const AVOID_OFFSET = 2.5;

/** The avoid way-point: `goal` pushed `offset` to `side`, along the
 *  perpendicular of (goal − p). Re-aimed every sub-step — it rotates with
 *  the body, which is what makes the chase ARC around the blocker instead of
 *  pressing into it. Not a parking spot: the wander's arrival branch cannot
 *  trap the body here because the point moves as the body moves. */
export function avoidPoint(
  p: Vec3, goal: Vec3, side: -1 | 1, offset = AVOID_OFFSET,
): Vec3 {
  const dx = goal[0] - p[0];
  const dz = goal[2] - p[2];
  const d = Math.hypot(dx, dz) || 1;
  // (goal − p) rotated ±90°: side +1 → (dz, −dx), side −1 → (−dz, dx).
  // y: the body's own floor (a way-point is a ground-plane goal; 0 on room levels).
  return [goal[0] + side * (dz / d) * offset, p[1], goal[2] + side * (-dx / d) * offset];
}

/** Committed avoid side for a blocked chase line: prefer the side whose
 *  way-point gives a clear first leg, tie-broken by the shorter total path
 *  (first leg + side-hop); +1 when everything ties. Computed ONCE per
 *  blocked episode (the caller keeps the answer) — re-picking every sub-step
 *  would flip sides as the body moves and jitter in place. */
export function pickAvoidSide(
  p: Vec3, goal: Vec3, furniture: readonly Aabb[], offset = AVOID_OFFSET,
): -1 | 1 {
  const scores = ([-1, 1] as const).map((side) => {
    const w = avoidPoint(p, goal, side, offset);
    const clear = firstBlockingBox(p, w, furniture) === null;
    const cost = Math.hypot(w[0] - p[0], w[2] - p[2])
      + Math.hypot(goal[0] - w[0], goal[2] - w[2]);
    return { side, clear, cost };
  });
  const clear = scores.filter(s => s.clear);
  const pool = clear.length ? clear : scores;
  pool.sort((a, b) => a.cost - b.cost);
  return pool[0]!.side;   // pool is non-empty by construction
}

export interface ZombieActor {
  readonly id: number;
  /** A floater's float state (floater-move.ts; sector levels), else null. */
  floatState(): { altitude: number; mode: 'idle' | 'chase'; dir: number; down: boolean } | null;
  corpseBakeEligible(): boolean;
  /** Run 5b: the refine twin is drawn only for a standing body inside the band —
   *  collapsing, settled and baked bodies never refine. */
  refineEligible(): boolean;
  damageRevision(): number;
  /** Diagnostic size of the persistent Soldier injury ledger. */
  injuryHistorySize(): number;
  pauseForBake(paused: boolean): void;
  readonly room: number;
  /** The LIVE body — severing replaces it (alive flags move). */
  readonly body: BuildResult;
  /** THE BODY it belongs to, when the caller supplied one. Null for the
   *  test and spike call sites that build from a bare body + view. */
  readonly character: CharacterView | null;
  readonly view: ZombieGpuView;
  /** Crowd stage a (?crowd=1): the type this body is attached to and its slot
   *  in that type's shared atlas/record buffer. Undefined = the per-body path. */
  crowd?: { type: import('./crowd-type').CrowdType; slot: number };
  /** Latest POSED body (world space) — what projectiles will raycast. */
  readonly posed: () => BuildResult;
  /** Diagnostic: the rig's joints (world) by name, as the last step solved them. */
  readonly rigJoints: () => { names: readonly string[]; points: Vec3[] };
  /**
   * The body the march is ACTUALLY drawing this frame: `posed()` in ordinary
   * play, or the rupture-displaced body while the window is running. The face
   * projection and any other per-frame read that must sit on the drawn surface
   * (not the clean pose) goes through this.
   */
  readonly drawnBody: () => BuildResult;
  readonly boundRig: () => BoundRig;
  /**
   * BEGIN THE RUPTURE WINDOW (gib-tear.ts): for `sec` seconds the march draws
   * the body with its planned regions pulled apart — flesh leading, bones
   * lagging — and `posed()` stays clean. `plan` is the reusable piece plan
   * prepared once from the clean posed body; the caller gibs the body with the
   * SAME plan at the offsets `tearFrame()` reports when `tearing()` goes false.
   * The actor owns the clock rather than the wiring because the window has to
   * end on a frame the actor has already stepped, or the chunks spawn from a
   * pose the body was never drawn in.
   */
  beginTear(at: Vec3, falloff: number, plan: RupturePlan): void;
  /**
   * ADVANCE THE WINDOW BY `dt` AND RE-DRAW THE BODY. The CALLER owns this
   * clock (game-main steps it for the bodies it has queued to gib) rather than
   * the body's own step, because the step is skippable — `?frozen=1`, and any
   * future distance/room culling of bodies — and a window whose clock stops is
   * a body that never becomes pieces.
   */
  stepTear(dt: number): void;
  /** Is the window still running? False before it starts AND after it ends. */
  readonly tearing: () => boolean;
  /** Seconds into the window (0 when not tearing) — the capture rig's clock. */
  readonly tearAge: () => number;
  /**
   * The body as LAST drawn by the rupture and the per-region offsets it was
   * built with, or null when not tearing. This is the hand-off: the caller
   * displaces the plan it passed to `beginTear` by `offsets` and spawns that,
   * so the displayed region and the spawned piece are the same prims at the
   * same transform.
   */
  tearFrame(): RuptureFrame | null;
  /** Drop the window immediately without gibbing (a reset, a bake pause). */
  endTear(): void;
  /** Retune the window for this actor (the page's `?gibtear*` knobs). */
  setTearTuning(t: Partial<TearTuning>): void;
  /**
   * MELT (melt.ts): the body liquefies where it stands. The flesh sags into a pool, the skeleton
   * falls out of it group by group (opts.onMeltBone) and what is left is a puddle. This IS the
   * death: from here on the body does not step, think or take hits, `motionFrame().collapsed` is
   * true (every "is it a corpse" reader), and `posed()` is the melted body (a shot meets the goo,
   * not a statue of where it stood). The caller owns the clock (stepMelt), like the rupture's.
   * False, and nothing done, when it is already melting, tearing or paused for a bake.
   * `hitWorld`: where it was hit. The melt then also opens THERE and spreads out through the body from it, as well
   * as rising from the feet.
   */
  beginMelt(hitWorld?: Vec3 | null): boolean;
  /** Advance the melt by `dt` and re-draw the body. Once the pool has set (progress 1) this is
   *  free: nothing is packed or uploaded again. */
  stepMelt(dt: number): void;
  /** True from beginMelt on, the finished puddle included. */
  readonly melting: () => boolean;
  /** 0..1, 0 when not melting. */
  readonly meltProgress: () => number;
  /** The pool has set AND stopped creeping: stepMelt has nothing left to do. */
  readonly meltDone: () => boolean;
  /** The bone groups (melt-bones.ts BoneGroup) this melt has let go of so far; empty when not melting. */
  readonly meltReleased: () => ReadonlySet<string>;
  /** Current ground position + facing. */
  readonly pose: () => { pos: Vec3; yaw: number };
  /** Ground-plane shove from crowd separation (crowd.ts), bounds- and
   *  furniture-clamped. */
  nudge(dx: number, dz: number): void;
  /** Encounter perception and routing verdict. Set BEFORE step(). */
  setEncounterOrder(order: EncounterOrder): void;
  setBrainInput(player: BrainPlayer | null, alerted: boolean): void;
  /**
   * BURNING PANIC (2026-09-18). Called by game-burning.ts on registry
   * transitions: true on the frame the body starts burning, false when it is
   * extinguished, burnt down or retired. While on, the mind's verdict is
   * overridden (the `doomed` pattern): the body stops attacking and panic-runs
   * from the player with flailing arms, falters, then (if its BurnTier dies)
   * burns to death on an authored burn fall (burn-behaviour.ts, burn-flail.ts).
   * Idempotent: repeating the current state is a no-op.
   */
  setBurning(on: boolean): void;
  /** Where this body is in its burn (burn-behaviour.ts): 'none' = not panicking; 'resumed' = its tier
   *  does not die and its panic is over; 'dead' = it burned to death. The capture trace's oracle, and
   *  what game-burning.ts polls to start the burn-down. */
  burnPhase(): 'none' | 'panic' | 'falter' | 'resumed' | 'dead';
  /** The decision layer — callers that must distinguish kinds, and the
   *  source of truth for every decision field this interface reports. */
  mind(): EnemyMind;
  readonly kind: 'zombie' | 'soldier';
  /** Per-character gore (MotionProfile.gore, gore-tuning.ts): the bleed and the flesh-bit throw read it. Null = shared. */
  readonly gore: GoreTuning | null;
  /** The MOTION PROFILE's name ('zombie' when none): how this body moves. Not which character it is: every
   *  character without a profile of its own moves on the zombie's (motion-profile.ts motionProfileFor), so the
   *  female, the schoolgirls, the bonewalker and the clowns all answer 'zombie' here. */
  profileName(): string;
  /** WHICH CHARACTER this is: its name in the character registry (opts.characterName, else the CharacterView's
   *  entry, else the profile's name). Rules that belong to one character ask this, never profileName(). */
  characterName(): string;
  meleeCapable(): boolean;
  /** The LAST motion frame, or null before the first step. character-view's
   *  pose() reads `gun` (the held prop's transform) and `collapsed` (release
   *  the prop) off it — the whole frame rather than those two fields, so the
   *  actor does not have to grow an accessor every time the prop needs one
   *  more thing from motion. */
  motionFrame: () => MotionFrame | null;
  /** Seconds since this body last fired. Feeds the held prop's muzzle rise. */
  sinceFire: () => number;
  /** The chaingun's barrel angle, or the launcher's tube index (rad;
   *  barrel-spin.ts), 0 for every other weapon. Feeds the held prop's
   *  `Barrels` node. */
  barrelSpin: () => number;
  /** Plate armour for the kit view (plate-armor.ts): the shed plate ids and
   *  the impact points since the last call (drained). null = no armour. */
  armorView: () => { shed: ReadonlySet<string>; hits: Vec3[] } | null;
  /** The kit's status lights (status-lights.ts): the mind's state as a
   *  heartbeat / strobe / stutter, LEDs dropping out as the plates take
   *  damage. Only kits with `led`/`core` materials show it. */
  statusLights: () => StatusLights;
  /** True once the profile's disarm plate (armor.disarmPlate, the warbull's
   *  launcher) has been shot off: game-main drops the held prop, the ranged
   *  mode ends, and the status lights burn red. */
  disarmed: () => boolean;
  /** This frame's melee-ring verdict for this body (melee-ring.ts). Set
   *  BEFORE step(), like setBrainInput. */
  setRingInput(hasToken: boolean, drift: -1 | 0 | 1): void;
  /** The bodies a corpse of this actor's can hit this frame (corpse-contact.ts), everyone's bodyObstacles(). Set
   *  BEFORE step(), like setRingInput. Optional: a fake without it has none. */
  setBodyObstacles?(obstacles: readonly BodyObstacle[]): void;
  /** What a thrown corpse hits of this body: an upright cylinder while it stands, its trunk once it is down. */
  bodyObstacles?(): BodyObstacle[];
  /** The standing bodies this actor's corpse struck since the last call (drained): whose, the way the blow drives it
   *  (unit, level) and the joint's speed into it (m/s), the fastest per body. game-tick hands each to bodyKnock. */
  takeBodyHits?(): { id: number; dir: Vec3; speed: number }[];
  /** A thrown corpse struck this body (BODY_KNOCK): stagger and a root knock along `dir`. False when it took none
   *  (too slow, knocked a moment ago, or already down or dying). */
  bodyKnock?(dir: Vec3, speed: number): boolean;
  /** True while game-main should submit this body to crowd separation at the
   *  wider engaged radius. */
  engagedForCrowd(): boolean;
  /** True while the ring may not revoke this body's token (mid-swing). */
  committed(): boolean;
  step(dt: number): void;
  /** UPDATE LOD (actor-lod.ts): true when nothing transient is under way — no damage pending or in the last
   *  2 s of its own sim time, no knock, not dying, doomed, burning, tearing, popping or collapsed — so a body
   *  out of sight may step less often. Optional: a fake without it is treated as restless (always stepped). */
  settled?(): boolean;
  /** VIEW SYNC (sector perf, 2026-10-25). false: step() still moves, poses and thinks, but skips the GPU
   *  view's per-frame upload (the body pack, the head rotation, the wound rows) — for a body no view can
   *  see. true: back on, and a view left stale is uploaded at once from the current pose, so it is right
   *  before it is drawn (catchUp false: leave it to the next step(), which uploads anyway). Default true.
   *  Hits, blasts, the rupture and the corpse baker write the view as always, and settle what is owed. */
  setViewSync(on: boolean, catchUp?: boolean): void;
  /** Live wound ring (for HUD/debug). */
  wounds: () => readonly Wound[];
  /** Rendered carve spheres, also used to exclude occluder hulls. */
  visualWounds: () => readonly Wound[];
  /** The wounds baked into the wound volume (WoundRing.baked): off the ring, still holes in the body. */
  bakedWounds: () => readonly Wound[];
  /** Preview transitions advance even while the motion/rig is frozen. */
  advanceWoundPreview(dt: number): boolean;
  /** Where `wound` was placed at stamp time, before the recoil shove — see
   *  the note on `stampWorld`. Null for a wound this actor never stamped
   *  (a blast bundle from stampBlast, or one evicted from the ring).
   *  DIAGNOSTIC ONLY: rendering must keep using woundWorldPos, so a crater
   *  rides the flesh it is carved into. */
  stampWorldOf: (wound: Wound) => Vec3 | null;
  /** CAPTURE SEAM: pin the next step()'s swing pose. Overwritten by the brain
   *  on the following step; null clears it. Never used by the game itself. */
  forceSwing(phase: number, side: 'L' | 'R', variant: SwingVariant, stationary?: boolean): void;
  /** Choreography + motion diagnostics from the LAST step() — the heavy-hit
   *  tuning seam (is the hold engaged? did the knock decay? did the meter
   *  cross?) and the capture driver's oracle. Not a simulation input. */
  debug: () => {
    holdSecs: number;
    knockV: number;
    phase: string;
    meter: number;
    blend: number;
    speed: number;
    staggerKind: string | null;
    /** The authored fall this body is playing (death-fall.ts), or null. */
    fallKind: string | null;
    /** The burn flail's amplitude handed to motion on the last step (motion.ts cfg.burnFlail), or null for none. */
    burnFlail: number | null;
    /** The swing variant handed to motion on the last step (the mind's attack after every override), or null. */
    attack: string | null;
    target: Vec3 | null;
    idle: number;
    state: string;
    side: 'L' | 'R';
    variant: string;
    hasToken: boolean;
    alert: boolean;
    swingT: number;
    /** Ranged vocabulary — the soldier's aim progress 0..1; zombies 0. */
    aimT: number;
    meleeContacts: number;
    /** The carry motion.ts used on the last step (carry.ts name), or null. */
    carry: string | null;
    /** prop.fistOnGrip bodies: metres from the fist (the middle of the right
     *  hand bone, wrist to hand tip) to the seated prop's grip on the last
     *  step. Null for every other body. The bride melee gate's number. */
    fistGrip: number | null;
    /** The same gap BEFORE the seat, to the grip where motion.ts put it:
     *  how far the solved fist is from the authored grip. */
    fistGripAuthored: number | null;
  };
  /**
   * One pellet lands at `hitWorld`, travelling along `dirWorld`.
   * Stamps a wound through damage.ts, shoves the rig, then runs the existing
   * sever checks; any detachment is reported through `onSever` as world-space
   * piece data. Safe to call while the wander is frozen — the pose refresh is
   * done here, not left to the next step().
   * Returns the wound THIS impact stamped (pre-sever — a hit that also
   * severs reports its stump through onSever), so callers can hang per-hit
   * effects (bleed emitters) off the exact wound without ring-index sniffing.
   */
  hit(hitWorld: Vec3, dirWorld: Vec3, shot?: import('../damage').ShotProvenance): Wound | null;
  /** The brain's electricity this frame (brain-arcs.ts), for a profile with a fleshJiggle: how hard it seizes
   *  (motion.ts judderLevel), where its brain is and how big. Null for every other body. */
  arcDrive(): ArcDrive | null;
  /**
   * A SLUG (one big projectile) lands at `hitWorld`: same choreography as
   * hit() but stamps the slug calibre crater. Separate method on purpose —
   * nothing about the pellet path may drift while it is under diagnosis.
   * Returns the stamped wound — see hit().
   */
  hitSlug(hitWorld: Vec3, dirWorld: Vec3, shot?: import('../damage').ShotProvenance): Wound | null;
  /**
   * HIT BATCHING (2026-09-05). Between beginHits() and endHits(), hit() /
   * hitSlug() stamp the wound and apply the shove but DEFER the expensive
   * tail — sever checks, rig re-solve, the whole-body repack + upload, and
   * the wound-row rewrite — to ONE flush in endHits(). A double-barrel burst
   * at point blank lands ~16 pellets in one frame; unbatched that was 16
   * repacks in one frame (12–18 ms CPU per landing frame, the owner's
   * "50 ms spike when I shoot up close" — hit-profile.mjs, 2026-09-05).
   * Callers that land ONE projectile need not batch: outside a batch the
   * tail runs inline exactly as before.
   */
  beginHits(): void;
  endHits(): void;
  /**
   * Diagnostic blast: push a resolver-provided bundle of blast wounds
   * (resolveExplosion ran against this actor's POSED body) with no shove,
   * no flinch and no severing — geometry only, so a captured crater is not
   * moved by its own impact. Routes through the same wound ring + carve
   * upload the pellet path uses.
   */
  stampBlast(wounds: readonly Wound[]): void;
  /** Re-run the wound upload now (a render-side wound look changed). */
  refreshWoundUpload(): void;
  /** Debug seam: sever a limb as a shot would ('full' or a chain index for severDistal). */
  debugSever(limb: LimbId, at?: 'full' | number): boolean;
  /**
   * A RESOLVED EXPLOSION's full effect on this body — the dynamite path.
   * Stamps the blast wounds (geometry + carves), credits the collapse meter
   * with the resolver's `meterCredit` DIRECTLY (never through `freshWounds` —
   * see the implementation's doc block and the X1.23 contract), raises the
   * blast reaction (flinch/stagger/knock), shoves the rig once at the nearest
   * surface, and runs the sever tail.
   *
   * The caller checks `BodyExplosionEffect.gibbed` FIRST and gibs the actor
   * instead of calling this — a gibbed body wants no sever claims.
   *
   * `wounds` must have been resolved against THIS actor's posed body with
   * `bodyYaw: pose().yaw`, exactly as `stampBlast` requires.
   *
   * `effect.reaction` narrows the reaction for melee: 'flinch' or 'none'.
   */
  blast(effect: ActorBlastEffect): void;
  /** Rewrite the ring wound with this event id in place (the chainsaw's growing cut, saw-cut.ts): no reaction, no
   *  meter, no sever check; the wound rows are uploaded. False when that wound is no longer on the ring (or the body
   *  is melting): the caller stamps a new one. Optional: a fake without it always stamps anew. */
  regrowWound?(eventId: number, wound: Wound): boolean;
  /** The body on the bar: the mind's stagger hold, renewed (the saw calls it every beat, so the body neither walks
   *  nor swings while it is being cut). Optional: a fake without it is not held. */
  sawHold?(): void;
  /** The chainsaw went through at prim `primIdx` (the open cut's owner), where the blade plane through `point` with
   *  normal `n` (world) crosses it. A limb comes off there, square across (plane-sever.ts); a head-cluster prim takes
   *  the head off at the neck, whole. `vel` is the piece's launch (DetachedPiece.vel). `cutEventId`: the saw's own open
   *  cut; a limb's sever takes it off the ring whichever side of the cut it sat on. The body is re-posed and
   *  uploaded at once, so an actor that does not step shows the cut. Returns what came off, or null (the torso, a
   *  soldier or soft body, a melting body, a dead part). Optional: a fake without it is never cut through. */
  sawThrough?(primIdx: number, point: Vec3, n: Vec3, vel: Vec3, cutEventId?: number): 'limb' | 'head' | null;
  /** Melee head damage (game-head-damage.ts): a pure map applied to the posed body after every applyRig (the per-frame step and each hit's re-pose). null removes it. */
  setHeadDeform(fn: ((posed: BuildResult) => BuildResult) | null): void;
  /** The head split (head-split.ts): after every applyRig and the head deform, `fn` gives the split for that pose in
   *  world space, or null while the head is closed; it rides `posed().split`, so sdBody (every strike, shot and trace)
   *  sees the opened halves. The prims stay the closed head's. null removes the hook. */
  setHeadSplit(fn: ((posed: BuildResult) => SplitWarp | null) | null): void;
  /** THE POP (head-pop.ts), for a body that has an onHeadPop: the head swells for `swellS` seconds (0: none) and then
   *  bursts along `dir` (world): the head cluster is severed with no flying chunk, and onHeadPop gets the swollen
   *  head for its burst, its debris and the skull's pieces. While it swells the head stays on, and no sever takes it.
   *  False, and nothing done, when the head is already gone or already popping, or the body has no onHeadPop. */
  beginHeadPop(dir: Vec3, swellS: number): boolean;
  /** The head is swelling toward its pop. */
  headPopping(): boolean;
  /** The pop's own clock: advance the swell by `dt` and burst the head when it is spent. Called once a tick for
   *  every actor, frozen or not (a frozen actor never steps: the gates), before the actors step; it re-poses the
   *  actor itself. True while a pop is running or just burst (a frozen cast's hulls are then stale). */
  advanceHeadPop(dt: number): boolean;
  /** Re-pose NOW so a changed head deform shows on a frame this actor did not step (a frozen actor:
   *  `?frozen=1`, the gates). Without it the posed and drawn head keep whatever the deform was at the
   *  last hit's re-pose — the wobble's peak squash, forever. The same refresh as blast()'s tail. */
  reposeHead(): void;
  /** Shove ONE rig point (the nearest free one to `at`, never the jaw) by `delta` metres — rig-bind
   *  impulseAt, the same Verlet kick hit() gives a pellet (IMPULSE); the rest pose springs it back. The
   *  flail's head snap (flail-impact.ts FLAIL_IMPACT_FEEL.zombie.headSnapM). A frozen actor does not
   *  step, so on one the displacement holds until it does. */
  rigImpulse(at: Vec3, delta: Vec3): void;
}

/** The slice of explosion-aoe.ts's `BodyExplosionEffect` the actor needs. */
export interface ActorBlastEffect {
  wounds: readonly Wound[];
  /** Σ wound radii × COLLAPSE_TUNING.meterRadiusWeight, falloff-scaled. */
  meterCredit: number;
  /** Concussion shove at the nearest surface point, or null. `vel` is the
   *  world-space velocity; its direction also anchors the reaction. */
  impulse: { at: Vec3; vel: Vec3 } | null;
  /** How the body reacts (default 'blast'). A melee weapon sends
   *  'flinch' for a tap — a pellet-class signal, no stagger, no knock — and
   *  'none' for a gouge-only batch, whose crater already raised the reaction. */
  reaction?: 'blast' | 'flinch' | 'none';
  /** Melee head damage: the brain is out; collapse and die now (collapse.ts sig.forced, motion's fallFatal). */
  forceCollapse?: boolean;
  /** A 'blast' reaction's strength × this (default 1): the stagger gain and the root knock's speed. The
   *  impulse's size cannot carry it — the reaction takes only its direction (unitOrZero). The flail's
   *  bigger shove (flail-impact.ts FLAIL_IMPACT_FEEL.zombie.reactionGain). */
  gain?: number;
  /** The root knock even on a body that normally only staggers (a soldier): the doomed body's hit beat
   *  (gib-switch.ts `beat`), which must read as a shove on every kind. Default false. */
  forceKnock?: boolean;
}

/** Melt progress (0..1) up to which a melting body's motion still steps (step()). 0.45: the front has taken the
 *  shins and is into the thighs; from there the body is sinking, not standing. (0.3 at the 2 s melt: 0.6 s.) */
export const MELT_MOTION_UNTIL = 0.3;
const NO_GROUPS: ReadonlySet<string> = new Set();

/**
 * ONE MELT'S OWN NUMBERS (owner, 2026-11-15: "some random variance to make it more exciting repeated"). Rolled once
 * when it starts, from a seeded rng: how fast it goes, how unevenly it sags and how far it runs, which way the body
 * pours off, when (and now and then whether late) it slumps, and which of the early flesh gobs drop.
 */
export function rollMelt(rng: () => number): { rate: number; tuning: MeltBodyTuning; slumpAt: number; gobs: number[] } {
  const span = (lo: number, hi: number) => lo + (hi - lo) * rng();
  const dir = rng() * Math.PI * 2, lean = span(0, 0.22);
  return {
    rate: span(0.8, 1.25),
    tuning: {
      ...MELT_TUNING_BODY,
      seed: Math.floor(rng() * 1000),
      stagger: MELT_TUNING_BODY.stagger * span(0.6, 1.4),
      stretch: MELT_TUNING_BODY.stretch * span(0.6, 1.5),
      spread: MELT_TUNING_BODY.spread * span(0.8, 1.35),
      lean: [Math.cos(dir) * lean, Math.sin(dir) * lean],
    },
    // Usually part-way; one melt in five it holds on, standing as a skeleton in a column of goo, and drops late.
    slumpAt: rng() < 0.2 ? span(0.6, 0.7) : span(0.34, 0.5),
    gobs: MELT_GOB_AT.filter(() => rng() < 0.65),
  };
}
/** Counts melts on this page: with the actor's seed it seeds each melt's variation, so the same character melted
 *  twice (a respawn keeps its seed) does not melt the same way twice. */
let meltSerial = 0;
/** Whether a melting body is let go to slump as a ragdoll at MELT_SLUMP_AT (setMeltSlump; __sdfGame.setMeltSlump).
 *  Off, it holds its last pose while the bones drop out of it. A page-wide switch for A/B, not per body. */
let meltSlump = true;
export function setMeltSlump(on: boolean): void { meltSlump = on; }
export function meltSlumpOn(): boolean { return meltSlump; }
/** The set pool's afterlife: it creeps `spread` (a share of its spread) further over `sec` seconds, easing out. */
export const MELT_AFTER = { sec: 2.5, spread: 0.3 } as const;
/** Drips: one every `every` of progress, between `from` and `to`. */
export const MELT_DRIP = { from: 0.1, to: 0.85, every: 0.07 } as const;
/** false (the game): a melting body packs no SDF bone rows, and game-main shows its MESH skeleton behind the flesh
 *  as it runs off (the skull, its eyes, the ribs), each group leaving the mesh as it is let go. The reveal is
 *  gradual by construction, which the SDF path's bare fold never was. true keeps the old SDF path. */
export const MELT_SDF_BONES = false;
/** Melt progress from which the skeleton folds bare (shows through the thinning flesh). 0.3: the legs and
 *  forearms are running by then. */
export const MELT_BARE_AT = 0.3;
/** Melt progress at which each early flesh gob drops (opts.onMeltGob). */
export const MELT_GOB_AT: readonly number[] = [0.04, 0.09, 0.14, 0.2, 0.27, 0.35];

export function createZombieActor(opts: {
  navigation?: EncounterNavigation;
  /** What the body stands on, on a SECTOR level (ctx.world.level.ground): the motion step eases
   *  its feet to the floor under it. Absent on room levels (FLAT_GROUND), where the motion step
   *  gets no floorAt and every frame is exactly what it was. */
  ground?: LevelGround;
  /** SECTOR levels only, with `ground`: true when the segment a→b is blocked by the sector walls,
   *  floors or ceilings (sector-ray.ts sectorSightBlocker). A ranged mind with no encounter order
   *  then sees from 1.4 m over its floor to 1.4 m over the player's, through open sector space. */
  sectorSight?: (a: Vec3, b: Vec3) => boolean;
  /** SECTOR levels only, with `ground`: this body FLOATS (the teratoma; floater-move.ts, Doom's MF_FLOAT).
   *  Its motion floor is its float altitude, not the floor under it: idle it cruises high and wanders on
   *  chase-dir legs, chasing it glides down toward the player; moves are refused only where the body does
   *  not fit (walls, low openings), never for a step or a drop. `navigation` should be this space's. Dead
   *  (collapsed, doomed), it falls to the real floor. */
  floater?: FloaterSpace;
  id: number;
  room: number;
  body: BuildResult;
  view: ZombieGpuView;
  /** THE BODY it belongs to, when the caller has one — build, GPU view, face,
   *  kit, prop, and (from task 4b) damage.
   *
   *  OPTIONAL, AND `body`/`view` STAY REQUIRED, deliberately. Making this the
   *  only way in broke eight existing test call sites and hull-spike-main:
   *  they construct actors from a lightweight fake body and view, and a
   *  CharacterView cannot be faked cheaply because building one creates a real
   *  GPU view. An API change that forces eight test files to change is a
   *  design that made the actor untestable without a GPU — so the actor keeps
   *  taking the two halves, and callers that HAVE a CharacterView hand it over
   *  as well, for the damage delegation in task 4b. */
  character?: CharacterView;
  /** The character's name in the registry, for a caller with no CharacterView to hand over (characterName()). */
  characterName?: string;
  /** Experimental fixed torso presets, off for the normal game. */
  boundedWounds?: boolean;
  start: Vec3;
  seed: number;
  bounds: WanderBounds;
  furniture: readonly Aabb[];
  /** The level's solid boxes (walls, solids, gates, barrels: ctx.world.colliders), read each corpse step: a corpse's
   *  points are pushed out of them (corpse-contact.ts). Absent: a corpse meets only the floor. */
  colliders?: () => readonly ContactBox[];
  /** The decision layer. Absent = the zombie's, so every existing call site
   *  and every pin is untouched by construction. */
  mind?: EnemyMind;
  /** Per-character motion profile. Absent = the zombie's, matching
   *  stepMotion's own `cfg.profile ?? ZOMBIE_PROFILE` fallback. */
  profile?: MotionProfile;
  /** The body fired its weapon this frame. Called from step(); the wiring
   *  spawns the flash and the pellets. */
  onFire?: (shot: { origin: Vec3; direction: Vec3 }) => void;
  /** Diagnostic/gameplay contact pulse; the game intentionally has no health. */
  onMeleeContact?: (event: { actorId: number; variant: SwingVariant }) => void;
  /** Receives every detached piece, already placed in world space, plus the
   *  stump wound the sever stamped on the REMAINING body (null when no live
   *  anchor existed) — the bleed emitters register from it directly. */
  onSever?: (piece: DetachedPiece, stumpWound: Wound | null) => void;
  /** HEAD POP (soft targets, owner 2026-09-24: the cultist's head shot is a
   *  big blood burst, not the zombie's flying head). When set, a killing
   *  head hit on a soft target removes the head outright — no flying chunk —
   *  and calls this with the head's world centre, the shot direction and the
   *  neck's stump wound, for the caller's burst and bleed. */
  onHeadPop?: (head: { origin: Vec3; prims: Primitive[] }, dir: Vec3, stumpWound: Wound | null) => void;
  /** MELT: a rigid bone group (melt-bones.ts: skull, cage, pelvis, the eight long bones) has let go of the
   *  melting body. World-space bone prims, their centroid, and the gentle outward clatter to launch them with. */
  onMeltBone?: (piece: { group: string; limb: LimbId; origin: Vec3; bones: Primitive[] }, vel: Vec3) => void;
  /** MELT: a gob of flesh drops off the melting body at `at` (world), about `radius` metres across. */
  onMeltGob?: (at: Vec3, radius: number) => void;
  /** MELT: goo runs off the melting body at `at` (world): a drip for the blood sim. */
  onMeltDrip?: (at: Vec3) => void;
  /** A DECAPITATION ASKS FIRST. The wounds have cut the head off (the sever checks): `weapon` is what the hit that
   *  did it was ('other': a blast, a blade, anything that is not a gun round), `dir` its direction (world). Answer
   *  the seconds of swell to POP the head instead (beginHeadPop; 0 bursts at once), or null for the ordinary flying
   *  head. Absent: always the flying head. Needs onHeadPop as well. */
  onDecapitate?: (cause: { weapon: 'slug' | 'pellet' | 'other'; dir: Vec3 }) => number | null;
}): ZombieActor {
  const { body, view } = opts;
  // Skin detail under the highlight shoulder, per character (skin-detail-proto.ts). Optional call:
  // test fakes build actors from a lightweight view without it.
  view.setSkinDetail?.(layerOn('skinDetail') ? skinDetailFor(opts.profile?.name ?? 'zombie') : 0);
  let bound = bindRig(body);
  // Walking releases the static anchor bindRig pins — rest pull + stance
  // plants carry the body (lab-main's unpinnedRigPoints).
  bound = {
    ...bound,
    rig: { ...bound.rig, points: bound.rig.points.map(p => ({ ...p, pinned: false })) },
  };
  // The body was built standing at `start`, its spawn floor included (translateBody), but motion
  // measures the joints from the floor and adds MotionState.floorY (= start y) back: rebase them, or
  // a body spawned on a 2 m ledge would stand 4 m up. Room levels spawn at y = 0: the array as is.
  const startY = opts.start[1] || 0;
  const mj = makeMotionJoints(body, startY === 0 ? bound.rig.restPose
    : bound.rig.restPose.map(v => [v[0], v[1] - startY, v[2]] as Vec3));
  if (!mj) throw new Error(`zombie ${opts.id}: no motion joints`);
  // The motion step's floor (sector levels only; the key stays ABSENT otherwise, see motion.ts).
  const ground = opts.ground;
  // Sector levels: the floor a body stands on is the highest its disc touches (floorUnder, the rule
  // sector navigation stands it on), so it falls only once clear of a ledge, and a rise over
  // SECTOR_STEP_M (a wall) never lifts it. A ground without floorUnder reads the floor at the centre.
  // Mid-fall, a lip the disc touches is no landing: fallFloorAt (the centre floor) is.
  const floater = opts.floater && ground ? createFloater(opts.floater, opts.start, opts.seed) : null;
  /** A floater stops floating once it is dead: from then on it falls to, and lies on, the real floor. */
  let floaterDown = false;
  const floating = (): boolean => floater !== null && !floaterDown;
  const motionFloor = floater ? (x: number, z: number) => (floaterDown ? ground!.floorAt(x, z) : floater.altitude)
    : ground ? (ground.floorUnder
    ? (x: number, z: number) => ground.floorUnder!(x, z, SECTOR_BODY_RADIUS_M)
    : (x: number, z: number) => ground.floorAt(x, z)) : undefined;
  // A floater has no step rule (it floats to fit) and no lip to fall past: floorAt alone.
  const floorAt = floater ? { floorAt: motionFloor! } : ground && motionFloor ? {
    floorAt: motionFloor,
    maxStepUp: SECTOR_STEP_M,
    fallFloorAt: (x: number, z: number) => ground.floorAt(x, z),
  } : {};
  const joints: MotionJoints = mj;
  let state: MotionState = makeMotionState(opts.seed, opts.start);
  // Starting-phase variety: seed the initial heading so spawns don't parade.
  state = { ...state, wander: { ...state.wander, heading: (opts.seed % 8) * (Math.PI / 4) } };
  const rng: Rng = makeRng(opts.seed);
  /** A SECOND, independent RNG for swing-variant rolls. It must not share the
   *  wander/motion generator: drawing an extra value per frame from that one
   *  would shift every subsequent wander decision and change trajectories
   *  that existing tests and captures pin. */
  const swingRng: Rng = makeRng((opts.seed ^ 0x5eed5eed) >>> 0);
  // `current` is the LIVE body — severLimb/severDistal hand back a new
  // BuildResult with alive flags moved (prims are never removed/reordered).
  let current = body;
  // POSED FROM THE START, never the rest body (2026-09-28). An actor that has
  // not stepped yet — `?frozen=1`, a frozen capture/gate rig, a hit on the
  // frame it spawned — used to expose `body` here, whose rigid-head prims
  // carry NO orient. A wound stamped on it took damage.ts's axis frame; the
  // applyRig that every hit then runs gives those same prims `orient`, so the
  // read-back took the orient frame and the FIRST wound landed 2-12 cm off
  // (flail gate: 5.8-6.9 cm on the head). Every later hit stamped on applyRig
  // output and was exact. bodyYaw is 0 until the first step.
  let posed = applyRig(body, bound, 0);
  /** Melee head damage's per-actor head map (setHeadDeform), applied after
   *  every applyRig below. Null = the body exactly as the rig poses it. */
  let headDeform: ((p: BuildResult) => BuildResult) | null = null;
  /** The head split's per-actor hook (setHeadSplit), asked after the deform on every re-pose. Null, or a null
   *  answer = closed: the pose carries no `split` at all. */
  let headSplit: ((p: BuildResult) => SplitWarp | null) | null = null;
  /** ActorBlastEffect.forceCollapse, latched until the next step() feeds it
   *  to the motion signals (collapse.ts latches the fall from there). */
  let forceCollapseNext = false;
  /** THE POP in progress (beginHeadPop): seconds into the swell, its length, the burst's direction (world, unit or
   *  zero). Null on every frame of ordinary play. `popClock` is the swell's wobble clock (head-pop.ts inflateHead). */
  let pop: { t: number; dur: number; dir: Vec3 } | null = null;
  let popClock = 0;
  /** The one re-pose: applyRig, then the head deform (if any), then the pop's swell (if one is running), then the
   *  head split (if open). Every pose site (the per-frame step, stampBlast, blast(), flushHitTail) calls it. */
  const repose = (): BuildResult => {
    const p = applyRig(current, corpseDrawn(), bodyYaw);
    const d0 = headDeform ? headDeform(p) : p;
    const d1 = pop ? inflateHead(d0, Math.min(1, pop.t / pop.dur), popClock) : d0;
    const d = fleshSpec && fleshKicks.length
      ? jiggleFlesh(d1, fleshKicks, fleshSpec, fleshOf, skullEnds ? bound.rig.points[skullEnds[1]]?.pos ?? null : null) : d1;
    const s = headSplit?.(d) ?? null;
    return s ? { ...d, split: s } : d;
  };
  /**
   * THE RUPTURE WINDOW (gib-tear.ts). While this is set the march draws the
   * body with its planned regions pulled apart and the flesh leading the bones,
   * and `posed` itself stays the CLEAN body, so the resolver, the wound ring
   * and the gib's own piece plan all still see the body as it is. Null on every
   * frame of ordinary play.
   */
  let tear: TearState | null = null;
  /**
   * The piece plan this body is separating into, prepared ONCE from the clean
   * posed body when the window begins. The visualization (`rupturePosed`) and
   * the released chunks both read THIS plan, so the region drawn is the region
   * spawned.
   */
  let tearPlan: RupturePlan | null = null;
  /**
   * FLESH-PRIM → REGION lookup, built once when the window begins. The wound
   * upload needs it to carry each crater by the same rigid transform its
   * region's flesh got (see `refreshWounds`).
   */
  let tearPrimRegion: Int32Array | null = null;
  /** Per-actor copy of the window's shape, so a live seam can retune it. */
  let tearTuning: TearTuning = TEAR_TUNING;
  /**
   * THE BODY THE MARCH SHOULD DRAW THIS FRAME: the posed body with its planned
   * regions pulled apart when a rupture is running. EVERY view upload goes
   * through here, so the separation cannot appear on one path and be missing on
   * another.
   */
  const ruptureFrameNow = (): RuptureFrame | null =>
    tear && tearPlan ? rupturePosed(posed, tearPlan, tear, tearTuning) : null;
  const drawnPose = (): BuildResult => ruptureFrameNow()?.body ?? posed;
  /**
   * THE MELT (beginMelt). Non-null from the moment it starts and for the rest of the body's life:
   * the finished puddle is this state at progress 1. `frame` is where the posed body melts (its own
   * axis and floor), `restFrame` the same for the rest body the noise anchor reads. `drawn` is the
   * melted posed body as last uploaded; `set` is true once the progress-1 pool has been uploaded,
   * after which stepMelt does no work at all.
   */
  let melt: {
    state: MeltState; frame: MeltFrame; restFrame: MeltFrame;
    parts: Map<BoneGroup, Primitive[]>; order: BoneGroup[]; released: Set<BoneGroup>;
    rng: () => number; drawn: BuildResult; set: boolean;
    /** The hit, as a point of the REST body, or null: the melt also spreads from here (hitHeight). */
    hitRest: Vec3 | null;
    /** hitHeight's weight of the hit (0 feet .. 1 head) and the farthest flesh from it (body heights). */
    hitW: number; hitMax: number;
    /** THIS melt's own numbers (rollMelt): the body tuning it melts with, when it slumps, which gobs drop. */
    tuning: MeltBodyTuning; slumpAt: number; gobs: readonly number[];
    /** The skeleton has been let go to slump (slumpAt). */
    slumped: boolean;
    /** Seconds the set pool has gone on creeping (MELT_AFTER). */
    after: number;
    /** The craters the body showed when it began to melt, drawn going down with it until each closes
     *  (melt-wounds.ts); `woundsUp` while any is uploaded. Render only: the ring itself is empty. */
    wounds: readonly Wound[]; woundsUp: boolean;
  } | null = null;
  /** setViewSync: whether step() uploads the view, and whether a skipped upload is owed. */
  let viewSync = true, viewStale = false;
  /** A body mid-rupture is DOOMED: it is already dead for gameplay (the blast
   *  resolved the kill), it just has not finished coming apart. It must not keep
   *  attacking or moving while it tears. */
  let doomed = false;
  /**
   * BURNING PANIC (Task 2, 2026-09-18). Non-null from the frame the body is
   * set alight until it is put out. The per-substep step overrides the mind's
   * target/fire verdict — the `doomed` pattern — so neither brain learns a
   * "burning" state. `burnCruiseScale` is the speed multiplier handed to
   * motion; `burnFlail` is this frame's arm/trunk flail overlay (motion.ts).
   */
  let burnPanic: BurnPanicState | null = null;
  let burnCruiseScale = 1;
  /** setBurning(true) has been called and not yet undone (the edge guard). */
  let burningOn = false;
  /** This frame's flail for stepMotion; null = none. */
  let burnFlail: { t: number; seed: number; amp: number; fold: number } | null = null;
  let burnPhaseNow: 'none' | 'panic' | 'falter' | 'resumed' | 'dead' = 'none';
  /** The body burned to death: the collapse is forced and the fall is a burn fall. */
  let burnDied = false;
  /** Seconds the panicking body has been trying to run and getting nowhere (a wall, a corner). */
  let burnStuckT = 0;
  /** Can this body walk from where it stands to `p`? (The burn panic's blocked-turn probe.) */
  const burnClear = (p: Vec3): boolean => {
    // Inside the bounds by a margin, but never asked to be further from a wall than the body already
    // is: a run ALONG the wall it is pressed against must count as clear.
    const b = opts.bounds, m = 0.3, at = state.wander.pos;
    const loX = Math.min(at[0], Math.min(b.minX, b.maxX) + m), hiX = Math.max(at[0], Math.max(b.minX, b.maxX) - m);
    const loZ = Math.min(at[2], Math.min(b.minZ, b.maxZ) + m), hiZ = Math.max(at[2], Math.max(b.minZ, b.maxZ) - m);
    // With slack: a body standing just outside its bounds (a corner spawn) may run along the edge.
    const slack = 0.25;
    if (p[0] < loX - slack || p[0] > hiX + slack || p[2] < loZ - slack || p[2] > hiZ + slack) return false;
    // The END of the probe and its midpoint must be standable. Not the path from where the body is:
    // it is pressed against something (that is why it is asking), and a segment that starts on a
    // crate's padded face reads as blocked in every direction.
    const mid: Vec3 = [(at[0] + p[0]) / 2, at[1], (at[2] + p[2]) / 2];
    for (const q of [mid, p]) {
      if (insideFurniture(q)) return false;
      if (opts.navigation && !opts.navigation.canTravel(q, q)) return false;
    }
    return true;
  };
  const burnTier = resolveBurnTier(opts.profile);
  /** It burned to death AND its tier dies on a burn fall (BurnTier.fall); otherwise a burn death is its ordinary death. */
  const burnFell = (): boolean => burnDied && burnTier.fall;
  const burnSeed = opts.id * 7919 + 1;
  /**
   * Last world position the actor saw the player at. game-main does not call
   * setBrainInput (the encounter director feeds the mind instead), so the
   * burn-panic flee target reads the director's player when visible and this
   * cached point when the player is out of sight — a burning soldier must
   * still run away from where the player was, not a fixed axis.
   */
  let lastPlayerPos: Vec3 | null = null;
  let bodyYaw = 0;
  // (`entry?.`: a test's stand-in for the CharacterView may carry no entry.)
  const characterName = opts.characterName ?? opts.character?.entry?.name ?? opts.profile?.name ?? 'zombie';
  const soldierDamage = isSoldierFamily(opts.profile);
  /** A soft target (MotionProfile.soft) dies to its first bullet or blast hit;
   *  set on the hit, turned into a forced collapse on the next step. */
  const softTarget = !!opts.profile?.soft;
  /** This body dies on the free physics ragdoll, not an authored fall (MotionProfile.physicsDeath: the zombie). */
  const physicsDeath = !!(opts.profile ?? ZOMBIE_PROFILE).physicsDeath;
  /** Gun craters on this body take the wet red lip, and on its head the low lip (gunWetLip, headLip). */
  const goreBody = isGoreBody(opts.profile);
  let softKilled = false;
  /** The killing hit's death (soft-death.ts planDeath): the style's throw is
   *  applied on the first collapsed sub-step, a stagger first stays up
   *  `dyingT` seconds (optionally spraying `burstLeft` rounds). */
  let deathPlan: DeathPlan | null = null;
  let deathDir: Vec3 = [0, 0, 0];
  let deathThrown = false;
  /** BLOWN AWAY (blow-away.ts): the rounds of the latest volley, how long ago it landed (sim s), and whether
   *  this death has rolled and thrown. A thrown corpse goes limp at once, like the soft target's. */
  let volley: KillVolley = EMPTY_VOLLEY;
  let volleyAge = Infinity;
  let blowAwayRolled = false;
  /** A slump's feet hold a straight leg (a forward pitch pulling them taut is the rump up in the air); they let go
   *  only when the knee is folded out of range or would go under the floor (rig.ts). */
  const SLUMP_PLANT = { ...FOOT_PLANT, stretch: 1.01 };
  /** This corpse slumps forward over planted feet (slump-death.ts): the feet plant only for it. */
  let slumping = false;
  /** The killing volley struck the head (picks the fall; death-fall.ts). */
  let volleyHead = false;
  /** AUTHORED DEATHS (death-fall.ts): motion.ts asks once, on the first frame he is down dead. A heavy volley
   *  still rolls the blow-away chance (blow-away.ts); a hit now plays the 'blown' fall instead of a free throw. */
  const deathFall = (): DeathFallChoice => {
    // Burned to death: one of the three burn falls, seeded per body (death-fall.ts). It is the whole death: the
    // physics death's slump and blow-away are never rolled for it (they would launch the rig and cut the fall's pull).
    if (burnFell()) { blowAwayRolled = true; return pickBurnFall(burnSeed + 2, burnForward()); }
    blowAwayRolled = true;
    const t = volleyAge < KILL_VOLLEY_SEC ? planBlowAway(volley, blowRng) : null;
    const struck = !volley.upper && volleyAge < KILL_VOLLEY_SEC ? 'legs' : volleyHead ? 'head' : 'body';
    const choice = pickDeathFall({ blown: t ? t.base / BLOW_THROW.gun.base : null, struck }, blowRng);
    return Math.hypot(volley.dirWorld[0], volley.dirWorld[2]) > 1e-6 && volleyAge < KILL_VOLLEY_SEC
      ? { ...choice, impact: [...volley.dirWorld] as Vec3 } : choice;
  };
  let blownAway = false;
  /** Sim seconds since the blow-away throw. */
  let blownT = 0;
  const blowRng: Rng = makeRng((opts.seed ^ 0xb10aa7a7) >>> 0);
  let dyingT = 0;
  let burstLeft = 0;
  let burstClock = 0;
  let burstShot = false;
  let headPop = false;
  /** SCANNERS SWELL: a head-shot kill holds `swellDur` s (dyingT counts it
   *  down) while the head inflates (head-pop.ts inflateHead), then pops. */
  let swellDur = 0;
  let swellClock = 0;
  const deathRng: Rng = makeRng((opts.seed ^ 0xdea7dea7) >>> 0);
  /** Start a soft target's death: plan it once, from the killing hit. */
  function beginSoftDeath(dir: Vec3, limb: LimbId | undefined, bone: string | undefined, weapon: 'slug' | 'pellet' | 'blast', pop = false) {
    softKilled = true;
    deathDir = [...dir] as Vec3;
    deathPlan = planDeath({ limb, bone, weapon }, deathRng);
    dyingT = deathPlan.delaySec;
    burstLeft = deathPlan.burst;
    headPop = pop && !!opts.onHeadPop;
    if (headPop) {
      // Owner, second pass: 0.3-0.5 s was "a bit too delayed". SWELL_SEC
      // (head-pop.ts) keeps it a knob — a bullet-time mode will stretch it.
      swellDur = SWELL_SEC[0] + (SWELL_SEC[1] - SWELL_SEC[0]) * deathRng();
      swellClock = 0;
      dyingT = Math.max(dyingT, swellDur);
      burstLeft = 0;
    }
  }
  let deathStateApplied = false;
  /** SOFT HIT COUNT (owner, second pass: one hit was too soft). Counted per
   *  TRIGGER PULL — a shotgun's pellets share a shotId — so a volley is one. */
  let softHits = 0;
  const softShots = new Set<string>();
  let softShotSerial = 0;
  function newSoftShot(wound: Wound): boolean {
    const src = wound.shot;
    const id = src && 'shotId' in src && src.shotId !== undefined ? `shot:${src.shotId}`
      : `batch:${hitBatching ? diagnosticBatchShot : --softShotSerial}`;
    if (softShots.has(id)) return false;
    softShots.add(id);
    return true;
  }
  /** Distance to the player at the hit (the last seen position); Infinity when
   *  unknown, so an unknown shooter never counts as close. */
  function shooterDistance(): number {
    const pl = encounterOrder?.player ?? brainPlayer;
    if (!pl) return Infinity;
    return Math.hypot(pl.x - state.wander.pos[0], pl.z - state.wander.pos[2]);
  }
  let soldierFatal = false;
  let propReleaseRequested = false;
  /** The body is down or dying by a cause other than its fire: collapsed (a zombie's collapse is its death), a soft
   *  target's death reel, a fatal soldier. Its burn panic ends and its burn clock can no longer kill it. */
  const downOtherwise = (): boolean =>
    softKilled || soldierFatal || dyingT > 0 || state.collapse.phase !== 'standing' || !!lastFrame?.collapsed;

  // ---- damage state -------------------------------------------------------
  /** THE shared wound ring (character-view.ts). The character's own when the
   *  caller supplied one, otherwise a private one from the same factory — so
   *  the eight test call sites and hull-spike-main, which build actors from a
   *  bare body and view, run the SAME ring implementation the game does.
   *  One implementation, whoever owns it: the drift this refactor exists to
   *  kill came from two hand-written copies of the same sequence. */
  const woundRing = opts.character?.wounds ?? createWoundRing();
  woundRing.setMergeMaxRadius(mergeMaxRadiusFor(opts.profile?.gore));
  // Visual slots evict at MAX_WOUNDS; injury must not heal when a crater
  // disappears. Live regional histories stop growing after severing/death.
  const soldierWounds: Wound[] = soldierDamage ? [...woundRing.all()] : [];
  // PLATE ARMOUR (the juggernaut; plate-armor.ts). Absent for every other
  // character, so every branch below is a no-op for them.
  const armor = opts.profile?.armor ?? null;
  let plates: PlateState | null = armor ? freshPlates(armor.spec) : null;
  const disarmedNow = () => !!(armor?.disarmPlate && plates && isShed(plates, armor.disarmPlate));
  const injuryTuning = armor?.injury ?? SOLDIER_INJURY_TUNING;
  /** Plate impacts since the view last drained them (sparks). */
  const armorHits: Vec3[] = [];
  /** Explosion wounds crack every plate they reach, once per blast, and are
   *  never absorbed (dynamite is the answer to a tank). */
  function armorBlast(ws: readonly Wound[]): void {
    if (!armor || !plates || ws.length === 0) return;
    const r = blastPlates(armor.spec, plates, ws.map(w => current.prims[w.primIdx]?.bone));
    plates = r.state;
    for (const id of r.hit) {
      const w = ws.find(x => { const b = current.prims[x.primIdx]?.bone; return !!b && armor.spec.plates.find(p => p.id === id)!.bones.includes(b); });
      if (w) armorHits.push(woundWorldPos(posed.prims, w, bodyYaw));
    }
  }
  function recordSoldierInjury(w: Wound): void {
    if (!soldierDamage || soldierFatal || w.injuryIgnored || w.type === 'burn') return;
    const prim = current.prims[w.primIdx];
    if (prim && soldierInjury(current, soldierWounds, injuryTuning).missing[prim.limb as keyof MissingLimbs]) return;
    if (prim && !prim.dead && current.clusters.find(c => c.limb === prim.limb)?.alive) soldierWounds.push(w);
  }
  const torsoWounds = opts.boundedWounds ? createTorsoWounds(WOUND_RING_CAP) : null;
  if (torsoWounds) for (const w of woundRing.all()) torsoWounds.record(w, body);
  const pendingWounds: Wound[] = [];
  const pendingSevered: LimbId[] = [];
  let pendingShot: MotionSignals['shot'] = null;
  /** THE FLESH JIGGLE (MotionProfile.fleshJiggle, flesh-jiggle.ts): the kicks still ringing, the skull bone's two rig
   *  points (the kit on the flesh rides them), and which prims quiver (the frame's own flesh). */
  const fleshSpec = opts.profile?.fleshJiggle;
  const fleshKicks: JiggleKick[] = [];
  const skullEnds = fleshSpec ? boneEndPoints(opts.body.bones, 'skull') : null;
  const fleshOf = (p: Primitive): boolean => p.limb === 'torso' && p.bone === 'pelvis' && !p.metal;
  /** The brain the arcs crawl over: its core prim, and its semi-axes about that core at rest (the flesh's extent). */
  const brainCore = fleshSpec ? opts.body.prims.findIndex(p => fleshOf(p) && p.core) : -1;
  const brainRadii: Vec3 = (() => {
    const c = brainCore >= 0 ? opts.body.prims[brainCore]!.a : [0, 0, 0];
    const r = [0.3, 0.3, 0.3];
    for (const p of opts.body.prims) {
      if (!fleshOf(p)) continue;
      for (let k = 0; k < 3; k++) for (const e of [p.a, p.b]) r[k] = Math.max(r[k]!, Math.abs(e[k]! - c[k]!) + p.radius * p.scale[k]! * 0.85);
    }
    return [r[0]!, r[1]!, r[2]!];
  })();
  /** The brain's measured surface (brain-arcs.ts surfaceTable), once, against the rest body (a ray that meets a
   *  leg's root first seats its arc there: the current jumps to the frame). */
  const brainSurface = brainCore >= 0 ? (() => {
    const c = opts.body.prims[brainCore]!.a;
    return surfaceTable(p => sdBody([c[0] + p[0], c[1] + p[1], c[2] + p[2]], opts.body), brainRadii);
  })() : undefined;
  let reactionTime = 0;
  let shotWindow: number[] = [];
  const seenReactionShots = new Map<string, number>();
  let diagnosticShotSerial = 0;
  let diagnosticBatchShot = 0;
  let pendingPelletHits = 0;
  let pendingPelletShot: MotionSignals['shot'] = null;
  let meleeContacts = 0;

  let lastDebug: ReturnType<ZombieActor['debug']> | null = null;
  let encounterOrder: EncounterOrder | null = null;
  let routeCache: { goal: Vec3; path: Vec3[]; age: number } | null = null;
  const actorRoom = () => opts.navigation?.roomAt(state.wander.pos) || opts.room;
  const routeGoal = (goal: Vec3, dt: number): Vec3 | null => {
    const nav=opts.navigation;if(!nav)return goal;
    if(nav.canTravel(state.wander.pos,goal))return goal;
    if(!routeCache||routeCache.age>.6||Math.hypot(goal[0]-routeCache.goal[0],goal[2]-routeCache.goal[2])>.6)
      routeCache={goal,path:nav.route(state.wander.pos,goal),age:0};
    routeCache.age+=dt;return nav.follow(state.wander.pos,routeCache.path);
  };
  let lastFrame: ReturnType<typeof stepMotion>['frame'] | null = null;
  // The chaingun's spin follows the mind's state (barrel-spin.ts header).
  const spins = opts.profile?.gunner?.weapon === 'chaingun';
  let barrel: BarrelSpin = BARREL_REST;
  // The warbull's launcher INDEXES a tube per rocket instead (barrel-spin.ts).
  const indexes = opts.profile?.gunner?.weapon === 'rocket';
  let tubes: BarrelIndex = INDEX_REST;
  let firedSinceIndex = false;
  /** Sim seconds, for the status lights' heartbeat (status-lights.ts). */
  let lightsClock = 0;
  /** prop.fistOnGrip: the right hand tip, pinned along its motion target
   *  each step (pinTips `only`); the one-element list, built once. */
  const fistTips = ((): { tips: BoundRig['tips']; only: ReadonlySet<number> } | null => {
    const i = joints.index.handTipR;
    if (!opts.profile?.prop?.fistOnGrip || i === undefined) return null;
    const tips = bound.tips.filter(t => t.point === i);
    return tips.length ? { tips, only: new Set([i]) } : null;
  })();
  /** See debug().fistGrip / fistGripAuthored. */
  let lastFistGrip: number | null = null;
  /** debug().attack: the attack the last step handed motion. */
  let lastAttack: string | null = null;
  let lastFistGripAuthored: number | null = null;

  // Heavy-hit choreography state (blast-profile hits — the slug): the ROOT
  // knock. Knocked back along the shot's ground-plane direction from
  // BLAST_KNOCK_MPS, decaying exponentially at BLAST_KNOCK_DECAY/s (total
  // travel ≈ v0/k). Actor-owned on purpose: a wander.pos delta already
  // expresses it, so the shared motion modules and the lab's wiring — which
  // must stay bit-identical — are untouched. The walk STOP is not here: a
  // blast calls the mind's stagger() and the stagger state's hold gates
  // cfg.wander for blastHoldSec — locomotion is gated in exactly one place.
  let knockV = 0;
  let knockDir: Vec3 = [0, 0, 0];

  // ---- mind state ---------------------------------------------------------
  // The decision layer (the EnemyMind — brain.ts's machine or the soldier's,
  // wrapped) runs INSIDE the sub-step loop so a chase target is refreshed at
  // the same cadence the locomotion integrates at. Its target overrides
  // wander.target; its halt IS the single cfg.wander gate (the blast hold is
  // a brain state now); its swing phase becomes cfg.attack. The melee ring's
  // verdict and the blast flag arrive as inputs. Absent opts.mind = the
  // zombie's, which is what keeps every existing pin green by construction.
  const armWeapon = opts.profile?.armWeapon;
  const mind: EnemyMind = opts.mind ?? makeZombieMind(armWeapon ? { ...BRAIN_TUNING, swingSide: armWeapon.side } : undefined);
  let brainPlayer: BrainPlayer | null = null;
  /** A ranged mind's own sight to the player (no encounter order). Room levels: 1.4 m at both ends,
   *  furniture only, exactly as before. Sector levels: 1.4 m over the body's floor to 1.4 m over the
   *  player's feet (BrainPlayer.y, else the floor under the player), furniture and sector geometry. */
  const sightA: [number, number, number] = [0, 0, 0], sightB: [number, number, number] = [0, 0, 0];   // scratch: nothing keeps them
  const rangedSight = (pl: BrainPlayer): boolean => {
    const sx = state.wander.pos[0], sz = state.wander.pos[2];
    if (!opts.ground || !opts.sectorSight) {
      sightA[0] = sx; sightA[1] = 1.4; sightA[2] = sz;
      sightB[0] = pl.x; sightB[1] = 1.4; sightB[2] = pl.z;
      return !opts.furniture.some(box => segmentHitsBox(sightA, sightB, box));
    }
    // The player's real feet when the caller gave them (BrainPlayer.y), else the floor under them.
    const feet = pl.y ?? opts.ground.floorAt(pl.x, pl.z);
    if (!Number.isFinite(feet)) return false;
    sightA[0] = sx; sightA[1] = state.wander.pos[1] + 1.4; sightA[2] = sz;
    sightB[0] = pl.x; sightB[1] = feet + 1.4; sightB[2] = pl.z;
    return !opts.furniture.some(box => segmentHitsBox(sightA, sightB, box)) && !opts.sectorSight(sightA, sightB);
  };
  let brainAlerted = false;
  let ringToken = false;
  let ringDrift: -1 | 0 | 1 = 0;
  // One-step opt-in for the upright wound benchmark only. Keep the posed
  // wound ring, but don't feed its synthetic stamps into the collapse meter.
  let stationaryCapture = false;
  let forcedSwing: { phase: number; side: 'L' | 'R'; variant: SwingVariant } | null = null;
  let lastEngaged = false;
  let lastCommitted = false;
  // Committed avoid side while the direct chase line is blocked (0 = direct,
  // walking at the goal). Chosen once per blocked episode; see the routing
  // block inside step().
  let detourSide: -1 | 0 | 1 = 0;

  /** Every hole in the body: the ring's wounds and the ones baked into the wound volume (WoundRing.baked). The sever
   *  rules and the wounded limbs read this; a baked wound has left the ring, not the body. */
  const woundsWithBaked = (): readonly Wound[] => {
    const baked = woundRing.baked?.() ?? [];
    return baked.length ? [...baked, ...woundRing.all()] : woundRing.all();
  };
  function woundedLimbs() {
    if (soldierDamage) return soldierInjury(current, soldierWounds, injuryTuning).wounded;
    const w = { armL: false, armR: false, legL: false, legR: false };
    for (const wound of woundsWithBaked()) {
      const prim = current.prims[wound.primIdx];
      if (!prim) continue;
      if ((prim.limb === 'armL' || prim.limb === 'armR'
        || prim.limb === 'legL' || prim.limb === 'legR')
        && current.clusters.find(c => c.limb === prim.limb)?.alive) w[prim.limb] = true;
    }
    return w;
  }

  // A limb the body was BORN without is not missing. The teratoma (a floater) and the gutcrawler have no leg clusters
  // at all, and reading that as "both legs shot off" collapsed them on their first tick (collapse.ts bothLegsGone):
  // the floater dropped to the floor the moment it spawned (owner, enemy test arena, 2026-10-23).
  const bornWith = new Set<LimbId>(body.clusters.map(c => c.limb as LimbId));
  function missingLimbs(): MissingLimbs {
    if (soldierDamage) return soldierInjury(current, soldierWounds, injuryTuning).missing;
    const gone = (l: LimbId) => bornWith.has(l) && !(current.clusters.find(c => c.limb === l)?.alive ?? false);
    // A limb with ANY distal cut has lost its foot or hand (severDistal kills
    // the prim and everything outward), so it can no longer bear weight or
    // hold anything: count it as missing for the gait, collapse and carry.
    // Otherwise two shot-off shins left the torso standing on air, and (with
    // the elbow the usual cut since joint toughness, 2026-11-02) a forearm cut
    // left the prop in a hand that was gone. The cluster stays alive on a
    // mid-limb cut, so the stump still renders.
    const limbGone = (l: LimbId) => gone(l)
      || current.prims.some(p => p.limb === l && p.dead && p.op !== 'sub');
    return { legL: limbGone('legL'), legR: limbGone('legR'), armL: limbGone('armL'), armR: limbGone('armR') };
  }

  /** Carve upload: the SURFACE ANCHOR (the shader's sphere centre — the
   *  lab's deep-bowl look) plus the per-wound depth-slab cap (inward normal
   *  + max depth), which clips the sphere's reach so a crater on thin flesh
   *  floors before it perforates. Skipped entirely while there are no wounds
   *  (the common case), and tolerant of stub views without the method.
   *
   *  THE WOUND FRAME IS THE BODY FRAME (2026-09-02, the billboarding fix).
   *  Wounds are stamped on APPLYRIG OUTPUT (posed, world-space prims) WITH
   *  the live bodyYaw, and uploaded from the posed prims WITH the live
   *  bodyYaw. damage.ts does not rotate a world basis by the yaw — it uses
   *  the yaw to pick a canonical BODY-FRAME basis (de-yaw the prim axis,
   *  build the basis, re-yaw), so `local` comes out in the body frame and
   *  the frame turns with the flesh. Without it, every SPHERE prim (all four
   *  torso blobs, the shoulder balls) has no axis to carry the turn and its
   *  crater stayed viewer-fixed while the body rotated under it — the
   *  owner's back-wound-rotates-to-the-front report; head wounds ride the
   *  orient quat and were fine, limb capsules carry it in their axis.
   *
   *  SEVERING STAYS AT YAW 0 ON PURPOSE: runSeverChecks resolves the carve
   *  spheres against `current`, the REST body, which IS the body frame —
   *  yaw 0 there is the same frame as yaw θ on the posed prims. The old
   *  yaw-0-everywhere rule was defended by a measured failure ("worst
   *  neck-section sample stuck at 0.084 m > 0.055 m") that came from quoting
   *  the walk yaw against the REST body — a frame mismatch, not a reason to
   *  stamp at 0. Stamp(posed, θ) / upload(posed, θ) / resolve(rest, 0): one
   *  frame, three views of it. Same wiring as webgpu/lab-main's hero. */
  function refreshWounds(frame?: RuptureFrame | null) {
    // The upload lives on the ring now (character-view.ts), so the lab and the
    // game push identical carve rows — including the depth-slab normals the
    // lab had ZERO references to before this. The pose is ours to supply: the
    // ring owns the wound DATA, the caller owns the rig it is stamped against.
    const visual=torsoWounds?.visual(posed) ?? (soldierDamage ? soldierVisualWounds(woundRing.all(), WOUND_RING_CAP) : undefined);
    // RUPTURE: a crater must ride the rotating region it is carved into. The
    // ring computes the position from the CLEAN prims (the stored offset lives
    // in that frame); this applies that region's rigid transform to the result.
    // Re-running `frame()` on a rotated prim instead would reinterpret the
    // offset in a different frame — the stamp/upload mismatch the wound path
    // has been bitten by before.
    const xf: WoundPointTransform | undefined = frame && tearPrimRegion && tearPlan
      ? (v, primIdx, dir) => {
          const r = primIdx >= 0 && primIdx < tearPrimRegion!.length ? tearPrimRegion![primIdx]! : -1;
          if (r < 0) return v;
          const q = frame.quats[r];
          const off = frame.offsets[r];
          if (!q || !off) return v;
          const identity = q[0] === 0 && q[1] === 0 && q[2] === 0 && q[3] === 1;
          if (identity) return dir ? v : add(v, off);
          const pivot = tearPlan!.pieces[r]!.origin;
          return dir ? qRotate(q, v) : add(off, add(pivot, qRotate(q, sub(v, pivot))));
        }
      : undefined;
    woundRing.refresh(view, posed, bodyYaw, visual, xf);
  }

  function advanceWoundPreview(dt: number): boolean {
    if (!torsoWounds?.advance(dt)) return false;
    refreshWounds();
    return true;
  }

  /** Re-binds after a body edit, carrying live rig points across (bones are
   *  unchanged by severing — only alive flags move). Lab-main's rebind(). */
  function rebind() {
    damageRevision++; bakePaused = false;
    const keep = bound.rig.points;
    let next = bindRig(current);
    if (keep.length === next.rig.points.length) {
      next = {
        ...next,
        // jawGape carries over so a limb severed mid-swing does not shut the
        // bride's jaw for a frame (absent on every other body).
        rig: { ...next.rig, bodyYaw, headFollowsRig: bound.rig.headFollowsRig, headFollow: bound.rig.headFollow, jawGape: bound.rig.jawGape, points: keep.map(p => ({ ...p, pinned: false })) },
      };
    }
    bound = next;
  }

  function detach(limb: LimbId, r: SeverResult, vel?: Vec3) {
    if (r.chunk.prims.length === 0) return;
    const piece = posedDetachedChunk(current, posed, r.chunk, bodyYaw, !soldierDamage);
    current = r.body;
    // A soft target's gun hand goes with ANY cut on the right arm (a forearm
    // cut leaves the arm cluster alive, so missingLimbs never says so).
    if (softTarget && limb === 'armR' && !propReleaseRequested) {
      propReleaseRequested = true;
      opts.character?.releaseProp([0, 0, 0], opts.seed);
    }
    if (r.stumpWound) {
      woundRing.stamp(r.stumpWound, posed, bodyYaw);
      torsoWounds?.record(r.stumpWound, current, false);
      pendingWounds.push(r.stumpWound);
    }
    dropSeveredLips(r.stumpWound);
    pendingSevered.push(limb);
    rebind();
    opts.onSever?.({
      limb,
      origin: piece.origin, prims: piece.prims, bones: piece.bones, tornAt: piece.tornAt,
      ...(vel ? { vel } : {}),
    }, r.stumpWound);
  }

  function allowArmCut(limb: LimbId, fromPrim?: number): boolean {
    if (!soldierDamage || soldierFatal || (limb !== 'armL' && limb !== 'armR')) return true;
    const cluster = current.clusters.find(c => c.limb === limb)!;
    const order = chainOrder(current, cluster);
    if (!order.length) return false;
    let at: Vec3;
    if (fromPrim !== undefined) {
      const i = order.indexOf(fromPrim);
      if (i < 1) return false;
      at = jointPoint(current.prims[order[i - 1]!]!, current.prims[fromPrim]!);
    } else {
      const first = current.prims[order[0]!]!;
      const joint = order.length > 1 ? jointPoint(first, current.prims[order[1]!]!)
        : current.clusters.find(c => c.limb === 'torso')!.center;
      const distance = (p: Vec3) => Math.hypot(p[0] - joint[0], p[1] - joint[1], p[2] - joint[2]);
      at = distance(first.a) >= distance(first.b) ? first.a : first.b;
    }
    return soldierArmCutAllowed(current, soldierWounds, limb, at, injuryTuning);
  }

  /** A sever has just stamped `stump` (or none): the craters whose lips would now hang over it lose them
   *  (damage.ts lipsAfterSever), judged on the body as it is after the sever. */
  function dropSeveredLips(stump: Wound | null) {
    // The pose is the one the wounds were stamped on; which flesh is gone is the body's after the sever.
    const prims = posed.prims.map((p, i) => (current.prims[i]?.dead && !p.dead ? { ...p, dead: true } : p));
    const next = lipsAfterSever(woundRing.all(), prims, current.clusters, stump, bodyYaw);
    if (next !== woundRing.all()) woundRing.set([...next]);
  }

  /** HEAD POP: the head goes in a burst — no flying chunk (onHeadPop). `dir`: the burst's direction (the soft
   *  target's death throw when omitted). */
  function popHead(dir: Vec3 = deathDir) {
    const head = current.clusters.find(c => c.limb === 'head');
    if (!head?.alive) return;
    const r = severLimb(current, 'head');
    const piece = posedDetachedChunk(current, posed, r.chunk, bodyYaw, !soldierDamage);
    current = r.body;
    if (r.stumpWound) {
      woundRing.stamp(r.stumpWound, posed, bodyYaw);
      pendingWounds.push(r.stumpWound);
    }
    dropSeveredLips(r.stumpWound);
    pendingSevered.push('head');
    rebind();
    opts.onHeadPop?.(piece, dir, r.stumpWound);
  }

  /** What every pose change outside step() ends with: the pose, the view, the head's rotation, the wound rows. */
  function showPose() {
    posed = repose();
    uploadPose();
  }

  /** The rupture's view upload (stepTear's): the rupture frame, the gore ramp, the wounds riding their
   *  regions, the face riding the head region. Settles viewStale like uploadPose. */
  function uploadTear() {
    if (!tear) return;
    viewStale = false;
    // One frame computed once: the body, the wound carry and the face anchor must all read the SAME
    // transforms, or they disagree by a frame.
    const frame = ruptureFrameNow();
    view.update(frame?.body ?? posed, current);
    // ...and the material ramp rides the SAME clock, so at release the drawn
    // body is already wearing the gore strength the spawned chunks carry and
    // there is no one-frame material switch (see ruptureGore).
    view.setGoreStrength(ruptureGore(ruptureProgress(tear.age, tearTuning.sec)));
    // Wounds ride their rotating region (task 4).
    refreshWounds(frame);
    // THE FACE RIDES THE HEAD REGION. The head is one region; its displayed
    // orientation is composed over the rig's own head quat, so the projection
    // frame turns with the skull instead of staying pinned to the clean pose.
    // The CENTRE is handled by the per-frame `headShape(a.drawnBody())` in the
    // draw loop.
    if (frame && tearPlan) {
      const hi = tearPlan.pieces.findIndex(p => p.limb === 'head');
      const hq = hi >= 0 ? frame.quats[hi] : undefined;
      if (hq && !(hq[0] === 0 && hq[1] === 0 && hq[2] === 0 && hq[3] === 1)) {
        const base = headQuatOf(bound, bodyYaw) ?? [0, 0, 0, 1];
        view.setHeadRotation(qMul(hq, base));
      }
    }
  }

  /** The melted posed body and the melted rest body (the noise anchor's), for this progress. Released
   *  bone groups leave the bone rows (they are chunks now); organs melt with the flesh at half rate. */
  function meltBodies(m: NonNullable<typeof melt>): { drawn: BuildResult; rest: BuildResult } {
    const rows = (bps: readonly Primitive[], frame: MeltFrame): Primitive[] => bps.flatMap(p => {
      if (p.op === 'organ') return applyMeltOrgans([p], m.state, undefined, m.tuning, frame);
      if (p.op === 'bone') {
        const g = meltGroupOf(p.bone);
        if (m.released.has(g)) return [];
        // A BONE STAYS THIN UNTIL THE FLESH ROUND IT IS GOING. The skeleton folds bare for the whole melt, and at
        // full size the bones that lie close under the skin (the arm bones, the skull under the face) took the
        // surface at once: the body striped and lost its face on the first frame. Thin, they sit inside the flesh
        // and grow out through it as the melt front reaches their group.
        const k = boneShow(m, g);
        return k >= 1 ? [p] : [{ ...p, radius: p.radius * k, ...(p.radiusB !== undefined ? { radiusB: p.radiusB * k } : {}) }];
      }
      return [p];
    });
    // THE POOL CREEPS ON after it has set (MELT_AFTER): a little more spread, easing out.
    const creep = m.after > 0 ? 1 - Math.pow(1 - Math.min(1, m.after / MELT_AFTER.sec), 2) : 0;
    const tuning = creep > 0 ? { ...m.tuning, spread: m.tuning.spread * (1 + MELT_AFTER.spread * creep) } : m.tuning;
    const pp = applyMelt(posed.prims, m.state, tuning, m.frame);
    return {
      // No split: the head split describes the clean pose, and that head is running down the body.
      drawn: { ...posed, prims: pp, clusters: remeltClusters(posed.clusters, pp), bonePrims: rows(posed.bonePrims, m.frame), split: null },
      // THE REST ROWS STAY AS THEY WERE (2026-11-14). They are the surface pattern's anchor (restPoint), and melted
      // along with the body they carried the anchor down through the noise: the pattern swam. Unmelted, a point of
      // flesh keeps its place in the pattern all the way into the pool, and the shader reads each prim's melt off
      // the radius its rest row still has (melt.wgsl.ts). Only the released bone rows leave, to keep the two lists
      // row for row.
      // Each rest row carries its prim's POSED, unmelted radius, not the authored one: the shader divides the two
      // radii to read the melt, and the pose alone changes a radius (a stretched arm, the head's deform), which it
      // took for melt and reddened on the first frame. (The rest radius is otherwise only tested for > 0.)
      rest: {
        ...current,
        prims: current.prims.map((p, i) => (posed.prims[i] && posed.prims[i]!.radius !== p.radius ? { ...p, radius: posed.prims[i]!.radius } : p)),
        bonePrims: current.bonePrims.filter(p => !(p.op === 'bone' && m.released.has(meltGroupOf(p.bone)))),
      },
    };
  }

  /** The normalised height (0..1) the melt front has to reach for a REST-space point. Never above 1, so the whole
   *  body still finishes by progress 1. */
  function hitHeight(m: NonNullable<typeof melt>, rest: Vec3): number {
    const h = (rest[1] - m.state.floorY) / m.state.span;
    if (!m.hitRest) return h;
    const d = Math.hypot(rest[0] - m.hitRest[0], rest[1] - m.hitRest[1], rest[2] - m.hitRest[2]) / m.state.span;
    // THE MELT STARTS WHERE IT WAS SHOT (owner, 2026-11-15: a head shot still melted feet first, and "doesn't feel
    // as good"). The front's height for a point is a blend of its own height and its distance from the hit
    // (normalised so the farthest flesh is 1), weighted by how high the hit is: a shot at the feet is the plain
    // feet-up melt, a shot at the head runs from the head DOWN, a chest shot opens the chest and goes both ways.
    // (0.15 + 0.85 x: the shot flesh itself starts a beat in. From 0 it was a third gone on the first frames, and a
    // head shot showed a bare skull and ribs by 12%.)
    // The distance is eased (power 0.6) because most of the body's flesh is NEAR a head or chest hit: linear, the
    // whole trunk and both arms went in the first third and the rest of the melt was a bare skeleton.
    return h * (1 - m.hitW) + (0.15 + 0.85 * Math.pow(d / m.hitMax, 0.6)) * m.hitW;
  }

  /** 0.3..1: how much of its radius a bone of group `g` shows (meltBodies). */
  function boneShow(m: NonNullable<typeof melt>, g: BoneGroup): number {
    const ps = m.parts.get(g);
    if (!ps) return 1;
    const u = progressAt(m.state, hitHeight(m, groupCentroid(ps)));
    const x = Math.min(1, u / 0.3);
    return 0.3 + 0.7 * x * x * (3 - 2 * x);
  }

  /** Let go of every bone group the melt front has passed (melt-bones.ts): out of the body's rows, into opts.onMeltBone. */
  function releaseMeltBones(m: NonNullable<typeof melt>) {
    for (const g of m.order) {
      if (m.released.has(g)) continue;
      if (progressAt(m.state, hitHeight(m, groupCentroid(m.parts.get(g)!))) <= releaseThreshold(g)) continue;
      // Shot high, the flesh goes from the top down: the skull, ribs and pelvis are bared first but still stand on
      // the legs. They hold until the body slumps, so a head shot shows the skull and its eyes before it falls.
      if (m.hitW > 0.5 && (g === 'skull' || g === 'cage' || g === 'pelvis') && m.state.t < m.slumpAt + 0.12) continue;
      m.released.add(g);
      const bones = posed.bonePrims.filter(p => p.op === 'bone' && !p.dead && meltGroupOf(p.bone) === g);
      if (bones.length === 0) continue;
      const origin = groupCentroid(bones);
      opts.onMeltBone?.({ group: g, limb: limbOfGroup(g), origin, bones }, meltBoneSpawnVel(origin, m.rng, m.frame));
    }
  }

  /** The melt's view upload: the melted body, the wet-red ramp. Settles viewStale like uploadPose. */
  function uploadMelt() {
    if (!melt) return;
    viewStale = false;
    // While it still moves, it melts about where it NOW stands.
    if (melt.state.t < MELT_MOTION_UNTIL) {
      const at = meltFrameOf(posed.prims, state.floorY);
      melt.frame = { ...at, floorY: motionFloor ? motionFloor(at.x, at.z) : state.floorY };
    }
    const b = meltBodies(melt);
    melt.drawn = b.drawn;
    view.update(b.drawn, b.rest);
    // THE CRATERS GO DOWN WITH IT (melt-wounds.ts): placed on the unmelted pose, carried onto each prim's melted
    // twin, shrinking as that prim melts. An empty list is uploaded once, to clear the rows.
    const rows = meltWoundRows(melt.wounds, melt.state, melt.tuning);
    if (rows.length || melt.woundsUp) {
      const from = posed.prims, to = b.drawn.prims;
      woundRing.refresh(view, posed, bodyYaw, rows, (v, i, dir) => (dir || !from[i] || !to[i] ? v : meltWoundPoint(v, from[i]!, to[i]!)));
      melt.woundsUp = rows.length > 0;
    }
    view.setMelt(melt.state.t);
    view.setHeadRotation(headQuatOf(bound, bodyYaw) ?? [0, 0, 0, 1]);
    melt.set = melt.state.t >= 1 && melt.after >= MELT_AFTER.sec;
  }

  /** THE view upload of a pose change: the body pack, the head rotation, the wound rows. Every write of
   *  the view settles what setViewSync owes (viewStale). */
  function uploadPose() {
    // A melting body is drawn melted by every path that would re-draw it.
    if (melt) { uploadMelt(); return; }
    viewStale = false;
    view.update(drawnPose(), current);
    view.setHeadRotation(headQuatOf(bound, bodyYaw) ?? [0, 0, 0, 1]);
    refreshWounds();
  }

  /** The pop's burst: from the FULLY swollen head (the debris is cut from it, whatever the swell's length), then
   *  what is left is posed. */
  function burstHead(dir: Vec3) {
    pop = null;
    posed = inflateHead(repose(), 1, popClock);
    popHead(dir);
    showPose();
  }

  function beginHeadPop(dir: Vec3, swellS: number): boolean {
    if (melt) return false;
    if (pop || !opts.onHeadPop || !current.clusters.find(c => c.limb === 'head')?.alive) return false;
    const l = Math.hypot(dir[0], dir[1], dir[2]);
    const unit: Vec3 = l > 1e-9 ? [dir[0] / l, dir[1] / l, dir[2] / l] : [0, 0, 0];
    popClock = 0;
    if (!(swellS > 0)) { burstHead(unit); return true; }
    pop = { t: 0, dur: swellS, dir: unit };
    return true;
  }

  function advanceHeadPop(dt: number): boolean {
    if (!pop) return false;
    const step = Number.isFinite(dt) && dt > 0 ? dt : 0;
    pop.t += step;
    popClock += step;
    if (pop.t >= pop.dur) burstHead(pop.dir);
    else showPose();
    return true;
  }

  /** The first (non-lethal) hit's reaction: the profile's violent throw-back
   *  flail (motion-profile.ts flail), the arms thrown open with the gun yawed
   *  off, or the hunch — and the aim goes (mind.stagger). */
  function softStagger(weapon: 'slug' | 'pellet' | 'blast'): Partial<NonNullable<MotionSignals['shot']>> {
    const r = deathRng();
    const react: Partial<NonNullable<MotionSignals['shot']>> = r < 0.45
      ? { soldierLevel: weapon === 'pellet' ? 'medium' : 'heavy', fullStagger: true, torso: true }
      : r < 0.7
        ? { soldierLevel: weapon === 'pellet' ? 'medium' : 'heavy', staggerVariant: 1 }
        : { soldierLevel: 'heavy', staggerVariant: 2, torso: true };
    const dur = react.fullStagger ? (opts.profile?.flail?.durationSec ?? soldierStaggerDuration('heavy', true))
      : soldierStaggerDuration(react.soldierLevel ?? 'medium');
    mind.stagger(dur);
    return react;
  }

  function runSeverChecks(cause: 'slug' | 'pellet' | 'other' = 'other', dir: Vec3 = [0, 0, 0]) {
    // A head the wounds have cut off asks first (opts.onDecapitate): popped, it is not detached here. While it swells
    // it holds, whatever cuts the neck again.
    const pops = (): boolean => {
      if (pop) return true;
      const swell = opts.onDecapitate?.({ weapon: cause, dir });
      return swell !== null && swell !== undefined && beginHeadPop(dir, swell);
    };
    const torsoC = current.clusters.find(c => c.limb === 'torso')?.center ?? [0, 1.1, 0] as Vec3;
    const injury = soldierDamage ? soldierInjury(current, soldierWounds, injuryTuning) : null;
    if (injury) soldierFatal ||= injury.fatal;
    const cuttingWounds = soldierDamage ? woundsWithBaked().filter(w => !w.injuryIgnored) : [...woundsWithBaked()];
    // The injury rules sever an arm or leg by points, not by where the shots cut: that takes it at the
    // elbow/knee (midJointCut), the same short piece a cut there makes — the shoulder stays hard.
    const injuryCuts = (injury?.sever ?? []).map(limb => (limb === 'head' || limb === 'torso' ? null : midJointCut(current, limb)) ?? limb);
    const fullCuts = [...new Set([...cutLimbs(current, cuttingWounds, torsoC, 0, soldierDamage ? SOLDIER_TOUGHNESS : JOINT_TOUGHNESS).filter(limb => (!soldierDamage || soldierFatal || limb !== 'head') && allowArmCut(limb)),
      ...injuryCuts.filter((c): c is LimbId => typeof c === 'string')])];
    for (const limb of fullCuts) {
      if (limb === 'head' && pops()) continue;
      detach(limb, severLimb(current, limb));
    }
    for (const cut of injuryCuts) {
      if (typeof cut === 'string' || fullCuts.includes(cut.limb)) continue;
      detach(cut.limb, severDistal(current, cut));
    }
    for (const cut of cutChains(current, cuttingWounds, 0, soldierDamage ? SOLDIER_TOUGHNESS : JOINT_TOUGHNESS)) {
      if (injuryCuts.some(c => typeof c !== 'string' && c.limb === cut.limb)) continue;
      if (fullCuts.includes(cut.limb) || (soldierDamage && !soldierFatal && cut.limb === 'head') || !allowArmCut(cut.limb, cut.fromPrim)) continue;
      detach(cut.limb, severDistal(current, cut));
    }
    // A soft target that loses its gun arm drops the gun.
    if (softTarget && !propReleaseRequested && missingLimbs().armR) {
      propReleaseRequested = true;
      opts.character?.releaseProp([0, 0, 0], opts.seed);
    }
    if (soldierDamage) {
      const after = soldierInjury(current, soldierWounds, injuryTuning);
      soldierFatal ||= after.fatal;
      if (soldierFatal || after.downed) { shotWindow = []; seenReactionShots.clear(); }
      if (!propReleaseRequested && (soldierFatal || after.downed || after.missing.armR)) {
        propReleaseRequested = true;
        opts.character?.releaseProp([0, 0, 0], opts.seed);
      }
    }
  }

  function insideFurniture(p: Vec3): boolean {
    for (const f of opts.furniture) {
      if (p[0] > f.min[0] - FURNITURE_MARGIN && p[0] < f.max[0] + FURNITURE_MARGIN
        && p[2] > f.min[2] - FURNITURE_MARGIN && p[2] < f.max[2] + FURNITURE_MARGIN) return true;
    }
    return false;
  }

  // FIXED CORPSE STEPS (owner playtest 2026-11-03, "breakdancing": a corpse
  // kicking itself upright, worst in bullet time). The ragdoll's limits (bone
  // lengths, the knee and hip stops, the floor) are position shoves of a fixed
  // size per STEP, and the floor turns a shove into the floor into a bounce. A
  // short step makes the same shove a faster speed: at quarter speed the probe
  // corpses hit 145-465 m/s and threw their legs 4-16 m up (at full speed under
  // 0.4 m/s, 1.3 m); half speed, which a 120 Hz screen gives every frame, was
  // already 72-133 m/s. The hit-stop is worse again: stepRig carries a step's
  // displacement scaled by dt / stepDt (up to 20x), so the first step after a
  // near-zero one multiplied the shoves into a kick. So once the body is down
  // it always steps 1/60 s (the rate it was tuned at), banking the frame time
  // for the next step, and repose() draws it between its last two steps.
  const CORPSE_STEP = 1 / 60;
  /** Most one knee or elbow stop pass moves a corpse's foot or hand per step (rig.ts THE CAPPED STOP). Five passes a
   *  step (stepRig's four, the last word below): at most 5 cm, 3 m/s. 24 probe deaths dying mid-stride: 372 joint
   *  jumps over 15 cm a step without it, 56 with it (with the hip and ankle caps, collapse.ts, 19), and 42 of 48
   *  legs left bent instead of 9. */
  const CORPSE_BEND_STEP_M = 0.01;
  /** CORPSE_STEP_CAPS: the same for the hip cones and the ankle springs (collapse.ts). Uncapped, a hip cone threw a knee
   *  25-34 cm in a step (and in a slump fought the planted knee every step), and an ankle pulled a toe 13 cm and the
   *  bones dragged the foot after it: the still corpse that kicked a leg up to vertical. */
  const CORPSE_HIP_STEP_M = 0.005, CORPSE_ANKLE_STEP_M = 0.02;
  /** Most one self-collision pass moves a corpse point (m; collapse.ts THE CORPSE IS SOLID). */
  const CORPSE_BODY = { ...BODY_COLLIDE, maxStep: 0.015 };
  /** The pelvis and neck cones (collapse.ts relaxSpineCones), capped like the hip cones so a folded pelvis or neck
   *  swings back over a few steps instead of snapping. */
  const CORPSE_CONES = { ...SPINE_CONES, maxStep: 0.02 };
  /** This frame's bodies round this one (setBodyObstacles). */
  let nearBodies: readonly BodyObstacle[] = [];
  /** Where each of the corpse's rig points last was clear of the level's boxes (corpse-contact.ts pushOutOfBoxes):
   *  the side of a wall a point inside it goes back out on. Empty while the body stands. */
  let corpseSafe: (Vec3 | undefined)[] = [];
  // CORPSE SLEEP (owner playtest 2026-11-03: corpses that never stop crawling). A corpse's constraints never quite
  // agree: the bones, the stops, the hip cones, the ankles and the floor each nudge it a little every step, and a
  // body lying still drifted 2-7 cm a second at 7 s (the hip cones and the solver's own loop carried it sideways). So
  // a corpse whose every joint has moved under `speed` for `time` falls asleep: its rig keeps its pose, with no
  // speed, until something stirs it (a shot, a blast, a sever: the damage revision; or any impulse: a point whose
  // pos and prev part). 24 probe deaths each way: 21-24 asleep a median 2.7-3.1 s after the blow, at 60 Hz and in full
  // bullet time; at 0.2 m/s the feet still buzzing kept 2-5 of them awake.
  //
  // GOING NOWHERE (owner 2026-11-14: "the ragdoll corpses that never fall asleep"). The speed test alone left 45 of
  // 180 shotgun deaths awake at 10 s (a quarter, the same on main), all but six of them going nowhere: a toe, a head
  // or the pelvis lifted a centimetre a step by one pass and dropped again by gravity (0.4-1 m/s, 3 cm of travel), a
  // leg swung 10 cm to and fro by the ankle springs and the braces against the rig step's bones. So a corpse also
  // sleeps when every joint has stayed within `stray` (m) of where it was for `time`. The speed test already lets a
  // joint travel 26 cm in that time; a body that is falling or thrown leaves 12 cm in a sixth of a second. Awake at
  // 10 s of 180 (90 on open floor, 90 beside a wall), by `stray`: none 45, 4 cm 7, 8 cm 3, 12 cm 2, 16 cm 2; the
  // last two went round on the floor (collapse.ts THE FLOOR STOPS A CONE: with that, 1). Median asleep 2.6-2.8 s
  // after the death throughout.
  const CORPSE_SLEEP = { speed: 0.35, time: 0.75, stray: 0.12 };
  let corpseAnchor: Vec3[] | null = null, corpseNearT = 0;
  // THE FALL GOES LIMP (found 2026-11-14 probing sector walls). An authored fall (death-fall.ts) carries its pose
  // 1.6-2.4 m along the shot whatever is in the way, and holds every joint to it. A wall in the way stops the joints
  // and the pose goes on: every joint ends flat against the wall's face, the corpse re-anchors to that crushed shape,
  // and its bones fight the hold for good (shoulders at 12-15 m/s nine seconds after the death, never asleep). So
  // once a step's contacts (walls, bodies) move one joint more than `joint` or all of them more than `body` (m)
  // against the pose, the fall lets go (MotionConfig.releaseFall) and the body drops from there as a ragdoll.
  // A corpse lying with a hand against a wall is moved under a millimetre a step.
  const FALL_WALLED = { joint: 0.03, body: 0.1 };
  let fallWalled = false;
  /** A corpse's wall lines are asked once per this much height (m): corpseContacts SECTOR WALLS. */
  const CORPSE_WALL_BUCKET_M = 0.1;
  const NO_CONTACT_SEGS: readonly ContactSeg[] = [];
  let corpseStillT = 0, corpseSleeping = false, corpseSleepRevision = -1;
  function corpseContacts(points: RigPoint[], pointR: readonly number[] | undefined): RigPoint[] {
    const rad = (i: number) => pointR?.[i] ?? CORPSE_POINT_R;
    const arrived = points;
    corpseStepN++;
    const boxes = opts.colliders?.() ?? [];
    if (boxes.length || ground) {
      // Only the boxes and wall lines near the body (a level has hundreds).
      let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
      for (const p of points) for (const q of [p.pos, p.prev]) {
        x0 = Math.min(x0, q[0]); y0 = Math.min(y0, q[1]); z0 = Math.min(z0, q[2]);
        x1 = Math.max(x1, q[0]); y1 = Math.max(y1, q[1]); z1 = Math.max(z1, q[2]);
      }
      const m = 0.3;
      const near = boxes.filter(b => b.max[0] > x0 - m && b.min[0] < x1 + m && b.max[1] > y0 - m && b.min[1] < y1 + m
        && b.max[2] > z0 - m && b.min[2] < z1 + m);
      // SECTOR WALLS: the lines that block at each point's own height (a line is a wall to a point below the floor
      // behind it and open to one above it: an arm over a ledge hangs down its face, a body thrown onto a ledge
      // lands on it), asked once per CORPSE_WALL_BUCKET_M of height for the whole body.
      const segsAt = new Map<number, readonly ContactSeg[]>();
      const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, reach = Math.hypot(x1 - x0, z1 - z0) / 2 + m;
      const segsFor = (i: number): readonly ContactSeg[] => {
        if (!ground) return NO_CONTACT_SEGS;
        const k = Math.floor((points[i]!.pos[1] - rad(i)) / CORPSE_WALL_BUCKET_M);
        let segs = segsAt.get(k);
        if (!segs) segsAt.set(k, segs = ground.blockingNear(cx, cz, reach, k * CORPSE_WALL_BUCKET_M));
        return segs;
      };
      const clear = (q: Vec3, i: number) => clearOfBoxes(q, rad(i), near) && clearOfSegs(q, rad(i), segsFor(i));
      if (near.length || ground) {
        // The corpse's first step: each point's clear place is where it was. One with none (the body died with it
        // in a wall) takes the root, at the point's height: the root only ever stands where a body can.
        points.forEach((p, i) => { if (!corpseSafe[i] && clear(p.prev, i)) corpseSafe[i] = p.prev; });
        const root = state.wander.pos;
        const safe = (i: number): Vec3 => corpseSafe[i] ?? [root[0], points[i]!.pos[1], root[2]];
        if (near.length) points = pushOutOfBoxes(points, near, rad, undefined, safe);
        if (ground) points = pushOutOfSegs(points, segsFor, rad, undefined, safe);
        points.forEach((p, i) => { if (clear(p.pos, i)) corpseSafe[i] = p.pos; });
      } else points.forEach((p, i) => { corpseSafe[i] = p.pos; });
    }
    if (nearBodies.length) points = pushOutOfBodies(points, nearBodies, opts.id, rad, undefined, undefined, undefined, noteBodyHit);
    if (points !== arrived && !fallWalled && state.fallKind) {
      let most = 0, sum = 0;
      for (let i = 0; i < points.length; i++) {
        const a = arrived[i]!.pos, b = points[i]!.pos, d = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
        most = Math.max(most, d); sum += d;
      }
      if (most > FALL_WALLED.joint || sum > FALL_WALLED.body) fallWalled = true;
    }
    return points;
  }
  /** The standing bodies this corpse struck (BODY_KNOCK), by actor id: the fastest blow each. A blow counts only on
   *  ARRIVAL: an authored fall's pose pulls its joints at a body in the way 17 cm a step for as long as it stands
   *  there (10 m/s "into" it, every step, with the corpse not moving at all), so a body this corpse was already
   *  pressing within `BODY_KNOCK.arrival` is not struck again. */
  const bodyHits = new Map<number, { dir: Vec3; speed: number }>();
  const bodyPressT = new Map<number, number>(), bodyArrivedN = new Map<number, number>();
  let corpseStepN = 0;
  const noteBodyHit: BodyHit = (o, n, into) => {
    if (o.kind !== 'upright') return;
    const speed = into / CORPSE_STEP;
    if (speed < BODY_KNOCK.minSpeed) return;
    const last = bodyPressT.get(o.id);
    bodyPressT.set(o.id, corpseStepN);
    if (last === undefined || (corpseStepN - last) * CORPSE_STEP >= BODY_KNOCK.arrival) bodyArrivedN.set(o.id, corpseStepN);
    // Only the step it arrived in strikes (the fastest joint of that step).
    if (bodyArrivedN.get(o.id) !== corpseStepN) return;
    if (speed > (bodyHits.get(o.id)?.speed ?? 0)) bodyHits.set(o.id, { dir: [-n[0], 0, -n[2]], speed });
  };
  let bodyKnockCool = 0;
  function bodyKnock(dir: Vec3, speed: number): boolean {
    const l = Math.hypot(dir[0], dir[2]);
    if (speed < BODY_KNOCK.minSpeed || l < 1e-6 || bodyKnockCool > 0) return false;
    if (melt || doomed || softKilled || dyingT > 0 || state.collapse.phase !== 'standing' || lastFrame?.collapsed) return false;
    bodyKnockCool = BODY_KNOCK.cooldown;
    const k = Math.min(1, (speed - BODY_KNOCK.minSpeed) / (BODY_KNOCK.fullSpeed - BODY_KNOCK.minSpeed));
    const gain = BODY_KNOCK.gain[0] + (BODY_KNOCK.gain[1] - BODY_KNOCK.gain[0]) * k;
    const dirWorld: Vec3 = [dir[0] / l, 0, dir[2] / l];
    selectPendingShot({
      type: 'blast', dirWorld, woundWorld: bodyCentreWorld(), torso: true,
      ...(soldierDamage ? { soldierLevel: 'medium' as const } : {}),
      gain: SLUG_GAIN * gain,
    });
    if (soldierDamage) mind.stagger(soldierStaggerDuration('medium'));
    knockV = Math.max(knockV, Math.min(BODY_KNOCK.knockMax, speed * BODY_KNOCK.knockPerMps));
    knockDir = dirWorld;
    return true;
  }
  function corpseAsleep(): boolean {
    if (!corpseSleeping) return false;
    const stirred = damageRevision !== corpseSleepRevision || bound.rig.points.some(p =>
      p.pos[0] !== p.prev[0] || p.pos[1] !== p.prev[1] || p.pos[2] !== p.prev[2]);
    if (stirred) { corpseSleeping = false; corpseStillT = 0; corpseAnchor = null; corpseNearT = 0; }
    return corpseSleeping;
  }
  /** After a corpse step: counts the time every joint has stayed slow, and puts the body to sleep once it is enough. */
  function noteCorpseMotion(before: readonly RigPoint[], dt: number): void {
    const now = bound.rig.points;
    let most = 0;
    for (let i = 0; i < now.length; i++) {
      const a = now[i]!.pos, b = before[i]?.pos ?? a;
      most = Math.max(most, Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]));
    }
    corpseStillT = most <= CORPSE_SLEEP.speed * dt ? corpseStillT + dt : 0;
    // GOING NOWHERE: every joint within `stray` of where it was when the clock started.
    let strayed = !corpseAnchor || corpseAnchor.length !== now.length;
    for (let i = 0; !strayed && i < now.length; i++) {
      const a = now[i]!.pos, b = corpseAnchor![i]!;
      strayed = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) > CORPSE_SLEEP.stray;
    }
    if (strayed) { corpseAnchor = now.map(p => p.pos); corpseNearT = 0; } else corpseNearT += dt;
    if (corpseStillT < CORPSE_SLEEP.time && corpseNearT < CORPSE_SLEEP.time) return;
    corpseSleeping = true;
    corpseSleepRevision = damageRevision;
    bound = { ...bound, rig: { ...bound.rig, points: now.map(p => ({ ...p, prev: p.pos })) } };
  }
  let corpseBank = 0;
  /** The corpse's points one fixed step back, and how far on toward the latest the drawn pose sits. */
  let corpseBefore: readonly RigPoint[] | null = null;
  let corpseBlend = 1;
  function corpseDrawn(): BoundRig {
    const before = corpseBefore, now = bound.rig.points;
    if (!before || corpseBlend >= 1 || before.length !== now.length) return bound;
    const t = corpseBlend;
    const points = now.map((p, i) => {
      const b = before[i]!.pos;
      return { ...p, pos: [b[0] + (p.pos[0] - b[0]) * t, b[1] + (p.pos[1] - b[1]) * t, b[2] + (p.pos[2] - b[2]) * t] as Vec3 };
    });
    return { ...bound, rig: { ...bound.rig, points } };
  }
  /** The body's forward, level: the way the left knee bends (the knee hinge's pole reversed, rig.ts livePole), so
   *  it follows the body as it stands now. Null on a body without a hinged knee. */
  function kneeForward(): Vec3 | null {
    const knee = joints.index.kneeL;
    const bend = knee === undefined ? undefined : bound.rig.bends?.find(b => b.mid === knee);
    if (!bend?.axis) return null;
    const p = bound.rig.points;
    const back = cross(sub(p[bend.mid]!.pos, p[bend.root]!.pos), sub(p[bend.axis[1]]!.pos, p[bend.axis[0]]!.pos));
    const s = -(bend.axisSign ?? 1);
    const l = Math.hypot(back[0], back[2]);
    return l < 1e-6 ? null : [back[0] * s / l, 0, back[2] * s / l];
  }
  function subSteps(dt: number): number[] {
    if (!(lastFrame?.collapsed ?? false)) {
      corpseBank = 0;
      corpseBefore = null;
      corpseBlend = 1;
      if (corpseSafe.length) corpseSafe = [];
      fallWalled = false;
      return planSubSteps(dt);
    }
    corpseBank = Math.min(corpseBank + Math.max(0, dt), SUBSTEP_TUNING.maxCatchup);
    const n = Math.floor(corpseBank / CORPSE_STEP + 1e-9);
    corpseBank = Math.max(0, corpseBank - n * CORPSE_STEP);
    return Array.from({ length: n }, () => CORPSE_STEP);
  }

  let bakePaused = false;
  let damageRevision = 0;
  /** UPDATE LOD: the damage revision step() last saw, and its own sim seconds since it changed. */
  let lodRevision = 0, sinceDamage = Infinity;
  function step(dt: number) {
    if (bakePaused) return;
    // A MELTING BODY KEEPS MOVING UNTIL ITS LEGS GO (owner, 2026-11-14: melting while the animation plays out,
    // not a statue). It is doomed, so it keeps no agenda: it finishes the motion it was in and comes to a stand
    // while the flesh runs off it. Past MELT_MOTION_UNTIL it holds its last pose: there is nothing left to stand on,
    // and a rig still solving under a puddle would drag the pool around. Its clock is stepMelt's (the caller's).
    // ...and then the skeleton SLUMPS (MELT_SLUMP_AT): the body is let go as the ragdoll it would have been, so what
    // is left of it sags and folds as one thing for a beat before its bones drop out group by group.
    if (melt && melt.state.t >= 1) return;
    if (melt && !melt.slumped && melt.state.t >= melt.slumpAt) { melt.slumped = true; if (meltSlump) forceCollapseNext = true; }
    if (damageRevision !== lodRevision) { lodRevision = damageRevision; sinceDamage = 0; } else sinceDamage += Math.max(0, dt);
    // A MELEE prop falls with its sword arm (the bride): motion.ts stops the
    // carry (canHold), so drop the sword rather than leave it hanging in air.
    if (opts.profile?.melee && opts.profile.prop && !propReleaseRequested && missingLimbs().armR) {
      propReleaseRequested = true;
      opts.character?.releaseProp([0, 0, 0], opts.seed);
    }
    reactionTime += Math.max(0, dt);
    bodyKnockCool = Math.max(0, bodyKnockCool - Math.max(0, dt));
    let firstSub = true;
    let forceCollapseFed = false;
    // Consume the capture pin ONCE PER FRAME, before the sub-step loop: every
    // sub-step of THIS step() carries the forced pose, and the brain's own
    // swing config resumes on the next step(). (Read-then-clear, not clear
    // per sub-step — a mid-frame clear would let later sub-steps compose the
    // pose without the attack, and the photographed frame would not show it.)
    const swingPin = forcedSwing;
    forcedSwing = null;
    const pinRoot = stationaryCapture;
    stationaryCapture = false;
    if (pinRoot) pendingWounds.length = 0;
    const steps = subSteps(dt);
    // The drawn corpse sits the banked share of a step past the one before the latest (corpseDrawn).
    if (lastFrame?.collapsed) corpseBlend = corpseBank / CORPSE_STEP;
    for (const sdt of steps) {
      if (lastFrame?.collapsed) corpseBefore = bound.rig.points;
      // Heavy-hit choreography (see the state block): knock the ROOT before
      // the motion step so this sub-step's targets ride the moved root.
      // Bounds-clamped like stepWander's own integration, so a knock cannot
      // shove the body through a room wall.
      if (knockV > 1e-4) {
        const w = state.wander;
        const nx = w.pos[0] + knockDir[0] * knockV * sdt;
        const nz = w.pos[2] + knockDir[2] * knockV * sdt;
        state = {
          ...state,
          wander: {
            ...w,
            pos: [
              Math.min(Math.max(nx, opts.navigation?.bounds.minX ?? opts.bounds.minX), opts.navigation?.bounds.maxX ?? opts.bounds.maxX),
              w.pos[1],
              Math.min(Math.max(nz, opts.navigation?.bounds.minZ ?? opts.bounds.minZ), opts.navigation?.bounds.maxZ ?? opts.bounds.maxZ),
            ],
          },
        };
        if (opts.navigation && !opts.navigation.canTravel(w.pos,state.wander.pos)) state={...state,wander:{...state.wander,pos:w.pos}};
        knockV *= Math.exp(-BLAST_KNOCK_DECAY * sdt);
      }
      // Real signals on the damaged path; CALM otherwise. severed/freshWounds
      // alias the pending arrays and drain after the FIRST sub-step, exactly
      // like the lab's hero signals.
      const signals: MotionSignals = firstSub && (pendingShot || pendingWounds.length || pendingSevered.length)
        ? {
          ...CALM,
          dt: sdt,
          shot: pendingShot,
          wounded: woundedLimbs(),
          severed: pendingSevered,
          missing: missingLimbs(),
          headAlive: current.clusters.find(c => c.limb === 'head')?.alive ?? false,
          freshWounds: pendingWounds,
        }
        // A MELEE carry (the bride) needs her real missing limbs on EVERY
        // sub-step, not only on damage frames: motion.ts's canHold and arm
        // pins read sig.missing, and CALM would re-pin a severed arm's joints
        // to guard targets the frame after the cut (Task 11 review). Other
        // profiles keep CALM exactly (the zombie no-op contract).
        : opts.profile?.melee ? { ...CALM, dt: sdt, missing: missingLimbs() } : { ...CALM, dt: sdt };
      firstSub = false;
      // Decide before locomotion integrates, so the target this sub-step walks
      // toward is this sub-step's target.
      let think = mind.step({
        dt: sdt,
        self: {
          x: state.wander.pos[0], z: state.wander.pos[2],
          yaw: bodyYaw, room: actorRoom(),
        },
        player: encounterOrder ? encounterOrder.player : brainPlayer,
        alerted: encounterOrder ? encounterOrder.visible : brainAlerted,
        ...(encounterOrder ? { lineOfSight: encounterOrder.visible, mayFire: encounterOrder.fireAllowed } : {}),
        hasToken: ringToken,
        drift: ringDrift,
        ...(armor?.disarmPlate ? { disarmed: disarmedNow() } : {}),
        roll: swingRng(),
        rollDrift: swingRng(),
        missing: missingLimbs(),
        ...(!mind.meleeCapable && !encounterOrder ? {
          bounds: opts.bounds,
          lineOfSight: brainPlayer !== null && rangedSight(brainPlayer),
          canMoveTo: (target: Vec3) => clearCombatMove(state.wander.pos, target, opts.furniture),
        } : {}),
      });
      // A DOOMED BODY KEEPS NO AGENDA. It is already dead for gameplay — the
      // blast resolved that on impact — it just has not finished coming apart,
      // so it must not keep chasing, swinging or shooting during the window.
      // The mind still ran (its own debug/timing stays coherent); its verdict is
      // overridden here, which keeps this to ONE place rather than teaching the
      // brain a new "rupturing" state.
      if (doomed && !melt) {
        think = {
          ...think, target: null, halt: true,
          attack: null, fire: false, weaponUp: false, contact: false, advance: null,
        };
      } else if (melt) {
        // A MELTING BODY WALKS INTO ITS MELT (owner, 2026-11-14: halted, it read as paused for a second before
        // anything happened). It keeps going where it was going, slower and slower (the cruise scale below), and
        // only loses its verbs: no swing, no shot, no contact.
        think = { ...think, attack: null, fire: false, weaponUp: false, contact: false };
        if (melt.state.t >= MELT_MOTION_UNTIL) think = { ...think, target: null, halt: true, advance: null };
      }
      if (encounterOrder) {
        if (encounterOrder.moveTarget) think={...think,target:encounterOrder.moveTarget,halt:think.committed && think.halt,
          faceHeading:encounterOrder.visible?think.faceHeading:null,fire:false,weaponUp:false};
        if (encounterOrder.halt || mind.debug().holdSecs > 0) think={...think,target:null,halt:true,fire:false};
        if (!encounterOrder.visible) think={...think,attack:null,fire:false,weaponUp:false};
        // Firing LANES are the soldiers' (encounter-director grants them only to kind 'soldier'); a zombie-kind mind
        // that fires (the gibbet's squirt, enemy-mind.ts makeGibbetMind) is gated by sight above, not by a lane.
        if (!encounterOrder.fireAllowed && mind.kind === 'soldier') think={...think,fire:false};
        if (think.target) {
          const routed=routeGoal(think.target,sdt);
          think={...think,target:routed,halt:think.halt || routed===null};
        }
      }
      // A BURNING BODY PANICS. This is an OVERRIDE of the mind's (and the
      // encounter director's) verdict, the same pattern as `doomed`, so
      // neither brain grows a burn state. It runs AFTER the encounter block on
      // purpose: the director emits `halt: true` for an idle actor and a
      // moveTarget in combat, either of which would erase the flee / chase
      // target on nearly every frame if the override ran first.
      burnFlail = null;
      // Shot dead (or downed) mid-panic: the panic ends there and the clock never gives the corpse a second death.
      if (burnPanic && !burnDied && downOtherwise()) {
        burnPanic = null;
        burnStuckT = 0;
        burnPhaseNow = 'none';
      }
      if (burnPanic && !doomed && !burnDied) {
        // The encounter director (not setBrainInput) feeds the game's minds,
        // so read the player from the order when present and remember the
        // last seen point for when sight is lost.
        const playerNow = encounterOrder?.player ?? brainPlayer;
        // BrainPlayer has no height: the flee point is ground-plane, on this body's floor.
        if (playerNow) lastPlayerPos = [playerNow.x, state.floorY, playerNow.z];
        const blocked = burnStuckT > BURN_STUCK_SEC;
        if (blocked) burnStuckT = 0;
        const bp = stepBurnPanic(burnPanic, {
          self: state.wander.pos, player: lastPlayerPos, forward: burnForward(),
          // Blocked: the turn probes for a direction this body can walk (inside its bounds, clear of
          // furniture, and a step the level's navigation allows).
          ...(blocked ? { blocked, clear: burnClear } : {}),
        }, sdt);
        if (bp.phase === 'done') {
          burnPanic = null;
          burnCruiseScale = 1;
          if (bp.die) {
            burnDied = true;
            burnPhaseNow = 'dead';
            // A soldier reaches the authored fall through his own path: cfg.deathFall()
            // is asked when the collapse is fatal (motion.ts excludes him from authoredDeath).
            if (soldierDamage) soldierFatal = true;
          } else {
            burnPhaseNow = 'resumed';
          }
        } else {
          burnPhaseNow = bp.phase;
          // Blocked and turned: a panicking body WHIPS round to the new heading. At its ordinary turn
          // rate a shambler spends a second and a half walking into the wall while it comes about.
          if (blocked && bp.target) {
            const hx = bp.target[0] - state.wander.pos[0], hz = bp.target[2] - state.wander.pos[2];
            if (Math.hypot(hx, hz) > 1e-6) state = { ...state, wander: { ...state.wander, heading: Math.atan2(hx, hz) } };
          }
          think = { ...think, target: bp.target, halt: false, fire: false, weaponUp: false, attack: null, faceHeading: null };
          burnCruiseScale = bp.cruiseScale;
          const amp = bp.flail * burnTier.flail;
          if (amp > 0) burnFlail = { t: burnPanic.t, seed: burnSeed, amp, fold: bp.fold };
        }
      } else {
        burnCruiseScale = 1;
      }
      // Burned to death: no agenda, and the collapse is forced every frame until it is down.
      if (burnDied) {
        think = { ...think, target: null, halt: true, attack: null, fire: false, contact: false };
        signals.forcedCollapse = true;
      }
      // The burn override's speed multiplier rides the same signals object
      // stepMotion consumes; 1 (absent-equivalent) when not burning.
      signals.cruiseScale = burnCruiseScale
        // Melting: from full speed down to a quarter by the time its legs go.
        * (melt ? 1 - 0.75 * Math.min(1, melt.state.t / MELT_MOTION_UNTIL) : 1)
        // The warbull's charge runs at its own speed (MindOutput.runSpeed).
        * (think.runSpeed !== undefined && opts.profile ? think.runSpeed / opts.profile.cruise : 1);
      brainAlerted = false;   // one-shot: the first sub-step consumes it
      lastEngaged = think.engaged;
      lastCommitted = think.committed;
      // Facing and travel are independent for a ranged actor. The motion
      // profile owns the turn rate; the mind gates release on actual yaw.
      if (pinRoot) think = { ...think, halt: true, advance: null, faceHeading: null };
      if (think.faceHeading !== null) {
        state = { ...state, wander: { ...state.wander, heading: think.faceHeading } };
      }
      // Fire is the SAME event for the animation clock and the projectile.
      // Previously the callback fired but CALM.fire stayed false forever.
      // A spitter (profile.spit, the teratoma) fires from its body: no right arm needed.
      signals.fire = think.fire && (opts.profile?.spit !== undefined || !missingLimbs().armR)
        && (current.clusters.find(c => c.limb === 'head')?.alive ?? false);
      if (soldierDamage || !mind.meleeCapable) {
        signals.missing = missingLimbs();
        signals.wounded = woundedLimbs();
      }
      if (soldierDamage) {
        const injury = soldierInjury(current, soldierWounds, injuryTuning);
        soldierFatal ||= injury.fatal;
        signals.downed = injury.downed;
        signals.mobilityInjury = injury.mobilityInjury;
        signals.fatal = soldierFatal;
        signals.forcedCollapse ||= soldierFatal;
        signals.fire &&= !soldierFatal && !signals.downed;
        signals.headAlive = current.clusters.find(c => c.limb === 'head')?.alive ?? false;
      }
      // A burning soldier must never fire, whatever the mind or the injury
      // path computed above (the panic override is the last word).
      if ((burnPanic && !doomed) || burnDied) signals.fire = false;
      if (softKilled) {
        // A STAGGER stays up for dyingT, reeling, and may clench the trigger:
        // one round every 70 ms, sprayed high (see the onFire site).
        burstShot = false;
        if (dyingT > 0) {
          dyingT -= sdt;
          burstClock -= sdt;
          signals.fire = false;
          if (burstLeft > 0 && burstClock <= 0 && !missingLimbs().armR) {
            signals.fire = true; burstShot = true; burstLeft--; burstClock = 0.07;
          }
        } else {
          signals.forcedCollapse = true; signals.fire = false;
        }
      }
      // Melee head damage (ActorBlastEffect.forceCollapse): the brain is out.
      if (forceCollapseNext) { signals.forcedCollapse = true; forceCollapseFed = true; }
      // A dying soft target keeps no agenda (the same override as `doomed`).
      if (softKilled) think = { ...think, target: null, halt: true, attack: null, fire: false, contact: false };
      // FLOATERS (floater-move.ts): the float altitude follows the state (cruise idle, down to the player
      // chasing); idle, the body wanders Doom's chase-dir legs instead of holding still.
      if (floater) {
        floaterDown ||= doomed || softKilled || burnDied || (lastFrame?.collapsed ?? false);
        if (!floaterDown) {
          const pl = encounterOrder ? encounterOrder.player : brainPlayer;
          const seen = pl !== null && (encounterOrder ? encounterOrder.visible : rangedSight(pl));
          const feetY = pl ? pl.y ?? ground!.floorAt(pl.x, pl.z) : NaN;
          floater.step(sdt, { pos: state.wander.pos, seen, player: pl ? { x: pl.x, z: pl.z, feetY } : null });
          if (floater.mode === 'idle' && !burnPanic) {
            const leg = floater.legTarget(state.wander.pos, sdt);
            think = { ...think, target: leg, halt: leg === null };
            if (leg) state = { ...state, wander: { ...state.wander, target: leg, idle: 0 } };
          }
        }
      }
      if (think.halt && (soldierDamage || !mind.meleeCapable)) {
        state = { ...state, wander: { ...state.wander, target: null, speed: 0, idle: 0 } };
      }
      if (think.target) {
        // CHASE ROUTING. The furniture rejection's escape hatch (drop the
        // target, stepWander picks another) cannot work for a chaser: the
        // brain re-aims every sub-step, so a body whose straight line to him
        // crossed a crate was rejected, restored and re-aimed into the crate
        // forever. Wired here because this is where the furniture AABBs
        // live; brain.ts stays pure geometry: when the straight line to the
        // goal is blocked, aim at the goal pushed to one COMMITTED side
        // (pickAvoidSide) so the body arcs around the blocker; the furniture
        // rejection's min-axis push-out lets it SLIDE along the face instead
        // of pressing it. The side is re-picked only per blocked episode —
        // re-picking every sub-step would jitter in place.
        // The brain now emits the point it actually wants walked to — the
        // player for pursue/engage, a ring point for encircle — so the
        // router must NOT substitute the player, or an encircling body would
        // be routed straight into the melee it is waiting outside of.
        const goal: Vec3 = think.target;
        if (!opts.navigation && mind.meleeCapable && firstBlockingBox(state.wander.pos, goal, opts.furniture)) {
          if (detourSide === 0) {
            detourSide = pickAvoidSide(state.wander.pos, goal, opts.furniture);
          }
        } else {
          detourSide = 0;
        }
        // idle 0 as well: a chaser must never take a wander pause mid-pursuit.
        const target = detourSide === 0
          ? goal
          : avoidPoint(state.wander.pos, goal, detourSide);
        state = {
          ...state,
          wander: { ...state.wander, target, idle: 0 },
        };
      } else {
        detourSide = 0;
      }
      // The sword LUNGE (enemy-mind.ts makeSwordMind): the brain halts
      // locomotion during a swing, so the surge is applied to the root here,
      // and only where the level allows it (the same combat-move check fed
      // into MindInput.canMoveTo above).
      if (think.advance) {
        const p = state.wander.pos;
        const next: Vec3 = [p[0] + think.advance[0], p[1], p[2] + think.advance[2]];
        // Sector levels: the surge must also be a walk the sector ground allows, so a lunge never
        // carries the body up a ledge or through a wall line.
        if (clearCombatMove(p, next, opts.furniture)
          && (!opts.ground || !opts.navigation || opts.navigation.canTravel(p, next))) {
          state = { ...state, wander: { ...state.wander, pos: next } };
        }
      }
      const beforeMove = state.wander.pos;
      lastAttack = think.attack?.variant ?? null;
      const stepR = stepMotion(
        state, joints,
        {
          enabled: true,
          wander: !think.halt,
          ...(think.faceHeading !== null ? { faceHeading: think.faceHeading } : {}),
          ...(DEATH_FALL.on && !softTarget && (!physicsDeath || burnFell()) ? { deathFall } : {}),
          // A physics-death body (the zombie) burned to death plays its burn fall, not the ragdoll.
          ...(burnFell() && !softTarget ? { authoredDeath: true } : {}),
          ...(burnFlail ? { burnFlail } : {}),
          ...(fallWalled ? { releaseFall: true } : {}),
          // Profile, spread rather than `profile: opts.profile`: the same
          // bit-identity contract as the attack line below — motion.ts's
          // zombie path is pinned on the key being ABSENT, not undefined.
          ...(opts.profile !== undefined ? { profile: opts.profile } : {}),
          ...floorAt,
          // Spread, not `attack: think.attack ?? undefined`: motion.ts's
          // bit-identity contract is about the key being ABSENT.
          // swingPin is forceSwing()'s one-frame capture pin (see step());
          // null on every frame the game itself runs.
          // WEAPON UP: hold the fire carry for the whole telegraph, not just
          // the shot frame. motion.ts only swaps to `carries.fire` while
          // FIRE.holdSec is running, i.e. AFTER the bang -- so a soldier
          // winding up showed no wind-up at all and the owner saw "muzzle
          // flash out of a walking body". carryOverride is the existing seam
          // for exactly this (it is what the lab's pose captures use).
          ...(think.weaponUp && opts.profile?.carries
            ? { carryOverride: opts.profile.carries.fire }
            : {}),
          ...(swingPin !== null
            ? { attack: swingPin }
            : think.attack !== null ? { attack: think.attack } : {}),
          // The LUNGE surges the root (think.advance above) past planted
          // feet: let the stance plants slide within reach while it runs.
          // Absent on every other frame (motion.ts bit-identity contract).
          ...(swingPin === null && think.attack?.variant === 'lunge'
            ? { plantReach: SWORD_TUNING.lungePlantReach }
            : swingPin === null && (think.attack?.variant === 'pounce' || think.attack?.variant === 'stab' || think.attack?.variant === 'slam')
              ? { plantReach: HOUND_TUNING.pouncePlantReach }
              : {}),
        },
        signals,
        bound.rig.points, encounterOrder && encounterOrder.mode !== 'idle' && opts.navigation ? opts.navigation.bounds : opts.bounds, rng,
      );
      state = stepR.state;
      lastFrame = stepR.frame;
      const f = stepR.frame;
      if (think.contact && think.attack && !f.collapsed && !signals.fatal) {
        meleeContacts++;
        opts.onMeleeContact?.({ actorId: opts.id, variant: think.attack.variant });
      }
      // Collision resolves after motion authored world-space targets. Keep
      // this frame's rig, held prop and future fall anchor with the root.
      // Footwork rebases its world contacts from wander on the next step.
      // Undoing a move onto a step also undoes its rise (dy): the feet go back to the floor they
      // came from. dy is 0 on room levels (y is 0 throughout), and branched so -0 stays -0.
      // A FALLING body (sector levels: falling, or this step dropped its feet) reverts x/z only: it
      // keeps its new height, clamped up to the floor under the reverted spot when it can step onto
      // it (a body that never left the ledge goes back onto it, and stops falling). Otherwise a body pushing toward a lip
      // navigation refuses would hover, its drop undone every frame.
      const correctFrame = (to: Vec3) => {
        let pos = to;
        if (motionFloor && !floating() && ((state.floorVel ?? 0) < 0 || state.wander.pos[1] < to[1])) {
          const feet = state.wander.pos[1];
          // The floor there as motion's fall reads it: the disc floor, unless that is a lip it
          // cannot step onto, then the floor under the centre.
          let floor = motionFloor(to[0], to[2]);
          if (!(floor <= feet + SECTOR_STEP_M)) floor = ground!.floorAt(to[0], to[2]);
          const y = Number.isFinite(floor) && floor > feet && floor <= feet + SECTOR_STEP_M ? floor : feet;
          pos = [to[0], y, to[2]];
          if (y !== state.wander.pos[1]) state = { ...state, floorVel: 0 };
        }
        const dx = pos[0] - state.wander.pos[0], dz = pos[2] - state.wander.pos[2];
        const dy = pos[1] - state.wander.pos[1];
        const translate = (p: Vec3): Vec3 => [p[0] + dx, dy === 0 ? p[1] : p[1] + dy, p[2] + dz];
        f.rootShift = translate(f.rootShift);
        f.restPose = f.restPose.map(translate);
        if (f.gun) f.gun = { ...f.gun, root: translate(f.gun.root) };
        if (dy !== 0) f.floorY += dy;
        state = { ...state, lastShift: translate(state.lastShift),
          wander: { ...state.wander, pos }, ...(dy !== 0 ? { floorY: state.floorY + dy } : {}) };
      };
      if (floating()) {
        // Doom's P_TryMove for MF_FLOAT: refused where the body does not fit; it floats toward the fit
        // (floater.tryMove sets that target) and goes on, so the chase keeps its target.
        if (!floater!.tryMove(beforeMove, state.wander.pos)) correctFrame([beforeMove[0], state.wander.pos[1], beforeMove[2]]);
      } else if (opts.navigation && !opts.navigation.canTravel(beforeMove,state.wander.pos)) {
        correctFrame(beforeMove);
        state={...state,wander:{...state.wander,speed:0,target:null}};
      }
      // Furniture rejection. A step that lands inside a fattened box is
      // pushed back out along its shallowest axis (pushOutOfFurniture), so
      // the tangential component of the step survives and a body pressing a
      // face SLIDES along it — the chase router's committed-side arc needs
      // that slide to get round a corner; a full restore would cancel it and
      // the body would press the same spot forever. A plain wanderer (no
      // brain target) additionally drops its target and pauses: the next leg
      // starts somewhere else, the designed unstick.
      if (!pinRoot && insideFurniture(state.wander.pos)) {
        correctFrame(pushOutOfFurniture(state.wander.pos, opts.furniture));
        let w = state.wander;
        if (!think.target) {
          w = { ...w, target: null, idle: 0.2 };
        }
        state = { ...state, wander: w };
      }
      // A panicking burner that is not getting anywhere (it fled into a wall; measured AFTER the
      // furniture and navigation corrections) is told so, and turns (burn-behaviour.ts `blocked`).
      // The first 0.3 s is its turn-and-accelerate, not a wall.
      if (burnPanic && burnPanic.t > 0.3) {
        const moved = Math.hypot(state.wander.pos[0] - beforeMove[0], state.wander.pos[2] - beforeMove[2]);
        burnStuckT = moved < BURN_STUCK_MPS * sdt ? burnStuckT + sdt : 0;
      } else {
        burnStuckT = 0;
      }
      bodyYaw = f.bodyYaw;
      view.setRootShift(f.rootShift[0], f.rootShift[2], f.bodyYaw, sdt);
      // LIFE-STATE PRIMS: the first collapsed sub-step swaps the body to its
      // dead look (the cultist's hood drops off his head; death-state.ts).
      if (f.collapsed && !deathStateApplied) {
        deathStateApplied = true;
        if (hasDeathState(current)) current = applyDeathState(current);
      }
      if (deathPlan && f.collapsed && !deathThrown) {
        deathThrown = true;
        const hemI = bound.rig.restScale?.findIndex(k => k !== 1) ?? -1;
        const vel = addSpin(bound.rig.points,
          deathThrowVelocities(bound.rig.points, deathDir, deathPlan.throw, hemI), deathPlan.spin);
        bound = { ...bound, rig: { ...bound.rig, points: launchPoints(bound.rig.points, vel, sdt) } };
        // The gun leaves his hand with it (the zombie path never released it).
        const hand = joints.index.handR;
        const hv = hand !== undefined ? vel[hand]! : [0, 0, 0] as Vec3;
        if (!propReleaseRequested) { propReleaseRequested = true; opts.character?.releaseProp([hv[0], hv[1] + 0.8, hv[2]], opts.seed); }
      }
      volleyAge += sdt;
      if (blownAway) blownT += sdt;
      // A hard target's death off a heavy volley: thrown along it, over onto his back (blow-away.ts).
      // A burn death is an authored fall, never this (deathFall above marks it rolled; the guard holds whatever order).
      if (f.collapsed && !blowAwayRolled && !burnFell()) {
        blowAwayRolled = true;
        // The free-ragdoll throw, for a body on the physics death (death-fall.ts plays 'blown' for the rest).
        const t = (!DEATH_FALL.on || physicsDeath) && !deathPlan && !soldierDamage && volleyAge < KILL_VOLLEY_SEC ? planBlowAway(volley, blowRng) : null;
        if (t) {
          blownAway = true;
          const hemI = bound.rig.restScale?.findIndex(k => k !== 1) ?? -1;
          const vel = addSpin(bound.rig.points, deathThrowVelocities(bound.rig.points, volley.dirWorld, t, hemI), (blowRng() - 0.5) * 2.4);
          bound = { ...bound, rig: { ...bound.rig, points: launchPoints(bound.rig.points, vel, sdt) } };
        } else if ((!DEATH_FALL.on || physicsDeath) && !deathPlan && !soldierDamage) {
          // Not thrown: a share slump forward over their knees instead (slump-death.ts).
          const plan = planSlump(blowRng);
          const forward = plan && kneeForward();
          if (plan && forward) {
            slumping = true;
            const vel = addSpin(bound.rig.points, slumpVelocities(bound.rig.points, forward, plan), plan.spin);
            // The feet stand where they are from the first step: a standing leg is near its full length, past where
            // plantFeet would ever plant it.
            const feet = new Set(joints.footPlants.map(pl => pl.foot));
            bound = { ...bound, rig: { ...bound.rig, points: launchPoints(bound.rig.points, vel, sdt)
              .map((p, i) => feet.has(i) ? { ...p, pinned: true, prev: p.pos } : p) } };
          }
        }
      }
      // A sleeping corpse (CORPSE SLEEP) steps as usual below and keeps the pose it had.
      if (!f.collapsed) { corpseSleeping = false; corpseStillT = 0; corpseAnchor = null; corpseNearT = 0; }
      const rigBefore = bound.rig, restingRig = f.collapsed && corpseAsleep() ? rigBefore : null;
      let points = stepRig(
        { ...bound.rig, restPose: f.restPose, bodyYaw: f.bodyYaw, posePins: f.posePins,
          bendStepCap: f.collapsed ? CORPSE_BEND_STEP_M : undefined, collapsed: f.collapsed,
          ...(f.restRelease ? { restScale: releasedRestScale(bound.rig, f.restRelease) } : {}),
          // The arm guards sit where an UPRIGHT torso would be: a corpse with self-collision drops them (collapse.ts THE CORPSE IS SOLID).
          torsoGuards: wantsTorsoGuards(opts.profile) && !(f.collapsed && f.corpseBody) ? bound.rig.torsoGuards : undefined }, sdt,
        {
          gravity: f.gravity,
          damping: blownAway && blownT < BLOW_AIR_SEC ? BLOW_AIR_DAMPING : 0.06,
          iterations: 4,
          // A soft kill goes limp AT ONCE: the collapse's 0.35 s rest-pull
          // ramp dragged the thrown body back upright and ate the throw.
          restStiffness: STANDING_RIG.restStiffness * ((softKilled || blownAway || slumping) && f.collapsed ? 0 : f.restPull),
        },
      ).points;
      if (f.ropes.length) points = relaxRopeConstraints(points, f.ropes);
      // SECTOR LEVELS (plan 3b): a corpse meets the floor under each point (an arm over a ledge hangs
      // down it). The rise is judged PER POINT, against where that point was: a floor more than
      // FALL_DROP_M above it is a wall, not a floor, and the point keeps the floor it had (the one
      // under its previous position, else the body's plane, else its own height). Independent of the
      // root, so points lying on a ledge stay on it when the root goes over the lip. The contact
      // plane sits the body's pad (f.floorY - state.floorY) above each floor. Room levels (no
      // ground): undefined, the one-plane calls.
      const pad = f.floorY - state.floorY;
      const pointFloor = ground && f.collapsed ? (x: number, z: number, from: Vec3): number => {
        const reach = from[1] + FALL_DROP_M;
        const here = ground.floorAt(x, z) + pad;
        if (Number.isFinite(here) && here <= reach) return here;
        const was = ground.floorAt(from[0], from[2]) + pad;
        if (Number.isFinite(was) && was <= reach) return was;
        return f.floorY <= reach ? f.floorY : from[1];
      } : undefined;

      // The foot turns with the shin (collapse.ts THE FOOT TURNS WITH THE SHIN): straight after the rig step.
      if (f.collapsed && f.hipCones.length) {
        const lift = corpseLift(f);
        points = carryFeet(rigBefore.points, points, f.hipCones,
          (i, p) => (pointFloor ? pointFloor(p.pos[0], p.pos[2], p.prev) : f.floorY) + (lift?.[i] ?? 0),
          FOOT_CARRY);
      }
      // Corpse integrity (collapse.ts braces): the trunk and head keep their shape.
      if (f.braces.length) points = [...relaxBraces(points, f.braces, f.integrity)];
      // The corpse is solid: limbs out of the trunk and out of each other (collapse.ts relaxBodyCollisions). Before the
      // hip cones, so a joint limit has the last word over a contact.
      // The pelvis and neck keep a human range (collapse.ts relaxSpineCones), before the contacts that lean on them.
      // The floor a point rests at: a spine cone stops there (collapse.ts THE FLOOR STOPS A CONE).
      const restLift = f.collapsed ? corpseLift(f) : undefined;
      const restFloor = (i: number, p: RigPoint) => (pointFloor ? pointFloor(p.pos[0], p.pos[2], p.prev) : f.floorY) + (restLift?.[i] ?? 0);
      if (f.collapsed) points = relaxBodyCollisions(relaxSpineCones(points, f.corpseBody, CORPSE_CONES, restFloor), f.corpseBody, CORPSE_BODY);
      if (f.hipCones.length) points = [...relaxHipCones(points, f.hipCones, undefined, { ...HIP_LIMITS, maxStep: CORPSE_HIP_STEP_M })];
      // THE FIST CLOSES ON THE GRIP (profile.prop.fistOnGrip, the bride). The
      // game rig never pins tips (only the lab's stepActorMotion does), so the
      // hand tip reached its grip-line target only through the soft rest pull:
      // measured 3.1 cm fist-to-grip at the guard and up to 4.8 cm mid-swing.
      // Point JUST that tip along its motion target, as actor.ts does. Every
      // other tip (and every other character) keeps the unpinned verlet.
      if (fistTips && f.gun && !f.collapsed && !propReleaseRequested) {
        points = pinTips(points, fistTips.tips, f.bodyYaw, f.restPose, fistTips.only);
      }

      if (f.collapsed) {
        const lift = corpseLift(f), floorY = f.floorY;
        // The ankle springs just before the floor, which has the last word (collapse.ts relaxAnkles), capped per step (CORPSE_STEP_CAPS).
        points = relaxAnkles(points, f.hipCones, (i, p) => (pointFloor ? pointFloor(p.pos[0], p.pos[2], p.prev) : floorY) + (lift?.[i] ?? 0),
          { ...ANKLE_LIMITS, maxStep: CORPSE_ANKLE_STEP_M });
        points = applyFloorContact(points, f.floorY, undefined, undefined, pointFloor, lift);
        // One more brace pass after the floor moved points, then the floor again
        // so the last word keeps the corpse out of the ground.
        if (f.braces.length) points = applyFloorContact(relaxHipCones(relaxBodyCollisions(relaxSpineCones(relaxBraces(points, f.braces, f.integrity, 1), f.corpseBody, CORPSE_CONES, restFloor), f.corpseBody, { ...CORPSE_BODY, iterations: 1 }), f.hipCones, 1, { ...HIP_LIMITS, maxStep: CORPSE_HIP_STEP_M }), f.floorY, undefined, undefined, pointFloor, lift);
        // A CORPSE MEETS THE WORLD (corpse-contact.ts): the walls and the bodies round it, last, so a thrown body
        // stops at a wall even where its bones would pull it on through.
        points = corpseContacts(points, f.corpseBody?.pointR);
      }
      // A BREATHING body (MotionProfile.joystick.swell, the cerebrax): the `swell` morph weight from the gait clock.
      // actor.ts does the same for the lab; the game had none, so its brain never pulsed. Stops on the corpse.
      const joy = opts.profile?.joystick;
      const swellMorphs = joy?.swell && !f.collapsed ? {
        swell: joystickSwell(state.gait.time, null, joy),
      } : undefined;
      bound = {
        ...bound,
        // stepDt: the step just taken (rig.ts TIME-CORRECTED VERLET) — the next step and impulseAt read it.
        rig: constrainRigBends({ ...bound.rig, points, stepDt: sdt, bendStepCap: f.collapsed ? CORPSE_BEND_STEP_M : undefined, collapsed: f.collapsed, headFollowsRig: soldierDamage && f.collapsed, headFollow: f.headFollow, restPose: f.restPose, bodyYaw: f.bodyYaw, jawGape: f.jawGape,
          ...(swellMorphs ? { morphs: { ...bound.rig.morphs, ...swellMorphs } } : {}) },
          f.collapsed ? f.floorY : undefined, pointFloor),
      };
      // THE FLESH JIGGLE's clock, and its whole-mass shove laid on the skull bone's points (pinned to the rigid frame,
      // MotionProfile.rigidFrame), so the kit on the flesh (eyes, teeth, tendrils) moves with the brain it sits on.
      // The prims themselves quiver in repose(). A corpse lets go of it.
      if (fleshSpec && fleshKicks.length) {
        if (f.collapsed) fleshKicks.length = 0;
        else {
          ageJiggle(fleshKicks, sdt, fleshSpec);
          if (skullEnds && fleshKicks.length) {
            const b = jiggleBulk(fleshKicks, fleshSpec);
            const pts = bound.rig.points.slice();
            for (const i of skullEnds) {
              const q = pts[i];
              if (q) pts[i] = { ...q, pos: [q.pos[0] + b[0], q.pos[1] + b[1], q.pos[2] + b[2]], prev: [q.prev[0] + b[0], q.prev[1] + b[1], q.prev[2] + b[2]] };
            }
            bound = { ...bound, rig: { ...bound.rig, points: pts } };
          }
        }
      }
      // A slumping corpse's feet plant for the next step (collapse.ts plantFeet); all let go when the body is up.
      {
        const lift = corpseLift(f), floorY = f.floorY;
        const feet = slumping && f.footPlants.length
          ? plantFeet(bound.rig.points, f.footPlants, (i, p) => (pointFloor ? pointFloor(p.pos[0], p.pos[2], p.prev) : floorY) + (lift?.[i] ?? 0), sdt, SLUMP_PLANT, true)
          : releaseFeet(bound.rig.points, joints.footPlants);
        if (feet !== bound.rig.points) bound = { ...bound, rig: { ...bound.rig, points: feet } };
        // The floor grips what rests on it (collapse.ts THE FLOOR GRIPS): last, over the whole step's move.
        if (f.collapsed && !restingRig) {
          const gripped = floorGrip(rigBefore.points, bound.rig.points,
            (i, p) => (pointFloor ? pointFloor(p.pos[0], p.pos[2], p.prev) : floorY) + (lift?.[i] ?? 0));
          if (gripped !== bound.rig.points) bound = { ...bound, rig: { ...bound.rig, points: gripped } };
        }
      }
      if (restingRig) bound = { ...bound, rig: restingRig };
      else if (f.collapsed) noteCorpseMotion(rigBefore.points, sdt);
      for (const kick of f.kicks) {
        const i = joints.index[kick.joint];
        if (i !== undefined) bound = impulseAt(bound, bound.rig.points[i]!.pos, kick.delta);
      }
      // Seat the held prop on the solved hand: the soldier, every gunner, and
      // every MELEE prop (the bride's sword; Task 11). The ogre carries a prop
      // but has no `melee`, so his chainsaw keeps riding the motion target as
      // it always has.
      // prop.fistOnGrip (the bride): the fist is the middle of the solved
      // hand bone (wrist to the pinned tip), where the fist prim sits.
      const fistTipI = joints.index.handTipR;
      const fistPt: Vec3 | null = opts.profile?.prop?.fistOnGrip && f.gun && fistTipI !== undefined && !propReleaseRequested
        ? (() => {
          const w = bound.rig.points[joints.index.handR]!.pos, t = bound.rig.points[fistTipI]!.pos;
          return [(w[0] + t[0]) / 2, (w[1] + t[1]) / 2, (w[2] + t[2]) / 2] as Vec3;
        })()
        : null;
      const gapTo = (g: Vec3 | null) => (fistPt && g
        ? Math.hypot(fistPt[0] - g[0], fistPt[1] - g[1], fistPt[2] - g[2]) : null);
      lastFistGripAuthored = gapTo(f.gun ? gunPoint(f.gun, GUN_GRIP.gripHand) : null);
      if ((soldierDamage || opts.profile?.gunner || (opts.profile?.prop && opts.profile.melee)) && f.gun && !f.collapsed) {
        // Motion authors the grip target before Verlet and bend constraints.
        // Seat the prop on the solved hand without changing its authored
        // wrist rotation (the elbow pole adjustment must not repitch it).
        // Every GUNNER, not only the soldier (the cultist's tommy gun floated
        // off his hand otherwise). The grip seats `gripReach` past the wrist
        // along the forearm, as motion.ts placed it (motion-profile.ts).
        const wrist = bound.rig.points[joints.index.handR]!.pos;
        const elbow = bound.rig.points[joints.index.elbowR]!.pos;
        const reach = opts.profile?.prop?.gripReach ?? 0;
        const fdx = wrist[0] - elbow[0], fdy = wrist[1] - elbow[1], fdz = wrist[2] - elbow[2];
        const fl = Math.hypot(fdx, fdy, fdz) || 1;
        // A fistOnGrip prop seats on the FIST, not on the forearm line: after
        // motion.ts seats the grip it swivels the elbow out (alignElbow), so
        // the solved forearm is no longer the line the grip and the hand bone
        // were laid on. Seating the sword on that line left it 3.1 cm off the
        // fist at the guard and 4.8 cm mid-swing (measured, Task 11).
        const hand: Vec3 = fistPt ?? (reach > 0
          ? [wrist[0] + fdx / fl * reach, wrist[1] + fdy / fl * reach, wrist[2] + fdz / fl * reach]
          : wrist);
        const grip = gunPoint(f.gun, GUN_GRIP.gripHand);
        f.gun = { ...f.gun, root: [
          f.gun.root[0] + hand[0] - grip[0],
          f.gun.root[1] + hand[1] - grip[1],
          f.gun.root[2] + hand[2] - grip[2],
        ] };
      }
      lastFistGrip = gapTo(f.gun ? gunPoint(f.gun, GUN_GRIP.gripHand) : null);
      // A two-gun body (the tallow) tags each round with its muzzle; the left one is profile.spitL.
      const spit = think.fireSide === 'L' && opts.profile?.spitL ? opts.profile.spitL : opts.profile?.spit;
      const spitFrom = spit ? joints.index[spit.from] : undefined;
      if (signals.fire && spit && spitFrom !== undefined && !f.collapsed) {
        // Spat from the body (the teratoma's maw): the rig point plus the body-local offset turned by the yaw, along
        // the facing (game-spawn re-aims the vertical at the player's chest).
        const o = rotateYaw(spit.offset, f.bodyYaw);
        const at = bound.rig.points[spitFrom]!.pos;
        opts.onFire?.({ origin: [at[0] + o[0], at[1] + o[1], at[2] + o[2]], direction: rotateYaw(rotateYaw([0, 0, 1], f.bodyYaw), think.aimError) });
        firedSinceIndex = true;
      } else if (signals.fire && f.gun && !f.collapsed) {
        const fwd = qRotate(f.gun.quat, [0, 0, 1]);
        // The death burst sprays HIGH and wide: up 15-60 deg, +-25 deg yaw.
        const direction = burstShot
          ? rotateYaw(normalize([fwd[0], fwd[1] + Math.tan(0.26 + deathRng() * 0.79), fwd[2]]), (deathRng() - 0.5) * 0.87)
          : rotateYaw(fwd, think.aimError);
        opts.onFire?.({ origin: gunPoint(f.gun, opts.profile?.prop?.muzzle ?? GUN_GRIP.muzzle), direction });
        firedSinceIndex = true;
      }
    }
    // Drain the frame's one-shot signals (values are read back by the motion
    // step; arrays are drained in place after the first sub-step above).
    pendingShot = null;
    pendingWounds.length = 0;
    pendingSevered.length = 0;
    if (forceCollapseFed) forceCollapseNext = false;
    // Wound wobble decays — the spike chain's known gap (never advanced
    // ageSec), closed here so craters settle instead of bulging forever.
    if (woundRing.all().length) {
      woundRing.set(woundRing.all().map(w => ({ ...w, ageSec: w.ageSec + dt })));
    }
    if (spins) barrel = stepBarrelSpin(barrel, !lastFrame?.collapsed && barrelsDriven(mind.debug().state), dt);
    if (indexes) { tubes = stepBarrelIndex(tubes, firedSinceIndex, dt); firedSinceIndex = false; }
    lightsClock += dt;
    posed = repose();
    if (headPop && swellDur > 0) {
      swellClock += dt;
      const u = 1 - dyingT / swellDur;
      if (u >= 1) {
        // Pop from the FULLY swollen head, then pose what is left.
        posed = inflateHead(posed, 1, swellClock);
        headPop = false;
        popHead();
        posed = repose();
      } else {
        posed = inflateHead(posed, u, swellClock);
      }
    }
    if (viewSync) uploadPose();
    else viewStale = true;
    const d = lastFrame;
    if (d) {
      // The decision fields are the MIND's now. holdSecs rides MindDebug so
      // the hold timer's truth lives in exactly one place (see
      // enemy-mind.ts) — an actor-side copy would be the private timer
      // brain.ts's header documents as the original defect.
      const md = mind.debug();
      lastDebug = {
        holdSecs: md.holdSecs,
        knockV,
        phase: d.phase,
        meter: d.meter,
        blend: d.blend,
        speed: d.speed,
        staggerKind: d.staggerKind,
        fallKind: state.fallKind?.kind ?? null,
        burnFlail: burnFlail?.amp ?? null,
        attack: lastAttack,
        target: state.wander.target ? [...state.wander.target] as Vec3 : null,
        idle: state.wander.idle,
        state: md.state, alert: md.alert,
        swingT: md.swingT,
        side: md.side, variant: md.variant,
        hasToken: md.hasToken,
        aimT: md.aimT,
        meleeContacts,
        carry: d.carry ?? null,
        fistGrip: lastFistGrip, fistGripAuthored: lastFistGripAuthored,
      };
    }
  }

  /** Ground-plane displacement from crowd separation, clamped exactly like a
   *  wander step: room bounds, then the furniture rejection. Separation must
   *  never be able to push a body into a crate or through a wall. */
  function nudge(dx: number, dz: number) {
    if (stationaryCapture || (dx === 0 && dz === 0) || state.collapse.phase !== 'standing') return;
    const w = state.wander;
    const next: Vec3 = [
      Math.min(Math.max(w.pos[0] + dx, opts.navigation?.bounds.minX ?? opts.bounds.minX), opts.navigation?.bounds.maxX ?? opts.bounds.maxX),
      w.pos[1],
      Math.min(Math.max(w.pos[2] + dz, opts.navigation?.bounds.minZ ?? opts.bounds.minZ), opts.navigation?.bounds.maxZ ?? opts.bounds.maxZ),
    ];
    if (opts.navigation && !opts.navigation.canTravel(w.pos,next)) return;
    if (insideFurniture(next)) return;
    state = { ...state, wander: { ...w, pos: next } };
  }

  function hit(hitWorld: Vec3, dirWorld: Vec3, shot?: import('../damage').ShotProvenance): Wound | null {
    if (melt) return null;   // goo takes no wound
    // Stamped at the live yaw `posed` was built with — see refreshWounds — and
    // in the UN-WARPED head (damage.ts unwarpHit): the shove, the reaction
    // and the blood below keep the world hit.
    const u = unwarpHit(posed, hitWorld);
    const wound = scaleGunCrater(woundFromPellet(posed.prims, u.hit, bodyYaw, u.field), opts.profile?.gore);
    // RANGE FALLOFF (pellet-falloff.ts): the player's pellets weigh less, bite smaller and sever less past fullM.
    pelletFalloffWound(wound, pelletFalloffAt(shot?.weapon === 'shotgun' ? shot.origin : undefined, hitWorld));
    wound.shot = shot;
    gunWetLip(wound, 'pellet');
    headLip(wound);
    return applyProjectileHit(wound, hitWorld, dirWorld);
  }

  function hitSlug(hitWorld: Vec3, dirWorld: Vec3, shot?: import('../damage').ShotProvenance): Wound | null {
    if (melt) return null;
    const u = unwarpHit(posed, hitWorld);   // the un-warped head, as hit()
    // THE CROWN SPIKE (march/crown-flag.ts): the splash round (a slug whose shot says so) stamps a mid-size crater, and
    // throws a crown out of it when crown-rule.ts says the round has the energy and the flesh to (?crownrule).
    const wound = scaleGunCrater(shot?.weapon === 'slug' && shot.splash
      ? woundFromSplash(posed.prims, u.hit, u.field, bodyYaw, splashCrownsHere(hitWorld, dirWorld, shot, u.field, u.hit))
      : woundFromSlug(posed.prims, u.hit, u.field, bodyYaw), opts.profile?.gore);
    wound.shot = shot?.weapon === 'slug' ? shot : { weapon: 'slug' };
    gunWetLip(wound, 'slug');
    headLip(wound);
    return applyProjectileHit(wound, hitWorld, dirWorld);
  }

  /** The crown rule's inputs at a splash round's hit (crown-rule.ts): the skin's normal there (the un-warped field's
   *  gradient), the round's flight from the eye it was aimed from, and how near the nearest earlier crater is. */
  function splashCrownsHere(hitWorld: Vec3, dirWorld: Vec3, shot: import('../damage').ShotProvenance & { weapon: 'slug' }, field: (p: Vec3) => number, at: Vec3): boolean {
    const e = 1e-3;
    const g: Vec3 = [
      field([at[0] + e, at[1], at[2]]) - field([at[0] - e, at[1], at[2]]),
      field([at[0], at[1] + e, at[2]]) - field([at[0], at[1] - e, at[2]]),
      field([at[0], at[1], at[2] + e]) - field([at[0], at[1], at[2] - e]),
    ];
    const gl = Math.hypot(g[0], g[1], g[2]) || 1, dl = Math.hypot(dirWorld[0], dirWorld[1], dirWorld[2]) || 1;
    let craterReach = Infinity;
    for (const w of woundRing.all()) {
      const c = woundWorldPos(posed.prims, w, bodyYaw);
      craterReach = Math.min(craterReach, Math.hypot(c[0] - hitWorld[0], c[1] - hitWorld[1], c[2] - hitWorld[2]) / Math.max(w.radius, 1e-4));
    }
    const eye = shot.aim?.eye;
    return splashCrowns({
      shotId: shot.shotId,
      dir: [dirWorld[0] / dl, dirWorld[1] / dl, dirWorld[2] / dl],
      normal: [g[0] / gl, g[1] / gl, g[2] / gl],
      rangeM: eye ? Math.hypot(hitWorld[0] - eye[0], hitWorld[1] - eye[1], hitWorld[2] - eye[2]) : undefined,
      craterReach,
    });
  }

  /** A GUN CRATER ON THE HEAD KEEPS A LOW LIP (head-burst.ts burstTuning.headLip): the skull's face is 1 to 2 cm
   *  under the skin, and a full lip walls it in. The head's prims and the neck's (the head limb), on every GORE
   *  BODY (motion-profile.ts isGoreBody): the zombie and every character that is not of the soldier's family and
   *  not a soft target. They all draw a skull under the head's flesh, and the lip hides it on each of them alike. */
  function headLip(wound: Wound): void {
    if (!goreBody || posed.prims[wound.primIdx]?.limb !== 'head') return;
    wound.rimScale = (wound.rimScale ?? 1) * Math.max(0, burstTuning.headLip);
    if (burstTuning.headTear > 0) wound.tear = Math.max(wound.tear ?? 0, Math.min(1, burstTuning.headTear));
  }

  /** WET RED LIP on a gun crater (torn-lips.ts, plan Task 35): the gore bodies only (motion-profile.ts isGoreBody).
   *  The decision (anything but a gore body stays stock) is torn-lips.ts gunWetLipFor; wetLipWound itself refuses
   *  the 0 it returns, and cloth wounds and burns. */
  function gunWetLip(wound: Wound, kind: keyof typeof GUN_WET_LIP): void {
    wetLipWound(wound, gunWetLipFor(kind, goreBody));
  }

  function stampBlast(blastWounds: readonly Wound[]): void {
    if (melt) return;
    damageRevision++; bakePaused = false;
    // The caller must have resolved these with this actor's pose().yaw
    // (ExplosionBody.bodyYaw) so they sit in the body frame like every other
    // wound in the ring — see refreshWounds. No stamp-time record: these
    // arrive already resolved against a posed body, with no single impact
    // point to anchor to.
    // This is also the wound-only diagnostic seam. Only the explosion
    // resolver may identify a bundle as damaging explosion provenance.
    for (const w of blastWounds) if (w.shot?.weapon === 'explosion') recordSoldierInjury(w);
    armorBlast(blastWounds.filter(w => w.shot?.weapon === 'explosion'));
    woundRing.stampBundle(blastWounds);
    if (torsoWounds) for (const w of blastWounds) torsoWounds.record(w, current);
    for (const w of blastWounds) pendingWounds.push(w);
    if (blastWounds.length === 0) return;
    posed = repose();
    uploadPose();
  }

  /**
   * A RESOLVED EXPLOSION lands on this body — the dynamite path, and the one
   * place a blast does more than crater geometry.
   *
   * Four things, in this order, and the ORDER IS THE CONTRACT:
   *
   *  1. WOUNDS go into the ring + the carve upload (rendering) exactly as
   *     stampBlast does, including the Soldier injury ledger.
   *  2. THE COLLAPSE METER IS CREDITED WITH `meterCredit` DIRECTLY, and the
   *     wounds are deliberately NOT pushed through `pendingWounds`. That array
   *     is motion's `freshWounds` channel, and stepCollapse weights each entry
   *     by WOUND_PROFILES[type].radius — the PROFILE'S radius, not the
   *     wound's own. A 16-wound blast would therefore debit 16 × 0.13 = 2.08
   *     meter whatever the actual falloff, collapsing a body from a single
   *     grazing edge-of-radius hit. The resolver already scaled each wound by
   *     its own falloff and summed them into meterCredit, so that sum is the
   *     only honest number. (This is the X1.23 wiring contract.)
   *  3. THE REACTION still happens: a blast-class shot signal (flinch +
   *     Soldier stagger) and the zombie's root knock, so the body visibly
   *     takes it even though it is not "wounded" in the meter sense twice.
   *  4. THE SHOVE — one impulse at the nearest surface point — then the sever
   *     tail, which re-derives cuts from the ring the actor now holds. The
   *     resolver's severedLimbs/chainCuts need not be passed: runSeverChecks
   *     is the module that owns that bookkeeping and already reports
   *     detachments through onSever.
   *
   * GIB IS NOT HERE. The caller checks `effect.gibbed` FIRST and runs the gib
   * path instead — the game's single-hit rule (damage ≥ GIB_THRESHOLD skips
   * death and gibs outright), which also means no sever claims are wanted.
   */
  function blast(effect: ActorBlastEffect): void {
    if (melt) return;
    damageRevision++; bakePaused = false;
    const { wounds: blastWounds, meterCredit, impulse } = effect;
    const reaction = effect.reaction ?? 'blast';
    if (effect.forceCollapse) forceCollapseNext = true;
    // Soft-target death only starts from a charged, blast-class hit: a melee
    // tap ('flinch') or a gouge-only follow-up ('none') must not insta-kill a
    // cultist. Tap-COUNTING toward a soft-target kill is a later tuning
    // question — for now taps simply cannot trigger it.
    if (softTarget && reaction === 'blast' && meterCredit > 0 && !softKilled)
      beginSoftDeath(effect.impulse ? unitOrZero(effect.impulse.vel) : [0, 0, 0], undefined, undefined, 'blast');

    for (const w of blastWounds) if (w.shot?.weapon === 'explosion') recordSoldierInjury(w);
    armorBlast(blastWounds.filter(w => w.shot?.weapon === 'explosion'));
    woundRing.stampBundle(blastWounds);
    if (torsoWounds) for (const w of blastWounds) torsoWounds.record(w, current);

    // (2) The meter, credited directly — see the doc block.
    //     A tough body (MotionProfile.toughness) takes it at its blast divisor, as stepCollapse takes a slug's wound.
    if (meterCredit > 0 && state.collapse.phase === 'standing') {
      const credit = meterCredit / toughnessFor(opts.profile?.toughness, 'blast');
      state = {
        ...state,
        collapse: { ...state.collapse, meter: Math.min(1, state.collapse.meter + credit) },
      };
    }

    // (3) The reaction: the same blast-class signal applyProjectileHit raises,
    //     minus the wound stamp it already did for us.
    //
    //     `unitOrZero`, NOT the raw velocity: the signal's direction is scaled by
    //     metre amplitudes downstream, so passing 25.2 m/s here put 8.5 m of
    //     lurch into the chest and neck. See `unitOrZero`'s block.
    //     `effect.reaction` ('flinch' | 'none', melee) narrows or skips this step.
    const at: Vec3 = impulse ? impulse.at : bodyCentreWorld();
    const dirWorld: Vec3 = impulse ? unitOrZero(impulse.vel) : [0, 0, 0];
    if (reaction === 'flinch') {
      // A melee tap: the pellet-class flinch, no stagger, no root knock.
      selectPendingShot({
        type: 'pellet',
        dirWorld: [...dirWorld] as Vec3,
        woundWorld: [...at] as Vec3,
        torso: true,
        ...(soldierDamage ? { soldierLevel: 'small' as const } : {}),
      });
    } else if (reaction === 'blast') {
      selectPendingShot({
        type: 'blast',
        dirWorld: [...dirWorld] as Vec3,
        woundWorld: [...at] as Vec3,
        torso: true,
        ...(soldierDamage ? { soldierLevel: 'medium' as const } : {}),
        gain: SLUG_GAIN * (effect.gain ?? 1),
      });
      if (soldierDamage) {
        mind.stagger(soldierStaggerDuration('medium'));
      }
      if (!soldierDamage || effect.forceKnock) {
        const l = Math.hypot(dirWorld[0], dirWorld[2]);
        if (l > 1e-6) {
          knockV = Math.max(knockV, BLAST_KNOCK_MPS * (effect.gain ?? 1));
          knockDir = [dirWorld[0] / l, 0, dirWorld[2] / l];
        }
      }
    }

    // (4) THE PUSH GOES THROUGH THE ROOT — never a rig joint. A joint-level
    //     shove cannot work while `bindRig` PINS a foot: the shoved joint flies
    //     and the pinned one holds, so the body tears. The root moves every joint
    //     together, including the pinned foot. The pose/upload refresh below is
    //     still wanted because the sever tail must see a current pose.
    posed = repose();
    uploadPose();
    if (blastWounds.length > 0) runSeverChecks();
  }

  function regrowWound(eventId: number, wound: Wound): boolean {
    if (melt || !woundRing.update(eventId, wound)) return false;
    damageRevision++; bakePaused = false;
    torsoWounds?.replace(eventId, wound);
    refreshWounds();
    return true;
  }
  function sawThrough(primIdx: number, point: Vec3, n: Vec3, vel: Vec3, cutEventId?: number): 'limb' | 'head' | null {
    if (melt || soldierDamage || softTarget) return null;
    const live = posed.prims[primIdx], rest = current.prims[primIdx];
    if (!live || !rest || rest.dead || rest.limb === 'torso') return null;
    const limb = rest.limb;
    if (!current.clusters.find(c => c.limb === limb)?.alive) return null;
    if (limb === 'head') {
      if (pop) return null;                        // a swelling head is the pop's to burst
      detach('head', severLimb(current, 'head'), vel);
      showPose();
      return 'head';
    }
    // The cut's place is read off the POSED prim (where the bar is) and made on the rest body, like every sever.
    const t = cutAlong(live.a, live.b, point, n);
    const before = current;
    const r = planeSever(before, { limb, primIdx, t });
    if (r.chunk.prims.length === 0) return null;
    // The wounds on the prim the cut shortened: the kept half's stay put, the far half's go with the flesh. Before
    // the detach, which stamps the stump on that prim. The objects pass through, so they keep their event ids.
    // The saw's own open cut goes whichever side its centre fell: what is left of it on the stub would be a sawn slot
    // beside the stump's crater.
    const cutPrim = r.body.prims[primIdx];
    const kept = cutPrim?.stub && !cutPrim.dead ? woundsAfterPlane(woundRing.all(), before, r.body, primIdx, t) : woundRing.all();
    woundRing.set(cutEventId === undefined ? kept.slice() : kept.filter(w => w.eventId !== cutEventId));
    detach(limb, r, vel);
    // Re-posed here (not left to the next step): the cut prim's posed twin must be the stub's before anything reads
    // it again, a second cut on the same stub included (posedDetachedChunk reads the span off the posed prim).
    showPose();
    return 'limb';
  }
  /** Only a body still on its feet: a dying or collapsed one has no walk to stop. */
  function sawHold(): void {
    if (melt || doomed || softKilled || dyingT > 0 || state.collapse.phase !== 'standing') return;
    mind.stagger(soldierDamage ? soldierStaggerDuration('medium') : undefined);
  }

  /** World-space centre of the body's live flesh — the reaction anchor when a
   *  blast arrives with no impulse (e.g. an impulse-free resolver call). */
  function bodyCentreWorld(): Vec3 {
    let x = 0, y = 0, z = 0, n = 0;
    for (const c of current.clusters) {
      if (!c.alive) continue;
      x += c.center[0]; y += c.center[1]; z += c.center[2]; n++;
    }
    if (n === 0) return [0, 1, 0];
    return [x / n, y / n, z / n];
  }

  // ---- burning panic ------------------------------------------------------
  /** The burning body's forward (unit), world space. */
  const burnForward = (): Vec3 => headingDir(bodyYaw);

  /** Shared post-impact choreography: stamp wound, flinch signal, recoil
   *  shove, sever checks, pose + upload refresh. `field`/"posed" snapshot is
   *  the actor's CURRENT posed body at call time. Returns the stamped wound. */
  let hitBatching = false;
  let hitPending = false;
  /** What the gun rounds since the last hit tail were, for its sever checks: a slug among them makes the batch a
   *  slug's (with that slug's direction); 'other' between tails. */
  let hitCause: 'slug' | 'pellet' | 'other' = 'other';
  let hitCauseDir: Vec3 = [0, 0, 0];
  /** Consecutive firearm trigger pulls, never individual pellets. Retain
   * dedup identities beyond the 1.5s combo window and after a full reaction. */
  function progressiveHit(wound: Wound): boolean {
    if (!soldierDamage || wound.injuryIgnored || wound.type === 'burn' || wound.shot?.weapon === 'explosion') return false;
    const injury = soldierInjury(current, soldierWounds, injuryTuning);
    if (soldierFatal || injury.fatal || injury.downed) { shotWindow = []; seenReactionShots.clear(); return false; }
    for (const [id, at] of seenReactionShots) if (reactionTime - at > 3) seenReactionShots.delete(id);
    shotWindow = shotWindow.filter(at => reactionTime - at <= 1.5);
    const source = wound.shot;
    const id = source && 'shotId' in source && source.shotId !== undefined
      ? `shot:${source.shotId}`
      : `diagnostic:${hitBatching ? diagnosticBatchShot : ++diagnosticShotSerial}`;
    if (seenReactionShots.has(id)) return false;
    seenReactionShots.set(id, reactionTime);
    if (seenReactionShots.size > 64) seenReactionShots.delete(seenReactionShots.keys().next().value!);
    shotWindow.push(reactionTime);
    if (shotWindow.length < 3) return false;
    shotWindow = [];
    return true;
  }
  /** Preserve the strongest pending Soldier impact and its source. */
  function selectPendingShot(shot: NonNullable<MotionSignals['shot']>): void {
    // Every landed shot kicks the flesh (a volley's pellets fold into one kick, flesh-jiggle.ts kickJiggle).
    if (fleshSpec) kickJiggle(fleshKicks, shot.woundWorld, shot.dirWorld, shot.type === 'pellet' ? 0.35 : (shot.gain ?? 1));
    const rank = (s: NonNullable<MotionSignals['shot']>) =>
      s.fullStagger ? 3 : s.soldierLevel === 'heavy' ? 2 : s.soldierLevel === 'medium' ? 1 : 0;
    // Keep strength and impact source together until motion consumes them.
    // Zombies retain their existing last-impact selection; a soft target with
    // soldier reactions keeps the strongest too (its volley's first pellet
    // carries the stagger, the rest are plain pellets).
    if (!(soldierDamage || (softTarget && opts.profile?.staggerStyle === 'soldier')) || !pendingShot || rank(shot) > rank(pendingShot)
      || (rank(shot) === rank(pendingShot) && (shot.gain ?? 1) >= (pendingShot.gain ?? 1))) {
      pendingShot = shot;
    }
  }
  /** The expensive post-impact tail; once per unbatched hit or hit batch. */
  function flushHitTail(): void {
    if (soldierDamage && pendingPelletHits >= 4) {
      const soldierLevel = pendingPelletShot?.fullStagger || pendingPelletHits >= 10 ? 'heavy' : 'medium';
      mind.stagger(soldierStaggerDuration(soldierLevel));
      if (pendingPelletShot) selectPendingShot({ ...pendingPelletShot, type: 'blast', soldierLevel, gain: Math.min(1.25, pendingPelletHits / 8) });
    }
    pendingPelletHits = 0;
    pendingPelletShot = null;
    // The sever checks are told what this batch of rounds was: a slug's decapitation may pop the head.
    const cause = hitCause, dir = hitCauseDir;
    hitCause = 'other';
    runSeverChecks(cause, dir);
    posed = repose();
    uploadPose();
  }
  /** A round the armour stopped: sparks (queued above), no wound, no injury.
   *  A slug still rocks him (a medium stagger); a pellet only shoves the rig
   *  a little. Returns null: nothing was stamped, so nothing bleeds. */
  function absorbedHit(wound: Wound, hitWorld: Vec3, dirWorld: Vec3): null {
    if (wound.type === 'blast') {
      selectPendingShot({ type: 'blast', dirWorld: [...dirWorld] as Vec3, woundWorld: [...hitWorld] as Vec3,
        torso: posed.prims[wound.primIdx]?.limb === 'torso', soldierLevel: 'medium', gain: SLUG_GAIN });
      mind.stagger(soldierStaggerDuration('medium'));
    }
    const push = IMPULSE[wound.type] * ARMOR_SHOVE;
    bound = impulseAt(bound, hitWorld, [dirWorld[0] * push, dirWorld[1] * push, dirWorld[2] * push]);
    return null;
  }
  function beginHits(): void { hitBatching = true; hitPending = false; diagnosticBatchShot = ++diagnosticShotSerial; }
  function endHits(): void {
    hitBatching = false;
    if (hitPending) { hitPending = false; flushHitTail(); }
  }


  function applyProjectileHit(wound: Wound, hitWorld: Vec3, dirWorld: Vec3): Wound | null {
    // An intact plate stops the round before anything is stamped.
    if (armor && plates && !soldierFatal && wound.type !== 'burn') {
      // The hit in the REST body's frame, for plates that cover only a patch
      // of a bone (plate-armor.ts PlateSpec.region): re-seated on the rest
      // prim (restHitPoint), not merely de-yawed about his root. The stomp's
      // hunch and sway carry his head and chest centimetres off their rest
      // places, and a region is authored against the rest body.
      const pp = posed.prims[wound.primIdx], rp = current.prims[wound.primIdx];
      const rest = pp && rp ? restHitPoint(hitWorld, state.wander.pos, bodyYaw, pp, rp) : undefined;
      const r = hitPlate(armor.spec, plates, posed.prims[wound.primIdx]?.bone, injuryPoints(wound), rest);
      plates = r.state;
      if (r.plate) armorHits.push([...hitWorld] as Vec3);
      if (r.absorbed) return absorbedHit(wound, hitWorld, dirWorld);
    }
    damageRevision++; bakePaused = false;
    const bySlug = wound.shot?.weapon === 'slug';
    if (wound.type !== 'burn') {
      if (volleyAge > VOLLEY_SEC) { volley = EMPTY_VOLLEY; volleyHead = false; }
      if (posed.prims[wound.primIdx]?.limb === 'head') volleyHead = true;
      const struck = posed.prims[wound.primIdx]?.limb;
      const gun = wound.shot?.weapon === 'shotgun' ? wound.shot : undefined;
      const origin = gun?.origin;
      const rangeM = origin ? Math.hypot(hitWorld[0] - origin[0], hitWorld[1] - origin[1], hitWorld[2] - origin[2]) : Infinity;
      volley = addToVolley(volley, bySlug ? 'slug' : wound.type === 'blast' ? 'blast' : 'pellet', dirWorld, struck === 'torso' || struck === 'head', rangeM, gun?.barrels ?? 1);
      volleyAge = 0;
    }
    if (bySlug || hitCause !== 'slug') { hitCause = bySlug ? 'slug' : 'pellet'; hitCauseDir = [...dirWorld] as Vec3; }
    const field = posed;
    // stamp() records the pre-impulse position for us — BEFORE the shove
    // below and before flushHitTail re-solves the pose, so it is the
    // placement, uncontaminated by the reaction to it.
    const hitPrim = field.prims[wound.primIdx];
    if (soldierDamage && !soldierFatal && wound.shot?.weapon === 'slug'
      && (hitPrim?.limb === 'armL' || hitPrim?.limb === 'armR')) {
      // The shared .16m slug crater is wider than a forearm. Keep a wound
      // sized to this arm while provenance retains the full slug injury.
      const girth = Math.max(hitPrim.radius, hitPrim.radiusB ?? hitPrim.radius) * Math.min(...hitPrim.scale);
      wound.radius = Math.min(wound.radius, .09, girth * 1.1);
    }
    recordSoldierInjury(wound);
    // SOFT TARGET, second pass (owner 2026-09-24):
    //   * two trigger pulls kill; the first STAGGERS (softStagger);
    //   * a slug to the HEAD from close range pops it at once (Scanners);
    //   * only a CLOSE slug severs (an arm through the sleeve); pellets and far
    //     slugs leave decals and blood, never cuts;
    //   * a hit in the face drops the hood (the death-state swap, early) and
    //     the face carves to the skull like the other enemies'.
    let softReact: Partial<NonNullable<MotionSignals['shot']>> | null = null;
    if (softTarget && wound.type !== 'burn' && !softKilled) {
      const weapon = wound.shot?.weapon === 'slug' ? 'slug' : wound.type === 'blast' ? 'blast' : 'pellet';
      const close = shooterDistance() <= SOFT_TUNING.severRange;
      const head = hitPrim?.limb === 'head';
      if (!(weapon === 'slug' && close)) wound.severRadius = 0;
      if (head && !deathStateApplied && hasDeathState(current)) { deathStateApplied = true; current = applyDeathState(current); }
      if (weapon === 'slug' && close && head) beginSoftDeath(dirWorld, 'head', hitPrim?.bone, 'slug', true);
      else if (newSoftShot(wound)) {
        softHits++;
        if (softHits >= SOFT_TUNING.hitsToKill) beginSoftDeath(dirWorld, hitPrim?.limb, hitPrim?.bone, weapon);
        else softReact = softStagger(weapon);
      }
    }
    // A soft target's robe takes a painted mark, not a crater (damage.ts).
    if (softTarget) clothDecal(field.prims, wound);
    woundRing.stamp(wound, field, bodyYaw);
    torsoWounds?.record(wound, current);
    pendingWounds.push(wound);
    // STAGGER RESISTANCE (the juggernaut): pellets never stagger him, even on
    // bare flesh; slugs and blasts still do.
    const resist = !!armor && wound.type === 'pellet';
    const fullStagger = !resist && progressiveHit(wound);
    const shot: NonNullable<MotionSignals['shot']> = {
      ...(softReact ?? {}),
      type: fullStagger ? 'blast' : wound.type,
      dirWorld: [...dirWorld] as Vec3,
      woundWorld: [...hitWorld] as Vec3,
      torso: field.prims[wound.primIdx]?.limb === 'torso',
      ...(soldierDamage ? { soldierLevel: fullStagger ? 'heavy' as const : wound.type === 'blast' ? 'medium' as const : 'small' as const } : {}),
      ...(fullStagger ? { fullStagger: true } : {}),
      // The slug is a hand-cannon round: its lurch + localized recoil play at
      // SLUG_GAIN (above the lab's blast amplitudes — first-person range).
      // Pellets send no gain: eight arrive together and re-flinch at 1.
      ...(wound.type === 'blast' ? { gain: SLUG_GAIN } : {}),
      ...(softReact ?? {}),
    };
    if (!resist) selectPendingShot(shot);
    if (fullStagger) mind.stagger(soldierStaggerDuration('heavy', true));
    if (wound.type === 'pellet' && !resist) { pendingPelletHits++; pendingPelletShot = shot; }
    if (wound.type === 'blast') {
      // Interrupt immediately. Soldier motion owns severity-scaled recovery
      // travel; Zombies retain the existing actor-level root knock.
      mind.stagger(soldierDamage ? soldierStaggerDuration('medium') : undefined);
      const l = Math.hypot(dirWorld[0], dirWorld[2]);
      if (!soldierDamage && !softTarget && l > 1e-6) {
        knockV = BLAST_KNOCK_MPS;
        knockDir = [dirWorld[0] / l, 0, dirWorld[2] / l];
      }
    }
    // Recoil shove through the rig — the rest-pose pull springs it back.
    // Scaled BY WOUND KIND: a slug stamps a blast-profile wound and must
    // shove like one, not like a single pellet (the defect this task was
    // opened for).
    // A corpse lying in its authored death goes limp under the hit (death-fall.ts corpseHoldStep) with no spring to
    // bring it back, so the full shove slid it most of a metre per double barrel.
    const push = IMPULSE[wound.type] * (state.corpseHold ? CORPSE_SHOVE : 1);
    bound = impulseAt(bound, hitWorld, [
      dirWorld[0] * push,
      dirWorld[1] * push,
      dirWorld[2] * push,
    ]);
    // Sever checks BEFORE the pose re-apply so a severed limb is gone from
    // the very next rendered frame.
    if (hitBatching) { hitPending = true; } else { flushHitTail(); }
    return wound;
  }

  return {
    setHeadDeform: (fn) => { headDeform = fn; },
    setHeadSplit: (fn) => { headSplit = fn; },
    beginHeadPop,
    headPopping: () => pop !== null,
    advanceHeadPop,
    reposeHead: showPose,
    id: opts.id,
    get room() { return actorRoom(); },
    get body() { return current; },
    character: opts.character ?? null,
    view,
    beginHits,
    endHits,
    posed: () => melt?.drawn ?? posed,
    rigJoints: () => ({ names: joints.names, points: bound.rig.points.map(p => [...p.pos] as Vec3) }),
    drawnBody: () => melt?.drawn ?? drawnPose(),
    beginMelt: (hitWorld?: Vec3 | null) => {
      if (melt || tear || bakePaused) return false;
      const roll = rollMelt(mulberry32(((opts.seed ^ 0x3e17ed) + ++meltSerial * 0x9e3779b1) >>> 0));
      // The hit, carried to the rest body: the middle of the rest prim whose posed twin is nearest to it.
      let hitRest: Vec3 | null = null;
      if (hitWorld) {
        let best = Infinity;
        posed.prims.forEach((p, i) => {
          const rp = current.prims[i];
          if (p.dead || p.op === 'sub' || !rp) return;
          const d = Math.hypot((p.a[0] + p.b[0]) / 2 - hitWorld[0], (p.a[1] + p.b[1]) / 2 - hitWorld[1], (p.a[2] + p.b[2]) / 2 - hitWorld[2]);
          if (d < best) { best = d; hitRest = [(rp.a[0] + rp.b[0]) / 2, (rp.a[1] + rp.b[1]) / 2, (rp.a[2] + rp.b[2]) / 2]; }
        });
      }
      damageRevision++;
      // Where it melts: about the flesh's own axis (a corpse lies away from its root), onto the floor under it.
      const at = meltFrameOf(posed.prims, state.floorY);
      const frame: MeltFrame = { ...at, floorY: motionFloor ? motionFloor(at.x, at.z) : state.floorY };
      const restFloor = opts.start[1] || 0;
      const parts = partitionBones(current.bonePrims.filter(p => !p.dead));
      melt = {
        state: meltInitBody(current.prims, restFloor, { ...MELT_TUNING, rate: MELT_TUNING.rate * roll.rate }), frame,
        restFrame: meltFrameOf(current.prims, restFloor),
        parts, order: releaseOrder(parts), released: new Set(),
        rng: mulberry32((opts.seed ^ 0x3e17ed) >>> 0), drawn: posed, set: false,
        hitRest, slumped: false, after: 0, hitW: 0, hitMax: 1,
        tuning: roll.tuning, slumpAt: roll.slumpAt, gobs: roll.gobs,
        // What refreshWounds drew, kept before the ring is emptied below.
        wounds: torsoWounds?.visual(posed) ?? (soldierDamage ? soldierVisualWounds(woundRing.all(), WOUND_RING_CAP) : [...woundRing.all()]),
        woundsUp: false,
      };
      // The front's heights, with the hit's spread folded in (hitHeight): flesh near the hit goes first.
      if (hitRest) {
        const m = melt;
        const hr: Vec3 = hitRest;
        m.hitW = Math.min(1, Math.max(0, (hr[1] - m.state.floorY) / m.state.span));
        m.hitMax = Math.max(1e-3, ...current.prims.flatMap(p => [p.a, p.b].map(e => Math.hypot(e[0] - hr[0], e[1] - hr[1], e[2] - hr[2]) / m.state.span)));
        melt.state = { ...melt.state, heights: current.prims.flatMap(p => [hitHeight(m, p.a), hitHeight(m, p.b)]) };
      }
      doomed = true;
      // The ring empties (goo has no wounds for what reads them), but the craters it drew are not dropped: they
      // go down with the flesh and close as it melts (uploadMelt, melt-wounds.ts), so none bites the pool.
      woundRing.set([]);
      // The skeleton shows through the thinning flesh and then falls out of it: its rows are packed into
      // this body's field whatever the bone mode is (the segment meshes cannot follow a melt), and fold bare.
      if (MELT_SDF_BONES) view.setPackBones(true);
      // The skeleton folds bare from MELT_BARE_AT on (stepMelt), not from the first frame: the bare fold changes how
      // the whole body shades at once (dark bands along the arms, the face gone to the skull under it), which was
      // the "pixely patches before anything melts" (owner, 2026-11-14; measured: with it off the first frames are
      // the untouched zombie). Thinning the bones (boneShow) did not remove it.
      // Kit and prop are rigid and do not melt: the caller drops them as loose pieces (game-melter.ts).
      uploadMelt();
      return true;
    },
    stepMelt: (dt: number) => {
      if (!melt || melt.set) return;
      const before = melt.state.t;
      // Set, and creeping: only the clock and the upload.
      if (before >= 1) { melt.after = Math.min(MELT_AFTER.sec, melt.after + Math.max(0, dt)); uploadMelt(); return; }
      melt.state = advanceMelt(melt.state, Math.max(0, dt));
      // DRIPS: goo runs off the lowest flesh of the arms and the head while it melts.
      if (melt.state.t > MELT_DRIP.from && melt.state.t < MELT_DRIP.to
        && Math.floor(before / MELT_DRIP.every) !== Math.floor(melt.state.t / MELT_DRIP.every)) {
        const hang = melt.drawn.prims.filter(p => !p.dead && p.op !== 'sub' && (p.limb === 'armL' || p.limb === 'armR' || p.limb === 'head'));
        const p = hang[Math.floor(melt.rng() * hang.length)];
        if (p) opts.onMeltDrip?.(p.a[1] < p.b[1] ? [...p.a] as Vec3 : [...p.b] as Vec3);
      }
      if (MELT_SDF_BONES && before < MELT_BARE_AT && melt.state.t >= MELT_BARE_AT) view.setBonesBare(true);
      // CHUNKS COME OFF FIRST (owner, 2026-11-14): a few gobs of flesh drop from the arms and trunk as it starts.
      for (const at of melt.gobs) {
        if (before < at && melt.state.t >= at) {
          const flesh = posed.prims.filter(p => !p.dead && p.op !== 'sub' && (p.limb === 'armL' || p.limb === 'armR' || p.limb === 'torso'));
          const p = flesh[Math.floor(melt.rng() * flesh.length)];
          if (p) opts.onMeltGob?.([(p.a[0] + p.b[0]) / 2, (p.a[1] + p.b[1]) / 2, (p.a[2] + p.b[2]) / 2], Math.min(0.06, p.radius * 0.5));
        }
      }
      releaseMeltBones(melt);
      uploadMelt();
    },
    melting: () => melt !== null,
    meltProgress: () => melt?.state.t ?? 0,
    meltDone: () => melt?.set ?? false,
    meltReleased: () => melt?.released ?? NO_GROUPS,
    beginTear: (at: Vec3, falloff: number, plan: RupturePlan) => {
      tear = { at: [...at] as Vec3, falloff, age: 0, refPrims: posed.prims };
      tearPlan = plan;
      // The head split describes the CLEAN pose in world space, and rupturePosed spreads `posed`: it must not ride onto
      // the regions as they pull apart. The split closes here (the plan's pieces are the closed head's prims anyway),
      // and the split hook answers null for as long as the window runs (game-head-split.ts).
      if (posed.split) posed = { ...posed, split: null };
      // Flesh-prim -> region, for the wound upload's rigid carry (refreshWounds).
      tearPrimRegion = new Int32Array(posed.prims.length).fill(-1);
      for (let r = 0; r < plan.pieces.length; r++) {
        for (const i of plan.pieces[r]!.srcPrims ?? []) {
          if (i >= 0 && i < tearPrimRegion.length) tearPrimRegion[i] = r;
        }
      }
      doomed = true;
      // A live body whose procedure skeleton is packed folds it bare while the
      // flesh pulls away (counts2.y, march.wgsl.ts) — the mesh-skeleton path
      // (`setPackBones(false)`, the forward default) draws its bones separately
      // and needs none of this: a view that packs no inside-flesh rows writes the flag as 0
      // (crowd-records.ts bareBonesFlag), so the body keeps its analytic shading normal through the window.
      view.setBonesBare(true);
      // The material ramp starts at 0: the recoil frames are the intact body.
      view.setGoreStrength(0);
    },
    // FALSE THE MOMENT THE WINDOW IS SPENT, and the state itself is left in
    // place until the caller ends it: `tearing()` is the wiring's "gib it now"
    // signal, so it must go false exactly once per window and never flicker
    // back (a flicker would gib the same body twice).
    stepTear: (dt: number) => {
      if (!tear) return;
      tear = { ...tear, age: tear.age + dt };
      // AND THE VIEW IS RE-UPLOADED HERE. The window has to survive a frame the
      // actor did not step — `?frozen=1` skips the whole body block, and the
      // capture rigs run frozen — or a body mid-rupture is (a) never drawn
      // separating and (b) NEVER GIBBED, because the clock that ends its window
      // would never advance. Uploading the same pose twice on a frame the actor
      // DID step is one wasted pack for one body; a body stuck mid-rupture
      // forever is a hole in the world.
      uploadTear();
    },
    tearing: () => tear !== null && tear.age < tearTuning.sec,
    tearAge: () => tear?.age ?? 0,
    tearFrame: ruptureFrameNow,
    endTear: () => {
      tear = null; tearPlan = null; tearPrimRegion = null; doomed = false;
      burnDied = false; burnPanic = null; burningOn = false; burnPhaseNow = 'none'; burnFlail = null; burnCruiseScale = 1;
      // Restore the ordinary packed-bone layout for a body returned to play
      // (a reset mid-window). A retired body keeps its view hidden either way.
      view.setBonesBare(false);
      // ...and drop the material ramp: a reset mid-window returns the body to
      // ordinary play, so it must not keep the gore it was tearing into.
      view.setGoreStrength(0);
    },
    setTearTuning: (t: Partial<TearTuning>) => { tearTuning = { ...tearTuning, ...t }; },
    // A melting body reads as a corpse to everything that asks (doors, the encounter, the ring, crowd boxes).
    // (once it has stopped moving: while it still walks into the melt it is a body, with no verbs.)
    motionFrame: () => (melt && melt.state.t >= MELT_MOTION_UNTIL && lastFrame ? { ...lastFrame, collapsed: true } : lastFrame),
    sinceFire: () => state.sinceFire,
    barrelSpin: () => (indexes ? tubes.angle : barrel.angle),
    statusLights: () => {
      const d = mind.debug();
      let damage = 0;
      if (armor && plates) {
        const max = armor.spec.plates.reduce((a, p) => a + p.hp, 0);
        const left = armor.spec.plates.reduce((a, p) => a + Math.max(0, plates![p.id] ?? 0), 0);
        damage = max > 0 ? 1 - left / max : 0;
      }
      return statusLights({
        mode: lightsModeFor(d.state, { alert: d.alert, collapsed: !!lastFrame?.collapsed }),
        t: lightsClock, damage, phase: opts.id * 0.37, enraged: disarmedNow(),
      });
    },
    disarmed: () => disarmedNow(),
    armorView: () => {
      if (!plates) return null;
      const hits = armorHits.splice(0);
      return { shed: shedPlates(plates), hits };
    },
    boundRig: () => bound,
    rigImpulse: (at: Vec3, delta: Vec3) => { bound = impulseAt(bound, at, delta); },
    pose: () => ({ pos: [...state.wander.pos] as Vec3, yaw: bodyYaw }),
    arcDrive: () => {
      if (!fleshSpec || brainCore < 0) return null;
      const level = judderLevel(state);
      return level > 0 ? { level, centre: [...posed.prims[brainCore]!.a] as Vec3, radii: brainRadii, yaw: bodyYaw, surface: brainSurface } : null;
    },
    nudge,
    setEncounterOrder: (order: EncounterOrder) => { encounterOrder = order; },
    setBrainInput: (p: BrainPlayer | null, alerted: boolean) => {
      brainPlayer = p;
      // Sticky until a step consumes it: the shot may land between frames.
      if (alerted) brainAlerted = true;
    },
    setBurning: (on: boolean) => {
      // Edge-triggered: a repeated call must not restart the clock, and a body that has already
      // burned to death or resumed stays that way until it is put out.
      if (on === burningOn) return;
      burningOn = on;
      if (on) {
        // A body that already burned to death, or is down by another cause, is not lit into a panic.
        if (burnDied || downOtherwise()) return;
        // The id seed keeps two bodies lit on the same frame out of phase.
        burnPanic = createBurnPanic(burnSeed, burnTier);
        burnPhaseNow = 'panic';
      } else {
        burnPanic = null;
        burnCruiseScale = 1;
        burnFlail = null;
        if (!burnDied) burnPhaseNow = 'none';
      }
    },
    burnPhase: () => burnPhaseNow,
    mind: () => mind,
    kind: mind.kind,
    gore: opts.profile?.gore ?? null,
    meleeCapable: () => !doomed && (soldierDamage ? missingLimbs().armR : mind.meleeCapable),
    setBodyObstacles: (obstacles: readonly BodyObstacle[]) => { nearBodies = obstacles; },
    bodyObstacles: (): BodyObstacle[] => {
      if (melt) return [];   // a thrown corpse passes over a puddle
      const pts = bound.rig.points, ix = joints.index;
      if (!lastFrame?.collapsed) {
        let lo = Infinity, hi = -Infinity;
        for (const p of pts) { lo = Math.min(lo, p.pos[1]); hi = Math.max(hi, p.pos[1]); }
        const at = state.wander.pos;
        return [{ id: opts.id, kind: 'upright', x: at[0], z: at[2], r: CORPSE_CONTACT.uprightR, y0: lo + CORPSE_CONTACT.kneeY, y1: hi }];
      }
      return (['pelvis', 'chest', 'head'] as const).flatMap(n => {
        const k = ix[n];
        return k === undefined || !pts[k] ? [] : [{ id: opts.id, kind: 'sphere' as const, c: pts[k]!.pos, r: CORPSE_CONTACT.trunkR }];
      });
    },
    takeBodyHits: () => {
      if (!bodyHits.size) return [];
      const hits = [...bodyHits].map(([id, h]) => ({ id, ...h }));
      bodyHits.clear();
      return hits;
    },
    bodyKnock,
    setRingInput: (hasToken: boolean, drift: -1 | 0 | 1) => {
      ringToken = hasToken;
      ringDrift = drift;
    },
    forceSwing: (phase: number, side: 'L' | 'R', variant: SwingVariant, stationary = false) => {
      stationaryCapture = import.meta.env.DEV && stationary;
      forcedSwing = { phase, side, variant };
    },
    engagedForCrowd: () => !doomed && lastEngaged,
    committed: () => !doomed && lastCommitted,
    step,
    settled: () => !bakePaused && damageRevision === lodRevision && sinceDamage > 2
      && pendingShot === null && pendingWounds.length === 0 && pendingSevered.length === 0 && pendingPelletHits === 0
      && knockV <= 1e-4 && !doomed && !softKilled && dyingT <= 0 && burnPanic === null && !headPop && pop === null
      && tear === null && melt === null && !forceCollapseNext && forcedSwing === null && !(lastFrame?.collapsed ?? false),
    setViewSync(on: boolean, catchUp = true) {
      viewSync = on;
      // A body paused for its corpse bake: the baker owns the view (the head-only partition); never
      // overwrite it. pauseForBake already settled what was owed.
      if (!on || !catchUp || !viewStale || bakePaused) return;
      // Exactly what the skipped frames' last step would have left: its upload, then stepTear's.
      uploadPose();
      uploadTear();
    },
    corpseBakeEligible: () => soldierDamage && state.collapse.phase === 'settled',
    refineEligible: () => state.collapse.phase === 'standing',
    damageRevision: () => damageRevision,
    injuryHistorySize: () => soldierWounds.length,
    // The baker writes the view itself both ways (the head-only partition, then the full pose on
    // restore): nothing is owed to setViewSync after either.
    pauseForBake: (paused: boolean) => { bakePaused = paused; viewStale = false; },
    wounds: () => woundRing.all(),
    bakedWounds: () => woundRing.baked?.() ?? [],
    visualWounds: () => melt ? [] : torsoWounds?.visual(posed) ?? (soldierDamage ? soldierVisualWounds(woundRing.all(), WOUND_RING_CAP) : woundRing.all()),
    advanceWoundPreview,
    stampWorldOf: (w: Wound) => woundRing.stampWorldOf(w),
    floatState: () => floater ? { altitude: floater.altitude, mode: floater.mode, dir: floater.dir, down: floaterDown } : null,
    debug: () => lastDebug ?? {
      holdSecs: mind.debug().holdSecs, knockV, phase: 'standing', meter: 0,
      blend: 0, speed: 0,
      staggerKind: null, fallKind: state.fallKind?.kind ?? null, burnFlail: burnFlail?.amp ?? null, attack: lastAttack, target: null, idle: 0,
      state: mind.debug().state, alert: mind.debug().alert,
      swingT: mind.debug().swingT,
      side: mind.debug().side, variant: mind.debug().variant,
      hasToken: mind.debug().hasToken,
      aimT: mind.debug().aimT,
      meleeContacts,
      carry: null, fistGrip: null, fistGripAuthored: null,
    },
    hit,
    hitSlug,
    stampBlast,
    refreshWoundUpload: () => refreshWounds(),
    /** DEBUG SEAM (decap repro): sever `limb` exactly as a shot would.
     *  `at` = 'full' → severLimb (whole cluster); a number n → severDistal
     *  from the n-th prim of the limb's chain (0 = root; for the head,
     *  1 leaves the neck on the body — the headshot-stump case). */
    profileName: () => opts.profile?.name ?? 'zombie',
    characterName: () => characterName,
    debugSever: (limb: LimbId, at: 'full' | number = 'full') => {
      const cluster = current.clusters.find(c => c.limb === limb);
      if (!cluster?.alive) return false;
      if (at === 'full') detach(limb, severLimb(current, limb));
      else {
        const order = chainOrder(current, cluster);
        const fromPrim = order[Math.max(0, Math.min(at, order.length - 1))];
        if (fromPrim === undefined) return false;
        detach(limb, severDistal(current, { limb, fromPrim }));
      }
      refreshWounds();
      return true;
    },
    blast,
    regrowWound, sawHold, sawThrough,
  };
}
