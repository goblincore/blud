// src/lab/sdf-zombie/webgpu/game-actor.ts
//
// Coordinate an enemy’s simulation, damage handlers, pose uploads and public controls.

import type { BuildResult } from '../build-body';
import { type BoundRig, applyRig, bindRig, headQuatOf, impulseAt } from '../rig-bind';
import {
  TEAR_TUNING, ruptureGore, rupturePosed, ruptureProgress,
  type RuptureFrame, type RupturePlan, type TearState, type TearTuning,
} from '../gib-tear';
import { openPose } from './live-mesh-plan';
import { DEATH_FALL } from '../death-fall';
import type { SplitWarp } from '../head-split';
import type { Vec3 } from '../types';
import { stepMotion } from '../motion';
import { makeRng, type Rng } from '../wander';
import { rotateYaw } from '../gait';
import { isSoldierFamily } from '../motion-profile';
import { BARREL_REST, INDEX_REST, barrelsDriven, stepBarrelIndex, stepBarrelSpin, type BarrelIndex, type BarrelSpin } from '../barrel-spin';
import { lightsModeFor, statusLights } from '../status-lights';
import type { SwingVariant } from '../attack';
import type { FlyCommand } from '../flyer-brain';
import { SWORD_TUNING } from '../sword-swing';
import { HOUND_TUNING } from '../hound-attack';
import type { WoundPointTransform } from './character-view';
import { meltWoundPoint, meltWoundRows } from '../melt-wounds';
import { soldierStaggerDuration } from '../soldier-stagger';
import { GUN_GRIP, gunPoint } from '../carry';
import { add, qMul, qRotate, sub, type Quat } from '../vec';
import { CRAWL } from '../wall-crawl';
import { skinDetailFor } from './march/body/blocks/light/skin-detail-proto';
import { layerOn } from './light-layers';
import { headShape } from './game-zombie-face';
import type { ActorOptions, ZombieActor } from './actors/contract';
import {
  actorMeltFrame, createActorMelt, meltBodies, stepActorMelt, MELT_MOTION_UNTIL, MELT_AFTER, MELT_SDF_BONES,
} from './actors/melt';
import { createCorpsePhysics } from './actors/corpse';
import { FLOATER_TUNING, spitCharge, stepSpitSwell } from './floater-attack';
import { createActorRig } from './actors/rig';
import { createActorFlesh } from './actors/flesh';
import { createActorBurn } from './actors/burn';
import { createActorMovement } from './actors/movement';
import { createActorDecision } from './actors/decision';
import { createActorBody } from './actors/body';
import { createActorWounds } from './actors/wounds';
import { createActorDeath } from './actors/death';
import { createActorReactions } from './actors/reactions';
import { createActorSever } from './actors/sever';
import { createActorHits } from './actors/hits';

export type { ActorBlastEffect, ActorOptions, DetachedPiece, ZombieActor } from './actors/contract';
export {
  segmentCrossesBox, clearCombatMove, segmentHitsBox, pushOutOfFurniture, firstBlockingBox, avoidPoint, pickAvoidSide,
} from './actors/navigation';
export {
  rollMelt, MELT_MOTION_UNTIL, MELT_AFTER, MELT_DRIP, MELT_SDF_BONES, MELT_BARE_AT, MELT_GOB_AT,
} from './actors/melt';

export { SOFT_TUNING } from './actors/death';
export { BODY_KNOCK } from './actors/corpse';

const NO_GROUPS: ReadonlySet<string> = new Set();
/** Whether a melting body is let go to slump as a ragdoll at MELT_SLUMP_AT (setMeltSlump; __sdfGame.setMeltSlump).
 *  Off, it holds its last pose while the bones drop out of it. A page-wide switch for A/B, not per body. */
let meltSlump = true;
export function setMeltSlump(on: boolean): void { meltSlump = on; }
export function meltSlumpOn(): boolean { return meltSlump; }

/** A charge breaks into its run fast (m/s²): the tell came before it. Much harder than this and the first strides cannot
 *  keep up with the body, which waits on a planted foot. */
const CHARGE_ACCEL = 18;

