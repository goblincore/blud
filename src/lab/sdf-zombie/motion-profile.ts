// src/lab/sdf-zombie/motion-profile.ts
//
// Per-character MOTION PROFILE: which gait(s) a body walks with, how fast it
// wanders, how it carries a weapon. Selected by character name by the lab
// (and, later, by the game's spawn table). Pure data; THREE-free — the prop
// is a URL and a grip spec, the view loads it.
import type { FleshJiggleSpec } from './flesh-jiggle';
import { SHAMBLE, SHAMBLE_CARRY, PROWL, PROWL_QUICK, IMP_PROWL, PROWL_CARRY, GOBLIN_WALK, GOBLIN_RUN, MARCH, RUN, STOMP, TALLOW_STOMP, GLIDE_CARRY, STALK, GOREHOUND, CRAWL_DRAG, GIBBET_STALK, CHAIR_WADDLE, HOVER, CEREBRAX_STRIDE, type ArmStyle, type GaitJointName, type GaitProfile } from './gait';
import type { CarryName } from './carry';
import { WANDER_TUNING } from './wander';
import type { JoystickSpec } from './joystick';
import type { Vec3 } from './types';
import { JUGGERNAUT_ARMOR, WARBULL_ARMOR, type ArmorSpec } from './plate-armor';
import { JUGGERNAUT_INJURY_TUNING, WARBULL_INJURY_TUNING, type SoldierInjuryTuning } from './soldier-damage';
import type { GoreTuning } from './gore-tuning';
import type { KitEyeSpec } from './kit-eye';
import type { CollapseToughness } from './collapse';
import type { StalkerForm } from './motion/stalker';
import type { StalkTuning } from './stalk-brain';
import { KILN_BALL, KILN_FORM, KILN_STALK } from './kiln';

/** What a ranged enemy fires (soldier-brain.ts GUNNER_TUNING picks the
 *  brain tuning; game-main's onFire picks the round). */
export type GunnerWeapon = 'shotgun' | 'smg' | 'chaingun' | 'rocket' | 'pistol';

export interface MotionProfile {
  name: string;
  /** The SOLDIER FAMILY: the soldier and his variants (juggernaut, ...). A
   *  family member gets the soldier's regional injury rules, armour kit
   *  breakoff + sparks, casings, planted footwork, structural collapse and
   *  corpse handling. These were `name === 'soldier'` checks; a variant with
   *  its own name would silently have lost all of it. Test with
   *  isSoldierFamily(), never with the name. */
  family?: 'soldier';
  /** walk and run gaits. A single-gait character passes the same profile
   *  twice and runWeight is 0 everywhere. */
  gait: { walk: GaitProfile; run: GaitProfile };
  /** Wander speed band (m/s) over which walk blends to run. */
  runBand: { from: number; to: number };
  /** Wander cruise speed (m/s). */
  cruise: number;
  /** Body turn rate (rad/s); absent preserves the heavy zombie turn. */
  turnRate?: number;
  /** By default the skull tip tracks the look target. Upright skulls can instead follow the gait and body yaw. */
  headAim?: 'target' | 'gait';
  /** Arm style when the gait profile does not say 'carry'. */
  armStyle: ArmStyle;
  /** Which carry each locomotion state uses; absent = no held weapon. */
  carries?: { walk: CarryName; run: CarryName; fire: CarryName };
  /** The held prop, if any. `gripReach` (m, default 0) seats the prop's grip
   *  that far PAST the wrist along the forearm — the rig's hand joint is the
   *  WRIST (forearm tail), so a character whose fist is a long hand bone (the
   *  ogre's 0.15 m, fist centred at its midpoint) otherwise holds the handle
   *  inside its forearm. The soldier's short hand never showed it.
   *  `foreHand` (prop-local, like carry.ts GUN_GRIP) replaces the shared
   *  fore-end as the support hand's target: the juggernaut's chaingun is held
   *  by its top carry handle (make-juggernaut-chaingun.ts). */
  prop?: { url: string; scale?: number; gripReach?: number; foreHand?: Vec3;
    /** The hand bone lies along the forearm while the prop is held (motion.ts
     *  carry block) instead of keeping its rest hang: a two-handed hilt held
     *  HIGH needs the fist round the grip, not dangling off the wrist. Absent
     *  = the rest hang every gun carry was tuned with. */
    fistOnGrip?: boolean;
    /** Gun-local muzzle (metres before `scale`, +z forward). Absent = the
     *  shared GUN_GRIP.muzzle (0.41 m out, the enemy shotgun's): a short gun
     *  (the deadeye's pistol) needs its own, or its rounds and flash start in
     *  the air 30 cm past the barrel. */
    muzzle?: Vec3 };
  /** A RANGED enemy: the game gives it the soldier's shooting brain
   *  (enemy-mind.ts makeSoldierMind) with this weapon's tuning, and its
   *  onFire spawns enemy rounds. Absent = melee. A prop alone does not make a
   *  shooter — the ogre's chainsaw is a prop with carries. */
  gunner?: { weapon: GunnerWeapon };
  /** A gunner that fires from its BODY, not from a held prop (the teratoma spits from its mouth): the round leaves
   *  from rig point `from` plus `offset` (body-local metres: +x left, +y up, +z forward, turned by the body's yaw),
   *  heading the way the body faces. It needs no prop, no carries and no right arm. Absent = the held gun's muzzle. */
  spit?: { from: GaitJointName; offset: Vec3 };
  /** THE HAND A THROWN FIREBALL BUILDS IN (ember-ball.ts): the bone it rides, where in the palm it lies (rest-pose metres
   *  from the bone's head), its size, and the phase of the throw it starts at. Drawn only; `spit` is where it leaves. */
  palm?: { bone: string; at: Vec3; size: number; from: number };
  /** A two-gun body's LEFT muzzle (the tallow's cannons): a shot the mind tags `fireSide: 'L'` leaves here, the rest
   *  from `spit`. */
  spitL?: { from: GaitJointName; offset: Vec3 };
  /** PER-CHARACTER GORE (gore-tuning.ts): bigger gun craters, a heavier impact gout and flesh bits thrown off the
   *  hit. Absent = the shared look exactly. */
  gore?: GoreTuning;
  /** A KIT EYE THAT POPS (kit-eye.ts, webgpu/game-kit-eye.ts): a gun hit in it hangs it out on a stalk, the next hit
   *  or death snaps it off. Absent = no eye damage beyond craters. */
  eye?: KitEyeSpec;
  /** A CHARGER: its 'shove' contact is the charge's hit (VITALS.chargeHit). With a `gunner` the game gives it the
   *  warbull mind (enemy-mind.ts makeWarbullMind), the bull charge (charge.ts) over its gunner brain and a brawl once
   *  disarmed; the Mauler's own mind (makeMaulerMind) charges on MAULER_CHARGE. */
  charger?: boolean;
  /** HUNTING: once it is after the player and further off than `beyond` (m), it goes at `speed` (m/s), picking up at
   *  `accel` (m/s²). Its steps must be able to keep up (motion/sprint-step.ts). Absent = it hunts at `cruise`. */
  hunt?: { speed: number; accel: number; beyond: number };
  /** Selects an enemy-specific melee mind and matching motion, including
   *  the Mauler's rake. Absent means the zombie's unarmed swing. */
  melee?: { kind: 'sword' | 'bite' | 'stab' | 'slam' | 'rake' };
  /** A JOYSTICK on the body's `hem` (the gamer, characters/gamer.blob): motion.ts adds joystick.ts's jiggle to
   *  the `hem` target, hard while he attacks and a faint twitch otherwise. Absent: `hem` is cloth or a hung mass. */
  joystick?: JoystickSpec;
  /** A RIGID FRAME (the cerebrax): while it stands, the trunk's joints (pelvis, hips, spine, chest, clavicles,
   *  shoulders) are pinned to their pose targets (MotionFrame.posePins), so the Verlet rig cannot tug them. Its legs
   *  are 2.7 m long: their length constraints dragged the hip and shoulder points 20-27 cm off the frame each stride,
   *  and the kit's legs (thigh / upperarm frames) slid out of their socket balls on the frame (pelvis). */
  rigidFrame?: boolean;
  /** A hit makes the flesh QUIVER (flesh-jiggle.ts): the game shoves, distorts and squashes the `pelvis` flesh about
   *  each hit and shoves the `skull` bone (the kit on the flesh) with the whole mass. For a rigidFrame body, whose rig
   *  flinch moves nothing. */
  fleshJiggle?: FleshJiggleSpec;
  /** An ARM THAT IS A WEAPON (the butcher's grafted axe): the zombie's mind and
   *  swing, but every swing is thrown with this arm (brain.ts swingSide), and a
   *  hit in reach does `damage` instead of the zombie's bite (player-vitals.ts
   *  VITALS.zombieBite). Unlike `melee` there is no held prop: the weapon is kit
   *  on the arm, so the arm's own swing carries it. */
  armWeapon?: { side: 'L' | 'R'; damage: number; hookScale?: { pitch: number; yaw: number } };
  /** A THROWER (the imp): the zombie's mind and claws up close, and at range a wind-up and an overhand throw of a
   *  fireball (fireball.ts, enemy-mind.ts makeImpMind) that leaves from `spit` (the hand). 'volley' (the tallow): both
   *  arm-cannons braced level and four fireballs, right and left in turn, from `spit` and `spitL`
   *  (enemy-mind.ts makeTallowMind). */
  throws?: 'fireball' | 'volley';
  /** A SOFT target: any bullet or blast hit kills it outright (the game
   *  forces the collapse on the first hit). The cultist is soft; the zombie
   *  and soldier soak hits and exist to show off the gore. Burns do not count
   *  (owner playtest 2026-09-24). */
  soft?: boolean;
  /** TOUGHNESS: divides what each kind of hit adds to the collapse meter (collapse.ts CollapseToughness), so a big
   *  body soaks more hits before it goes down. Absent: the shared rule (a zombie drops to one point-blank double). */
  toughness?: CollapseToughness;
  /** Hit reactions: 'soldier' = the soldier's stagger (arms thrown open,
   *  full flail, the hunch; soldier-stagger.ts) instead of the zombie's
   *  lurch/shudder. The soldier always has it. */
  staggerStyle?: 'soldier';
  /** PLATE ARMOUR that absorbs rounds (plate-armor.ts), and the regional
   *  injury thresholds for the flesh once a plate is off (soldier-damage.ts).
   *  Also makes him stagger-resistant: pellets never stagger him. Absent =
   *  the soldier's visual-only plates and thresholds. The juggernaut's. */
  armor?: { spec: ArmorSpec; injury: SoldierInjuryTuning;
    /** The plate whose shedding DISARMS him: the held prop drops and the
     *  ranged mode ends (the warbull's launcher). Absent = never. */
    disarmPlate?: string };
  /** The FULL flail's shape and timing (soldier-stagger fullOpen). Absent =
   *  the soldier's, exactly (SOLDIER_FLAIL). Angles in radians, body-local. */
  flail?: FlailTuning;
  /** CORPSE INTEGRITY for this character (0..1, collapse.ts braces): how much
   *  the falling body keeps its shape. Absent follows the live global knob. */
  corpseIntegrity?: number;
  /** The free physics death (collapse.ts) instead of an authored fall (death-fall.ts). The zombie's (owner
   *  2026-11-02: the five falls repeat in a crowd); the bodies built on his profile opt back out. */
  physicsDeath?: boolean;
  /** AGILE movement (motion/agile.ts): a hunched combat walk, a real run on long moves (soldier-pace.ts), starts and
   *  stops with weight, and a recoil that travels through the body. Absent = the measured march and its shuffle. */
  agile?: { walkSpeed: number; runSpeed: number };
  /** THE STALKER (motion/stalker.ts, stalk-brain.ts): runs on all fours, rears up to throw, and leaps. */
  stalker?: boolean;
  /** A stalker's own measurements and temper (kiln.ts); absent = the imp's (STALKER, STALK). */
  stalkerForm?: StalkerForm;
  stalkTuning?: StalkTuning;
  /** THE FLYER (motion/flyer.ts, flyer-brain.ts): flies at its own height, hurls itself at the player, and shatters when
   *  it dies (webgpu/game-flyer.ts). */
  flyer?: boolean;
  /** HOW THIS BODY BURNS (burn-behaviour.ts): absent fields take BURN_TIER_DEFAULT. */
  burn?: Partial<BurnTier>;
}

