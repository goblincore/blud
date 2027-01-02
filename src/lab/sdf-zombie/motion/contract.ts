// src/lab/sdf-zombie/motion/contract.ts
//
// Define motion state, configuration, signals and frame output and initialize persistent state.

import { type GaitJointName, stepGait, type ArmStyle } from '../gait';
import type { AgileState } from './agile';
import type { StalkCommand, StalkerState } from './stalker';
import type { FlyerBody } from './flyer';
import type { FlyCommand } from '../flyer-brain';
import type { FirePose } from '../soldier-poses';
import type { Vec3, LimbId } from '../types';
import type { MotionJoints } from './joints';
import type { RigPoint } from '../rig';
import type { Quat } from '../vec';
import type { WanderBounds, Rng, WanderState } from '../wander';
import { type StaggerState, makeStaggerState, type StaggerKind } from '../stagger';
import type { SoldierStaggerState, SoldierStaggerLevel } from '../soldier-stagger';
import type { CarrySpec, CarryName, GunPose } from '../carry';
import {
  type CollapseState, makeCollapseState, type MissingLimbs, type RopeLimit, type BraceLimit, type HipCone,
  type FootPlant, type CorpseBody, type CollapsePhase,
} from '../collapse';
import type { DeathFallChoice, CorpseHold } from '../death-fall';
import { type PlantState, type AimState, makePlant, makeAim } from '../ik';
import type { SoldierFootwork } from '../soldier-footwork';
import type { MotionProfile } from '../motion-profile';
import type { SwingVariant } from '../attack';
import type { WoundType, Wound } from '../damage';

// ---------------------------------------------------------------------------
// State, config, signals.
// ---------------------------------------------------------------------------

/** Localized hit recoil — the pose deviation at the rig point nearest a
 *  hit. World-space direction (the body may be turning; the shove follows
 *  the shot ray regardless), attack-decay envelope over ~5×decay seconds. */
export interface RecoilState {
  /** The joint taking the shove, or null when calm. */
  joint: GaitJointName | null;
  /** Unit shot direction, WORLD space. */
  dirWorld: Vec3;
  /** Peak offset (m) — profile-scaled at the hit. */
  amp: number;
  /** Seconds since the hit. */
  age: number;
}

/** The whole per-body motion state — every sub-state the modules own, plus
 *  the two wiring-owned blends. Plain data; reconstruct or hand-edit in tests. */
