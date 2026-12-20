// src/lab/sdf-zombie/webgpu/explosion/pool.ts
//
// Seed each burst once and store its particle parameters in fixed-size slot buffers.

import type { BurstVisual } from '../../explosion-aoe';
import { mulberry32 } from '../game-weapon';
import { burstAnchor, burstSeed, findFreeSlot, randomInUnitSphere, type BurstAnchor } from './burst';
import type { EmberState } from './embers';
import { clampCount, EXPLOSION_VFX_LIMITS, type ExplosionVfxTuning } from './tuning';

const TAU = Math.PI * 2;
// Fire/smoke billboard params: dirX,dirY,dirZ, dist, sizeJitter, delay, span,
// roll0, rollSpeed, intensityJitter, role.
// `role` is fire only (0 = the neck, 1 the cap — see capFireEnvelope, 2 a neck
// billboard that carries coreIgnition); smoke reads 0 there and ignores it.
export const PARTICLE_STRIDE = 11;
/** Fire billboards that ride the cap rather than forming the neck. */
export const FIRE_CAP_ROLE = 1;
/** Neck billboards lit on the hit frame (`coreIgnite`). */
export const FIRE_CORE_ROLE = 2;
// Lick params: dirX,dirY,dirZ, reachJitter, delaySec, widthJitter, heatJitter, seed.
export const LICK_STRIDE = 8;
/** XOR'd into the burst seed so the licks have their own stream, and the burst's own sequence stays a straight line
 *  whether they are on or not. The golden ratio's 32 bits. */
const LICK_SEED_SALT = 0x9e3779b9;
// Ember params: dirX,dirY,dirZ, speed, halfLen, lifeFrac, seed, intensityJitter.
export const EMBER_STRIDE = 8;

