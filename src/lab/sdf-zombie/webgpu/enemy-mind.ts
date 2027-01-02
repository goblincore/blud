// src/lab/sdf-zombie/webgpu/enemy-mind.ts
//
// ONE interface over the two decision layers, so game-actor.ts can drive
// either without knowing which. The actor owns ~800 lines of body, view,
// hit/sever/wound, crowd nudge, furniture routing and hit batching that are
// identical for every enemy; only the thinking differs.
//
// THE ZOMBIE PATH MUST BE A NO-OP. createEnemyActor defaults to
// makeZombieMind(), so brain.test.ts and scripts/sdf-game-crowd-gate.mjs
// passing UNCHANGED is the evidence that this seam changed nothing for the
// zombie. A diff in either is a failure of this design, not a test to update.
//
// This wrapper is the ONLY place the two vocabularies meet. brain.ts and
// soldier-brain.ts do not import each other and never should.
import { SECTOR_STEP_M } from './sector-def';
import {
  makeBrain, staggerNow, stepBrain, type Brain, type BrainPlayer, type BrainSelf,
} from '../brain';
import {
  makeSoldierBrain, staggerSoldierNow, stepSoldierBrain, GUNNER_BASE, SOLDIER_TUNING,
  type SoldierBrain, type SoldierTuning,
} from '../soldier-brain';
import { SWORD_TUNING, isSwordVariant, lungeAdvance, swordContact } from '../sword-swing';
import { GIBBET_TUNING, HOUND_TUNING, houndContact, isHoundVariant, pounceAdvance, slamAdvance, squirtFires, stabAdvance } from '../hound-attack';
import { CHARGE_REST, MAULER_CHARGE, stepCharge, type ChargeState } from '../charge';
import { IMP_TUNING, TALLOW_VOLLEY, throwFires, volleyShot } from '../fireball';
import { BRAIN_TUNING, type BrainTuning } from '../brain';
import { hurtFlyerBrain, makeFlyerBrain, stepFlyerBrain, type FlyCommand, type FlyerWorld } from '../flyer-brain';
import { RAKE_TUNING, type SwingVariant } from '../attack';
import { PLAYER } from './game-player';
import type { Vec3 } from '../types';
import type { WanderBounds } from '../wander';
import type { FirePose } from '../soldier-poses';
import type { StalkCommand } from '../motion/stalker';
import type { CrawlWorld } from '../wall-crawl';
import { STALK, hurtStalkBrain, makeStalkBrain, stepStalkBrain, type StalkTuning } from '../stalk-brain';

export interface MindInput {
  dt: number;
  self: BrainSelf;
  /** Actual speed of the last planted step, in m/s. */
  travelSpeed?: number;
  /** His own feet height (m); with `player.y` (sector levels) it tells the Mauler whether a claw can reach. */
  selfY?: number;
  player: BrainPlayer | null;
  /** A shot was fired in this mind's room since the last step. */
  alerted: boolean;
  /** Melee-ring verdict. Meaningless to a soldier; ignored by that mind. */
  hasToken: boolean;
  /** Melee-ring tangential shuffle. Ignored by the soldier mind, which rolls
   *  its own strafe sign; the encounter director grants ranged firing lanes. */
  drift: -1 | 0 | 1;
  /** Fresh 0..1 per frame. The zombie rolls swing variants with it, the
   *  soldier rolls firing opportunities. */
  roll: number;
  /** A SECOND independent 0..1, for the soldier's strafe sign. The zombie
   *  mind ignores it. */
  rollDrift: number;
  lineOfSight?: boolean;
  /** The encounter director is moving him: any move of his own is off (the soldier). */
  ordered?: boolean;
  mayFire?: boolean;
  bounds?: WanderBounds;
  /** The stalker's and the Mauler's: can he cross to there in a straight line, and stand there? */
  canReach?: (point: Vec3) => boolean;
  canMoveTo?: (point: Vec3) => boolean;
  /** The stalker's: the walls and ceilings he may climb (wall-crawl.ts). */
  crawl?: CrawlWorld;
  /** The flyer's: what it can fly through, and where its orders send it while it sees nobody. */
  flight?: FlyerWorld;
  goal?: Vec3 | null;
  /** The Mauler's, on sector levels: the floor's height at an XZ point. */
  floorAt?: (x: number, z: number) => number;
  missing?: { armL: boolean; armR: boolean; legL: boolean; legR: boolean };
  /** The profile's disarm plate is gone (game-actor disarmed(); the
   *  warbull's launcher). Only the warbull mind reads it. */
  disarmed?: boolean;
}