export interface MotionState {
  /** THE JUDDER (MotionProfile.rigidFrame): a hit's shudder through the whole rigid frame, `t` s since the last kick,
   *  `gain` its strength, `dir` the shot (world, unit). Absent until the first hit. */
  judder?: { t: number; gain: number; dir: Vec3 };
  wander: WanderState;
  gait: ReturnType<typeof stepGait>['state'];
  stagger: StaggerState;
  soldierStagger?: SoldierStaggerState;
  soldierStaggerCarry?: CarrySpec;
  soldierStaggerSupport?: Vec3;
  soldierStaggerGunYaw?: number;
  soldierStaggerGunYawBase?: number;
  soldierFullArmBase?: Partial<Record<'L' | 'R', { elbow: Vec3; hand: Vec3 }>>;
  collapse: CollapseState;
  fallPose?: Vec3[];
  fallFatal?: boolean;
  fallImpact?: Vec3;
  fallStrength?: number;
  /** The authored death fall this body is playing (death-fall.ts); null = the soldier's own fall pose. */
  fallKind?: DeathFallChoice | null;
  /** A landed authored death's hold: the shape it re-anchored to and a hit's limp spell (death-fall.ts). */
  corpseHold?: CorpseHold;
  plantL: PlantState;
  plantR: PlantState;
  /** A quadruped's FRONT paw plants ('foreleg' arm style only; absent on
   *  every biped, so their states are unchanged). */
  plantHandL?: PlantState;
  plantHandR?: PlantState;
  stanceBlend?: number;
  footwork?: SoldierFootwork;
  walkPosture?: number;
  /** Persistent 0..1 grounded crouch/shuffle response to pelvis/thigh injury. */
  mobilityPosture?: number;
  /** Short defensive duck after any surviving hit, independent of leg damage. */
  protectiveCrouchSec?: number;
  protectiveCrouchPosture?: number;
  /** The agile body layer (MotionProfile.agile); absent on every other profile. */
  agile?: AgileState;
  /** The all-fours body (MotionProfile.stalker); absent on every other profile. */
  stalker?: StalkerState;
  /** The flying skull's body (MotionProfile.flyer); absent on every other profile. */
  flyer?: FlyerBody;
  /** While the arms and trunk are held to their targets: what is left of the gap they were in when the hold began. */
  upperEase?: (Vec3 | null)[];
  aim: AimState;
  recoil: RecoilState;
  /** The body's APPLIED yaw (rad) — follows wander.heading at the damped
   *  headingFollowRate × headingFollow gain. Every body-local thing (rest
   *  pose rotation, gait/stagger offsets, the aim cone, the stagger's
   *  world→local shot rotation) uses THIS, never wander.heading directly,
   *  so the whole frame agrees during the damped turn. */
  bodyYaw: number;
  /** Gait amplitude 0..1 — follows wander speed / the wander toggle. */
  blend: number;
  /** walk→run blend weight last frame (diagnostic + hysteresis-free). */
  runWeight: number;
  /** Fire hold: seconds left holding the fire carry; 0 = none. */
  fireHold: number;
  /** Seconds since the last shot (Infinity before the first). */
  sinceFire: number;
  /** Smoothed arm rotations for the current weapon hold. */
  carryPose?: CarrySpec;
  /** Smoothed requested hold before a Soldier reaction is composed over it. */
  carryTargetPose?: CarrySpec;
  /** Last frame's root shift (kept so a fall can freeze it). */
  lastShift: Vec3;
  /** Root shift captured when the fall started; null while standing. */
  fallShift: Vec3 | null;
  /** The feet's world height: eased toward MotionConfig.floorAt under the root at FLOOR_EASE_MPS.
   *  It is the root shift's y and lifts every world-plane use of joints.groundY. 0 on room levels
   *  (no floorAt), where every frame is exactly what it was before this field existed. */
  floorY: number;
  /** Sector levels: the body's vertical speed while it falls off a ledge (m/s, ≤ 0). Absent on
   *  room levels. */
  floorVel?: number;
}

/** A fresh motion state: standing at `start`, idle, clock at zero. */
export function makeMotionState(seed: number, start: Vec3): MotionState {
  // The spawn's own floor (a sector level's spawn y); `|| 0` keeps room levels' +0 and drops NaN.
  const floorY = start[1] || 0;
  return {
    wander: { pos: [start[0], floorY, start[2]], heading: 0, speed: 0, target: null, idle: 0 },
    gait: { time: 0, seed: seed >>> 0 },
    stagger: makeStaggerState(seed),
    collapse: makeCollapseState(),
    plantL: makePlant(),
    plantR: makePlant(),
    aim: makeAim([0, 0, 1]),
    recoil: { joint: null, dirWorld: [0, 0, 0], amp: 0, age: 0 },
    bodyYaw: 0,
    blend: 0,
    runWeight: 0,
    fireHold: 0,
    sinceFire: Infinity,
    lastShift: [0, 0, 0],
    fallShift: null,
    floorY,
  };
}

/** The two toggles. Motion master off ⇒ the wiring runs today's statue loop
 *  instead (this module is skipped entirely, not fed enabled=false). */
