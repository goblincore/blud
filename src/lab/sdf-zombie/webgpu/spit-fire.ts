// src/lab/sdf-zombie/webgpu/spit-fire.ts
//
// A floater's fire: the glow that grows in its mouth as it winds up a shot, and the ball it then spits. Both are seen from
// any side and light the room (rocket-light.ts), so the warning reads in the dark. Timings: floater-attack.ts.

import * as THREE from 'three/webgpu';
import type { Vec3 } from '../types';
import type { GameContext } from './game-context';
import { simTimeMs } from './sim-clock';
import { burnInTrail, CCD, ccdSmear, plasmaFlicker } from './ccd-glow';
import { SPIT_TELL, spitGlow } from './floater-attack';
import { hideTracer, newTracerView, setQuadMatrix, type TracerView } from './game-weapon-rig';
import { faceEyeBasis, tracerBasis } from './tracer-sprite';

/** One fire this frame. `vel`: a ball in flight; absent, it is still in the mouth. */
export interface SpitFire { at: Vec3; width: number; level: number; vel?: Vec3; ageSec?: number; eye?: true }

const IN_MOUTH = {
  /** Toward the eye from the mouth (m), so the flesh round it does not cut the glow off. */
  out: 0.18,
  /** The room light's share in the mouth; the ball in flight is a full one. */
  light: 0.75,
};
/** The ball's white-hot heart against its halo, and the flame behind it (m). */
const HEART = 0.6, FLIGHT_HALO = 0.3, TAIL_M = 1.3;
/** Past 1 on purpose: lit by the flashlight up close, pale flesh is nearly white already, and a fire must outshine it. */
const HALO: Vec3 = [1.5, 0.42, 0.05], HOT: Vec3 = [3.2, 1.9, 0.7];

/** What the camera keeps of the ball where it has just been: the hot colour cools to violet. */
const GHOST: Vec3 = [0.75, 0.14, 0.5];
/** The smear's line: nearly white, as an overloaded column is. */
const SMEAR: Vec3 = [1.6, 1.05, 0.75];

/** The eye burns with the mouth, this much smaller: close up the player's own gun can hide the mouth. */
const EYE = 0.6;

export function spitFires(ctx: GameContext): SpitFire[] {
  const out: SpitFire[] = [], t = simTimeMs() / 1000;
  for (const a of ctx.world.actors) {
    const s = a.spitCharge?.();
    if (!s) continue;
    const g = spitGlow(s.charge), f = plasmaFlicker(t, a.id * 1.9);
    g.level *= f.level; g.width *= f.width;
    out.push({ at: s.at, width: g.width, level: g.level * IN_MOUTH.light });
    const eye = ctx.boot.kitEye?.front(a);
    if (eye) out.push({ at: eye, width: g.width * EYE, level: g.level * IN_MOUTH.light, eye: true });
  }
  for (const r of ctx.weapon.rockets) {
    if (r.look !== 'fire') continue;
    const f = plasmaFlicker(t, r.owner * 1.9 + r.vel[0]);
    out.push({ at: r.pos, width: SPIT_TELL.ballM * 1.25 * f.width, level: f.level, vel: r.vel, ageSec: r.ageSec });
  }
  return out;
}

/** Views a fire: the halo (its streak is the flame behind the ball), the heart and the next one (their streaks are the
 *  smear up and down), and from there on the discs of the burn-in. */
const STRIDE = 2 + CCD.ghosts;
const pools = new WeakMap<GameContext, TracerView[]>();

export function drawSpitFires(ctx: GameContext, eye: Vec3): void {
  let pool = pools.get(ctx);
  if (!pool) pools.set(ctx, pool = []);
  const fires = spitFires(ctx);
  const views = (n: number): TracerView => {
    while (pool!.length <= n) {
      const v = newTracerView(ctx);
      (v.streak.material as THREE.MeshBasicMaterial).color.setRGB(...HALO);
      pool!.push(v);
    }
    return pool![n]!;
  };
  fires.forEach((f, i) => {
    const halo = views(i * STRIDE), heart = views(i * STRIDE + 1), below = views(i * STRIDE + 2);
    const toEye: Vec3 = [eye[0] - f.at[0], eye[1] - f.at[1], eye[2] - f.at[2]];
    const face = faceEyeBasis(toEye), d = Math.hypot(...toEye);
    for (let k = 0; k < STRIDE; k++) hideTracer(ctx, views(i * STRIDE + k));
    if (!face) return;
    const out = f.vel ? 0 : Math.min(IN_MOUTH.out, d * 0.5) / d;
    const at: Vec3 = [f.at[0] + toEye[0] * out, f.at[1] + toEye[1] * out, f.at[2] + toEye[2] * out];
    const disc = (v: TracerView, width: number, rgb: Vec3, level: number, where: Vec3 = at) => {
      const m = v.ember.material as THREE.MeshBasicMaterial;
      m.color.setRGB(...rgb);
      m.opacity = level;
      v.ember.visible = true;
      setQuadMatrix(ctx, v.ember, face, width, width, ...where);
    };
    const bright = f.vel ? f.level : Math.min(1, f.level / IN_MOUTH.light);
    disc(halo, f.width, HALO, f.vel ? FLIGHT_HALO * bright : bright);
    disc(heart, f.width * HEART, HOT, bright);
    const smear = f.eye ? null : ccdSmear(bright);
    if (smear) for (const [v, s] of [[heart, 1], [below, -1]] as const) {
      // The streak's head is its +x end: put it on the core, and let it run out up or down the picture.
      const x: Vec3 = [-s * face.y[0], -s * face.y[1], -s * face.y[2]], y: Vec3 = [s * face.x[0], s * face.x[1], s * face.x[2]], h = s * smear.reachM / 2;
      const m = v.streak.material as THREE.MeshBasicMaterial;
      m.color.setRGB(...SMEAR);
      m.opacity = smear.level * 0.7;
      v.streak.visible = true;
      setQuadMatrix(ctx, v.streak, { x, y, z: face.z }, smear.reachM, smear.widthM, at[0] + face.y[0] * h, at[1] + face.y[1] * h, at[2] + face.y[2] * h);
    }
    if (f.vel) burnInTrail(f.at, f.vel, f.ageSec ?? 0).forEach((g, k) => disc(views(i * STRIDE + 2 + k), f.width * 0.8, GHOST, g.level * 0.6, g.at));
    const along = f.vel && tracerBasis(f.vel, toEye);
    if (!along) return;
    halo.streak.visible = true;
    (halo.streak.material as THREE.MeshBasicMaterial).opacity = 0.6 * bright;
    setQuadMatrix(ctx, halo.streak, along, TAIL_M, f.width * 0.8, at[0] - along.x[0] * TAIL_M / 2, at[1] - along.x[1] * TAIL_M / 2, at[2] - along.x[2] * TAIL_M / 2);
  });
  for (let k = fires.length * STRIDE; k < pool.length; k++) hideTracer(ctx, pool[k]!);
}
