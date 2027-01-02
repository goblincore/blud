// src/lab/sdf-zombie/webgpu/actors/contract.ts
//
// Public actor interface, spawn options, detached pieces and explosion inputs.

import type { EncounterNavigation } from '../encounter-navigation';
import type { EncounterOrder } from '../encounter-director';
import type { BuildResult } from '../../build-body';
import type { BoundRig } from '../../rig-bind';
import type { RuptureFrame, RupturePlan, TearTuning } from '../../gib-tear';
import type { ArcDrive } from '../../brain-arcs';
import type { Wound } from '../../damage';
import type { SplitWarp } from '../../head-split';
import type { LimbId, Primitive, Vec3 } from '../../types';
import type { FloaterSpace } from '../floater-move';
import type { CrawlWorld } from '../../wall-crawl';
import type { FlyCommand, FlyerWorld } from '../../flyer-brain';
import type { WanderBounds } from '../../wander';
import type { BrainPlayer } from '../../brain';
import type { EnemyMind } from '../enemy-mind';
import type { GoreTuning } from '../../gore-tuning';
import type { MotionProfile } from '../../motion-profile';
import type { StatusLights } from '../../status-lights';
import type { MotionFrame } from '../../motion';
import type { SwingVariant } from '../../attack';
import type { BodyObstacle, ContactBox } from '../../corpse-contact';
import type { ZombieGpuView } from '../zombie-gpu';
import type { CharacterView } from '../character-view';
import type { Aabb } from '../game-level';
import type { LevelGround } from '../level-ground';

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

export interface ZombieActor {
  readonly id: number;
  /** It flies itself (MotionProfile.flyer): it does not stand in the player's way or crowd a doorway. */
  readonly flies?: boolean;
  /** The middle of a body on a wall or a ceiling, or falling off one; null while it stands on a floor. `pose()` is the
   *  floor below it. */
  offFloor?(): Vec3 | null;
  /** What a flyer is doing this frame, and where its skull is (the fire reads it); null for everyone else. */
  flight?(): { command: FlyCommand; at: Vec3; yaw: number; pitch: number } | null;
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
  crowd?: { type: import('../crowd-type').CrowdType; slot: number };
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
  /** Stand the whole body somewhere else at once (a teleporter): feet at `pos`, heading `yaw`, nothing carried over but
   *  its pose. False, and nothing done, when it is not standing. */
  place(pos: Vec3, yaw: number): boolean;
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
  /** MotionProfile.agile: the soldier, who has a temperament (soldier-temperament.ts). */
  readonly agile: boolean;
  /** How the encounter director should treat a floater (encounter-director.ts EncounterAgent). Absent for everyone else. */
  readonly announced?: { fireRange: number; nav?: EncounterNavigation };
  /** The shot it is winding up in its mouth: where, and how far along (0..1). Null between wind-ups. */
  spitCharge?(): { at: Vec3; charge: number } | null;
  /** The LAST motion frame, or null before the first step. character-view's
   *  pose() reads `gun` (the held prop's transform) and `collapsed` (release
   *  the prop) off it — the whole frame rather than those two fields, so the
   *  actor does not have to grow an accessor every time the prop needs one
   *  more thing from motion. */
  motionFrame: () => MotionFrame | null;
  /** Seconds since this body last fired. Feeds the held prop's muzzle rise. */
  sinceFire: () => number;
  /** Seconds since a projectile or blast struck this body, including absorbed rounds. */
  sinceImpact(): number;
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
  /** Dev capture can settle the standing rig at spawn without walking forward. */
  step(dt: number, pose?: 'settle'): void;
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
    /** The soldier's current or last firing pose (soldier-poses.ts). */
    firePose?: string | null;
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
  hit(hitWorld: Vec3, dirWorld: Vec3, shot?: import('../../damage').ShotProvenance): Wound | null;
  /** The brain's electricity this frame (brain-arcs.ts), for a profile with a fleshJiggle: how hard it seizes
   *  (motion.ts judderLevel), where its brain is and how big. Null for every other body. */
  arcDrive(): ArcDrive | null;
  /**
   * A SLUG (one big projectile) lands at `hitWorld`: same choreography as
   * hit() but stamps the slug calibre crater. Separate method on purpose —
   * nothing about the pellet path may drift while it is under diagnosis.
   * Returns the stamped wound — see hit().
   */
  hitSlug(hitWorld: Vec3, dirWorld: Vec3, shot?: import('../../damage').ShotProvenance): Wound | null;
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
  /** Run `read` with the view holding this body in its rest pose where it stands, limbs held clear, wounds and dents included, then put its
   *  pose back. False, and nothing run, while the body is not its own shape (melting, tearing, a head popping). */
  inRestPose(read: () => void): boolean;
  /** Not melting, tearing apart or swelling to a pop: its parts are the sizes and joins it was built with. */
  ownShape(): boolean;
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
  /** Rewrite the ring wound with this event id in place (the chainsaw's growing cut, chainsaw/cut.ts): no reaction, no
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

export interface ActorOptions {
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
  /** What a flyer (MotionProfile.flyer) can fly through, on any level (spawn/placement.ts spawnFlight). */
  flight?: FlyerWorld;
  /** What a wall crawler (StalkTuning.crawl) can climb, on any level (webgpu/crawl-world.ts). */
  crawl?: CrawlWorld;
  /** Which way he first faces (world bearing); absent = by his seed. */
  heading?: number;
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
}