export interface MindOutput {
  /** Wander-target override; null = leave it alone. */
  target: Vec3 | null;
  /** The target is a corner of the route there, not the place itself (wander.ts `through`). */
  through?: boolean;
  /** True = locomotion off this frame. */
  halt: boolean;
  /** Melee swing to compose, or null. Always null for a soldier. */
  attack: { phase: number; side: 'L' | 'R'; variant: SwingVariant } | null;
  /** The weapon went off this frame. Always false for a zombie. */
  fire: boolean;
  /** Raise the weapon into the fire carry — the visible telegraph, held
   *  through the whole aim/fire/recover/settle beat. Always false for a
   *  zombie, which carries nothing. */
  weaponUp: boolean;
  /** How he holds himself while the weapon is up (soldier-poses.ts); absent or null = the plain stance. */
  firePose?: FirePose | null;
  /** Bearing to write into wander.heading while halted; null = leave it.
   *  Always null for a zombie, which turns only while walking. */
  faceHeading: number | null;
  /** Crowd separation at the wider engaged radius (melee-ring). */
  engaged: boolean;
  /** The ring may not revoke this body's token. */
  committed: boolean;
  contact: boolean;
  aimError: number;
  /** World XZ root delta to apply THIS frame (the sword lunge), or null.
   *  The actor applies it only where canMoveTo allows. */
  advance?: Vec3 | null;
  /** Locomotion speed override, m/s (the warbull's charge): the actor
   *  scales the gait's cruise so the legs RUN the run rather than the root
   *  sliding under a walk. Absent = the profile's cruise. */
  runSpeed?: number;
  /** A charge owns the body: no encounter order, route or pace changes its line, and a contact is the ram. */
  charging?: boolean;
  /** Which of a two-gun body's muzzles `fire` leaves (the tallow's cannons: MotionProfile.spit is the right,
   *  spitL the left). Absent = the right / the only one. */
  fireSide?: 'L' | 'R';
  /** What a stalker's body is doing (motion/stalker.ts). */
  stalk?: StalkCommand;
  /** What a flyer's body is doing (motion/flyer.ts). */
  fly?: FlyCommand;
}

/** Fields every mind reports, merged into ZombieActor.debug() by the actor. */
export interface MindDebug {
  state: string;
  alert: boolean;
  /** Melee vocabulary — the capture driver's oracle. Soldiers report the
   *  neutral defaults so the shape stays stable for every consumer. */
  side: 'L' | 'R';
  variant: string;
  swingT: number;
  /** Seconds of blast hold remaining (the stagger walk-freeze). Both brains
   *  carry the field; the actor surfaces it through debug().holdSecs — the
   *  heavy-hit tuning seam the slug tests read. Lives here rather than
   *  staying actor-owned because the hold timer itself moved INSIDE the
   *  mind: an actor-side copy would be the private timer brain.ts's header
   *  documents as the original defect. */
  holdSecs: number;
  hasToken: boolean;
  /** Ranged vocabulary. Zombies report the neutral defaults. */
  aimT: number;
  cooldown: number;
  /** The soldier's current or last firing pose. */
  firePose?: string | null;
}

export interface EnemyMind {
  readonly kind: 'zombie' | 'soldier';
  /**
   * Does this mind ever want a MELEE-RING token?
   *
   * WHY IT IS A FLAG AND NOT INFERRED FROM `state`. game-main picked melee
   * claimants with `a.brain().alert && a.brain().state !== 'idle'` — a
   * predicate that silently assumes every actor is a melee actor. A soldier in
   * `advance` or `standoff` satisfies it, so he would be submitted to
   * melee-ring.ts as a claimant: competing for a token to throw a swing he has
   * no animation for, and being spaced against zombies at melee radius, which
   * distorts THEIR positioning too.
   *
   * The ring is the zombie's mechanism. A mind should say whether it plays
   * that game rather than have it guessed from a state name that happens to
   * exist in both vocabularies.
   */
  readonly meleeCapable: boolean;
  step(input: MindInput): MindOutput;
  /** Force the stagger state NOW, on the frame the hit lands. */
  stagger(holdSec?: number): void;
  /** A light hit (the stalker's only). */
  flinch?(): void;
  debug(): MindDebug;
}

/** `tuning` defaults to the zombie's; the butcher passes it with a pinned
 *  `swingSide` (its axe arm). */
export function makeZombieMind(tuning: BrainTuning = BRAIN_TUNING): EnemyMind {
  let brain: Brain = makeBrain();
  let lastToken = false;
  return {
    kind: 'zombie',
    meleeCapable: true,
    step(input) {
      lastToken = input.hasToken;
      const out = stepBrain(brain, {
        dt: input.dt,
        self: input.self,
        player: input.player,
        alerted: input.alerted,
        hasToken: input.hasToken,
        drift: input.drift,
        roll: input.roll,
        lineOfSight: input.lineOfSight,
      }, tuning);
      brain = out.brain;
      return {
        target: out.target,
        halt: out.halt,
        attack: out.attack,
        fire: false,
        weaponUp: false,
        faceHeading: null,
        engaged: out.engaged,
        committed: out.committed,
        contact: false,
        aimError: 0,
      };
    },
    stagger() { brain = staggerNow(brain); },
    debug: () => ({
      state: brain.state,
      alert: brain.alert,
      side: brain.swing.side,
      variant: brain.swing.variant,
      swingT: brain.swingT,
      holdSecs: brain.holdSecs,
      hasToken: lastToken,
      aimT: 0,
      cooldown: brain.cooldown,
    }),
  };
}

/** Coming in for the claw faster than this (m/s), he paces himself to it (his own run is 1.92). */
const HUNT_PACED = 2;
/** The most his feet and the player's may differ in height for a claw or the ram to land (m). */
const CLAW_LEVEL = 1.2;
/** A charging Mauler's claw starts up this long before he arrives (s). */
const RAM_LEAD_SEC = 0.32;

/** The Mauler winds up on the run and commits to the last bearing as the
 *  arm comes through. A standing Mauler still has to be inside claw reach.
 *
 *  From further off he CHARGES (charge.ts, MAULER_CHARGE): he coils, then runs straight at where you were. Only with a
 *  melee token, so no more than the ring's two come at once, and only down a line he can run. A wall ends it with him
 *  dazed, a ledge only stops him; a heavy hit or a lost leg ends it at any point. Hide while he coils and he runs at where he last saw you. */