/** True for the soldier and his variants (MotionProfile.family). */
export function isSoldierFamily(profile: Pick<MotionProfile, 'family'> | null | undefined): boolean {
  return profile?.family === 'soldier';
}

/**
 * A GORE BODY takes a gun crater the way the zombie does: the wet red lip (torn-lips.ts wetLipWound) and, on its
 * head, the low lip that lets the skull show (head-burst.ts burstTuning.headLip). It is every body that is neither
 * on the soldier's damage model (the soldier family keeps its own soldierWound stain and stock lips) nor a soft
 * target (the cloth-robed cultists take decals). No profile at all is the zombie's, a gore body. This is a rule
 * about the BODY's flesh, so it is asked of the profile; the rules that belong to the zombie alone (the head split,
 * the pop) ask the character's name instead.
 */
export function isGoreBody(profile: Pick<MotionProfile, 'family' | 'soft'> | null | undefined): boolean {
  return !isSoldierFamily(profile) && !profile?.soft;
}

export function resolveBurnTier(profile: Pick<MotionProfile, 'burn'> | null | undefined): BurnTier {
  return { ...BURN_TIER_DEFAULT, ...(profile?.burn ?? {}) };
}

/**
 * Do the torso guards (rig.ts RigGuardSphere) apply to this profile? Only to an
 * UNARMED body: the zombie and the other bare-handed characters. Anything that
 * holds a prop or a gun, or carries one in a stance (the soldier family, the
 * cultist's tommy gun, the bride's sword guard, the ogre's chainsaw, the
 * juggernaut's chaingun, the warbull's launcher), puts its hands at or in front of
 * the torso on purpose, and a guard that keeps arms off the torso would fight the
 * authored pose and drag the prop off its grip.
 */
export function wantsTorsoGuards(profile: MotionProfile | null | undefined): boolean {
  // A quadruped's arms are its front legs: they swing under the brisket on
  // purpose, and the plants own them.
  return !profile || (!profile.family && !profile.carries && !profile.prop && !profile.gunner && !profile.melee
    && profile.armStyle !== 'foreleg');
}

export interface FlailTuning {
  /** Arm swing out to the side. */
  abduct: number;
  /** Rotation about the body's side axis per arm: + swings the hand BACK. */
  liftL: number;
  liftR: number;
  /** Where the hand ends up around the body (yaw from forward): 1.3 is out to
   *  the side, > pi/2 is behind the shoulder. */
  yawOut: number;
  /** The left arm follows the right after a beat (the soldier's). */
  lagL: boolean;
  /** Seconds to full throw, and the whole reaction. */
  riseSec: number;
  durationSec: number;
  /** Chest/neck/head thrown back this far at full throw (m); head x1.6. */
  arch: number;
}

/** The soldier's full flail — the numbers motion.ts shipped with. */
export const SOLDIER_FLAIL: FlailTuning = {
  abduct: 0.55, liftL: 0, liftR: -0.35, yawOut: 1.30, lagL: true, riseSec: 0.25, durationSec: 1.35, arch: 0,
};

