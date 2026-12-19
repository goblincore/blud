// src/lab/sdf-zombie/webgpu/game-actor.ts
//
// Create one enemy and coordinate its decisions, motion, damage and view updates.

import { splashCrowns } from './crown-rule';
import type { BuildResult } from '../build-body';
import { bindRig, applyRig, headQuatOf, impulseAt } from '../rig-bind';
import {
  TEAR_TUNING, ruptureGore, rupturePosed, ruptureProgress,
  type RuptureFrame, type RupturePlan, type TearState, type TearTuning,
} from '../gib-tear';
import { toughnessFor } from '../collapse';
import { addToVolley, EMPTY_VOLLEY, planBlowAway, VOLLEY_SEC, type KillVolley } from '../blow-away';
import { addSpin, deathThrowVelocities, launchPoints, planDeath, type DeathPlan } from '../soft-death';
import { CORPSE_SHOVE, DEATH_FALL, pickBurnFall, pickDeathFall, type DeathFallChoice } from '../death-fall';
import { BLOW_THROW } from '../blow-away';
import { applyDeathState, hasDeathState } from '../death-state';
import { inflateHead, SWELL_SEC } from '../head-pop';
import { lipsAfterSever, unwarpHit, woundWorldPos, clothDecal, wetLipWound, type Wound, type WoundType } from '../damage';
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
import type { LimbId, Vec3 } from '../types';
import {
  woundFromPellet, woundFromSlug, woundFromSplash,
} from './game-weapon';
import { makeMotionJoints, makeMotionState, stepMotion, type MotionJoints, type MotionState, type MotionSignals } from '../motion';
import { makeRng, headingDir, type Rng } from '../wander';
import { rotateYaw } from '../gait';
import { mergeMaxRadiusFor, scaleGunCrater } from '../gore-tuning';
import { pelletFalloffAt, pelletFalloffWound } from '../pellet-falloff';
import { isGoreBody, isSoldierFamily, ZOMBIE_PROFILE } from '../motion-profile';
import { BARREL_REST, INDEX_REST, barrelsDriven, stepBarrelIndex, stepBarrelSpin, type BarrelIndex, type BarrelSpin } from '../barrel-spin';
import { lightsModeFor, statusLights } from '../status-lights';
import type { SwingVariant } from '../attack';
import { SWORD_TUNING } from '../sword-swing';
import { HOUND_TUNING } from '../hound-attack';
import type { MissingLimbs } from '../collapse';
import { createWoundRing, WOUND_RING_CAP, type WoundPointTransform } from './character-view';
import { createTorsoWounds } from '../shared-wounds/torso';
import { soldierVisualWounds } from '../soldier-wounds';
import { meltWoundPoint, meltWoundRows } from '../melt-wounds';
import { soldierStaggerDuration } from '../soldier-stagger';
import { GUN_GRIP, gunPoint } from '../carry';
import { add, cross, normalize, qMul, qRotate, sub } from '../vec';
import { planSlump, slumpVelocities } from '../slump-death';
import { skinDetailFor } from './march/body/blocks/light/skin-detail-proto';
import { layerOn } from './light-layers';
import type { ActorBlastEffect, ActorOptions, DetachedPiece, ZombieActor } from './game-actor-contract';
import {
  type ActorMelt, actorMeltFrame, createActorMelt, meltBodies, stepActorMelt, MELT_MOTION_UNTIL, MELT_AFTER, MELT_SDF_BONES,
} from './game-actor-melt';
import { BODY_KNOCK, createCorpsePhysics } from './game-actor-corpse';
import { createActorRig } from './game-actor-rig';
import { createActorFlesh } from './game-actor-flesh';
import { createActorBurn } from './game-actor-burn';
import { createActorMovement } from './game-actor-movement';
import { createActorDecision } from './game-actor-decision';

export type { ActorBlastEffect, ActorOptions, DetachedPiece, ZombieActor } from './game-actor-contract';
export {
  segmentCrossesBox, clearCombatMove, segmentHitsBox, pushOutOfFurniture, firstBlockingBox, avoidPoint, pickAvoidSide,
} from './game-actor-navigation';
export {
  rollMelt, MELT_MOTION_UNTIL, MELT_AFTER, MELT_DRIP, MELT_SDF_BONES, MELT_BARE_AT, MELT_GOB_AT,
} from './game-actor-melt';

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
export { BODY_KNOCK } from './game-actor-corpse';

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
const NO_GROUPS: ReadonlySet<string> = new Set();
/** Whether a melting body is let go to slump as a ragdoll at MELT_SLUMP_AT (setMeltSlump; __sdfGame.setMeltSlump).
 *  Off, it holds its last pose while the bones drop out of it. A page-wide switch for A/B, not per body. */
let meltSlump = true;
export function setMeltSlump(on: boolean): void { meltSlump = on; }
export function meltSlumpOn(): boolean { return meltSlump; }