export function makeMaulerMind(): EnemyMind {
  const T = RAKE_TUNING;
  const tuning: BrainTuning & { meleeRadius: number } = {
    ...BRAIN_TUNING, meleeRadius: T.reach, swingSec: T.swingSec, cooldownSec: 0.45,
    // At a hunting run the claw has to start up from further out than the zombie's ring.
    engageRange: 3.2, releaseRange: 3.8,
    pickVariant: () => 'rake',
  };
  const ring = makeZombieMind(tuning);
  let carry = 0;
  let prevPhase = 0;
  let side: 'L' | 'R' = 'R';
  let armed = true;
  let charge: ChargeState = CHARGE_REST;
  /** The ram's claw, as a rake phase; null = not thrown. */
  let ram: number | null = null;
  /** Where he last saw the player since the coil began. */
  let mark: BrainPlayer | null = null;

  const onLevel = (input: MindInput) => input.player?.y === undefined || input.selfY === undefined
    || Math.abs(input.player.y - input.selfY) <= CLAW_LEVEL;
  function endCharge() {
    if (charge.phase !== 'none') charge = { ...charge, phase: 'none', t: 0, cooldown: MAULER_CHARGE.cooldownSec };
    ram = null;
  }

  function stepRam(input: MindInput, visible: boolean): MindOutput | null {
    const { self, player, missing } = input;
    // In sight he has to keep his place in the ring; out of sight nobody holds one, and he goes for the mark.
    const coiling = charge.phase === 'windup';
    if ((coiling || charge.phase === 'charge') && (missing?.legL || missing?.legR)
        || coiling && visible && !input.hasToken) endCharge();
    const { alert, state } = ring.debug();
    const seen = visible ? player : null;
    if (seen) mark = { ...seen };
    // A run past you stops at a ledge, unless you are down there.
    if (charge.phase === 'charge' && input.floorAt) {
      const ahead = MAULER_CHARGE.wallProbe + MAULER_CHARGE.speed * input.dt;
      const here = input.floorAt(self.x, self.z);
      const next = input.floorAt(self.x + charge.dir[0] * ahead, self.z + charge.dir[1] * ahead);
      if (next < Math.min(here, mark?.y ?? here) - SECTOR_STEP_M) {
        charge = { ...charge, phase: 'recover', t: 0, cooldown: MAULER_CHARGE.cooldownSec };
      }
    }
    const reachable = (x: number, z: number) => input.canReach?.([x, 0, z]) ?? true;
    // The line only has to be clear to where he would hit you: his body is wider than yours, so against a wall you
    // stand where he cannot.
    const clearRun = (to: BrainPlayer) => {
      const dx = to.x - self.x, dz = to.z - self.z;
      const k = Math.max(0, 1 - MAULER_CHARGE.hitRadius / Math.max(Math.hypot(dx, dz), 1e-6));
      return reachable(self.x + dx * k, self.z + dz * k);
    };
    const c = stepCharge(charge, {
      dt: input.dt, self, travelSpeed: input.travelSpeed ?? 0,
      // Running, the player only matters as something to hit: in sight, on his level, and his turn in the ring.
      player: charge.phase === 'windup' ? mark : charge.phase === 'charge' && !(input.hasToken && onLevel(input)) ? null : seen,
      enraged: false, roll: input.rollDrift,
      visible: alert && input.hasToken && armed && !missing?.legL && !missing?.legR && !!seen
        && (charge.phase !== 'none' || clearRun(seen)),
      busy: state === 'attack' || state === 'recover' || state === 'stagger',
      canStand: reachable,
    }, MAULER_CHARGE);
    if (charge.phase === 'none' && c.active) side = missing?.armR ? 'L' : missing?.armL ? 'R' : side === 'L' ? 'R' : 'L';
    charge = c.state;
    const lands = c.contact && !!seen && input.hasToken && onLevel(input);
    if (!c.active) { ram = null; return null; }
    const running = charge.phase === 'charge';
    if (running && ram === null && seen) {
      const ahead = (seen.x - self.x) * charge.dir[0] + (seen.z - self.z) * charge.dir[1];
      if (ahead > 0 && ahead - MAULER_CHARGE.hitRadius <= RAM_LEAD_SEC * MAULER_CHARGE.speed) ram = 0;
    }
    if (ram !== null) {
      ram = c.contact ? Math.max(ram, T.strikeEnd)
        : ram + input.dt * (ram < T.strikeEnd ? T.strikeEnd / RAM_LEAD_SEC : 1 / T.swingSec);
      if (ram >= 1) ram = null;
    }
    // The tell: he rears back onto one side and comes down again as he goes.
    const phase = charge.phase === 'windup' ? T.windupEnd * .8 * Math.sin(Math.PI * Math.min(1, c.progress)) : ram;
    return {
      target: c.target, halt: c.halt, fire: false, weaponUp: false,
      attack: armed && (phase !== null || c.contact) ? { phase: phase ?? T.strikeEnd, side, variant: 'rake' } : null,
      faceHeading: running ? Math.atan2(charge.dir[0], charge.dir[1]) : c.faceHeading,
      engaged: true, committed: input.hasToken, contact: lands && armed && !missing?.[`arm${side}`], aimError: 0, charging: true,
      ...(c.speed > 0 ? { runSpeed: c.speed } : {}),
    };
  }

  return {
    ...ring,
    get meleeCapable() { return armed; },
    step(input) {
      const { self, player, missing } = input;
      armed = !(missing?.armL && missing.armR);
      const visible = !!player && (input.lineOfSight ?? player.room === self.room);
      const dx = player ? player.x - self.x : 0, dz = player ? player.z - self.z : 0;
      const dist = Math.hypot(dx, dz);
      const forward = dx * Math.sin(self.yaw) + dz * Math.cos(self.yaw);
      // Enlarge only this actor's start window. Never extend the hit test.
      const charging = stepRam(input, visible);
      if (charging) { carry = 0; prevPhase = 0; return charging; }
      const speed = input.travelSpeed ?? 0;
      const running = visible && speed >= T.minRunSpeed && forward > .85 * dist
        && !missing?.legL && !missing?.legR && !input.ordered;
      tuning.meleeRadius = running ? Math.min(T.reach + speed * T.leadSec, tuning.engageRange) : T.reach;
      const out = ring.step(armed ? input : { ...input, hasToken: false });
      const a = out.attack;
      if (!a || !player) {
        carry = 0;
        prevPhase = 0;
        if (visible && out.target) out.faceHeading = Math.atan2(dx, dz);
        return out;
      }

      // Select a surviving claw only at the start. Losing it mid-swing
      // cannot teleport the attack to the other shoulder.
      if (a.phase === 0) {
        side = missing?.armR ? 'L' : missing?.armL ? 'R' : a.side;
        carry = running ? speed : 0;
      }
      out.faceHeading = a.phase < T.windupEnd && visible ? Math.atan2(dx, dz) : self.yaw;
      out.attack = armed ? { ...a, side } : null;
      // Ease onto the rear leg, then push through contact. Drive the feet
      // through the usual collision path. Direct root offsets slide both feet.
      if (!visible || missing?.[`arm${side}`] || missing?.legL || missing?.legR
          || dist <= T.brakeDistance || a.phase >= T.strikeEnd + .05) carry = 0;
      if (carry > 0) {
        out.halt = false;
        // From a hunting run he spreads the ground left over the swing left, so he and the claw arrive together.
        const left = (T.strikeEnd + .05 - a.phase) * T.swingSec;
        out.runSpeed = carry > HUNT_PACED
          ? Math.min(carry, Math.max(T.minRunSpeed, (dist - T.brakeDistance) / left))
          : carry * (a.phase < T.windupEnd * .5 ? .78 : 1.12);
        // The final step goes straight even if the player has dodged.
        out.target = [self.x + Math.sin(self.yaw), 0, self.z + Math.cos(self.yaw)];
      }
      if (prevPhase < T.strikeEnd && a.phase >= T.strikeEnd && visible && !missing?.[`arm${side}`]) {
        const across = dx * Math.cos(self.yaw) - dz * Math.sin(self.yaw);
        out.contact = forward > 0 && dist <= T.reach && onLevel(input) && Math.abs(across) <= PLAYER.radius + T.clawRadius;
      }
      prevPhase = a.phase;
      return out;
    },
    stagger(holdSec) {
      // Dazed on a wall he is already down for longer than a hit would hold him.
      if (charge.phase === 'stunned' && MAULER_CHARGE.stunSec - charge.t > (holdSec ?? tuning.blastHoldSec)) return;
      endCharge();
      ring.stagger(holdSec);
    },
    debug() {
      const state = ring.debug();
      if (charge.phase !== 'none') return { ...state, side, state: charge.phase === 'recover' ? 'chargeRecover' : charge.phase };
      return state.state === 'attack' ? { ...state, side } : state;
    },
  };
}

