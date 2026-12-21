// src/lab/sdf-zombie/webgpu/flail/contract.ts
//
// Weapon controls, combat callbacks and debug snapshots for the spike flail.

import type { Vec3 } from '../../types';
import type { ZombieActor } from '../game-actor';
import type { Wound } from '../../damage';
import type { GorePiece } from '../../head-pop';
import type { FlailSide } from '../flail-swing';
import type { GibBlurSubject } from '../gib-shutter-layer';

export interface FlailDeps {
  eye(): Vec3;
  /** The aim ray's direction (world, unit): through the free-aim reticle when free aim is on, else the
   *  view forward — the shotgun's own (game-weapon-rig.ts aimDir). */
  aimDir(): Vec3;
  /** Blood for a crater (game-bleed registerBleed). */
  bleed(a: ZombieActor, wound: Wound, point: Vec3, incoming: Vec3): void;
  /** Gore pieces (ctx.boot.onGoreDispatch): the flying flesh bits (flesh-bits.ts). Absent: none thrown. */
  gore?(a: ZombieActor, pieces: GorePiece[]): void;
  /** A handled hit owns its wounds, blast and bleeding. If the damage model
   *  declines an open split or this callback is absent, strike.ts applies
   *  the ordinary face crater at the unwarped hit point. */
  headHit?(a: ZombieActor, point: Vec3, dir: Vec3, feel: { meterCredit: number; shove: number; side: FlailSide; gain?: number }): boolean;
}

export interface FlailDebug {
  phase: string;
  side: FlailSide;
  swingId: number;
  strikes: number;
  /** The last strike: its side, the actors hit, and the eye and a point on the
   *  strike ray (world, the crosshair's forward, spec §12.4) its eye → aim ray
   *  was cast through. */
  lastStrike: {
    side: FlailSide; hits: number[]; eye: Vec3; impact: Vec3;
    /** Head-region hits so far per struck actor id, AFTER this strike (flail-strike.ts flailWound). */
    headHits: Record<number, number>;
    /** resolveStrike's own snapped surface hit point per struck actor id, copied straight out of
     *  StrikeHit.point at strike time — BEFORE it goes through worldHitToWound/woundWorldPos's
     *  prim-local round trip. A gate reading the wound's position back a few frames later (via
     *  actorWounds) is measuring crosshair accuracy AFTER that round trip, which can drift when
     *  the struck prim's orientation frame at read time differs from the frame at stamp time
     *  (game-flail-gate investigation, 2026-09-28: a first hit on a fresh head can land the
     *  wound several cm off this point, though this point itself sits on the crosshair ray).
     *  `points` is the ray's own answer to "where did the strike land" — spec §12.4/§12.5. */
    points: Record<number, Vec3>;
    /** Per struck actor id: the head magnet moved the hit onto the head (flail-strike.ts, spec §13.1). */
    magnet: Record<number, boolean>;
    /** Per actor id in the arc with a live head: its head centre at strike time (the magnet's centre). */
    heads: Record<number, Vec3>;
    /** The drawn ball centre on the strike frame (rig-local) and its distance
     *  from the rig-space FLAIL_IMPACT, metres (set by that frame's draw). */
    ballDrawn: Vec3 | null;
    ballErr: number | null;
  } | null;
  /** The side the next swing takes. */
  nextSide: FlailSide;
  /** This frame's eye-bolt → ball-centre distance (view metres): `keyed` is the
   *  swing's own ball pose, `drawn` the simulated ball. */
  ballBolt: { keyed: number; drawn: number };
  /** The drawn (simulated) ball centre, rig-local. */
  ballDrawn: Vec3;
  /** The swing's keyed ball this frame, rig-local (flailPose; no rest sway). */
  ballKeyed: Vec3;
  /** The worst link-length error of the drawn chain this frame, as a fraction of rest. */
  linkErr: number;
  /** The drawn ball centre, eye bolt and grip (the haft's foot) in SCREEN NDC —
   *  through the fisheye lens, so they land on the photo's pixels — and the
   *  ball's on-screen radius in NDC-x units. */
  ndc: { ball: [number, number]; bolt: [number, number]; grip: [number, number]; ballR: number };
  /** THE SWING BLUR (flail-blur.ts): `on` is the setBlur seam; `warm` the layer pipelines' warm
   *  ('pending' | 'running' | 'done' — nothing is offered before 'done'); `offered` the subjects the last
   *  blurSubjects() call offered the gib shutter layer (0 at rest); `ballSpeed` the drawn ball's
   *  rig-local speed over the unscaled step (the gate, m/s); `radius` the ball's probe radius. */
  blur: { on: boolean; ballGain: number; chainGain: number; ballSpin: boolean; warm: string; offered: number; ballSpeed: number; radius: number };
  /** BLOOD ON THE FLAIL (flail-blood.ts): the level 0..1 the ball, chain and haft materials draw with. */
  blood: number;
}