/** How a character burns: how long it panics, how fast, how hard it flails, and whether fire kills it. */
export interface BurnTier {
  /** Seconds of panic + falter before the burn death, rolled per body. */
  panicSec: readonly [number, number];
  /** Cruise speed multiplier while panicking. */
  speed: number;
  /** Flail amplitude scale (0 = no arm flail). */
  flail: number;
  /** Fire kills this body when its clock ends. False: it panics, then carries on, alight. */
  dies: boolean;
  /** It dies on an authored BURN fall (death-fall.ts BURN_FALL_KINDS). False: its ordinary death. The
   *  burn falls are keyed for a biped: a quadruped whose rig reuses the humanoid joint names (the
   *  gorehound) passes canDeathFall and must opt out here. */
  fall: boolean;
}
export const BURN_TIER_DEFAULT: BurnTier = Object.freeze({ panicSec: [3, 6] as const, speed: 1.3, flail: 1, dies: true, fall: true });

const BURN_SOLDIER: Partial<BurnTier> = { panicSec: [2.5, 4.5], speed: 1.4 };
const BURN_HEAVY: Partial<BurnTier> = { panicSec: [5, 8], speed: 1.1, flail: 0.6, dies: false };
const BURN_BEAST: Partial<BurnTier> = { panicSec: [2.5, 4], speed: 1.4, flail: 0, fall: false };

export const ZOMBIE_PROFILE: MotionProfile = {
  name: 'zombie',
  gait: { walk: SHAMBLE, run: SHAMBLE },
  runBand: { from: Infinity, to: Infinity },
  cruise: WANDER_TUNING.speed,
  armStyle: 'reach',
  physicsDeath: true,
};

export const SOLDIER_PROFILE: MotionProfile = {
  name: 'soldier',
  burn: BURN_SOLDIER,
  family: 'soldier',
  gait: { walk: MARCH, run: RUN },
  // Cruise and the walk→run band come from the reference clips' implied
  // speeds (Task 1's sampling, for a 0.84 m leg):
  //   soldier-walk: freq 0.937 Hz, duty 0.63, travel 0.746 m → implied speed 1.12 m/s
  //   soldier-run (helmeted reference): freq 1.500 Hz, duty 0.28, travel 0.557 m → implied speed 2.97 m/s
  // The blend reaches the run near its measured speed.
  runBand: { from: 1.32, to: 3.02 },
  // CRUISE IS THE WALK CLIP'S SPEED, NOT THE RUN CLIP'S (fixed 2026-09-06).
  //
  // It was 3.2 — the RUN clip's implied speed, taken because both numbers came
  // out of the same clip sampling. But those are two different quantities:
  // runBand calibrates the walk->run BLEND, while cruise is what stepWander
  // actually MOVES the body at. Setting the wander speed from the run clip
  // made the soldier sprint everywhere at 2.8x the zombie's 1.15 m/s.
  //
  // Nothing in the lab could show it: the lab's hero is a treadmill driven by
  // forceSpeed and never wanders. In the GAME it was immediately obvious —
  // stepWander's arriveRadius is 0.4 m, which he crossed in 0.125 s, so he
  // overshot every target: past the standoff point into retreat range,
  // reverse, past it into advance range, reverse. The owner's description was
  // "running around the room like a chicken with his head cut off until he
  // gets stuck in a wall".
  //
  // 1.25, not the walk clip's own 1.12: motion-profile.test.ts pins
  // cruise > WANDER_TUNING.speed (1.15) — "a soldier moves faster than a
  // shambling zombie" — which is real design intent that the absurd 3.2
  // happened to satisfy. 1.25 keeps it, stays below runBand.from (1.32) so he
  // MARCHES rather than blending toward the run, and crosses the 1.5 m
  // standoff band in 1.2 s instead of half a second.
  cruise: 1.25,
  armStyle: 'carry',
  carries: { walk: 'low', run: 'chest', fire: 'aim' },
  turnRate: 7.5,
  // Combat only. `cruise` above stays the patrol walk.
  agile: { walkSpeed: 1.9, runSpeed: 3.1 },
  gunner: { weapon: 'shotgun' },
  prop: { url: '/assets/lab/soldier-shotgun.glb', scale: 1.2 },
};

/** The ogre: a heavy stomp, DRAGGING his chainsaw behind him one-handed (the
 *  Quake ogre's walk). The saw is a held PROP on the soldier's carry
 *  machinery (carry.ts): the right arm is rotated into the `drag` carry and
 *  the prop's grip locator seats on the right hand; `drag` is one-handed, so
 *  the left arm hangs free and swings. make-ogre-chainsaw.py builds the .glb
 *  on the shared GUN_GRIP locators. */
export const OGRE_PROFILE: MotionProfile = {
  name: 'ogre',
  burn: BURN_HEAVY,
  // One gait: an ogre does not break into a run (runBand never reached).
  gait: { walk: STOMP, run: STOMP },
  runBand: { from: Infinity, to: Infinity },
  // Slower than the zombie's 1.15 m/s cruise: he closes distance by being
  // unstoppable, not fast.
  cruise: 0.95,
  // Heavier than the soldier's 5.5; a touch under the zombie default feel.
  turnRate: 2.2,
  armStyle: 'carry',
  // `drag` in every state. The two-handed `saw` (belly height, bar across the
  // body) was the first pass; owner, 2026-09-22: "it doesnt make sense to
  // hold the chainsaw like a gun". There is no fire state (he does not shoot),
  // so `fire` only matters if a future attack drives carryOverride — and a
  // swing will want `saw` or its own two-handed raise.
  carries: { walk: 'drag', run: 'drag', fire: 'drag' },
  // 1.6: every prop-local length (and the grip locators) is 1/1.6 of world
  // (make-ogre-chainsaw.py's header). Dragged one-handed, the front hoop no
  // longer has to be in the left arm's reach (that capped the two-handed
  // hold at 1.45), and the longer bar is what lets the nose reach the floor.
  // gripReach 0.075: the fist prim sits at the MIDDLE of his 0.15 m hand bone
  // (ogre.blob `blob arm on hand at=0.50`); at 0 the handle rode inside his
  // forearm (owner, 2026-09-22: "its like in his arm").
  prop: { url: '/assets/lab/ogre-chainsaw.glb', scale: 1.6, gripReach: 0.075 },
};

/** The cultist: the zombie's reach and cruise on a GLIDE (gait.ts) — short
 *  low steps that stay inside his floor-length robe. */
export const CULTIST_PROFILE: MotionProfile = {
  ...ZOMBIE_PROFILE,
  physicsDeath: false,
  name: 'cultist',
  burn: BURN_SOLDIER,
  // Carry-style glide: the tommy gun owns the arms (gait.ts GLIDE_CARRY).
  gait: { walk: GLIDE_CARRY, run: GLIDE_CARRY },
  armStyle: 'carry',
  carries: { walk: 'low', run: 'low', fire: 'aim' },
  // scripts/model-cultist-smg.py -> cultist-smg.glb, on the shared GUN_GRIP
  // locators. gripReach: his fist is authored PAST the wrist (the palm at
  // foreArm 1.06, fingers from 1.12 — cultist.blob), so the grip seats 2 cm on.
  prop: { url: '/assets/lab/cultist-smg.glb', scale: 1.2, gripReach: 0.02 },
  // The tommy gun: the soldier's brain on SMG_TUNING (soldier-brain.ts) —
  // long bursts of single rounds instead of a one-barrel shotgun blast.
  gunner: { weapon: 'smg' },
  // Soft: two trigger pulls kill him, a close slug to the head pops it
  // (owner playtest 2026-09-24, second pass — one hit was too soft).
  soft: true,
  // His first hit staggers him the soldier's way: arms flung out and the aim
  // thrown off, or a hunch (owner, same pass).
  staggerStyle: 'soldier',
  // ...but NOT the soldier's slow opening (owner: "more dramatic — arms thrown
  // out and back"): both arms snap out and behind him in 0.07 s, the chest
  // arches, the head whips back, the gun is flung off target.
  flail: { abduct: 1.45, liftL: 1.2, liftR: 1.2, yawOut: 2.6, lagL: false, riseSec: 0.07, durationSec: 0.85, arch: 0.12 },
};