/** The studio gives the real mind a mark just inside claw reach. Keep that
 * mark fixed as the camera moves around the swing. Never damage the viewer. */
export function makeMaulerRehearsal(): EnemyMind {
  const mind = makeMaulerMind();
  return {
    ...mind,
    step(input) {
      const { x, z, room } = input.self;
      const out = mind.step({ ...input, travelSpeed: 0, player: { x, z: z + RAKE_TUNING.reach - .05, room },
        hasToken: true, alerted: true, lineOfSight: true });
      return { ...out, target: null, halt: true, committed: true, contact: false, faceHeading: 0 };
    },
  };
}

/** The shooting brain. `tuning` is the weapon's (soldier-brain.ts):
 *  SOLDIER_TUNING for the soldier's shotgun, SMG_TUNING for the cultist. A function is read every step (the soldier's
 *  temperament). `drift` is the side he first works round. */
export function makeSoldierMind(tuning: SoldierTuning | (() => SoldierTuning) = SOLDIER_TUNING, drift: -1 | 1 = 1): EnemyMind {
  let brain: SoldierBrain = { ...makeSoldierBrain(), drift };
  let aimT = 0;
  let lastAttack: MindOutput['attack'] = null;
  let melee = false;
  return {
    kind: 'soldier',
    // A rifleman never claims a melee token. See the interface note.
    get meleeCapable() { return melee; },
    step(input) {
      melee = !!input.missing?.armR;
      const out = stepSoldierBrain(brain, {
        dt: input.dt,
        self: input.self,
        player: input.player,
        alerted: input.alerted,
        roll: input.roll,
        rollDrift: input.rollDrift,
        lineOfSight: input.lineOfSight,
        mayFire: input.mayFire,
        bounds: input.bounds,
        canMoveTo: input.canMoveTo,
        missing: input.missing,
        hasToken: input.hasToken,
        drift: input.drift,
        ordered: input.ordered,
      }, typeof tuning === 'function' ? tuning() : tuning);
      brain = out.brain;
      aimT = out.aimT;
      lastAttack = out.attack;
      return {
        target: out.target,
        halt: out.halt,
        attack: out.attack,
        fire: out.fire,
        weaponUp: out.weaponUp,
        firePose: out.pose,
        faceHeading: out.faceHeading,
        // Not in any ring: there is no ranged arbiter, and submitting a lone
        // soldier at the wider engaged radius would only push him around.
        engaged: out.engaged,
        committed: out.committed,
        contact: out.contact,
        aimError: out.aimError,
      };
    },
    stagger(holdSec) { brain = staggerSoldierNow(brain, undefined, holdSec); },
    debug: () => ({
      state: brain.state,
      alert: brain.alert,
      side: lastAttack?.side ?? 'R',
      variant: lastAttack?.variant ?? 'none',
      swingT: lastAttack?.phase ?? 0,
      holdSecs: brain.holdSecs,
      hasToken: false,
      aimT,
      firePose: brain.pose,
      cooldown: brain.cooldown,
    }),
  };
}