export interface MotionConfig {
  enabled: boolean;
  wander: boolean;
  /** Arm animation style — defaults to GAIT_TUNING.armStyle ('reach'). */
  armStyle?: ArmStyle;
  /** The agile soldier's firing pose (soldier-poses.ts); absent = his ordinary hunch. */
  firePose?: FirePose;
  /** What a stalker is doing (stalk-brain.ts); absent = he wanders on all fours. */
  stalk?: StalkCommand;
  /** What a flyer is doing and how high (flyer-brain.ts). */
  fly?: FlyCommand;
  /** Heading-follow gain override 0..1 — defaults to MOTION_TUNING
   *  .headingFollow. 0 reproduces the strafe-walker (body never turns). */
  headingFollow?: number;
  /** Gaze-follow gain override 0..1 — defaults to MOTION_TUNING.gazeFollow.
   *  0 pins the gaze to the wander target (the creepy variant). */
  gazeFollow?: number;
  /** Per-character profile. Absent = the zombie's (shamble/reach, stock cruise). */
  profile?: MotionProfile;
  /** Treadmill: use this speed (m/s) for the gait blend and run weight
   *  instead of the wander speed, with the body standing still. For the
   *  lab's pose captures. */
  forceSpeed?: number;
  /** Hold this carry regardless of gait/fire state (lab captures). */
  carryOverride?: CarryName;
  /** THE POSE LAYER (spec 2026-10-03-goblin-pose-layer-design.md): joint positions in RIG-POINT order and the REST world
   *  frame (pose.ts poseJoints), already sampled for this frame. When present the rest targets ARE this pose (turned about
   *  the pelvis line by the body yaw, then shifted, exactly like the rest targets) and every rig point is pinned, so the
   *  Verlet rig neither lags nor sags. The gait, carry, aim and plant state still run (cheap, and it keeps their state warm) but
   *  their targets are overwritten; a collapse ignores it. Enter it from a standstill: there is no blend from a moving gait. */
  pose?: readonly Vec3[];
  /** AUTHORED DEATHS (death-fall.ts): asked once, on the first frame a killed body is down, for the fall it plays.
   *  Absent = a neutral pick from the gait seed. */
  deathFall?: () => DeathFallChoice;
  /** The authored fall met something it cannot go through (a wall, a body: game-actor.ts THE FALL GOES LIMP): every
   *  point's rest pull is dropped (MotionFrame.restRelease) and the body falls from there under its own weight. */
  releaseFall?: boolean;
  /** THE BURNING FLAIL (burn-flail.ts): while present and the body stands, both arms are placed on the
   *  flail's hand targets (over the carry, the reach and any attack) and the trunk pitches and sways with
   *  it. `t` is seconds since ignite, `amp` 0..1, `fold` 0..1 across the falter. ABSENT on every unburnt
   *  frame: the zombie path is pinned on the key being absent. */
  burnFlail?: { t: number; seed: number; amp: number; fold: number };
  /** This death is AUTHORED whatever the profile says: a physics-death body (the zombie) plays the fall
   *  `deathFall` returns. Set for a burn death. Soft targets and bodies that fail canDeathFall ignore it. */
  authoredDeath?: boolean;
  /** The EXPRESSION layer's jaw gape in radians (expression.ts `actuate`). It opens the jaw like the bride's sword swing does and
   *  the wider of the two wins. Undefined or 0 changes nothing. */
  jawGape?: number;
  /** Aim facing independent of travel, used by directed soldier movement. */
  faceHeading?: number;
  /** Melee swing: phase 0..1 plus which arm swings, throwing which variant
   *  (brain.ts drives all three through game-actor). UNDEFINED IS NOT
   *  "phase 0": undefined skips the composition branches entirely, so the
   *  lab's wiring — which never sets this — produces bit-identical motion.
   *  attack.ts's pose is exactly zero at phase 0 and 1, so setting either is
   *  also a no-op, just a slower one. */
  attack?: { phase: number; side: 'L' | 'R'; variant: SwingVariant };
  /** REACH SLIDE, as a fraction of each leg's hip→knee→foot length: a stance
   *  plant farther than this from its hip target slides along the floor to
   *  stay at it (ik.ts stepPlant maxReach). For the frames the WIRING surges
   *  the root past the legs (the sword lunge's 1.2 m advance) — the locked
   *  feet otherwise drag the hips off the pelvis and hold them there.
   *  ABSENT on every other frame and body: ordinary gaits reach 1.3-1.4x leg
   *  length at toe-off by design, so this is not a general rule, and absent
   *  is bit-identical to before the key existed. */
  plantReach?: number;
  /** THE FLOOR UNDER THE BODY (sector levels): world floor height at (x, z); NaN off the map keeps
   *  the previous floor. MotionState.floorY eases toward it at FLOOR_EASE_MPS. ABSENT on room
   *  levels: floorY stays where it started (0) and every frame is bit-identical to before. */
  floorAt?: (x: number, z: number) => number;
  /** Sector levels: the highest rise the body's floor follows (SECTOR_STEP_M). A floor further above
   *  the feet is a wall, not a step: the body keeps its current floor. Absent: no cap (room levels,
   *  the lab). */
  maxStepUp?: number;
  /** Sector levels: the floor under the body's CENTRE (floorAt is the disc floor). Mid-fall, a disc
   *  floor further above the feet than maxStepUp (a lip the falling body is beside) is not a
   *  landing: the body keeps falling toward this one. Absent: the fall reads floorAt only. */
  fallFloorAt?: (x: number, z: number) => number;
}