export interface FlailWeapon {
  onMouseDown(button: number): boolean;
  onMouseUp(button: number): void;
  /** Once per tick, after the aim rig and holster are placed. */
  tick(dt: number): void;
  updateRig(): void;
  /** The game's dt multiplier this tick (flail-impact.ts timeScale: the hit-stop, then the slow tail), given
   *  the UNSCALED dt; it also steps the impact feel's view channels on that dt and publishes them to
   *  ctx.weapon.impact. Called once, at the top of game-main's tick. */
  timeScale(dt: number): number;
  phase(): string;
  /** Seams. */
  click(): void;
  hold(on: boolean): void;
  /** Off: no hit-stop AND no slow tail (deterministic gate frame counts). */
  setHitStop(on: boolean): void;
  /** Off: no camera pitch kick, judder, roll, FOV punch, rig kick, chain relax or head snap (pixel gates). */
  setImpactFx(on: boolean): void;
  /** Torn lips (v1.5b, torn-lips.ts) on the flail's craters — body and head. Ships ON; off = the stock
   *  crater, for A/B photos. Affects craters stamped after the call. Returns the new state. */
  setTear(on: boolean): boolean;
  /** Seam: the flying flesh bits (flesh-bits.ts) on/off, body and head hits; returns the state. */
  setFleshBits(on: boolean): boolean;
  /** Gate readback: the impact feel's live channels. */
  impactDebug(): FlailImpactDebug;
  debug(): FlailDebug;
  /** Where the player SEES a world point: screen NDC through the fisheye lens (gate crops). */
  toScreen(x: number, y: number, z: number): [number, number] | null;
  /** Re-list the flail's own lights (OWN LIGHT LIST) after a light is added. */
  refreshLights(): void;
  /** Copy the torch's pose/intensity onto the FILL. Called right after
   *  flashlight.update(camera), so the fill matches THIS frame's torch. */
  syncFill(): void;
  /**
   * THE SWING BLUR (spec §14.1 item 6): the ball and the chain's segments as gib-shutter subjects while a
   * swing is live and the ball moves faster than FLAIL_BLUR.minBallSpeedMps; [] at rest, hidden, or before
   * the layer's pipelines are warm. Called once per tick, AFTER the camera is final and BEFORE the shutter's
   * select(). Records this frame's pose as the next frame's prior either way.
   */
  blurSubjects(): GibBlurSubject[];
  /** Seam: the swing blur on/off (on by default), and optionally its look: the ball's and the chain's
   *  motion gains (FLAIL_BLUR.ballGain / chainGain) and whether the ball's spin is carried. */
  setBlur(on: boolean, look?: { ball?: number; chain?: number; spin?: boolean }): void;
  /** Seam: set the blood level (0..1, clamped); it keeps drying from there. state().blood reads it back. */
  setBlood(level: number): void;
}

export interface FlailImpactDebug {
  /** The last timeScale() result and the time channel's state. */
  timeScale: number; stopLeft: number; slowOn: boolean; slowT: number;
  /** The camera's pitch kick (rad), the judder [x m, y m, roll rad], the FOV punch (deg) and the FOV the
   *  camera draws with right now, and the rig kick composed in updateRig. */
  pitch: number; shake: [number, number, number]; fovDeg: number; cameraFov: number;
  rig: { pos: Vec3; rot: Vec3 };
  recoilPitch: number;
  hitStopOn: boolean; fxOn: boolean;
  /** Contacts so far (strikes with a hit). */
  contacts: number;
}