/** The juggernaut: the soldier's power-armoured chaingunner variant
 *  (docs/superpowers/specs/2026-09-25-juggernaut-design.md). A soldier-family
 *  member (family inherited), so every soldier system applies. Only what
 *  makes him a TANK differs: slower, heavier turn, never runs, and a
 *  hip-fired chaingun on CHAINGUN_TUNING (soldier-brain.ts). */
export const JUGGERNAUT_PROFILE: MotionProfile = {
  ...SOLDIER_PROFILE,
  name: 'juggernaut',
  agile: undefined,
  burn: BURN_HEAVY,
  // MARCH only: a tank does not sprint. runBand at Infinity keeps runWeight 0.
  gait: { walk: MARCH, run: MARCH },
  runBand: { from: Infinity, to: Infinity },
  // Spec table: ~0.9 m/s against the soldier's 1.25. Under the zombie's 1.15
  // on purpose: he closes by being unstoppable, not fast (the ogre's 0.95).
  cruise: 0.9,
  // Spec table: ~1.8 rad/s against the soldier's 5.5. The slow sweep IS the
  // dodge: a strafing player outruns his aim.
  turnRate: 1.8,
  // One hold for everything (carry.ts `heavy`): the gun never leaves the hip.
  carries: { walk: 'heavy', run: 'heavy', fire: 'heavy' },
  // scripts/make-juggernaut-chaingun.ts. Scale 1.45: muzzle ~0.6 m past the
  // grip, a gun sized to a 2.3 m man; the `heavy` solve used this scale.
  // foreHand: the TOP CARRY HANDLE, prop-local (the .glb's Fore_Hand node).
  prop: { url: '/assets/lab/juggernaut-chaingun.glb', scale: 1.45, foreHand: [0, 0.110, 0] },
  gunner: { weapon: 'chaingun' },
  // Plates that stop rounds until shot off, tougher flesh under them, and no
  // pellet staggers (spec, "Damage").
  armor: { spec: JUGGERNAUT_ARMOR, injury: JUGGERNAUT_INJURY_TUNING },
};

/** Same heavy grip and march. Only the dome protects flesh, leaving the face open. */
export const CHAINGUNNER_PROFILE: MotionProfile = {
  ...JUGGERNAUT_PROFILE,
  name: 'chaingunner',
  prop: { ...JUGGERNAUT_PROFILE.prop!, url: '/assets/lab/chaingunner-chaingun.glb' },
  armor: {
    spec: {
      plates: [{ id: 'helmet', bones: ['skull'], hp: 8,
        region: { center: [0, 2.204, -0.035], radius: 0.169 } }],
      blastPlateDamage: 10,
    },
    injury: JUGGERNAUT_INJURY_TUNING,
  },
};

/** The warbull: the cyber-minotaur (docs/superpowers/specs/2026-09-27-
 *  warbull-design.md). A soldier-family member, so the soldier's regional
 *  injury, collapse and footwork apply (his bones carry the soldier's names;
 *  warbull-blob.test.ts pins it). A heavy STOMP (the ogre's gait), a slow
 *  turn, and a one-handed gun-arm LAUNCHER on ROCKET_TUNING: the arm hangs
 *  it forward-down while he walks (`launcherLow`) and raises it level to
 *  fire (`launcher`), so the raise itself is part of the telegraph. */
export const WARBULL_PROFILE: MotionProfile = {
  ...SOLDIER_PROFILE,
  name: 'warbull',
  agile: undefined,
  burn: BURN_HEAVY,
  gait: { walk: STOMP, run: STOMP },
  runBand: { from: Infinity, to: Infinity },
  // Under the juggernaut's 0.9: at 2.4 m he covers ground by stride, and the
  // charge (Task 6) is where his speed lives.
  cruise: 0.85,
  // The slowest turn in the roster: a strafing player outruns his aim, and
  // a charge that commits to a line is the point.
  turnRate: 1.6,
  carries: { walk: 'launcherLow', run: 'launcherLow', fire: 'launcher' },
  // scripts/make-warbull-launcher.ts (the reference plate's cannon). Scale
  // 1.6: the casing swallows his fist and the lower forearm, the muzzle
  // ~0.78 m past the grip.
  // gripReach 0.05: his palm prim sits 0.3 along a 0.17 m hand bone
  // (warbull.blob `blob arm on hand at=0.30`), so the grip (and the casing
  // built round it) seats in the fist, not at the wrist.
  prop: { url: '/assets/lab/warbull-launcher.glb', scale: 1.6, gripReach: 0.05 },
  gunner: { weapon: 'rocket' },
  // Plates on the machinery only (plate-armor.ts WARBULL_ARMOR); shooting
  // the launcher off disarms him (spec, "Disarm").
  armor: { spec: WARBULL_ARMOR, injury: WARBULL_INJURY_TUNING, disarmPlate: 'launcher' },
  // The bull charge up close, and the brawl once disarmed (spec, "Melee").
  charger: true,
};

/** The twinhead (characters/twinhead.blob): a two-headed strogg conversion
 *  with a cannon for a right forearm and an impaling spike for a left. NOT a
 *  soldier-family member: his torso, arms and heads are bare meat, so he is
 *  a GORE BODY (isGoreBody) and takes the zombie's wet craters; the machine
 *  legs are his kit. The warbull's STOMP and one-handed launcher carries (the
 *  cannon hangs forward-down on the walk and comes up level to fire), on
 *  ROCKET_TUNING for now. The spike's melee mind is a follow-up: today he
 *  shoots, and the spike is his silhouette. */
export const TWINHEAD_PROFILE: MotionProfile = {
  ...ZOMBIE_PROFILE,
  physicsDeath: false,
  name: 'twinhead',
  gait: { walk: STOMP, run: STOMP },
  runBand: { from: Infinity, to: Infinity },
  // Between the warbull (0.85) and the zombie (1.15): heavy machine legs.
  cruise: 0.95,
  turnRate: 2.0,
  carries: { walk: 'launcherLow', run: 'launcherLow', fire: 'launcher' },
  // The cannon is KIT (assets-source/twinhead-kit/, rigid on forearm.r), so
  // it is on his arm in every view; this prop is only the aim frame — a
  // .glb of the three empties (GunRoot/Grip_Hand/Muzzle/Fore_Hand), no mesh.
  // Scale 1.12 is the one the kit cannon was seated with (Grip_Hand on the
  // wrist), so the prop's Muzzle lands on the barrel's mouth, 0.55 m out.
  prop: { url: '/assets/lab/twinhead-cannon.glb', scale: 1.12 },
  gunner: { weapon: 'rocket' },
};

/** The butcher (characters/butcher.blob): a zombie conversion on digitigrade
 *  machine legs with an axe grafted on in place of the right hand. Still the
 *  zombie's mind and reaching arms (it reads as a zombie first); the legs make
 *  it FAST, which is most of what makes it more dangerous than the base. */
export const BUTCHER_PROFILE: MotionProfile = {
  ...ZOMBIE_PROFILE,
  physicsDeath: false,
  name: 'butcher',
  burn: BURN_HEAVY,
  gait: { walk: PROWL, run: PROWL },
  // 1.45 against the zombie's 1.15 (WANDER_TUNING.speed): it closes distance.
  cruise: 1.45,
  // The axe is on the RIGHT forearm (kit foreArm.r|blade). 25 is two and a half
  // zombie bites (VITALS.zombieBite 10), over the bride's sword (swordHit 15).
  armWeapon: { side: 'R', damage: 25 },
};