/** What happened since the last frame — collected by the wiring between
 *  frames (shots land in event handlers, not in the frame callback). */
export interface MotionSignals {
  dt: number;
  /** The shot that landed, if any: profile + WORLD-space ray direction +
   *  WORLD-space wound position + whether it struck the torso.
   *  gain is an optional stagger/recoil amplitude multiplier (default 1 =
   *  the lab's tuned amplitudes — the lab wiring never sets it, so its
   *  reactions are bit-identical to a build without the knob). */
  /** `dirWorld` must be a UNIT vector: the reaction amplitudes it scales are
   *  metres (see stagger.ts's header — a velocity here tore bodies in half). */
  shot: { type: WoundType; dirWorld: Vec3; woundWorld: Vec3; torso: boolean; gain?: number;
    soldierLevel?: SoldierStaggerLevel; fullStagger?: boolean;
    /** Force the soldier-stagger variant (0-2) instead of the side/seed pick —
     *  the cultist picks flail (fullStagger) or hunch (heavy + torso + 2). */
    staggerVariant?: 0 | 1 | 2 } | null;
  mobilityInjury?: { severity: number; side: 'L' | 'R' | 'both' };
  /** The body fired its weapon this frame (drained by the wiring). */
  fire: boolean;
  /** Present-but-hurt limbs (carries ≥1 live wound) — the gait limp skew. */
  wounded: { armL: boolean; armR: boolean; legL: boolean; legR: boolean };
  /** Limbs severed since the last frame (meter + hop skew bookkeeping). */
  severed: readonly LimbId[];
  /** Cluster-alive mapping right now — full severs only. */
  missing: MissingLimbs;
  /** Whether the head cluster is alive (aim is skipped without it). */
  headAlive: boolean;
  /** Forced collapse — the K key / panel button. */
  forcedCollapse: boolean;
  /** Soldier-specific loss of mobility versus terminal injury. */
  downed?: boolean;
  fatal?: boolean;
  /** Burning-panic speed multiplier on the cruise speed; absent = 1. */
  cruiseScale?: number;
  /** How fast the walker changes speed (m/s²). Absent = WANDER_TUNING.accel. */
  accel?: number;
  /** Every wound ADDED since the last frame (shots + stumps) — meter fuel. */
  freshWounds: readonly Wound[];
}