/** The bride's sword: the zombie's ring brain (brain.ts) on SWORD_TUNING —
 *  wider reach, cleave/sweep inside it, a lunge from the band beyond — plus
 *  the two things the zombie mind never produced: a real contact on the
 *  strike frame, and the lunge's root advance. */
export function makeSwordMind(tuning: BrainTuning = SWORD_TUNING.brain): EnemyMind {
  let brain: Brain = makeBrain();
  let lastToken = false;
  let prevPhase = 0;
  return {
    kind: 'zombie',
    meleeCapable: true,
    step(input) {
      lastToken = input.hasToken;
      const out = stepBrain(brain, {
        dt: input.dt, self: input.self, player: input.player, alerted: input.alerted,
        hasToken: input.hasToken, drift: input.drift, roll: input.roll, lineOfSight: input.lineOfSight,
      }, tuning);
      brain = out.brain;
      let contact = false;
      let advance: Vec3 | null = null;
      const a = out.attack;
      // Without her sword arm she has dropped the sword (game-actor): the
      // swing that is left is the zombie's bare-armed swipe, which never hits.
      if (a && input.player && isSwordVariant(a.variant) && !input.missing?.armR) {
        const dx = input.player.x - input.self.x, dz = input.player.z - input.self.z;
        const dist = Math.hypot(dx, dz);
        contact = swordContact({ prevPhase, phase: a.phase, variant: a.variant, self: input.self, player: input.player });
        if (a.variant === 'lunge' && dist > 1e-6) {
          const d = lungeAdvance(prevPhase, a.phase, dist);
          if (d > 0) advance = [(dx / dist) * d, 0, (dz / dist) * d];
        }
        prevPhase = a.phase;
      } else {
        prevPhase = 0;
      }
      return {
        target: out.target, halt: out.halt, attack: out.attack,
        fire: false, weaponUp: false, faceHeading: null,
        engaged: out.engaged, committed: out.committed,
        contact, aimError: 0, advance,
      };
    },
    stagger() { brain = staggerNow(brain, tuning); prevPhase = 0; },
    debug: () => ({
      state: brain.state, alert: brain.alert, side: brain.swing.side, variant: brain.swing.variant,
      swingT: brain.swingT, holdSecs: brain.holdSecs, hasToken: lastToken, aimT: 0, cooldown: brain.cooldown,
    }),
  };
}

/** The GOREHOUND's jaws (hound-attack.ts): the zombie's ring brain on
 *  HOUND_TUNING — a bite inside reach, a POUNCE from the band beyond — with
 *  the sword mind's two additions: a real contact on the frame the jaws
 *  close, and the pounce's root advance. */
export function makeHoundMind(tuning: BrainTuning = HOUND_TUNING.brain): EnemyMind {
  let brain: Brain = makeBrain();
  let lastToken = false;
  let prevPhase = 0;
  return {
    kind: 'zombie',
    meleeCapable: true,
    step(input) {
      lastToken = input.hasToken;
      const out = stepBrain(brain, {
        dt: input.dt, self: input.self, player: input.player, alerted: input.alerted,
        hasToken: input.hasToken, drift: input.drift, roll: input.roll, lineOfSight: input.lineOfSight,
      }, tuning);
      brain = out.brain;
      let contact = false;
      let advance: Vec3 | null = null;
      const a = out.attack;
      if (a && input.player && isHoundVariant(a.variant)) {
        const dx = input.player.x - input.self.x, dz = input.player.z - input.self.z;
        const dist = Math.hypot(dx, dz);
        contact = houndContact({ prevPhase, phase: a.phase, variant: a.variant, self: input.self, player: input.player });
        if ((a.variant === 'pounce' || a.variant === 'stab' || a.variant === 'slam') && dist > 1e-6) {
          const d = a.variant === 'pounce' ? pounceAdvance(prevPhase, a.phase, dist)
            : a.variant === 'slam' ? slamAdvance(prevPhase, a.phase, dist) : stabAdvance(prevPhase, a.phase, dist);
          if (d > 0) advance = [(dx / dist) * d, 0, (dz / dist) * d];
        }
        prevPhase = a.phase;
      } else {
        prevPhase = 0;
      }
      return {
        target: out.target, halt: out.halt, attack: out.attack,
        fire: false, weaponUp: false, faceHeading: null,
        engaged: out.engaged, committed: out.committed,
        contact, aimError: 0, advance,
      };
    },
    stagger() { brain = staggerNow(brain, tuning); prevPhase = 0; },
    debug: () => ({
      state: brain.state, alert: brain.alert, side: brain.swing.side, variant: brain.swing.variant,
      swingT: brain.swingT, holdSecs: brain.holdSecs, hasToken: lastToken, aimT: 0, cooldown: brain.cooldown,
    }),
  };
}