/** The flayer (characters/flayer.blob): the second zombie conversion, gaunt and
 *  flayed, with a saw-sickle grafted on for the LEFT hand and a visored
 *  helmet. The butcher's skeleton, legs and PROWL; quicker and a little less
 *  brutal per hit. */
export const FLAYER_PROFILE: MotionProfile = {
  ...BUTCHER_PROFILE,
  name: 'flayer',
  gait: { walk: PROWL_QUICK, run: PROWL_QUICK },
  // 1.55: lighter and quicker than the butcher, on a 2.0 Hz prowl to keep the
  // stride inside the leg's sweep (gait.ts PROWL_QUICK; butcher-blob.test.ts).
  cruise: 1.55,
  // The sickle is on the LEFT forearm (kit foreArm.l|blade). 20: a lighter
  // blade than the butcher's axe (25), still twice a bite.
  armWeapon: { side: 'L', damage: 20 },
};

/** The deadeye (characters/deadeye.blob): the third zombie conversion, a
 *  gunslinger with a little pistol, an optic over one eye and a bandolier.
 *  A RANGED enemy on the soldier's brain (PISTOL_TUNING: aimed singles and the
 *  odd double tap from mid range), a two-handed grip, the butcher's legs. Not
 *  soldier family: bare flesh, a gore body like the twinhead. */
export const DEADEYE_PROFILE: MotionProfile = {
  ...ZOMBIE_PROFILE,
  physicsDeath: false,
  name: 'deadeye',
  burn: BURN_SOLDIER,
  gait: { walk: PROWL_CARRY, run: PROWL_CARRY },
  // Slower than the butcher: he walks to a range and holds it.
  cruise: 1.3,
  turnRate: 2.6,
  carries: { walk: 'pistolLow', run: 'pistolLow', fire: 'pistol' },
  // The pistol is a PROP (it follows the aim and drops on death), sculpted by
  // assets-source/deadeye-kit/make_pistol.py to the shared grip contract
  // (GUN_GRIP.gripHand). gripReach 0: his fist orb is centred ON the wrist
  // (deadeye.blob `blob arm on foreArm at=1.00`). The muzzle is the pistol's
  // own, 0.112 m out (not the shotgun's 0.41).
  // foreHand: the support hand CUPS the gun hand (a two-handed pistol grip),
  // its wrist 5 cm to the gun's left (+x), a little under and behind the
  // grip: the two fist orbs (r 0.060) overlap like clasped hands.
  prop: { url: '/assets/lab/deadeye-pistol.glb', scale: 1, gripReach: 0, muzzle: [0, 0.002, 0.112], foreHand: [0.050, -0.090, -0.085] },
  gunner: { weapon: 'pistol' },
};

/** The venus (characters/venus.blob): a heavy biomech woman whose forearms end in sculpted talon gauntlets
 *  (assets-source/venus-kit/). Her attack is the zombie mind's unarmed swing (enemy-mind.ts makeZombieMind): with
 *  talons on the hands it reads as a rake, so no new mind is needed. Unarmed, so the zombie's reaching arms and its
 *  torso guards; a gore body. What is hers is the weight: the warbull's STOMP (a slow cadence, a clear
 *  lift-and-plant) at a cruise between the twinhead's machine legs (0.95) and the warbull (0.85), and a slow turn. */
export const VENUS_PROFILE: MotionProfile = {
  ...ZOMBIE_PROFILE,
  physicsDeath: false,
  name: 'venus',
  gait: { walk: STOMP, run: STOMP },
  cruise: 0.9,
  turnRate: 2.0,
};

/** The tallow (characters/tallow.blob): a corpulent walking rendering vat whose forearms have grown into cannons
 *  (assets-source/tallow-kit/). The heaviest biped: the venus's STOMP (with reach arms, TALLOW_STOMP) at a slower cruise, and the slowest
 *  turn in the roster short of the cerebrax, so a running player can get behind him, where the boiler is. At range
 *  he braces both cannons level and fires a VOLLEY of burning tallow, right and left in turn (enemy-mind.ts
 *  makeTallowMind, the imp's fireball from each muzzle: the hand bones' tails). Up close the zombie mind's swing is a
 *  club with a cannon. */
export const TALLOW_PROFILE: MotionProfile = {
  ...ZOMBIE_PROFILE,
  physicsDeath: false,
  name: 'tallow',
  burn: BURN_HEAVY,
  // The STOMP with reach arms (gait.ts TALLOW_STOMP): on STOMP's carry arms the brace never moved them.
  gait: { walk: TALLOW_STOMP, run: TALLOW_STOMP },
  cruise: 0.7,
  turnRate: 1.6,
  throws: 'volley',
  // handTip is each muzzle's lip (make_cannons.py: the bore ends at forearm t 1.56, where the 0.246 m hand bone's tail
  // falls); 4 cm on clears the brake.
  spitL: { from: 'handTipL', offset: [0, 0, 0.04] },
  spit: { from: 'handTipR', offset: [0, 0, 0.04] },
};

/** The gorehound (characters/gorehound.blob): a heavy biomech quadruped. Its
 *  arms are its front legs, walked by GOREHOUND's 'foreleg' style and planted
 *  like feet. Melee, unarmed: the zombie mind closes and swings, which on
 *  this body is a lunge with the maw (attack.ts). Faster than the zombie
 *  (1.15 m/s) and quick to turn: a hound runs you down. */
export const GOREHOUND_PROFILE: MotionProfile = {
  ...ZOMBIE_PROFILE,
  physicsDeath: false,
  name: 'gorehound',
  burn: BURN_BEAST,
  gait: { walk: GOREHOUND, run: GOREHOUND },
  runBand: { from: Infinity, to: Infinity },
  cruise: 1.3,
  turnRate: 3.0,
  armStyle: 'foreleg',
  melee: { kind: 'bite' },
};

/** The gutcrawler (characters/gutcrawler.blob): a giant naked grub with a man's chest, arms and staring head on the
 *  front, hauling itself on its two arms (CRAWL_DRAG, the body wave writhing the rear rings). It cannot bite or leap:
 *  it REARS its front half off the floor and SLAMS it down on you, star snout first (hound-attack.ts 'slam',
 *  GUTCRAWLER_TUNING). Slow and heavy. */
export const GUTCRAWLER_PROFILE: MotionProfile = {
  ...ZOMBIE_PROFILE,
  physicsDeath: false,
  name: 'gutcrawler',
  burn: BURN_BEAST,
  gait: { walk: CRAWL_DRAG, run: CRAWL_DRAG },
  runBand: { from: Infinity, to: Infinity },
  cruise: 0.75,
  turnRate: 1.8,
  armStyle: 'foreleg',
  melee: { kind: 'slam' },
};

/** The gibbet (characters/gibbet.blob): a cage of bone-metal on four long
 *  legs with meat slung inside. Walks on GIBBET_STALK. Two attacks (owner's
 *  pick, 2026-10-22): up close it rears and STABS with both spiked front
 *  legs; at range it SQUIRTS a lobbed glob of bile from the sac's drip
 *  (hound-attack.ts, bile.ts, enemy-mind.ts makeGibbetMind). */
export const GIBBET_PROFILE: MotionProfile = {
  ...ZOMBIE_PROFILE,
  physicsDeath: false,
  name: 'gibbet',
  gait: { walk: GIBBET_STALK, run: GIBBET_STALK },
  runBand: { from: Infinity, to: Infinity },
  cruise: 1.1,
  turnRate: 2.4,
  armStyle: 'foreleg',
  melee: { kind: 'stab' },
  // The sac's drip: the hem tail is the sac's bottom (gibbet.blob), the teat
  // hangs ~0.2 m below it; the glob leaves from its tip.
  spit: { from: 'hem', offset: [0, -0.20, 0.02] },
};