export function createZombieActor(opts: ActorOptions): ZombieActor {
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
  const movement = createActorMovement(opts);
  const { motionFloor, floorAt, insideFurniture } = movement;
  const joints: MotionJoints = mj;
  let state: MotionState = makeMotionState(opts.seed, opts.start);
  // Starting-phase variety: seed the initial heading so spawns don't parade.
  state = { ...state, wander: { ...state.wander, heading: (opts.seed % 8) * (Math.PI / 4) } };
  const rng: Rng = makeRng(opts.seed);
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
    const p = applyRig(current, corpse.drawn(bound), bodyYaw);
    const d0 = headDeform ? headDeform(p) : p;
    const d1 = pop ? inflateHead(d0, Math.min(1, pop.t / pop.dur), popClock) : d0;
    const d = flesh.deform(d1, bound);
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
  let melt: ActorMelt | null = null;
  /** setViewSync: whether step() uploads the view, and whether a skipped upload is owed. */
  let viewSync = true, viewStale = false;
  /** A body mid-rupture is DOOMED: it is already dead for gameplay (the blast
   *  resolved the kill), it just has not finished coming apart. It must not keep
   *  attacking or moving while it tears. */
  let doomed = false;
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
  /** This corpse slumps forward over planted feet (slump-death.ts): the feet plant only for it. */
  let slumping = false;
  /** The killing volley struck the head (picks the fall; death-fall.ts). */
  let volleyHead = false;
  /** AUTHORED DEATHS (death-fall.ts): motion.ts asks once, on the first frame he is down dead. A heavy volley
   *  still rolls the blow-away chance (blow-away.ts); a hit now plays the 'blown' fall instead of a free throw. */
  const deathFall = (): DeathFallChoice => {
    // Burned to death: one of the three burn falls, seeded per body (death-fall.ts). It is the whole death: the
    // physics death's slump and blow-away are never rolled for it (they would launch the rig and cut the fall's pull).
    if (burn.fell) { blowAwayRolled = true; return pickBurnFall(burn.seed + 2, headingDir(bodyYaw)); }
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
    const pl = decision.reactionPlayer;
    if (!pl) return Infinity;
    return Math.hypot(pl.x - state.wander.pos[0], pl.z - state.wander.pos[2]);
  }
  let soldierFatal = false;
  let propReleaseRequested = false;
  /** The body is down or dying by a cause other than its fire: collapsed (a zombie's collapse is its death), a soft
   *  target's death reel, a fatal soldier. Its burn panic ends and its burn clock can no longer kill it. */
  const downOtherwise = (): boolean =>
    softKilled || soldierFatal || dyingT > 0 || state.collapse.phase !== 'standing' || !!lastFrame?.collapsed;
  const burn = createActorBurn(opts, insideFurniture, downOtherwise);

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
  const flesh = createActorFlesh(opts);
  let reactionTime = 0;
  let shotWindow: number[] = [];
  const seenReactionShots = new Map<string, number>();
  let diagnosticShotSerial = 0;
  let diagnosticBatchShot = 0;
  let pendingPelletHits = 0;
  let pendingPelletShot: MotionSignals['shot'] = null;
  let meleeContacts = 0;

  let lastDebug: ReturnType<ZombieActor['debug']> | null = null;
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
  /** debug().attack: the attack the last step handed motion. */
  let lastAttack: string | null = null;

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

  const decision = createActorDecision(opts, movement.rangedSight, disarmedNow, missingLimbs);
  const { mind } = decision;
  // One-step opt-in for the upright wound benchmark only. Keep the posed
  // wound ring, but don't feed its synthetic stamps into the collapse meter.
  let stationaryCapture = false;
  let forcedSwing: { phase: number; side: 'L' | 'R'; variant: SwingVariant } | null = null;
  let lastEngaged = false;
  let lastCommitted = false;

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

  /** The melt's view upload: the melted body, the wet-red ramp. Settles viewStale like uploadPose. */
  function uploadMelt() {
    if (!melt) return;
    viewStale = false;
    // While it still moves, it melts about where it NOW stands.
    if (melt.state.t < MELT_MOTION_UNTIL) {
      melt.frame = actorMeltFrame(posed, state.floorY, motionFloor);
    }
    const b = meltBodies(melt, posed, current);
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

  const corpse = createCorpsePhysics(opts, joints);
  const rig = createActorRig(opts, joints, bound, corpse, flesh);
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
    const steps = corpse.subSteps(dt, !!lastFrame?.collapsed);
    for (const sdt of steps) {
      if (lastFrame?.collapsed) corpse.rememberPose(bound);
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
      let think = decision.decide(state, bodyYaw, sdt, doomed, melt);
      // Fire overrides both the mind and the encounter order. A soldier's fatal
      // signal routes the resulting collapse through its authored death fall.
      if (burn.active || burn.died) {
        const result = burn.step(state, think, sdt, decision.reactionPlayer, bodyYaw, doomed);
        state = result.state;
        think = result.think;
        if (burn.died) {
          if (soldierDamage && result.justDied) soldierFatal = true;
          signals.forcedCollapse = true;
        }
      }
      signals.cruiseScale = burn.cruiseScale
        // Melting: from full speed down to a quarter by the time its legs go.
        * (melt ? 1 - 0.75 * Math.min(1, melt.state.t / MELT_MOTION_UNTIL) : 1)
        // The warbull's charge runs at its own speed (MindOutput.runSpeed).
        * (think.runSpeed !== undefined && opts.profile ? think.runSpeed / opts.profile.cruise : 1);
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
      if ((burn.active && !doomed) || burn.died) signals.fire = false;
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
      ({ state, think } = movement.steer(state, think, sdt, {
        player: decision.player, visible: decision.visible, meleeCapable: mind.meleeCapable,
        down: doomed || softKilled || burn.died || !!lastFrame?.collapsed, panicking: burn.active,
      }));
      const beforeMove = state.wander.pos;
      lastAttack = think.attack?.variant ?? null;
      const stepR = stepMotion(
        state, joints,
        {
          enabled: true,
          wander: !think.halt,
          ...(think.faceHeading !== null ? { faceHeading: think.faceHeading } : {}),
          ...(DEATH_FALL.on && !softTarget && (!physicsDeath || burn.fell) ? { deathFall } : {}),
          // A physics-death body (the zombie) burned to death plays its burn fall, not the ragdoll.
          ...(burn.fell && !softTarget ? { authoredDeath: true } : {}),
          ...(burn.flail ? { burnFlail: burn.flail } : {}),
          ...(corpse.releaseFall ? { releaseFall: true } : {}),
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
        bound.rig.points, decision.bounds, rng,
      );
      state = stepR.state;
      lastFrame = stepR.frame;
      const f = stepR.frame;
      if (think.contact && think.attack && !f.collapsed && !signals.fatal) {
        meleeContacts++;
        opts.onMeleeContact?.({ actorId: opts.id, variant: think.attack.variant });
      }
      state = movement.correct(state, f, beforeMove, pinRoot, think);
      burn.noteMovement(beforeMove, state, sdt);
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
      if (f.collapsed && !blowAwayRolled && !burn.fell) {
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
      bound = rig.solve(bound, f, sdt, {
        state, damageRevision, propReleaseRequested, softKilled, slumping, blownAway, blownT,
      });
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
        burnFlail: burn.flail?.amp ?? null,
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
        fistGrip: rig.fistGrip, fistGripAuthored: rig.fistGripAuthored,
      };
    }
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
    flesh.kick(shot);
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
    get room() { return decision.actorRoom(state); },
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
      damageRevision++;
      // The pool follows the flesh's own axis, even for a corpse lying away from its root.
      const frame = actorMeltFrame(posed, state.floorY, motionFloor);
      const wounds = torsoWounds?.visual(posed)
        ?? (soldierDamage ? soldierVisualWounds(woundRing.all(), WOUND_RING_CAP) : [...woundRing.all()]);
      melt = createActorMelt(opts, current, posed, frame, wounds, hitWorld);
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
      stepActorMelt(melt, dt, posed, opts, () => view.setBonesBare(true));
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
      burn.reset();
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
    arcDrive: () => flesh.arcDrive(state, posed, bodyYaw),
    nudge(dx, dz) { state = movement.nudge(state, stationaryCapture, dx, dz); },
    setEncounterOrder: decision.setEncounterOrder,
    setBrainInput: decision.setBrainInput,
    setBurning: burn.setBurning,
    burnPhase: burn.burnPhase,
    mind: () => mind,
    kind: mind.kind,
    gore: opts.profile?.gore ?? null,
    meleeCapable: () => !doomed && (soldierDamage ? missingLimbs().armR : mind.meleeCapable),
    setBodyObstacles: corpse.setBodyObstacles,
    bodyObstacles: () => melt ? [] : corpse.obstacles(bound, state, !!lastFrame?.collapsed),
    takeBodyHits: corpse.takeBodyHits,
    bodyKnock,
    setRingInput: decision.setRingInput,
    forceSwing: (phase: number, side: 'L' | 'R', variant: SwingVariant, stationary = false) => {
      stationaryCapture = import.meta.env.DEV && stationary;
      forcedSwing = { phase, side, variant };
    },
    engagedForCrowd: () => !doomed && lastEngaged,
    committed: () => !doomed && lastCommitted,
    step,
    settled: () => !bakePaused && damageRevision === lodRevision && sinceDamage > 2
      && pendingShot === null && pendingWounds.length === 0 && pendingSevered.length === 0 && pendingPelletHits === 0
      && knockV <= 1e-4 && !doomed && !softKilled && dyingT <= 0 && !burn.active && !headPop && pop === null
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
    floatState: movement.floatState,
    debug: () => lastDebug ?? {
      holdSecs: mind.debug().holdSecs, knockV, phase: 'standing', meter: 0,
      blend: 0, speed: 0,
      staggerKind: null, fallKind: state.fallKind?.kind ?? null, burnFlail: burn.flail?.amp ?? null, attack: lastAttack, target: null, idle: 0,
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