/** The GIBBET's two attacks (characters/gibbet.blob, hound-attack.ts): up close, the hound mind on GIBBET_TUNING
 *  STABS with both spiked front legs (jaw-less contact on the thrust); at range, it SQUIRTS. A seen player it is alert to
 *  between squirtBand.min and .max, with the squirt off cooldown and no stab running, starts one: the body halts and
 *  turns to face, the sac swings back and forward (the `squirt` pose), and `fire` goes up for the one frame the glob
 *  leaves (squirtFires). game-actor fires it from the sac's drip (MotionProfile.spit) and game-spawn lobs bile.ts's
 *  glob at the player. A stagger cancels a squirt. */
export function makeGibbetMind(): EnemyMind {
  const T = GIBBET_TUNING;
  const melee = makeHoundMind(T.brain);
  let squirtT = -1;          // seconds into a running squirt; -1 = none
  let cooldown: number = T.squirtFirst;
  let prev = 0;
  const halted = (input: MindInput, phase: number, fire: boolean): MindOutput => ({
    target: null, halt: true,
    attack: { phase, side: 'R', variant: 'squirt' },
    fire, weaponUp: false,
    faceHeading: input.player ? Math.atan2(input.player.x - input.self.x, input.player.z - input.self.z) : null,
    engaged: true, committed: true, contact: false, aimError: 0,
  });
  return {
    kind: 'zombie',
    meleeCapable: true,
    step(input) {
      cooldown = Math.max(0, cooldown - input.dt);
      if (squirtT >= 0) {
        squirtT += input.dt;
        const phase = squirtT / T.squirtSec;
        if (phase < 1) {
          const fire = squirtFires(prev, phase);
          prev = phase;
          return halted(input, phase, fire);
        }
        squirtT = -1; prev = 0; cooldown = T.squirtCooldown;
      }
      const out = melee.step(input);
      const p = input.player;
      // The brain's own ALERT (it has noticed the player), not input.alerted, which is only "a shot was fired in
      // this room this frame".
      if (!out.attack && p && melee.debug().alert && input.lineOfSight !== false && cooldown <= 0) {
        const dist = Math.hypot(p.x - input.self.x, p.z - input.self.z);
        if (dist >= T.squirtBand.min && dist <= T.squirtBand.max) {
          squirtT = 0; prev = 0;
          return halted(input, 0, false);
        }
      }
      return out;
    },
    stagger(holdSec) { squirtT = -1; prev = 0; melee.stagger(holdSec); },
    debug: () => {
      const d = melee.debug();
      return squirtT >= 0 ? { ...d, state: 'squirt', variant: 'squirt', cooldown } : { ...d, cooldown };
    },
  };
}

/** The IMP's two attacks (characters/imp.blob, fireball.ts): up close, the zombie mind's unarmed swing, which with
 *  talon fists reads as a claw rake (the venus's lesson); at range it THROWS. A seen player it is alert to between
 *  IMP_TUNING.band.min and .max, with the throw off cooldown, no swing running and its throwing (right) arm on,
 *  starts one: the body halts and turns to face, the right arm cocks up and back and whips forward overhand (attack.ts
 *  `throw`), and `fire` goes up for the one frame the ball leaves the hand (throwFires). game-actor fires it from the
 *  hand's tip (MotionProfile.spit) and game-spawn flings fireball.ts's ball at the player. A stagger cancels a throw. */
export function makeImpMind(): EnemyMind {
  const T = IMP_TUNING;
  const melee = makeZombieMind();
  let throwT = -1;           // seconds into a running throw; -1 = none
  let cooldown: number = T.first;
  let prev = 0;
  const halted = (input: MindInput, phase: number, fire: boolean): MindOutput => ({
    target: null, halt: true,
    attack: { phase, side: 'R', variant: 'throw' },
    fire, weaponUp: false,
    faceHeading: input.player ? Math.atan2(input.player.x - input.self.x, input.player.z - input.self.z) : null,
    engaged: true, committed: true, contact: false, aimError: 0,
  });
  return {
    kind: 'zombie',
    meleeCapable: true,
    step(input) {
      cooldown = Math.max(0, cooldown - input.dt);
      if (throwT >= 0) {
        throwT += input.dt;
        const phase = throwT / T.throwSec;
        if (phase < 1 && !input.missing?.armR) {
          const fire = throwFires(prev, phase);
          prev = phase;
          return halted(input, phase, fire);
        }
        throwT = -1; prev = 0; cooldown = T.cooldown;
      }
      const out = melee.step(input);
      const p = input.player;
      // The brain's own ALERT (it has noticed the player), not input.alerted (a shot fired in this room this frame).
      if (!out.attack && p && melee.debug().alert && input.lineOfSight !== false && cooldown <= 0 && !input.missing?.armR) {
        const dist = Math.hypot(p.x - input.self.x, p.z - input.self.z);
        if (dist >= T.band.min && dist <= T.band.max) {
          throwT = 0; prev = 0;
          return halted(input, 0, false);
        }
      }
      return out;
    },
    stagger(holdSec) { throwT = -1; prev = 0; melee.stagger(holdSec); },
    debug: () => {
      const d = melee.debug();
      return throwT >= 0 ? { ...d, state: 'throw', variant: 'throw', swingT: throwT / T.throwSec, cooldown } : { ...d, cooldown };
    },
  };
}