/** THE CHAIR (characters/chair.blob): a throne with a man fused into it,
 *  walked on four legs (CHAIR_WADDLE). It uses the hound's mind
 *  (hound-attack.ts): the BITE is the sitter throwing his head and shoulders
 *  forward out of the backrest at you, and the POUNCE is the chair rearing
 *  onto its back legs and lurching forward to come down on you, front claws
 *  first. Heavy and slow to turn. */
export const CHAIR_PROFILE: MotionProfile = {
  ...ZOMBIE_PROFILE,
  physicsDeath: false,
  name: 'chair',
  gait: { walk: CHAIR_WADDLE, run: CHAIR_WADDLE },
  runBand: { from: Infinity, to: Infinity },
  cruise: 0.9,
  turnRate: 1.8,
  armStyle: 'foreleg',
  melee: { kind: 'bite' },
};

/** THE GAMER (characters/gamer.blob): the chair's boss variant, a swollen
 *  man fused into a gaming chair, plugged in, both hands on a joystick that
 *  grows out of his gut. The chair's waddle and the hound's mind (his head
 *  thrown off the headrest; the whole rig rearing), slower and heavier: at
 *  1.3x the chair's size there is more of him to chew through. Through every
 *  attack he works the joystick (joystick.ts). */
export const GAMER_PROFILE: MotionProfile = {
  ...CHAIR_PROFILE,
  name: 'gamer',
  cruise: 0.75,
  turnRate: 1.4,
  // He works the stick as he attacks, 5 cm of throw at the grip; and twitches it
  // the whole time, he never stops playing. Eyeballed.
  // The knob breathes on a slow 3.2 s breath and throbs through an attack (joystick.ts joystickSwell).
  joystick: { amp: 0.05, idle: 0.012, swell: { period: 3.2 } },
};

/** The teratoma (characters/teratoma.blob): a cacodemon-style floater. It HOVERS (no legs; the gait is the root's
 *  heave and drift) and SPITS: the warbull's slow rocket, launched from its maw (`spit`), is its fireball, dodgeable at
 *  9 m/s and bursting through the dynamite path. A gore body like the zombie. The soldier's shooting brain gives it
 *  range-keeping and a fire cadence; a real flying mind (altitude, strafing over cover) is a follow-up. */
export const TERATOMA_PROFILE: MotionProfile = {
  ...ZOMBIE_PROFILE,
  physicsDeath: false,
  name: 'teratoma',
  gait: { walk: HOVER, run: HOVER },
  runBand: { from: Infinity, to: Infinity },
  // A slow drift up close, where its fireballs are the threat; from farther off it comes on (owner, 2027-01-01: "they
  // take forever to start attacking"). It fires from wherever it first sees the player (webgpu/floater-attack.ts).
  cruise: 1.1,
  hunt: { speed: 2.4, accel: 4, beyond: 5.5 },
  turnRate: 2.2,
  armStyle: 'swing',
  gunner: { weapon: 'rocket' },
  // The maw's centre: pelvis is the ball's centre (teratoma.blob `root pelvis at 1.45`), the gullet sits 0.19 below it,
  // and the lips' fronts are at z ~0.57; 0.62 launches the round just clear of the teeth.
  spit: { from: 'pelvis', offset: [0, -0.19, 0.62] },
  // VISCERAL HITS (owner, test arena 2026-10-24: "a giant meatball ... not as satisfying as I would have thought").
  // The shared craters are sized for a man (pellet 5.5 cm, slug 16 cm), pock marks on a ball 1.2 m across. x2.2:
  // a pellet bites 12 cm, a slug 35 cm, deep enough to notch the outline from the side and gouge the face. The gout
  // is 2.5-3x the droplets, bigger and faster (the slug's owner-tuned near-stationary gout is kept slow-ish at x3 of
  // 0.2-0.5 m/s), and every hit tears meat off: a pellet throws 2 bits one time in three (a volley of them adds up),
  // a slug 6-9 big ones. The body turns to face its target, so most bites land on the face; one off-centre of the
  // ball as the shooter sees it notches the outline.
  // THE EYE POPS (owner, 2026-10-24: "damage effects to the eye, like the eyeball popping out"). The kit eyeball
  // (centre 0.175 above and 0.40 in front of the ball's centre, r 0.135, assets-source/teratoma-kit) is hidden and an
  // SDF eyeball in its yellow hangs out on a stalk drawn 1.4x the zombie's (EYE_STALK: 0.20 m, a thick nerve) from the eye's front: it
  // dangles in front of the mouth. At 2x it hung below the chin, hidden behind the gun (arena look).
  eye: { offset: [0, 0.175, 0.40], radius: 0.135, material: 'cacoeye', iris: [1.0, 0.55, 0.02], popRadius: 0.10, stalkScale: 1.4 },
  // BEEFIER (owner 2026-10-27: "the teratomas are too easy to kill — they should be beefier and take more hits"; Doom's
  // cacodemon soaks several shotgun blasts). On the shared meter (collapse.ts: pellet 0.055, slug 0.13, threshold 0.8)
  // one point-blank double (20 pellets, all on the ball at 3 m and at 8 m) dropped it, a single barrel took 2 and a
  // slug 7 (arena, measured). /4.5 on pellets: a full double adds 1.1/4.5 = 0.244, so 3 leave it at 0.73 and the
  // 4th drops it (7 single barrels). /1.75 on slugs (and on non-gibbing blast credit): 0.074 each, 11 slugs; the slug
  // stays the weaker round per trigger pull, as it is on every body. A shot-off arm counts /4.5 like the pellets
  // that took it. Dynamite still gibs it: the gib rule is damage vs GIB_THRESHOLD, which never reads the meter.
  toughness: { pellet: 4.5, blast: 1.75, sever: 4.5 },
  gore: {
    craterScale: 2.2,
    blood: {
      pellet: { countMul: 2.5, sizeMul: 1.35, coneScale: 1.25, speedMul: 1.4 },
      slug: { countMul: 3, sizeMul: 1.4, coneScale: 1.35, speedMul: 3 },
    },
    chunks: {
      // Sized to read at fighting range: at x1.6 a slug's bits (5-8 cm) were specks at 4.5 m (arena look, 2026-10-24).
      pellet: { count: [0.35, 2], scale: 1.3 },
      slug: { count: [6, 9], scale: 2.2 },
    },
  },
};

/** The homunculus (characters/homunculus.blob): a burning skull that drifts, flares and hurls itself at the player. A FLYER:
 *  flyer-brain.ts moves it and motion/flyer.ts places it; the gait below is never drawn. */
export const HOMUNCULUS_PROFILE: MotionProfile = {
  ...ZOMBIE_PROFILE,
  physicsDeath: false,
  name: 'homunculus',
  gait: { walk: HOVER, run: HOVER },
  runBand: { from: Infinity, to: Infinity },
  cruise: 2.6,
  // It has to be looking down its line by the time it goes.
  turnRate: 9,
  armStyle: 'swing',
  flyer: true,
  // FRAGILE. On the shared meter (pellet 0.055, slug 0.13, threshold 0.8) three pellets of a shell's ten end it
  // (0.055 / 0.2 = 0.275 each, less with range: pellet-falloff.ts), or any one slug or blast that reaches it.
  toughness: { pellet: 0.2, blast: 0.15 },
};

/** The imp (characters/imp.blob): a gaunt hunched demon on the butcher's digitigrade legs that THROWS FIREBALLS.
 *  A STALKER: motion/stalker.ts places his whole body (all fours, reared up, leaping) and stalk-brain.ts decides; the
 *  gait below only keeps the ordinary walk's state warm, and `cruise` is his idle wander. The fireball builds in his right palm and leaves from it. */