/** One frame of orchestrator output — everything the wiring applies. */
export interface MotionFrame {
  /** A living body on a wall or a ceiling (the stalker, wall-crawl.ts): RigState.tilt. Absent = on a floor. */
  tilt?: Quat;
  /** Joint collision plane; soldiers use the boot sole when downed. */
  floorY: number;
  /** Whole-body ground-plane translation baked into every rest target. */
  rootShift: Vec3;
  heading: number;
  /** The applied body yaw — the wiring feeds this to applyRig so the rigid
   *  head clamp cone turns WITH the body. */
  bodyYaw: number;
  /** Rest targets per rig point, world space. rig.restPose ← this. */
  restPose: Vec3[];
  /** Firm combat leg joints; absent returns the whole body to Verlet. */
  posePins?: readonly number[];
  /** The jaw's gape (rad, jaw.ts) — the wiring copies it to rig.jawGape.
   *  0 for a body without a jaw and whenever no sword swing is live. */
  jawGape: number;
  /** Multiply stepRig's restStiffness by this (the collapse ramp). */
  restPull: number;
  /** Sector levels: rig points whose rest pull is dropped this frame (the wiring zeroes their
   *  restScale) — a soldier's structural fall pose over a lower floor (a ledge, a pit) lets those
   *  points fall to it instead of holding them flat on the root's plane. Absent otherwise. */
  restRelease?: number[];
  /** Gravity for stepRig this frame (soft standing vs full falling weight). */
  gravity: Vec3;
  /** One-sided joint limits to relax after stepRig. Empty while standing. */
  ropes: RopeLimit[];
  /** Corpse-integrity braces to relax after the ropes (collapse.ts
   *  relaxBraces). Empty while standing and for the soldier's structural fall. */
  braces: readonly BraceLimit[];
  /** Hip limits to relax with the braces (collapse.ts relaxHipCones); empty exactly when braces are. */
  hipCones: readonly HipCone[];
  /** Foot plants for a collapsed body (collapse.ts plantFeet); empty while it stands. */
  footPlants: readonly FootPlant[];
  /** Self-collision for a collapsed body (collapse.ts relaxBodyCollisions); null while it stands. */
  corpseBody: CorpseBody | null;
  /** The integrity to relax them at: the profile's corpseIntegrity, else the
   *  live CORPSE_INTEGRITY knob. */
  integrity: number;
  /** Per rig point floor lift over floorY (MotionJoints.floorLift); the
   *  wiring passes it to applyFloorContact while collapsed. */
  floorLift: readonly number[];
  /** 0..1: how far the skull has let go of its standing look cone and lies
   *  with the neck (rig.headFollow). Ramps in over the fall's release. */
  headFollow: number;
  phase: CollapsePhase;
  /** True while falling/settled. */
  collapsed: boolean;
  /** The damage meter 0..1 — the panel readout. */
  meter: number;
  hop: boolean;
  stance: { legL: boolean; legR: boolean };
  staggerKind: StaggerKind | null;
  /** Diagnostics for the handle/panel. */
  speed: number;
  blend: number;
  /** The active gait profile's name ('shamble' | 'march' | 'run'). */
  gaitName: string;
  /** Normalized progress of the current step cycle and melee swing. */
  stridePhase: number;
  swingPhase: number | null;
  /** The held gun's pose this frame, world; null when the profile has no carries. */
  gun: GunPose | null;
  /** The carry in effect, or null. */
  carry: CarryName | null;
  /** World-space point shoves for the wiring to apply with impulseAt this frame. */
  kicks: { joint: GaitJointName; delta: Vec3 }[];
}

/** Common inputs for the stages of one step. Only the injected RNG advances. */
export interface MotionInput {
  state: MotionState;
  joints: MotionJoints;
  cfg: MotionConfig;
  sig: MotionSignals;
  points: readonly RigPoint[];
  bounds: WanderBounds;
  rng: Rng;
  dt: number;
  idx: MotionJoints['index'];
  havePoints: boolean;
  profile: MotionProfile;
}
