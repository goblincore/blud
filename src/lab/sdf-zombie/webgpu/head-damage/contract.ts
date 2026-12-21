// src/lab/sdf-zombie/webgpu/head-damage/contract.ts
//
// Public hit, burst and debug interfaces plus per-actor attachment and deformation state.

import type { ZombieActor } from '../game-actor';
import type { AttachedPiece } from '../game-state-boot';
import type { Primitive, Vec3 } from '../../types';
import type { BuildResult } from '../../build-body';
import type { GorePiece } from '../../head-pop';
import type { ShotProvenance, Wound } from '../../damage';
import type { EyeSide, EyeState, HeadDamageState, HeadRegion, SkullRegion } from '../../head-damage';
import type { HeadDeformState, HeadFrame } from '../../head-deform';
import type { StalkState } from '../../head-eye';
import type { FlapState } from '../../head-flap';
import type { BrainGibLeaf } from '../game-brain-gib';

export interface HeadHitFeel {
  meterCredit: number; shove: number;
  /** The swing that landed (FLAIL_FEEL.swing's keys): picks the strip (HEAD_LEAF.strip). Absent: R. */
  side?: 'R' | 'L' | 'H';
  /** The blast reaction's gain (ActorBlastEffect.gain; flail-impact.ts reactionGain). Absent: 1. */
  gain?: number;
}

export interface HeadDamageDeps {
  /** game-main's headShape: the fattest additive head prim's midpoint and radius·scale axes — the frame
   *  the face sheet projects through. Takes a BODY (not the actor) so the deform hook can measure the
   *  un-deformed pose it is handed. */
  headShape(b: BuildResult): { centre: Vec3; axes: Vec3 } | null;
  /** ctx.boot.onGoreDispatch. */
  gore(a: ZombieActor, pieces: GorePiece[]): void;
  /** The brain stage's blood (burstVolume + spawnImpactGout, game-main; half the head pop's burst radius so
   *  the brain is seen). */
  burst(a: ZombieActor, at: Vec3, dir: Vec3): void;
  /** The modelled brain mesh (game-brain-gib.ts). Absent, or not loaded yet: the SDF brainPiece is thrown. */
  brain?: BrainGibLeaf;
  /** Release an anatomical bone plate at the cracked region; zero keeps SDF chips. */
  crackSkull?: (a: ZombieActor, point: Vec3, direction: Vec3) => number;
  /** Blood for a crater (registerBleed, at `kind`'s gout). */
  bleed(a: ZombieActor, w: Wound, point: Vec3, dir: Vec3, kind: 'pellet' | 'slug'): void;
  /** ctx.boot.attachPiece (absent before the chunk spawner exists: the pieces are then not drawn). */
  attach?: (a: ZombieActor, prims: Primitive[], pos: Vec3, opts?: { clean?: boolean }) => AttachedPiece;
  /** The actor's head is split open (game-head-split.ts isOpen): hit() and burst() then decline. Absent: never. */
  splitOpen?(a: ZombieActor): boolean;
}

export interface HeadDamageDebug {
  hits: number;
  flesh: Record<HeadRegion, number>;
  skull: Record<SkullRegion, number>;
  eyes: Record<EyeSide, EyeState>;
  dead: boolean;
  /** The anchored regions' hs (the model's state.anchor). */
  anchor: Partial<Record<SkullRegion, readonly [number, number, number]>>;
  squash: number;
  flat: number[];
  /** Each eye's eyeball centre (world): in its orbit, or at the end of its stalk; null painted / gone. */
  eyeball: Record<EyeSide, Vec3 | null>;
  /** That eyeball's drawn radius (ORBIT_EYE_R in the orbit; popEyeR(age) dangling); null painted / gone. */
  eyeR: Record<EyeSide, number | null>;
  /** Each orbit's socket point (world) once it is exposed; null while painted. */
  socket: Record<EyeSide, Vec3 | null>;
  /** Each dangling eye's stalk rope nodes (world, socket first); null when not dangling. */
  stalk: Record<EyeSide, Vec3[] | null>;
  /** Attached pieces this actor draws (one draw each). */
  draws: number;
  /** Each region's (and the brain cavity's) last stamped crater: its radius, its carve depth below the anchor
   *  plane (null: a full sphere — no flesh probe) and the measured anchor-to-skull depth (null: none found). */
  craters: Partial<Record<HeadRegion | 'brain' | 'burst-exit', {
    radius: number; carveDepth: number | null; skull: number | null;
    /** Where it was stamped and the carve slab's inward normal there (world, at the stamp; null: no slab). */
    at: Vec3; inward: Vec3 | null;
  }>>;
  /** The head frame the deform hook last measured (the UN-deformed pose; null before the first re-pose). */
  frame: HeadFrame | null;
  /** Slug head burst: the last verdict, the burst spring (b, lasting rest) and the flaps hinged on the head. */
  burst: BurstDebug | null;
  bu: { b: number; rest: number; axis: 0 | 1 | 2; sign: 1 | -1; splay: number } | null;
  /** The deform as the head's own axes see it now (head-deform.ts headAffine: x right, y up, z face-forward): each
   *  axis's scale and shift (m). Null at rest, or before the first re-pose. */
  deform: { mul: Vec3; shift: Vec3 } | null;
  flaps: number;
}