export const IMP_PROFILE: MotionProfile = {
  ...ZOMBIE_PROFILE,
  name: 'imp',
  gait: { walk: IMP_PROWL, run: IMP_PROWL },
  cruise: 1.25,
  turnRate: 8.5,
  stalker: true,
  throws: 'fireball',
  // It leaves from the hand bone's tail (handTipR), the middle of the clawed hand; a few cm on clears the claws.
  spit: { from: 'handTipR', offset: [0, 0, 0.04] },
  // assets-source/imp-kit/clawed_hand.py's frame: 85 mm down the hand, 72 mm out of the palm.
  palm: { bone: 'hand.r', at: [0.045, -0.101, 0.012], size: 1, from: 0.05 },
};

/** The kiln (characters/kiln.blob): the imp's heavy brother. The same stalker body and brain on his own numbers
 *  (kiln.ts): he walks upright, and goes down on his hands only to rush or leap. */
export const KILN_PROFILE: MotionProfile = {
  ...IMP_PROFILE,
  name: 'kiln',
  cruise: 1.1,
  turnRate: 6,
  // A third bigger hand. The fire starts when he has it in his belly (KILN_FORM.throwR).
  palm: { bone: 'hand.r', at: [0.058, -0.135, 0.005], size: KILN_BALL.size, from: 0.15 },
  stalkerForm: KILN_FORM,
  stalkTuning: KILN_STALK,
  // Twice the meat: about two point-blank doubles where the imp takes one.
  toughness: { pellet: 1.8, blast: 1.3, sever: 1.5 },
};

/** THE CEREBRAX (characters/cerebrax.blob): a boss, a huge brain clamped into a harness on four long spider legs, a
 *  chaingun slung under its face. It walks on CEREBRAX_STRIDE (the gibbet's four-beat stalk, spider-kneed) and shoots
 *  through the soldier's brain on the juggernaut's CHAINGUN_TUNING: long sweeping bursts from a long range, no strafing,
 *  the sweep a slow turn a running player can outrun. The gun fires from the body (`spit`), not a held prop. The brain
 *  PULSES on the `swell` morph (joystick.ts joystickSwell) with no joystick throw (no `hem` bone); a shot quivers it (fleshJiggle). */
export const CEREBRAX_PROFILE: MotionProfile = {
  ...ZOMBIE_PROFILE,
  physicsDeath: false,
  name: 'cerebrax',
  gait: { walk: CEREBRAX_STRIDE, run: CEREBRAX_STRIDE },
  runBand: { from: Infinity, to: Infinity },
  // Slow and heavy: its legs are long, so it covers ground anyway; the gun is the threat.
  cruise: 0.9,
  // The chaingun's sweep is the body's turn (CHAINGUN_TUNING.sweepFire), so this is how fast its fire chases you.
  turnRate: 1.1,
  armStyle: 'foreleg',
  gunner: { weapon: 'chaingun' },
  // The under-barrel's muzzle (assets-source/cerebrax-kit/make_gun.py prints it: blob (0, 0.77, 1.43), hung under the tilted brain's face), body-local
  // from the hips' rig point (compiled (0, 1.504, 0)), plus 5 cm so the round leaves clear of the barrels.
  spit: { from: 'pelvis', offset: [0, -0.734, 1.48] },
  // One welded frame: the brain, harness and leg sockets never move against each other (MotionProfile.rigidFrame).
  rigidFrame: true,
  // A slow breath (owner: "visibly pulse or throb"): the lobes swell 2.5-5% over 1.6 s.
  joystick: { amp: 0, idle: 0, swell: { period: 1.6 } },
  // A shot QUIVERS the brain (owner: "more violent and distorted"): the struck lobes shove 9 cm and squash 18%, out of
  // step with each other, at 7 Hz; the whole brain shoves 2.5 cm in its clamp (1.8 cm clearance plus the band's lip).
  // Gone in ~0.7 s. The face takes a third of the local shove so its kit eyes and teeth stay seated.
  fleshJiggle: { amp: 0.09, bulk: 0.025, freq: 7, decay: 0.16, reach: 0.45, squash: 0.18, calm: 0.35, calmReach: 0.35 },
  // A BOSS soaks: twice the teratoma's meter divisors. Dynamite still gibs through GIB_THRESHOLD.
  toughness: { pellet: 9, blast: 3.5, sever: 9 },
  // Craters and gouts sized for a 1.3 m brain, like the teratoma's ball (its numbers, a little bigger).
  gore: {
    craterScale: 2.4,
    blood: {
      pellet: { countMul: 2.5, sizeMul: 1.35, coneScale: 1.25, speedMul: 1.4 },
      slug: { countMul: 3, sizeMul: 1.4, coneScale: 1.35, speedMul: 3 },
    },
    chunks: {
      pellet: { count: [0.35, 2], scale: 1.4 },
      slug: { count: [6, 9], scale: 2.4 },
    },
  },
};

/** The bride: a slow STALK in a high sword guard; the point trails on the
 *  run. Melee only — the sword mind (enemy-mind.ts) swings it. */
export const BRIDE_PROFILE: MotionProfile = {
  name: 'bride',
  gait: { walk: STALK, run: RUN },
  // She breaks into a run only to close a long gap.
  runBand: { from: 1.6, to: 3.0 },
  cruise: 1.1,
  turnRate: 3.5,
  armStyle: 'carry',
  carries: { walk: 'swordGuard', run: 'swordTrail', fire: 'swordGuard' },
  // Scale 1 (the 1.42 m Blender sword as modelled): the guard's point clears
  // her head by 0.86 m and the trail's rides 0.21 m off the floor, so nothing
  // forces a shrink. fistOnGrip: held HIGH, her fist must close round the
  // grip instead of hanging off the wrist (motion.ts). gripReach 0.04 is the
  // fist centre — the middle of her 0.08 m hand bone, where the fist prim sits
  // (bride.blob `blob arm on hand at=0.45`), with the flesh cuff running on
  // ~13 cm past the wrist into the hilt. Measured fist-to-grip on the rig:
  // 0.03 -> 0.9 / 1.7 cm (guard / trail), 0.04 -> 0.8 / 0.9, 0.05 -> 1.6 / 0.8.
  prop: { url: '/assets/lab/bride-sword.glb', scale: 1, gripReach: 0.04, fistOnGrip: true },
  melee: { kind: 'sword' },
};

/** The goblin, carrying the PLAYER'S shotgun (goblin refinement phase 3, owner decision 2 of 2026-10-01: "it holds the
 *  player's weapons"; THIN FIRST PASS, 2026-10-02: one weapon, one stance, on the zombie's legs). Everything here is
 *  the soldier's held-gun machinery (carry.ts, held-prop.ts) pointed at the goblin's rig; phase 4 replaces the gait.
 *
 *  THE PROP. `shorty-double.glb` is the first-person shotgun, and it already carries `Grip_Hand` (0, -0.074, -0.074)
 *  and `Fore_Hand` (0, -0.045, 0.155) at exactly carry.ts's GUN_GRIP locators, so no third-person model is needed.
 *  Its muzzle nodes sit at z 0.318 against GUN_GRIP.muzzle 0.41 (the soldier's longer gun); `muzzle()` reads the
 *  constant, which only matters for gas and flash and nothing fires from the goblin yet.
 *
 *  `gripReach` 0.0518: the goblin's fist is an ORB centred 55% along its 0.0942 m hand bone (goblin.blob `blob arm on
 *  hand at=0.55 r=0.046`, authored at 1.30 m: bone 0.072 m, orb r 0.046 m, 55% along 0.0396 m; the model's `scale` 1.3077
 *  makes them 0.0942 m, r 0.0602 m and 0.0518 m), and the rig's hand joint is the WRIST, so the grip seats 0.0518 m past it,
 *  in the middle of the orb: the handle passes through the orb, the PS1 way (refinement spec decision 3). Same reasoning as the
 *  ogre's 0.075 for his 0.15 m hand. */