/** The STALKER's mind (stalk-brain.ts): he circles, throws, leaps and claws. He takes no melee token; he is met alone. */
export function makeStalkerMind(tuning: StalkTuning = STALK, perch?: { heading: number; held(): boolean }): EnemyMind {
  let brain = makeStalkBrain(tuning, perch?.heading);
  return {
    kind: 'zombie',
    meleeCapable: false,
    step(input) {
      const out = stepStalkBrain(brain, {
        dt: input.dt, self: input.self, player: input.player, alerted: input.alerted,
        sight: input.lineOfSight !== false, roll: input.roll, roll2: input.rollDrift,
        clear: input.canReach ?? (() => true), arm: !input.missing?.armR,
        ...(input.crawl ? { crawl: input.crawl, hands: !input.missing?.armL && !input.missing?.armR } : {}),
        ...(brain.state === 'hang' && perch ? { held: perch.held() } : {}),
      }, tuning);
      brain = out.brain;
      const phase = out.command?.phase ?? 0;
      const attack = out.contact ? { phase, side: 'R' as const, variant: out.contact }
        : out.command?.mode === 'throw' ? { phase, side: 'R' as const, variant: 'throw' as const } : null;
      return {
        target: out.target, halt: out.halt, attack, fire: out.fire, weaponUp: false, faceHeading: null,
        engaged: false, committed: out.halt, contact: out.contact !== null, aimError: 0, advance: out.advance,
        runSpeed: out.speed, ...(out.command ? { stalk: out.command } : {}),
        // On a wall no encounter order moves him.
        ...(out.command?.cling ? { charging: true } : {}),
      };
    },
    stagger() { brain = hurtStalkBrain(brain, true, tuning); },
    flinch() { brain = hurtStalkBrain(brain, false, tuning); },
    debug: () => ({
      state: brain.state, alert: brain.state !== 'idle' && brain.state !== 'hang', side: 'R', variant: brain.state, swingT: brain.sec > 0 ? brain.t / brain.sec : 0,
      holdSecs: 0, hasToken: false, aimT: 0, cooldown: brain.throwIn,
    }),
  };
}

/** THE FLYER'S MIND (the homunculus): flyer-brain.ts flies it. It halts the walk and moves the root itself. */
export function makeFlyerMind(): EnemyMind {
  let brain = makeFlyerBrain();
  return {
    kind: 'zombie',
    meleeCapable: false,
    step(input) {
      const p = input.player;
      const out = stepFlyerBrain(brain, {
        dt: input.dt, self: input.self, player: p && { x: p.x, y: p.y ?? 0, z: p.z }, sight: input.lineOfSight !== false,
        goal: input.goal ?? null, roll: input.roll, roll2: input.rollDrift, world: input.flight ?? OPEN_AIR,
      });
      brain = out.brain;
      return {
        target: null, halt: true, attack: out.contact ? { phase: 0.5, side: 'R', variant: 'pounce' } : null, fire: false,
        weaponUp: false, faceHeading: out.command.face, engaged: false, committed: brain.mode !== 'drift', contact: out.contact,
        aimError: 0, advance: out.move, fly: out.command,
      };
    },
    stagger() { brain = hurtFlyerBrain(brain, true); },
    flinch() { brain = hurtFlyerBrain(brain, false); },
    debug: () => ({
      state: brain.mode, alert: brain.alert, side: 'R', variant: brain.mode, swingT: brain.sec > 0 ? brain.t / brain.sec : 0,
      holdSecs: 0, hasToken: false, aimT: 0, cooldown: brain.wait,
    }),
  };
}
/** No level at all (a test, the character lab): a 3 m ceiling and no walls. */
const OPEN_AIR: FlyerWorld = { opening: () => ({ floor: 0, ceil: 3 }), clear: () => true };

/** THE TALLOW'S MIND: the zombie mind's club up close, and at range a two-cannon VOLLEY (fireball.ts TALLOW_VOLLEY).
 *  Seeing a player between band.min and band.max with the volley off cooldown, no swing running and at least one
 *  cannon arm on, it halts, turns to face, braces both cannons level (attack.ts 'brace') and fires four rounds through
 *  the hold, right and left in turn; a round whose cannon arm is gone is skipped. A stagger cancels the volley. */
