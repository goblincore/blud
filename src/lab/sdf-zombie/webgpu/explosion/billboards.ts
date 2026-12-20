// src/lab/sdf-zombie/webgpu/explosion/billboards.ts
//
// Project flame licks along their travel direction and shape fire and smoke into the burst plume.

import type * as THREE from 'three/webgpu';
import type { BurstAnchor } from './burst';
import { capFireEnvelope, coreIgnition, fireEnvelope, lickEnvelope, smokeEnvelope } from './envelopes';
import { noteQuad, type Extents } from './extents';
import { writeQuad, type Layer } from './geometry';
import { FIRE_CAP_ROLE, FIRE_CORE_ROLE, LICK_STRIDE, PARTICLE_STRIDE, type BurstPool } from './pool';
import { EXPLOSION_VFX_LIMITS, type ExplosionVfxTuning } from './tuning';

/** Fire/smoke billboard base half-size, × half-height (before the envelope). */
const FIRE_BASE_SIZE = 0.62;
const SMOKE_BASE_SIZE = 0.95;
/** A ground burst's licks set off this high (× half-height), so the floor does not cut their lower half off. */
const LICK_GROUND_LIFT = 0.2;

export function createBillboardWriter(
  pool: BurstPool, tuning: ExplosionVfxTuning, extentAcc: Extents,
  fire: Layer, camRight: THREE.Vector3,
) {
  const L = EXPLOSION_VFX_LIMITS;
  const { ages, lickParams, lickCounts, noiseSeedOf } = pool;

  /**
   * Emit one burst's licks into the fire layer, each a quad laid along its own screen-projected length (the ember
   * streak's idea on a fire billboard): a lick running at the camera shortens to a ball of flame on its way toward you,
   * which is what it would look like, where a billboard locked to the burst's plume basis would draw every lick flat.
   */
  function emitLicks(
    slot: number, a: BurstAnchor, age: number, camera: THREE.Camera,
  ): number {
    const base = slot * L.maxFirePerBurst * LICK_STRIDE;
    const H = a.halfHeightM;
    const y0 = a.ring === 'flat' ? a.at[1] + LICK_GROUND_LIFT * H : a.centreY;
    const camX = camera.position.x, camY = camera.position.y, camZ = camera.position.z;
    let written = 0;
    for (let i = 0; i < lickCounts[slot]!; i++) {
      const o = base + i * LICK_STRIDE;
      const u = (age - lickParams[o + 4]!) / tuning.lickLifeSec;
      if (u <= 0 || u >= 1) continue;
      const s = lickEnvelope(u, tuning.lickReachH * lickParams[o + 3]!);
      const heat = s.intensity * lickParams[o + 6]!;
      if (heat <= 0.002) continue;
      const dx = lickParams[o]!, dy = lickParams[o + 1]!, dz = lickParams[o + 2]!;
      const mid = (s.head + s.tail) * 0.5 * H;
      const cx = a.at[0] + dx * mid;
      const cy = y0 + dy * mid + s.rise * H;
      const cz = a.at[2] + dz * mid;
      // The view ray at the lick, and the lick's direction with the ray's share taken out: the quad's two axes.
      let vx = cx - camX, vy = cy - camY, vz = cz - camZ;
      const vl = Math.hypot(vx, vy, vz) || 1;
      vx /= vl; vy /= vl; vz /= vl;
      const along = dx * vx + dy * vy + dz * vz;
      let ax = dx - along * vx, ay = dy - along * vy, az = dz - along * vz;
      const al = Math.hypot(ax, ay, az);
      if (al > 1e-3) { ax /= al; ay /= al; az /= al; } else { ax = camRight.x; ay = camRight.y; az = camRight.z; }
      const wx = vy * az - vz * ay, wy = vz * ax - vx * az, wz = vx * ay - vy * ax;
      const halfW = s.width * H * lickParams[o + 5]!;
      const halfL = (s.head - s.tail) * 0.5 * H * al + halfW;
      noteQuad(extentAcc.lick, a.at[0] + dx * s.head * H, cy, a.at[2] + dz * s.head * H);
      writeQuad(
        fire, fire.count + written, cx, cy, cz, halfL, halfW, 0,
        ax, ay, az, wx, wy, wz,
        lickParams[o + 7]!, u, heat, 0,
      );
      written++;
    }
    return written;
  }

  /** Emit one particle layer (fire or smoke) for one burst. */
  function emitParticles(
    layer: 'fire' | 'smoke',
    buffers: Layer,
    params: Float32Array,
    slot: number,
    count: number,
    a: BurstAnchor,
    lifeSec: number,
    rX: number, rY: number, rZ: number,
    uX: number, uY: number, uZ: number,
  ): number {
    const cap = layer === 'fire' ? L.maxFirePerBurst : L.maxSmokePerBurst;
    const base = slot * cap * PARTICLE_STRIDE;
    const baseSize = layer === 'fire' ? FIRE_BASE_SIZE : SMOKE_BASE_SIZE;
    const age = ages[slot]!;
    let written = 0;
    for (let i = 0; i < count; i++) {
      const o = base + i * PARTICLE_STRIDE;
      const t = (age / lifeSec - params[o + 5]!) / params[o + 6]!;
      if (t <= 0 || t >= 1) continue;
      let intensity: number;
      let radius: number;
      let rise: number;
      let stretchY: number;
      let flare: number;
      let flatten = 1;
      let glow = 0;
      if (layer === 'fire') {
        const s = params[o + 10] === FIRE_CAP_ROLE
          ? capFireEnvelope(t, tuning.plumeCapH, tuning.capFireFlatten)
          : fireEnvelope(t, tuning.plumeNeckH);
        intensity = s.intensity; radius = s.radius; rise = s.rise;
        stretchY = s.stretchY; flare = s.flare; flatten = s.flatten;
        if (params[o + 10] === FIRE_CORE_ROLE) {
          const c = coreIgnition(age);
          intensity = Math.max(intensity, c.intensityFloor) * c.heatGain;
          radius = Math.max(radius, c.radiusFloor);
        }
      } else {
        const s = smokeEnvelope(t, tuning.plumeCapH, tuning.capFlatten);
        intensity = s.density * tuning.smokeOpacity;
        radius = s.radius;
        rise = s.rise;
        flare = s.flare;
        flatten = s.flatten;
        // Wider than tall is the CAP's job alone; the neck keeps the brief's
        // "bloom then stretch upward" (stretchY >= 1) that the fire test pins.
        stretchY = 1 + 0.5 * t;
        glow = s.glow;
      }
      // plumeMix = 0 restores the terms' pre-plume constant: a self-similar
      // spread and a round quad.
      const pm = tuning.plumeMix;
      flare = 1 + (flare - 1) * pm;
      flatten = 1 + (flatten - 1) * pm;
      intensity *= params[o + 9]!;
      if (intensity <= 0.002) continue;

      // HORIZONTAL AND VERTICAL ARE SEPARATE TERMS NOW. They used to be one
      // `spread` factor feeding x, z AND y, which makes every billboard's
      // displacement self-similar — a sphere growing about its own centre, at
      // any size and any count. The horizontal term carries the layer's own
      // flare (the neck converges, the cap rolls out) and the vertical one is
      // the spawn jitter the envelope's `rise` climbs on top of.
      const spread = a.halfHeightM * params[o + 3]! * (0.5 + 0.65 * radius) * flare;
      const cx = a.at[0] + params[o]! * spread;
      const cz = a.at[2] + params[o + 2]! * spread;
      const cy = a.centreY + params[o + 1]! * spread * 0.8 + rise * a.halfHeightM;
      const radiusM = a.halfHeightM * baseSize * params[o + 4]! * radius;
      const roll = params[o + 7]! + params[o + 8]! * age;
      noteQuad(extentAcc[layer], cx, cy, cz, radiusM, radiusM * stretchY * flatten);
      if (a.halfHeightM > extentAcc.halfHeight) extentAcc.halfHeight = a.halfHeightM;
      // After what earlier bursts wrote this frame (`buffers.count`), or a second live burst overwrites the first.
      writeQuad(
        buffers, buffers.count + written, cx, cy, cz, radiusM, radiusM * stretchY * flatten, roll,
        rX, rY, rZ, uX, uY, uZ,
        noiseSeedOf(slot, i), t, intensity, glow,
      );
      written++;
    }
    return written;
  }

  return { emitParticles, emitLicks };
}