export const GOBLIN_PROFILE: MotionProfile = {
  ...ZOMBIE_PROFILE,
  physicsDeath: false,
  name: 'goblin',
  // Its own scamper (phase 4a, spec 2026-10-02-goblin-gait-design.md): the soldier's stride curves retimed for 0.56 m
  // legs (0.7323 m since the 1.70 m rescale, 2026-10-11: cadence retuned in gait.ts). SHAMBLE_CARRY, the phase-3 interim,
  // stays exported (gait.ts) and pinned by its own test.
  gait: { walk: GOBLIN_WALK, run: GOBLIN_RUN },
  // Speeds come from the curves, not guesses (gait-from-clip.ts: speed = travel x legLen x freq / duty). Walk
  // 0.888 x 0.7323 x 1.31 / 0.625 = 1.36 m/s; run 0.663 x 0.7323 x 1.84 / 0.281 = 3.18 m/s (leg length is the rig's thigh +
  // shin, 0.7323 m at 1.70 m; it was 0.56 m, giving 1.19 and 2.77, before the rescale). Cruise is the WALK's speed, below
  // runBand.from, so he marches instead of drifting toward the run (the soldier's overshoot lesson, see SOLDIER_PROFILE);
  // 1.48 sits just above it.
  runBand: { from: 1.48, to: 3.18 },
  cruise: 1.36,
  armStyle: 'carry',
  // The soldier's carries; the goblin's arms are long (0.307 + 0.307 m on a 1.7 m body) and may want their own
  // solve: the carry angles are relative to the authored hang. Judge in the lab turntable before tuning.
  carries: { walk: 'low', run: 'low', fire: 'aim' },
  prop: { url: '/assets/lab/shorty-double.glb', scale: 1, gripReach: 0.0518 },
};

// Each full stride has two fixed supports. The pursuit drops onto the
// opposite hand on each step (motion/mauler).
const maulerProwl: GaitProfile = {
  ...PROWL, name: 'mauler-prowl', armStyle: 'swing', armSwing: .12,
  strideFreq: 1.35, stanceDuty: .61, strideLen: .20, landAhead: .63, footLift: .085,
  kneePole: [.39, 0, 1], swayPerStride: 1, swayAmp: .047, asymJitter: .08,
};
const maulerPursuit: GaitProfile = {
  ...maulerProwl, name: 'mauler-pursuit', armSwing: .245,
  strideFreq: 2.5, stanceDuty: .54, strideLen: .36, footLift: .14, bobAmp: .056,
};
const MAULER_PROFILE: MotionProfile = {
  ...ZOMBIE_PROFILE, name: 'mauler', armStyle: 'swing',
  gait: { walk: maulerProwl, run: maulerPursuit },
  runBand: { from: .68, to: 1.78 }, cruise: 1.92, turnRate: 2.15,
  melee: { kind: 'rake' },
  // He runs you down (owner 2026-12-31: "too weak and slow"): under the player's 6.5 m/s walk, so a retreat buys time.
  hunt: { speed: 4, accel: 9, beyond: 2.6 },
  charger: true,
  // Three point-blank doubles to put him down (each adds 1.1 / 3 to a meter that drops him at 0.8); one, on the shared
  // rule. Slugs count for less of a rise, so they stay the weaker round per trigger pull.
  toughness: { pellet: 3, blast: 1.4, sever: 3 },
};

// Keep the pile driver low between strikes. A zero pitch retains the
// bent elbow and the reach pivot still takes the butcher's attack.
const windlassStep: GaitProfile = {
  ...STOMP, name: 'windlass-step', armStyle: 'reach',
  reachPitch: 0, reachElbowDrop: 0, reachShoulderUp: 0,
  // Keep the pelvis roll while damping the side-to-side swing of the horns.
  upperSway: .32, reachSwing: .18, reachBobAmp: .025, reachSwayAmp: .02,
};

const WINDLASS_PROFILE: MotionProfile = {
  ...BUTCHER_PROFILE, name: 'windlass', cruise: .93,
  gait: { walk: windlassStep, run: windlassStep },
};

const BORE_PROFILE: MotionProfile = {
  ...WINDLASS_PROFILE,
  // The muzzle already projects forward. Keep it clear of the tusks
  // during the hook and carry the added weight low between steps.
  armWeapon: { side: 'R', damage: 25, hookScale: { pitch: .55, yaw: .54 } },
};

const BY_NAME: Record<string, MotionProfile> = {
  zombie: ZOMBIE_PROFILE,
  mauler: MAULER_PROFILE,
  'mauler-iron': MAULER_PROFILE,
  windlass: WINDLASS_PROFILE,
  'windlass-bore': BORE_PROFILE,
  'windlass-bristle': BORE_PROFILE,
  'windlass-raker': BORE_PROFILE,
  'windlass-orb': BORE_PROFILE,
  // The slit looks along local +Z, perpendicular to the skull bone (+Y).
  // Aiming the tip at the player would drive the snout into the chest.
  'windlass-iris': { ...BORE_PROFILE, headAim: 'gait' },
  'windlass-augur': BORE_PROFILE,
  'windlass-yoke': {
    ...WINDLASS_PROFILE,
    // The close-set ram swings from a wide shoulder. The full cross-body
    // hook pulls the jaw behind the pecs when the elbow reaches the ribs.
    armWeapon: { side: 'R', damage: 25, hookScale: { pitch: .76, yaw: .61 } },
  },
  goblin: GOBLIN_PROFILE,
  // The goblin with the face rig (goblin expressions Task 13): the same body below the neck, so the same gait and gun.
  'goblin-cinematic': GOBLIN_PROFILE,
  // ...and in his home clothes (emergence in the Flat, plan Task 4): the same body again.
  'goblin-cinematic-home': GOBLIN_PROFILE,
  soldier: SOLDIER_PROFILE,
  juggernaut: JUGGERNAUT_PROFILE,
  chaingunner: CHAINGUNNER_PROFILE,
  ogre: OGRE_PROFILE,
  cultist: CULTIST_PROFILE,
  bride: BRIDE_PROFILE,
  warbull: WARBULL_PROFILE,
  twinhead: TWINHEAD_PROFILE,
  butcher: BUTCHER_PROFILE,
  flayer: FLAYER_PROFILE,
  deadeye: DEADEYE_PROFILE,
  venus: VENUS_PROFILE,
  gorehound: GOREHOUND_PROFILE,
  gutcrawler: GUTCRAWLER_PROFILE,
  gibbet: GIBBET_PROFILE,
  chair: CHAIR_PROFILE,
  gamer: GAMER_PROFILE,
  teratoma: TERATOMA_PROFILE,
  homunculus: HOMUNCULUS_PROFILE,
  imp: IMP_PROFILE,
  kiln: KILN_PROFILE,
  cerebrax: CEREBRAX_PROFILE,
  tallow: TALLOW_PROFILE,
};

/** The profile for a character name; anything unlisted moves like the zombie. */
export function motionProfileFor(character: string): MotionProfile {
  return BY_NAME[character] ?? ZOMBIE_PROFILE;
}

/** walk→run blend weight in [0,1] for a wander speed. */
export function runWeight(p: MotionProfile, speed: number): number {
  const { from, to } = p.runBand;
  if (!(speed > from)) return 0;
  if (speed >= to) return 1;
  return (speed - from) / (to - from);
}

/** Lab speed controls are animation bands, independent of patrol cruise. */
export function speedForBand(profile: MotionProfile, band: 'walk' | 'run'): number {
  return band === 'run' && Number.isFinite(profile.runBand.to)
    ? Math.max(profile.cruise, profile.runBand.to + 0.2)
    : Math.min(profile.cruise, profile.runBand.from * 0.75);
}