export interface HeadDamageLeaf {
  /** One head-region hit at `point` (world, on the posed surface), blow direction `dir` (world, unit). Returns false
   *  when it declined (the head is split open) and did nothing: the caller then stamps its own plain crater. */
  hit(a: ZombieActor, point: Vec3, dir: Vec3, feel: HeadHitFeel): boolean;
  /** THE BURST OPENING (the slug head burst of 2026-10-02; not the shipped behaviour: game-head-shot.ts asks for it
   *  only while burstTuning.opening is on): the lethal burst or the glancing rupture. `point` is the impact (world),
   *  `dir` the shot direction (world unit). Returns false when it declined (not a head hit, not the plain zombie,
   *  off, a pellet without burstTuning.anyWeapon, no head, or the head is split open): the caller then takes the
   *  ordinary path. */
  burst(a: ZombieActor, point: Vec3, dir: Vec3, shot?: ShotProvenance, kind?: 'pellet' | 'slug'): boolean;
  /** This leaf holds state for the actor's head (ladder craters, dents, a burst, flaps, eye pieces): the head split
   *  refuses such a head (game-head-split.ts open). */
  has(a: ZombieActor): boolean;
  tick(dt: number): void;
  /** Drop an actor's state: dispose its pieces, clear its deform hook, its eyes glow again. */
  forget(id: number): void;
  /** Drop every actor's state (a cast rebuild / level reset). */
  reset(): void;
  debug(id: number): HeadDamageDebug | null;
  /** The head deform the actor's LAST re-pose applied to its flesh, as a world-space column-major 4x4 (null: none).
   *  The skeleton-mesh path premultiplies the skull segment's pose by it, so the skull squashes and dents with the
   *  flesh (spec §14 decision 1). Captured inside the deform hook — the same state, frame and instant the flesh
   *  used — so the mesh never runs a wobble step ahead of the skin it sits in. */
  affine(a: ZombieActor): readonly number[] | null;
}

/** An exposed orbit: its trackers and whichever piece shows it now. */
export interface Orbit {
  /** The orbit's surface point, 1 cm straight back from it (the head's −forward), 2 cm in front of it (forward). */
  at: Wound; inner: Wound; front: Wound;
  inOrbit: AttachedPiece | null;
  stalk: StalkState | null;
  dangling: AttachedPiece | null;
  /** Seconds since the pop: the dangling eyeball grows ORBIT_EYE_R → EYEBALL_R (head-eye popEyeR). */
  popAge: number;
  /** The dangling piece's prims' radii as attached (the eyeball at EYEBALL_R): update() can only re-scale them. */
  danglingR0: number[];
  plug: AttachedPiece | null;
}
/** The scalp flaps of one burst: one attached piece for all of them (one draw), each hinged on a tracker on the rim. */
export interface FlapSet {
  piece: AttachedPiece | null;
  hinge: Wound[];
  /** A second tracker 2 cm out along the surface normal at each hinge: its direction is the live outward normal. */
  out: Wound[];
  flaps: FlapState[];
}
/** The last burst's verdict, for the seams and gate. */
export interface BurstDebug { kind: 'lethal' | 'glancing'; /** What happened: 'lethal' killed, 'split' (a centred slug, zombie lives) or 'glancing'. */ outcome: 'lethal' | 'split' | 'glancing'; offset: number; severity: number; shards: number; flaps: number }
export interface ActorHead {
  /** The last slug burst's scalp flaps (one attached piece) and verdict. */
  flaps: FlapSet | null; burst: BurstDebug | null;
  /** The shot that last burst this head: a pellet volley bursts it once, not once per pellet. */
  lastShot?: number;
  model: HeadDamageState; deform: HeadDeformState;
  orbits: Partial<Record<EyeSide, Orbit>>;
  /** The per-actor jitter stream (seed = actor id). */
  rand: () => number;
  craters: HeadDamageDebug['craters'];
  /** The frame the deform hook measured at the last re-pose (the un-deformed head). */
  frame: HeadFrame | null;
  /** That re-pose's deform as a world 4x4 (headAffineMatrix), null at rest. */
  affine: number[] | null;
}

export const SIDES: readonly EyeSide[] = ['L', 'R'];