export function makeTallowMind(): EnemyMind {
  const T = TALLOW_VOLLEY;
  const melee = makeZombieMind();
  let braceT = -1;
  let cooldown: number = T.first;
  let prev = 0;
  const armOn = (input: MindInput, side: 'L' | 'R') => !(side === 'L' ? input.missing?.armL : input.missing?.armR);
  const halted = (input: MindInput, phase: number, shot: 'L' | 'R' | null): MindOutput => ({
    target: null, halt: true,
    attack: { phase, side: 'R', variant: 'brace' },
    fire: shot !== null, ...(shot ? { fireSide: shot } : {}), weaponUp: false,
    faceHeading: input.player ? Math.atan2(input.player.x - input.self.x, input.player.z - input.self.z) : null,
    engaged: true, committed: true, contact: false, aimError: 0,
  });
  return {
    kind: 'zombie',
    meleeCapable: true,
    step(input) {
      cooldown = Math.max(0, cooldown - input.dt);
      const anyArm = armOn(input, 'L') || armOn(input, 'R');
      if (braceT >= 0) {
        braceT += input.dt;
        const phase = braceT / T.braceSec;
        if (phase < 1 && anyArm) {
          const s = volleyShot(prev, phase);
          prev = phase;
          return halted(input, phase, s && armOn(input, s.side) ? s.side : null);
        }
        braceT = -1; prev = 0; cooldown = T.cooldown;
      }
      const out = melee.step(input);
      const p = input.player;
      if (!out.attack && p && melee.debug().alert && input.lineOfSight !== false && cooldown <= 0 && anyArm) {
        const dist = Math.hypot(p.x - input.self.x, p.z - input.self.z);
        if (dist >= T.band.min && dist <= T.band.max) {
          braceT = 0; prev = 0;
          return halted(input, 0, null);
        }
      }
      return out;
    },
    stagger(holdSec) { braceT = -1; prev = 0; melee.stagger(holdSec); },
    debug: () => {
      const d = melee.debug();
      return braceT >= 0 ? { ...d, state: 'brace', variant: 'brace', swingT: braceT / T.braceSec, cooldown } : { ...d, cooldown };
    },
  };
}

/** The warbull's BRAWL once the launcher is gone: the soldier's one-armed
 *  melee path (soldier-brain.ts, entered on a missing right arm) at his
 *  size and in his rage. A longer reach and engage range (a 2.4 m body), a
 *  slower heavier swing, a shorter gap between swings. */
export const WARBULL_BRAWL_TUNING: SoldierTuning = {
  ...GUNNER_BASE,
  noticeRange: 12,
  meleeRadius: 1.9,
  meleeEngageRange: 3.6,
  meleeSwingSec: 0.8,
  meleeCooldownSec: 0.9,
};

/**
 * The WARBULL (spec 2026-09-27-warbull-design.md, "Behaviour: hybrid"): the
 * bull charge (charge.ts) layered over the soldier brain.
 *   ARMED: the brain shoots rocket volleys on `tuning` (ROCKET_TUNING); a
 *   player who closes inside CHARGE.armedMaxDist gets charged instead, never
 *   mid-volley.
 *   DISARMED (input.disarmed: the launcher plate shot off): a second soldier
 *   brain on WARBULL_BRAWL_TUNING, told its right arm is gone, pursues and
 *   swings (and claims melee-ring tokens); the charge comes from the whole
 *   band, sooner and more often. That is the rage.
 * While a charge runs it owns the body and the brains are not stepped.
 */
export function makeWarbullMind(tuning: SoldierTuning): EnemyMind {
  const gun = makeSoldierMind(tuning);
  let brawl: EnemyMind | null = null;
  let charge: ChargeState = CHARGE_REST;
  let disarmed = false;
  let lastBrain: EnemyMind = gun;
  const BUSY = new Set(['aim', 'fire', 'recover', 'settle']);
  return {
    kind: 'soldier',
    get meleeCapable() { return disarmed && charge.phase === 'none'; },
    step(input) {
      if (input.disarmed && !disarmed) {
        disarmed = true;
        brawl = makeSoldierMind(WARBULL_BRAWL_TUNING);
      }
      const brain = disarmed ? brawl! : gun;
      const inner = brain.debug();
      const b = input.bounds;
      const c = stepCharge(charge, {
        dt: input.dt,
        self: { x: input.self.x, z: input.self.z },
        player: input.player && input.player.room === input.self.room ? { x: input.player.x, z: input.player.z } : null,
        visible: (inner.alert || disarmed) && input.lineOfSight !== false,
        enraged: disarmed,
        busy: !disarmed && BUSY.has(inner.state),
        roll: input.rollDrift,
        canStand: (x, z) => (!b || (x > b.minX && x < b.maxX && z > b.minZ && z < b.maxZ))
          && (input.canMoveTo?.([x, 0, z]) ?? true),
      });
      charge = c.state;
      if (c.active) {
        const running = charge.phase === 'charge' || (c.contact && charge.phase === 'recover');
        return {
          target: c.target, halt: c.halt, fire: false, weaponUp: false,
          // Arms thrown forward through the run: the shove's reach, driven by
          // the run's progress. Also what carries the contact's variant.
          attack: running ? { phase: 0.25 + 0.35 * c.progress, side: 'L', variant: 'shove' } : null,
          faceHeading: c.faceHeading, engaged: true, committed: true,
          contact: c.contact, aimError: 0,
          ...(c.speed > 0 ? { runSpeed: c.speed } : {}),
        };
      }
      lastBrain = brain;
      return brain.step(disarmed
        ? { ...input, alerted: true, mayFire: false,
          missing: { ...(input.missing ?? { armL: false, armR: false, legL: false, legR: false }), armR: true } }
        : input);
    },
    // A bull in full charge does not flinch; anything else staggers the brain
    // (and a stagger in the windup calls the charge off).
    stagger(holdSec) {
      if (charge.phase === 'charge') return;
      if (charge.phase === 'windup') charge = { ...charge, phase: 'none', t: 0 };
      (disarmed ? brawl! : gun).stagger(holdSec);
    },
    debug: () => {
      const d = lastBrain.debug();
      // 'recover' is also a soldier-brain state (the shot's recoil hold);
      // the charge's is reported apart so status-lights does not flash it.
      return charge.phase === 'none' ? d : { ...d, state: charge.phase === 'recover' ? 'chargeRecover' : charge.phase };
    },
  };
}