export function createZombieActor(opts: ActorOptions): ZombieActor {
  const { view } = opts;
  // Skin detail under the highlight shoulder, per character (skin-detail-proto.ts). Optional call:
  // test fakes build actors from a lightweight view without it.
  view.setSkinDetail?.(layerOn('skinDetail') ? skinDetailFor(opts.profile?.name ?? 'zombie') : 0);
  const live = createActorBody(opts);
  const { joints } = live;
  const movement = createActorMovement(opts);
  const { motionFloor, floorAt, insideFurniture } = movement;
  const rng: Rng = makeRng(opts.seed);
  // (`entry?.`: a test's stand-in for the CharacterView may carry no entry.)
  const characterName = opts.characterName ?? opts.character?.entry?.name ?? opts.profile?.name ?? 'zombie';
  const soldierDamage = isSoldierFamily(opts.profile);
  const softTarget = !!opts.profile?.soft;
  const corpse = createCorpsePhysics(opts, joints);
  const flesh = createActorFlesh(opts);
  const rig = createActorRig(opts, joints, live.bound, corpse, flesh);
  const wounds = createActorWounds(opts, live);
  const decision = createActorDecision(opts, movement.rangedSight, wounds.disarmedNow, wounds.missingLimbs);
  const { mind } = decision;
  const death = createActorDeath(opts, live, wounds, decision);
  const downOtherwise = (): boolean =>
    death.killed || wounds.fatal || death.delay > 0 || live.state.collapse.phase !== 'standing' || !!live.lastFrame?.collapsed;
  const burn = createActorBurn(opts, insideFurniture, downOtherwise);
  const deathFall = () => death.chooseFall(burn);
  const reactions = createActorReactions(opts, live, wounds, death, mind, flesh);
  const sever = createActorSever(opts, live, wounds, reactions, repose, showPose);
  let actorClock = 0, lastImpact = -Infinity;
  /** A floater winds up every shot in its mouth (floater-attack.ts). */
  const spitter = opts.profile?.gunner ? opts.profile.spit : undefined;
  let spitSwell = 0;
  const hits = createActorHits(opts, live, {
    wounds, death, reactions, sever, showPose,
    onImpact: () => { lastImpact = actorClock; },
  });

  /** Melee head damage's per-actor head map (setHeadDeform), applied after
   *  every applyRig below. Null = the body exactly as the rig poses it. */
  let headDeform: ((p: BuildResult) => BuildResult) | null = null;
  /** The head split's per-actor hook (setHeadSplit), asked after the deform on every re-pose. Null, or a null
   *  answer = closed: the pose carries no `split` at all. */
  let headSplit: ((p: BuildResult) => SplitWarp | null) | null = null;
  /** A SLEEPING CORPSE KEEPS ITS POSE: applyRig of the same body, rig and facing gives the same body, so the last one
   *  is handed back. Any damage or shove changes the key. */
  let rigged: { body: BuildResult; bound: BoundRig; yaw: number; revision: number; still: boolean; pose: BuildResult } | null = null;
  function riggedPose(): BuildResult {
    const still = corpse.still(live.bound);
    if (still && rigged?.still && rigged.body === live.current && rigged.bound === live.bound
      && rigged.yaw === live.bodyYaw && rigged.revision === live.damageRevision) return rigged.pose;
    const pose = applyRig(live.current, corpse.drawn(live.bound), live.bodyYaw);
    rigged = { body: live.current, bound: live.bound, yaw: live.bodyYaw, revision: live.damageRevision, still, pose };
    return pose;
  }
  /** The authored joints, limbs held clear (openPose). The rig's own restPose is a moving target the walk rewrites every step. */
  let open: Vec3[] | null = null;
  /** The one re-pose: applyRig, then the head deform (if any), then the pop's swell (if one is running), then the
   *  head split (if open). Every pose site (the per-frame step, stampBlast, blast(), flushHitTail) calls it. */
  function repose(): BuildResult {
    const p = riggedPose();
    const d0 = headDeform ? headDeform(p) : p;
    const d1 = sever.swellHead(d0);
    const d = flesh.deform(d1, live.bound);
    const s = headSplit?.(d) ?? null;
    return s ? { ...d, split: s } : d;
  }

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
    tear && tearPlan ? rupturePosed(live.posed, tearPlan, tear, tearTuning) : null;
  const drawnPose = (): BuildResult => ruptureFrameNow()?.body ?? live.posed;
  /** setViewSync: whether step() uploads the view, and whether a skipped upload is owed. */
  let viewSync = true, viewStale = false;
  /** The pose uploadPose last wrote, or null once anything else has written the view. */
  let uploaded: BuildResult | null = null;
  /** The view's previous-pose rows (motion between frames) hold that pose too: it was written twice running. */
  let uploadedTwice = false;
  let meleeContacts = 0;

  let lastDebug: ReturnType<ZombieActor['debug']> | null = null;
  // The chaingun's spin follows the mind's state (barrel-spin.ts header).
  const spins = opts.profile?.gunner?.weapon === 'chaingun';
  let barrel: BarrelSpin = BARREL_REST;
  // The warbull's launcher INDEXES a tube per rocket instead (barrel-spin.ts).
  const indexes = opts.profile?.gunner?.weapon === 'rocket';
  let tubes: BarrelIndex = INDEX_REST;
  let firedSinceIndex = false;
  /** debug().attack: the attack the last step handed motion. */
  let lastAttack: string | null = null;
  // One-step opt-in for the upright wound benchmark only. Keep the posed
  // wound ring, but don't feed its synthetic stamps into the collapse meter.
  let stationaryCapture = false;
  let forcedSwing: { phase: number; side: 'L' | 'R'; variant: SwingVariant } | null = null;
  let lastEngaged = false;
  /** His middle while he is on a wall or a ceiling, or falling off one (wall-crawl.ts). */
  let clinging: Vec3 | null = null;
  /** A flyer's last command. */
  let flying: FlyCommand | null = null;
  let lastCommitted = false;

  function refreshWounds(frame?: RuptureFrame | null) {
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
    wounds.refreshWounds(xf);
  }

  const ownShape = () => !live.melt && !tear && !sever.headPopping() && !death.popping;
  /** Where the painted face sits. The tick sets it for drawn bodies (actors/step.ts); a pose shown in between needs its own. */
  function faceOn(body: BuildResult) {
    const skull = headShape(body);
    if (skull) view.setHeadShape?.(skull.centre, skull.axes);
  }

  /** What every pose change outside step() ends with: the pose, the view, the head's rotation, the wound rows. */
  function showPose() {
    live.posed = repose();
    uploadPose();
  }

  /** The rupture's view upload (stepTear's): the rupture frame, the gore ramp, the wounds riding their
   *  regions, the face riding the head region. Settles viewStale like uploadPose. */
  function uploadTear() {
    if (!tear) return;
    viewStale = false;
    uploaded = null;
    // One frame computed once: the body, the wound carry and the face anchor must all read the SAME
    // transforms, or they disagree by a frame.
    const frame = ruptureFrameNow();
    view.update(frame?.body ?? live.posed, live.current);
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
        const base = headQuatOf(live.bound, live.bodyYaw) ?? [0, 0, 0, 1];
        view.setHeadRotation(qMul(hq, base));
      }
    }
  }

  /** The melt's view upload: the melted body, the wet-red ramp. Settles viewStale like uploadPose. */
  function uploadMelt() {
    if (!live.melt) return;
    viewStale = false;
    uploaded = null;
    // While it still moves, it melts about where it NOW stands.
    if (live.melt.state.t < MELT_MOTION_UNTIL) {
      live.melt.frame = actorMeltFrame(live.posed, live.state.floorY, motionFloor);
    }
    const b = meltBodies(live.melt, live.posed, live.current);
    live.melt.drawn = b.drawn;
    view.update(b.drawn, b.rest);
    // THE CRATERS GO DOWN WITH IT (melt-wounds.ts): placed on the unmelted pose, carried onto each prim's melted
    // twin, shrinking as that prim melts. An empty list is uploaded once, to clear the rows.
    const rows = meltWoundRows(live.melt.wounds, live.melt.state, live.melt.tuning);
    if (rows.length || live.melt.woundsUp) {
      const from = live.posed.prims, to = b.drawn.prims;
      wounds.ring.refresh(view, live.posed, live.bodyYaw, rows, (v, i, dir) => (dir || !from[i] || !to[i] ? v : meltWoundPoint(v, from[i]!, to[i]!)));
      live.melt.woundsUp = rows.length > 0;
    }
    view.setMelt(live.melt.state.t);
    view.setHeadRotation(headQuatOf(live.bound, live.bodyYaw) ?? [0, 0, 0, 1]);
    live.melt.set = live.melt.state.t >= 1 && live.melt.after >= MELT_AFTER.sec;
  }

  /** THE view upload of a pose change: the body pack, the head rotation, the wound rows. Every write of
   *  the view settles what setViewSync owes (viewStale). */
  function uploadPose() {
    // A melting body is drawn melted by every path that would re-draw it.
    if (live.melt) { uploadMelt(); return; }
    viewStale = false;
    uploadedTwice = !tear && uploaded === live.posed;
    uploaded = tear ? null : live.posed;
    view.update(drawnPose(), live.current);
    view.setHeadRotation(headQuatOf(live.bound, live.bodyYaw) ?? [0, 0, 0, 1]);
    refreshWounds();
  }

  /** UPDATE LOD: the damage revision step() last saw, and its own sim seconds since it changed. */
  let lodRevision = 0, sinceDamage = Infinity;
  function step(dt: number, pose?: 'settle') {
    const settle = import.meta.env.DEV && pose === 'settle';
    if (live.bakePaused) return;
    // A MELTING BODY KEEPS MOVING UNTIL ITS LEGS GO (owner, 2026-11-14: melting while the animation plays out,
    // not a statue). It is doomed, so it keeps no agenda: it finishes the motion it was in and comes to a stand
    // while the flesh runs off it. Past MELT_MOTION_UNTIL it holds its last pose: there is nothing left to stand on,
    // and a rig still solving under a puddle would drag the pool around. Its clock is stepMelt's (the caller's).
    // ...and then the skeleton SLUMPS (MELT_SLUMP_AT): the body is let go as the ragdoll it would have been, so what
    // is left of it sags and folds as one thing for a beat before its bones drop out group by group.
    if (live.melt && live.melt.state.t >= 1) return;
    if (live.melt && !live.melt.slumped && live.melt.state.t >= live.melt.slumpAt) {
      live.melt.slumped = true;
      if (meltSlump) live.forceCollapseNext = true;
    }
    if (live.damageRevision !== lodRevision) { lodRevision = live.damageRevision; sinceDamage = 0; } else sinceDamage += Math.max(0, dt);
    // A MELEE prop falls with its sword arm (the bride): motion.ts stops the
    // carry (canHold), so drop the sword rather than leave it hanging in air.
    if (opts.profile?.melee && opts.profile.prop && !live.propReleaseRequested && wounds.missingLimbs().armR) live.releaseProp();
    reactions.advance(dt);
    let firstSub = true;
    let forceCollapseFed = false;
    // Consume the capture pin ONCE PER FRAME, before the sub-step loop: every
    // sub-step of THIS step() carries the forced pose, and the brain's own
    // swing config resumes on the next step(). (Read-then-clear, not clear
    // per sub-step — a mid-frame clear would let later sub-steps compose the
    // pose without the attack, and the photographed frame would not show it.)
    const swingPin = forcedSwing;
    forcedSwing = null;
    const pinRoot = stationaryCapture || settle;
    stationaryCapture = false;
    if (pinRoot && !settle) wounds.clearPendingWounds();
    const steps = corpse.subSteps(dt, !!live.lastFrame?.collapsed);
    for (const sdt of steps) {
      if (live.lastFrame?.collapsed) corpse.rememberPose(live.bound);
      if (!clinging) reactions.knockback(sdt);
      const signals = wounds.signals(firstSub, sdt, reactions.pendingShot);
      firstSub = false;
      let think = decision.decide(live.state, live.bodyYaw, sdt, live.doomed, live.melt);
      // Fire overrides both the mind and the encounter order. A soldier's fatal
      // signal routes the resulting collapse through its authored death fall.
      if (burn.active || burn.died) {
        const result = burn.step(live.state, think, sdt, decision.reactionPlayer, live.bodyYaw, live.doomed);
        live.state = result.state;
        think = result.think;
        if (burn.died) {
          if (soldierDamage && result.justDied) wounds.markFatal();
          signals.forcedCollapse = true;
        }
      }
      // Alight, he forgets the hunt: a leap already in the air finishes, everything else is running.
      if (burn.active && think.stalk && think.stalk.mode !== 'air' && !think.stalk.cling) think = { ...think, stalk: { mode: 'prowl', phase: 0 } };
      // On a wall or a ceiling, fire, a melt or a death blow shakes him off it.
      const cling = think.stalk?.cling;
      if (cling?.holds.length && (burn.active || live.melt || live.doomed)) mind.stagger();
      clinging = cling ? add(cling.at, qRotate(cling.tilt, [0, CRAWL.belly, 0])) : null;
      // Alight or melting he is no longer hunting: the burn's own pace, no charge.
      if (opts.profile?.hunt && (burn.active || live.melt)) think = { ...think, runSpeed: opts.profile.cruise, charging: false };
      if (opts.profile?.hunt) signals.accel = think.charging ? CHARGE_ACCEL : opts.profile.hunt.accel;
      signals.cruiseScale = burn.cruiseScale
        // Melting: from full speed down to a quarter by the time its legs go.
        * (live.melt ? 1 - 0.75 * Math.min(1, live.melt.state.t / MELT_MOTION_UNTIL) : 1)
        // The warbull's charge runs at its own speed (MindOutput.runSpeed).
        * (think.runSpeed !== undefined && opts.profile ? think.runSpeed / opts.profile.cruise : 1);
      lastEngaged = think.engaged;
      flying = think.fly ?? null;
      lastCommitted = think.committed;
      // Facing and travel are independent for a ranged actor. The motion
      // profile owns the turn rate; the mind gates release on actual yaw.
      if (pinRoot) think = { ...think, halt: true, advance: null, faceHeading: null };
      if (think.faceHeading !== null) {
        live.state = { ...live.state, wander: { ...live.state.wander, heading: think.faceHeading } };
      }
      // Fire is the SAME event for the animation clock and the projectile.
      // Previously the callback fired but CALM.fire stayed false forever.
      // A spitter (profile.spit, the teratoma) fires from its body: no right arm needed.
      signals.fire = think.fire && (opts.profile?.spit !== undefined || !wounds.missingLimbs().armR)
        && (live.current.clusters.find(c => c.limb === 'head')?.alive ?? false);
      if (soldierDamage || !mind.meleeCapable) {
        signals.missing = wounds.missingLimbs();
        signals.wounded = wounds.woundedLimbs();
      }
      if (soldierDamage) {
        const injury = wounds.injury();
        if (injury.fatal) wounds.markFatal();
        signals.downed = injury.downed;
        signals.mobilityInjury = injury.mobilityInjury;
        signals.fatal = wounds.fatal;
        signals.forcedCollapse ||= wounds.fatal;
        signals.fire &&= !wounds.fatal && !signals.downed;
        signals.headAlive = live.current.clusters.find(c => c.limb === 'head')?.alive ?? false;
      }
      // A burning soldier must never fire, whatever the mind or the injury
      // path computed above (the panic override is the last word).
      if ((burn.active && !live.doomed) || burn.died) signals.fire = false;
      death.applySignals(signals, sdt);
      // Melee head damage (ActorBlastEffect.forceCollapse): the brain is out.
      if (live.forceCollapseNext) { signals.forcedCollapse = true; forceCollapseFed = true; }
      // A dying soft target keeps no agenda (the same override as `doomed`).
      if (death.killed) think = { ...think, target: null, halt: true, attack: null, fire: false, contact: false };
      ({ state: live.state, think } = movement.steer(live.state, think, sdt, {
        player: decision.player, visible: decision.visible, meleeCapable: mind.meleeCapable,
        down: live.doomed || death.killed || burn.died || !!live.lastFrame?.collapsed, panicking: burn.active,
      }));
      const beforeMove = live.state.wander.pos;
      lastAttack = think.attack?.variant ?? null;
      const stepR = stepMotion(
        live.state, joints,
        {
          enabled: true,
          wander: !think.halt,
          ...(think.faceHeading !== null ? { faceHeading: think.faceHeading } : {}),
          ...(DEATH_FALL.on && !softTarget && (!death.physicsDeath || burn.fell) ? { deathFall } : {}),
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
          ...(think.stalk ? { stalk: think.stalk } : {}),
          ...(think.fly ? { fly: think.fly } : {}),
          ...(think.weaponUp && think.firePose ? { firePose: think.firePose } : {}),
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
        live.bound.rig.points, decision.bounds, rng,
      );
      live.state = stepR.state;
      live.lastFrame = stepR.frame;
      const f = stepR.frame;
      if (think.contact && think.attack && !f.collapsed && !signals.fatal) {
        meleeContacts++;
        opts.onMeleeContact?.({ actorId: opts.id, variant: think.charging ? 'shove' : think.attack.variant });
      }
      live.state = movement.correct(live.state, f, beforeMove, pinRoot, think);
      burn.noteMovement(beforeMove, live.state, sdt);
      live.bodyYaw = f.bodyYaw;
      view.setRootShift(f.rootShift[0], f.rootShift[2], f.bodyYaw, sdt);
      // LIFE-STATE PRIMS: the first collapsed sub-step swaps the body to its
      // dead look (the cultist's hood drops off his head; death-state.ts).
      death.step(f, sdt, burn.fell);
      if (spitter) spitSwell = stepSpitSwell(spitSwell, live.doomed || death.killed ? null : spitCharge(mind.debug()), sdt);
      const rigStep = {
        ...(spitter ? { swell: spitSwell } : {}),
        state: live.state, damageRevision: live.damageRevision, propReleaseRequested: live.propReleaseRequested,
        softKilled: death.killed, slumping: death.slumping, blownAway: death.blownAway, blownT: death.blownT,
      };
      // At frozen spawn give the arms time to reach their targets. Hold
      // the same frame so the mind, gait and root only advance once.
      const passes = settle ? 20 : 1;
      for (let i = 0; i < passes; i++) live.bound = rig.solve(live.bound, f, sdt, rigStep);
      // A two-gun body (the tallow) tags each round with its muzzle; the left one is profile.spitL.
      const spit = think.fireSide === 'L' && opts.profile?.spitL ? opts.profile.spitL : opts.profile?.spit;
      const spitFrom = spit ? joints.index[spit.from] : undefined;
      if (signals.fire && spit && spitFrom !== undefined && !f.collapsed) {
        // Spat from the body (the teratoma's maw): the rig point plus the body-local offset turned by the yaw, along
        // the facing (game-spawn re-aims the vertical at the player's chest).
        const o = rotateYaw(spit.offset, f.bodyYaw);
        const at = live.bound.rig.points[spitFrom]!.pos;
        opts.onFire?.({ origin: [at[0] + o[0], at[1] + o[1], at[2] + o[2]], direction: rotateYaw(rotateYaw([0, 0, 1], f.bodyYaw), think.aimError) });
        firedSinceIndex = true;
      } else if (signals.fire && f.gun && !f.collapsed) {
        const fwd = qRotate(f.gun.quat, [0, 0, 1]);
        // The death burst sprays HIGH and wide: up 15-60 deg, +-25 deg yaw.
        const direction = death.aim(fwd, think.aimError);
        opts.onFire?.({ origin: gunPoint(f.gun, opts.profile?.prop?.muzzle ?? GUN_GRIP.muzzle), direction });
        firedSinceIndex = true;
      }
    }
    reactions.finishFrame();
    wounds.finishFrame(dt);
    if (forceCollapseFed) live.forceCollapseNext = false;
    if (spins) barrel = stepBarrelSpin(barrel, !live.lastFrame?.collapsed && barrelsDriven(mind.debug().state), dt);
    if (indexes) { tubes = stepBarrelIndex(tubes, firedSinceIndex, dt); firedSinceIndex = false; }
    actorClock += dt;
    live.posed = repose();
    death.swell(dt, sever.popHead, repose);
    // The pose the view already holds (a sleeping corpse): only its wound rows can have changed.
    if (viewSync) {
      if (uploaded === live.posed && uploadedTwice) refreshWounds();
      else uploadPose();
    } else if (uploaded !== live.posed) viewStale = true;
    const d = live.lastFrame;
    if (d) {
      // The decision fields are the MIND's now. holdSecs rides MindDebug so
      // the hold timer's truth lives in exactly one place (see
      // enemy-mind.ts) — an actor-side copy would be the private timer
      // brain.ts's header documents as the original defect.
      const md = mind.debug();
      lastDebug = {
        holdSecs: md.holdSecs,
        knockV: reactions.knockV,
        phase: d.phase,
        meter: d.meter,
        blend: d.blend,
        speed: d.speed,
        staggerKind: d.staggerKind,
        fallKind: live.state.fallKind?.kind ?? null,
        burnFlail: burn.flail?.amp ?? null,
        attack: lastAttack,
        target: live.state.wander.target ? [...live.state.wander.target] as Vec3 : null,
        idle: live.state.wander.idle,
        state: md.state, alert: md.alert,
        swingT: md.swingT,
        side: md.side, variant: md.variant,
        hasToken: md.hasToken,
        aimT: md.aimT,
        ...(md.firePose !== undefined ? { firePose: md.firePose } : {}),
        meleeContacts,
        carry: d.carry ?? null,
        fistGrip: rig.fistGrip, fistGripAuthored: rig.fistGripAuthored,
      };
    }
  }

  function sawHold(): void {
    if (live.melt || live.doomed || death.killed || death.delay > 0 || live.state.collapse.phase !== 'standing') return;
    mind.stagger(soldierDamage ? soldierStaggerDuration('medium') : undefined);
  }

  return {
    setHeadDeform: (fn) => { headDeform = fn; },
    setHeadSplit: (fn) => { headSplit = fn; },
    beginHeadPop: sever.beginHeadPop,
    headPopping: sever.headPopping,
    advanceHeadPop: sever.advanceHeadPop,
    reposeHead: showPose,
    id: opts.id,
    get room() { return decision.actorRoom(live.state); },
    get body() { return live.current; },
    character: opts.character ?? null,
    view,
    ...hits,
    posed: () => live.melt?.drawn ?? live.posed,
    rigJoints: () => ({ names: joints.names, points: live.bound.rig.points.map(p => [...p.pos] as Vec3) }),
    drawnBody: () => live.melt?.drawn ?? drawnPose(),
    beginMelt: (hitWorld?: Vec3 | null) => {
      if (live.melt || tear || live.bakePaused) return false;
      live.damageRevision++;
      // The pool follows the flesh's own axis, even for a corpse lying away from its root.
      const frame = actorMeltFrame(live.posed, live.state.floorY, motionFloor);
      live.melt = createActorMelt(opts, live.current, live.posed, frame, wounds.snapshot(), hitWorld);
      live.doomed = true;
      // The ring empties (goo has no wounds for what reads them), but the craters it drew are not dropped: they
      // go down with the flesh and close as it melts (uploadMelt, melt-wounds.ts), so none bites the pool.
      wounds.ring.set([]);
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
      if (!live.melt || live.melt.set) return;
      stepActorMelt(live.melt, dt, live.posed, opts, () => view.setBonesBare(true));
      uploadMelt();
    },
    melting: () => live.melt !== null,
    meltProgress: () => live.melt?.state.t ?? 0,
    meltDone: () => live.melt?.set ?? false,
    meltReleased: () => live.melt?.released ?? NO_GROUPS,
    beginTear: (at: Vec3, falloff: number, plan: RupturePlan) => {
      tear = { at: [...at] as Vec3, falloff, age: 0, refPrims: live.posed.prims };
      tearPlan = plan;
      // The head split describes the CLEAN pose in world space, and rupturePosed spreads `posed`: it must not ride onto
      // the regions as they pull apart. The split closes here (the plan's pieces are the closed head's prims anyway),
      // and the split hook answers null for as long as the window runs (game-head-split.ts).
      if (live.posed.split) live.posed = { ...live.posed, split: null };
      // Flesh-prim -> region, for the wound upload's rigid carry (refreshWounds).
      tearPrimRegion = new Int32Array(live.posed.prims.length).fill(-1);
      for (let r = 0; r < plan.pieces.length; r++) {
        for (const i of plan.pieces[r]!.srcPrims ?? []) {
          if (i >= 0 && i < tearPrimRegion.length) tearPrimRegion[i] = r;
        }
      }
      live.doomed = true;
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
      tear = null; tearPlan = null; tearPrimRegion = null; live.doomed = false;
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
    motionFrame: () => (live.melt && live.melt.state.t >= MELT_MOTION_UNTIL && live.lastFrame ? { ...live.lastFrame, collapsed: true } : live.lastFrame),
    sinceFire: () => live.state.sinceFire,
    sinceImpact: () => actorClock - lastImpact,
    barrelSpin: () => (indexes ? tubes.angle : barrel.angle),
    statusLights: () => {
      const d = mind.debug();
      const damage = wounds.armorDamage();
      return statusLights({
        mode: lightsModeFor(d.state, { alert: d.alert, collapsed: !!live.lastFrame?.collapsed }),
        t: actorClock, damage, phase: opts.id * 0.37, enraged: wounds.disarmedNow(),
      });
    },
    disarmed: wounds.disarmedNow,
    armorView: wounds.armorView,
    boundRig: () => live.bound,
    rigImpulse: (at: Vec3, delta: Vec3) => { live.bound = impulseAt(live.bound, at, delta); },
    pose: () => ({ pos: [...live.state.wander.pos] as Vec3, yaw: live.bodyYaw }),
    arcDrive: () => flesh.arcDrive(live.state, live.posed, live.bodyYaw),
    nudge(dx, dz) { live.state = movement.nudge(live.state, stationaryCapture, dx, dz, !!clinging); },
    offFloor: () => live.lastFrame?.collapsed ? null : clinging,
    place(pos, yaw) {
      if (live.state.collapse.phase !== 'standing' || live.melt || live.bakePaused) return false;
      const from = live.state.wander.pos, d: Vec3 = sub(pos, from);
      const go = (p: Vec3): Vec3 => add(p, d);
      live.state = movement.place(live.state, pos, yaw);
      // The rig's joints are world points: the pose goes along as it is, at rest (prev moves with pos).
      live.bound = { ...live.bound, rig: { ...live.bound.rig, points: live.bound.rig.points.map(p => ({ ...p, pos: go(p.pos), prev: go(p.prev) })) } };
      if (live.lastFrame) {
        const f = live.lastFrame;
        live.lastFrame = { ...f, rootShift: go(f.rootShift), restPose: f.restPose.map(go), floorY: f.floorY + d[1],
          ...(f.gun ? { gun: { ...f.gun, root: go(f.gun.root) } } : {}) };
      }
      showPose();
      return true;
    },
    setEncounterOrder: decision.setEncounterOrder,
    setBrainInput: decision.setBrainInput,
    setBurning: burn.setBurning,
    burnPhase: burn.burnPhase,
    mind: () => mind,
    kind: mind.kind,
    agile: !!opts.profile?.agile,
    ...(spitter ? {
      announced: { fireRange: FLOATER_TUNING.fireRange, ...(opts.floater && opts.navigation ? { nav: opts.navigation } : {}) },
      spitCharge: () => {
        const charge = spitCharge(mind.debug()), from = joints.index[spitter.from];
        if (charge === null || from === undefined || live.doomed || live.melt || death.killed || burn.active || live.lastFrame?.collapsed) return null;
        return { at: add(live.bound.rig.points[from]!.pos, rotateYaw(spitter.offset, live.bodyYaw)), charge };
      },
    } : {}),
    gore: opts.profile?.gore ?? null,
    meleeCapable: () => !live.doomed && (soldierDamage ? wounds.missingLimbs().armR : mind.meleeCapable),
    setBodyObstacles: corpse.setBodyObstacles,
    bodyObstacles: () => live.melt ? [] : corpse.obstacles(live.bound, live.state, !!live.lastFrame?.collapsed),
    takeBodyHits: corpse.takeBodyHits,
    bodyKnock: reactions.bodyKnock,
    setRingInput: decision.setRingInput,
    forceSwing: (phase: number, side: 'L' | 'R', variant: SwingVariant, stationary = false) => {
      stationaryCapture = import.meta.env.DEV && stationary;
      forcedSwing = { phase, side, variant };
    },
    engagedForCrowd: () => !live.doomed && lastEngaged,
    committed: () => !live.doomed && lastCommitted,
    step,
    settled: () => !live.bakePaused && live.damageRevision === lodRevision && sinceDamage > 2
      && !reactions.hasPending() && !wounds.hasPending()
      && reactions.knockV <= 1e-4 && !live.doomed && !death.killed && death.delay <= 0 && !burn.active && !death.popping && !sever.headPopping()
      && tear === null && live.melt === null && !live.forceCollapseNext && forcedSwing === null && !(live.lastFrame?.collapsed ?? false),
    setViewSync(on: boolean, catchUp = true) {
      viewSync = on;
      // A body paused for its corpse bake: the baker owns the view (the head-only partition); never
      // overwrite it. pauseForBake already settled what was owed.
      if (!on || !catchUp || !viewStale || live.bakePaused) return;
      // Exactly what the skipped frames' last step would have left: its upload, then stepTear's.
      uploadPose();
      uploadTear();
    },
    corpseBakeEligible: () => soldierDamage && live.state.collapse.phase === 'settled',
    refineEligible: () => live.state.collapse.phase === 'standing',
    damageRevision: () => live.damageRevision,
    injuryHistorySize: wounds.injuryHistorySize,
    // The baker writes the view itself both ways (the head-only partition, then the full pose on
    // restore): nothing is owed to setViewSync after either.
    pauseForBake: (paused: boolean) => { live.bakePaused = paused; viewStale = false; uploaded = null; },
    wounds: wounds.all,
    bakedWounds: wounds.bakedWounds,
    visualWounds: wounds.visualWounds,
    advanceWoundPreview: wounds.advanceWoundPreview,
    stampWorldOf: wounds.stampWorldOf,
    floatState: movement.floatState,
    ...(opts.profile?.flyer ? { flies: true, flight: () => flying && !live.lastFrame?.collapsed ? {
      command: flying, at: [live.state.wander.pos[0], flying.y, live.state.wander.pos[2]] as Vec3, yaw: live.bodyYaw, pitch: live.state.flyer?.pitch ?? 0,
    } : null } : {}),
    debug: () => lastDebug ?? {
      holdSecs: mind.debug().holdSecs, knockV: reactions.knockV, phase: 'standing', meter: 0,
      blend: 0, speed: 0,
      staggerKind: null, fallKind: live.state.fallKind?.kind ?? null, burnFlail: burn.flail?.amp ?? null, attack: lastAttack, target: null, idle: 0,
      state: mind.debug().state, alert: mind.debug().alert,
      swingT: mind.debug().swingT,
      side: mind.debug().side, variant: mind.debug().variant,
      hasToken: mind.debug().hasToken,
      aimT: mind.debug().aimT,
      meleeContacts,
      carry: null, fistGrip: null, fistGripAuthored: null,
    },
    refreshWoundUpload: () => refreshWounds(),
    ownShape,
    inRestPose(read) {
      if (!ownShape()) return false;
      const { posed, bound } = live, yaw = live.bodyYaw, rest = open ??= openPose(joints.names, bindRig(opts.body).rig.restPose), at = bound.rig.points[0]!.pos;
      const turn: Quat = [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)], first = qRotate(turn, rest[0]!);
      const points = bound.rig.points.map((p, i) => ({ ...p, pos: add(at, sub(qRotate(turn, rest[i]!), first)) }));
      try {
        live.bound = { ...bound, rig: { ...bound.rig, points, trunkFollows: false, tilt: undefined } };
        const body = applyRig(live.current, live.bound, yaw);
        live.posed = headDeform ? headDeform(body) : body;
        uploaded = null;
        uploadPose();
        faceOn(live.posed);
        read();
      } finally {
        live.bound = bound;
        live.posed = posed;
        headDeform?.(riggedPose()); // it keeps the frame of the last head it was handed
        uploaded = null;
        uploadPose();
        faceOn(posed);
      }
      return true;
    },
    /** DEBUG SEAM (decap repro): sever `limb` exactly as a shot would.
     *  `at` = 'full' → severLimb (whole cluster); a number n → severDistal
     *  from the n-th prim of the limb's chain (0 = root; for the head,
     *  1 leaves the neck on the body — the headshot-stump case). */
    profileName: () => opts.profile?.name ?? 'zombie',
    characterName: () => characterName,
    debugSever: sever.debugSever,
    regrowWound: wounds.regrowWound,
    sawHold,
    sawThrough: sever.sawThrough,
  };
}