export function createBurstPool(tuning: ExplosionVfxTuning) {
  const L = EXPLOSION_VFX_LIMITS;
  const maxEmbers = L.maxBursts * L.maxEmberPerBurst;
  // ——— Pooled state. Allocated here, and never again. —————————————————
  const ages = new Float32Array(L.maxBursts).fill(Infinity);
  const anchors: (BurstAnchor | null)[] = new Array(L.maxBursts).fill(null);
  const slotSeed = new Float32Array(L.maxBursts);
  const fireCounts = new Uint8Array(L.maxBursts);
  const smokeCounts = new Uint8Array(L.maxBursts);
  const emberCounts = new Uint8Array(L.maxBursts);
  const ringLive = new Uint8Array(L.maxBursts);
  const lickCounts = new Uint8Array(L.maxBursts);
  const lickParams = new Float32Array(L.maxBursts * L.maxFirePerBurst * LICK_STRIDE);
  const fireParams = new Float32Array(L.maxBursts * L.maxFirePerBurst * PARTICLE_STRIDE);
  const smokeParams = new Float32Array(L.maxBursts * L.maxSmokePerBurst * PARTICLE_STRIDE);
  const emberParams = new Float32Array(maxEmbers * EMBER_STRIDE);
  const embers: EmberState[] = Array.from(
    { length: maxEmbers },
    () => ({ px: 0, py: 0, pz: 0, vx: 0, vy: 0, vz: 0 }),
  );
  let sequence = 0;

  /** A stable per-billboard noise seed. Constant for the life of the burst,
   *  so the GPU's noise field does not reshuffle between frames. */
  function noiseSeedOf(slot: number, i: number): number {
    return (((slot * 97 + i) * 0.6180339887) % 1) * 90 + slotSeed[slot]! * 0.001;
  }

  function spawnFireParams(slot: number, count: number, rng: () => number): void {
    const base = slot * L.maxFirePerBurst * PARTICLE_STRIDE;
    let cores = 0;
    for (let i = 0; i < count; i++) {
      const o = base + i * PARTICLE_STRIDE;
      const dir = randomInUnitSphere(rng);
      fireParams[o] = dir[0];
      fireParams[o + 1] = dir[1];
      fireParams[o + 2] = dir[2];
      fireParams[o + 3] = 0.15 + 0.55 * rng();
      fireParams[o + 4] = 0.7 + 0.6 * rng();
      // Stagger. Fourteen identical quads pulsing together do not read as
      // fire. Kept SHORT: a detonation has to be visibly hot within two frames
      // of spawn, not a fifth of a second later.
      fireParams[o + 5] = 0.05 * rng();
      fireParams[o + 6] = 0.75 + 0.3 * rng();
      fireParams[o + 7] = rng() * TAU;
      fireParams[o + 8] = (rng() - 0.5) * 1.8;
      fireParams[o + 9] = 0.65 + 0.6 * rng();
      // THE ROLE, drawn before the spawn offsets that depend on it so the rng
      // sequence stays a straight line.
      const cap = rng() < tuning.fireCapShare ? FIRE_CAP_ROLE : 0;
      fireParams[o + 10] = cap;
      if (cap === FIRE_CAP_ROLE) {
        // The cap starts OUT on the rim it is about to roll along, not on the
        // axis it would have to climb out of.
        fireParams[o + 3] = 0.35 + 0.6 * rng();
        // ...a touch later than the column, and it lives longer.
        fireParams[o + 5] = 0.12 + 0.1 * rng();
        fireParams[o + 6] = 0.8 + 0.3 * rng();
      } else if (cores < tuning.coreIgnite) {
        // THE CORE (`coreIgnite`): no stagger, and the delay it gives up goes on its span, so it dies when it would have
        // and the plume is no shorter. No rng drawn or skipped, so everything else in the burst is unchanged.
        cores++;
        fireParams[o + 6] = fireParams[o + 6]! + fireParams[o + 5]!;
        fireParams[o + 5] = 0;
        fireParams[o + 10] = FIRE_CORE_ROLE;
      }
    }
  }

  /** Draw one burst's licks: spread evenly round the azimuth, so they read as a front and not a stray spark. */
  function spawnLickParams(slot: number, count: number, kind: 'air' | 'ground', rng: () => number): void {
    const base = slot * L.maxFirePerBurst * LICK_STRIDE;
    const start = rng() * TAU;
    for (let i = 0; i < count; i++) {
      const o = base + i * LICK_STRIDE;
      const az = start + ((i + (rng() - 0.5) * 0.8) / count) * TAU;
      // A ground burst hugs the floor, an airburst has room in every direction.
      const el = kind === 'ground' ? 0.02 + 0.2 * rng() : (rng() - 0.5) * 1.1;
      const c = Math.cos(el);
      lickParams[o] = Math.cos(az) * c;
      lickParams[o + 1] = Math.sin(el);
      lickParams[o + 2] = Math.sin(az) * c;
      // Uneven on purpose: six equal tongues on an even azimuth drew a flower.
      lickParams[o + 3] = 0.72 + 0.4 * rng();
      lickParams[o + 4] = 0.02 * rng();
      lickParams[o + 5] = 0.8 + 0.5 * rng();
      lickParams[o + 6] = 0.8 + 0.4 * rng();
      lickParams[o + 7] = noiseSeedOf(slot, 30 + i);
    }
  }

  function spawnSmokeParams(slot: number, count: number, rng: () => number): void {
    const base = slot * L.maxSmokePerBurst * PARTICLE_STRIDE;
    for (let i = 0; i < count; i++) {
      const o = base + i * PARTICLE_STRIDE;
      // THE CAP IS A RIM, NOT A BALL. A uniform-in-the-ball direction puts most
      // billboards near the middle (volume ∝ r³) whatever the envelope does to
      // the size, so the cloud stays centre-weighted and reads as a sphere. The
      // azimuth goes on the UNIT CIRCLE — every cap billboard is on the outside
      // of the roll — and the vertical component stays small because the
      // envelope's `rise` is what lifts the cap, not the spawn offset.
      const sphere = randomInUnitSphere(rng);
      const theta = rng() * TAU;
      const rxz = 0.75 + 0.25 * rng();
      const rimY = (rng() - 0.5) * 0.6;
      const mix = tuning.plumeMix;
      smokeParams[o] = sphere[0] + (Math.cos(theta) * rxz - sphere[0]) * mix;
      smokeParams[o + 1] = sphere[1] + (rimY - sphere[1]) * mix;
      smokeParams[o + 2] = sphere[2] + (Math.sin(theta) * rxz - sphere[2]) * mix;
      smokeParams[o + 3] = 0.25 + 0.75 * rng();
      smokeParams[o + 4] = 0.75 + 0.7 * rng();
      // Smoke is a LATE bloomer: it starts well after the fire and is still
      // climbing when the fire is out.
      smokeParams[o + 5] = 0.2 + 0.35 * rng();
      smokeParams[o + 6] = 0.5 + 0.4 * rng();
      smokeParams[o + 7] = rng() * TAU;
      smokeParams[o + 8] = (rng() - 0.5) * 0.5;
      smokeParams[o + 9] = 0.7 + 0.6 * rng();
    }
  }

  function spawnEmberParams(slot: number, count: number, rng: () => number): void {
    const base = slot * L.maxEmberPerBurst * EMBER_STRIDE;
    const origin = anchors[slot]!;
    for (let i = 0; i < count; i++) {
      const o = base + i * EMBER_STRIDE;
      const dir = randomInUnitSphere(rng);
      // Biased upward: sparks are thrown by a blast, they do not spray evenly.
      const dy = 0.25 + 0.7 * Math.abs(dir[1]);
      emberParams[o] = dir[0];
      emberParams[o + 1] = dy;
      emberParams[o + 2] = dir[2];
      // Speed in HALF-HEIGHTS per second (tuning.emberSpeedPerH), not absolute
      // m/s: at the old 3.5-14.5 m/s a spark crossed ~4 m — eleven times the
      // half-height of the plume it was thrown out of — so the sparks were
      // their own effect at a scale nothing else in the burst used.
      emberParams[o + 3] = tuning.emberSpeedPerH * (0.55 + 1.45 * rng()) * origin.halfHeightM;
      emberParams[o + 4] = 0.1 + 0.11 * rng();
      emberParams[o + 5] = 0.3 + 0.55 * rng();
      emberParams[o + 6] = noiseSeedOf(slot, i);
      emberParams[o + 7] = 0.6 + 0.7 * rng();
      // Reset the pooled ember here — never reallocated, never stepped while
      // its burst is dead.
      const e = embers[slot * L.maxEmberPerBurst + i]!;
      const speed = emberParams[o + 3]!;
      e.px = origin.at[0];
      e.py = origin.centreY;
      e.pz = origin.at[2];
      e.vx = dir[0] * speed;
      e.vy = dy * speed;
      e.vz = dir[2] * speed;
    }
  }

  // Keep the fire, smoke and ember random draws in this order. Licks
  // use their own salted seed so their count cannot change the plume.
  function spawn(visual: BurstVisual, seed?: number): void {
    const slot = findFreeSlot(ages, tuning.lifeSec);
    const s = burstSeed(seed, sequence++, tuning.seed);
    const burstRng = mulberry32(s);
    slotSeed[slot] = s % 1024;
    const halfH = tuning.fireScale * visual.heightM;
    anchors[slot] = burstAnchor(visual.kind, visual.at, halfH);
    ages[slot] = 0;
    const fireN = clampCount(tuning.fireCount, L.maxFirePerBurst);
    const smokeN = clampCount(tuning.smokeCount, L.maxSmokePerBurst);
    const emberN = clampCount(tuning.emberCount, L.maxEmberPerBurst);
    fireCounts[slot] = fireN;
    smokeCounts[slot] = smokeN;
    emberCounts[slot] = emberN;
    ringLive[slot] = tuning.ringOpacity > 0 ? 1 : 0;
    spawnFireParams(slot, fireN, burstRng);
    spawnSmokeParams(slot, smokeN, burstRng);
    spawnEmberParams(slot, emberN, burstRng);
    const lickN = clampCount(tuning.lickCount, Math.max(0, L.maxFirePerBurst - fireN));
    lickCounts[slot] = lickN;
    if (lickN > 0) spawnLickParams(slot, lickN, visual.kind, mulberry32((s ^ LICK_SEED_SALT) >>> 0));
  }

  return {
    ages, anchors, fireCounts, smokeCounts, emberCounts, ringLive, lickCounts,
    lickParams, fireParams, smokeParams, emberParams, embers, noiseSeedOf, spawn,
  };
}

export type BurstPool = ReturnType<typeof createBurstPool>;
