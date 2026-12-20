// src/lab/sdf-zombie/webgpu/explosion/effect.ts
//
// Advance live explosion slots, orient air and ground bursts, and upload each visible layer.

import * as THREE from 'three/webgpu';
import { createBillboardWriter } from './billboards';
import type { ExplosionVfx } from './contract';
import { EMBER_DRAG, EMBER_GRAVITY_MPS2, stepEmber } from './embers';
import { lightEnvelope, ringEnvelope } from './envelopes';
import { createExtents, extentOf, newExtentAcc, noteQuad } from './extents';
import { createExplosionGeometry, RING_SEGMENTS, writeQuad, writeRing } from './geometry';
import { createBurstPool, EMBER_STRIDE } from './pool';
import { clampTuning, EXPLOSION_VFX_LIMITS, EXPLOSION_VFX_TUNING, type ExplosionVfxTuning } from './tuning';

/** Ring lifetime as a fraction of tuning.lifeSec — the front is FAST. */
const RING_LIFE_FRAC = 0.4;
/** Ring start radius as a fraction of the burst half-height. */
const RING_START_FRAC = 0.22;
/** Ember lifetime as a fraction of tuning.lifeSec. */
const EMBER_LIFE_FRAC = 0.9;
/** Longest dt one update() will integrate: a 200 ms hitch must not teleport
 *  the shockwave front across the room. */
const MAX_UPDATE_STEP_SEC = 0.05;

export function createExplosionVfx(): ExplosionVfx {
  const L = EXPLOSION_VFX_LIMITS;
  const geometry = createExplosionGeometry();
  const { object, uniforms, fire, smoke, ember, ring } = geometry;
  const tuning: ExplosionVfxTuning = { ...EXPLOSION_VFX_TUNING };
  // Push the tuning's look switches into the material uniforms. Called once at
  // construction (so the graph boots on the shipped defaults) and on every
  // setTuning. The uniform factory also defaults to EXPLOSION_VFX_TUNING, so
  // this is a belt-and-braces sync, not the only source of the default.
  const syncLookUniforms = (): void => {
    uniforms.gain.value = tuning.gain;
    uniforms.curlStrength.value = tuning.curlStrength;
    uniforms.curlScale.value = tuning.curlScale;
    uniforms.softFade.value = tuning.softFade;
  };
  syncLookUniforms();
  let simTime = 0;
  let peakLight = 0;
  const pool = createBurstPool(tuning);
  const {
    ages, anchors, fireCounts, smokeCounts, emberCounts, ringLive, lickCounts,
    fireParams, smokeParams, emberParams, embers, noiseSeedOf,
  } = pool;
  const extentAcc = createExtents();

  const camRight = new THREE.Vector3();
  const camUp = new THREE.Vector3();
  const toCam = new THREE.Vector3();
  const { emitParticles, emitLicks } = createBillboardWriter(pool, tuning, extentAcc, fire, camRight);

  return {
    object,

    get layerExtents() {
      return {
        fire: extentOf(extentAcc.fire), smoke: extentOf(extentAcc.smoke),
        ember: extentOf(extentAcc.ember), ring: extentOf(extentAcc.ring), lick: extentOf(extentAcc.lick),
      };
    },
    /** Read from the LIVE bursts' anchors rather than from what they happened
     *  to emit: a freshly spawned burst has emitted nothing yet, and its
     *  half-height is exactly the number a caller needs to read its extents
     *  against. */
    get burstHalfHeightM() {
      let h = 0;
      for (let i = 0; i < L.maxBursts; i++) {
        const a = anchors[i];
        if (a && ages[i]! < tuning.lifeSec && a.halfHeightM > h) h = a.halfHeightM;
      }
      return h || extentAcc.halfHeight;
    },

    get activeBursts(): number {
      let n = 0;
      for (let s = 0; s < L.maxBursts; s++) if (ages[s]! < tuning.lifeSec) n++;
      return n;
    },

    get lightIntensity(): number {
      return peakLight;
    },

    get tuning(): ExplosionVfxTuning {
      return tuning;
    },

    setTuning(patch: Partial<ExplosionVfxTuning>): void {
      Object.assign(tuning, clampTuning({ ...tuning, ...patch }));
      syncLookUniforms();
    },

    spawn: pool.spawn,
    update(dtSec: number, camera: THREE.Camera): void {
      const dt = dtSec > 0 ? Math.min(dtSec, MAX_UPDATE_STEP_SEC) : 0;
      simTime += dt;
      uniforms.time.value = simTime;

      // The camera basis drives every billboard. three refreshes the camera's
      // world matrix at RENDER time, which is after this call, so do it here —
      // otherwise every billboard faces last frame's camera and the effect
      // swims whenever the player turns.
      camera.updateMatrixWorld();
      camRight.setFromMatrixColumn(camera.matrixWorld, 0).normalize();
      camUp.setFromMatrixColumn(camera.matrixWorld, 1).normalize();

      fire.count = 0;
      smoke.count = 0;
      ember.count = 0;
      ring.count = 0;
      for (const k of ['fire', 'smoke', 'ember', 'ring', 'lick'] as const) {
        extentAcc[k] = newExtentAcc();
      }
      extentAcc.halfHeight = 0;
      let peak = 0;

      const life = tuning.lifeSec;
      const ringLife = life * RING_LIFE_FRAC;
      const emberLife = life * EMBER_LIFE_FRAC;

      for (let slot = 0; slot < L.maxBursts; slot++) {
        if (!(ages[slot]! < life)) { ages[slot] = Infinity; anchors[slot] = null; continue; }
        ages[slot] = ages[slot]! + dt;
        const still = ages[slot]!;
        if (!(still < life)) { ages[slot] = Infinity; anchors[slot] = null; continue; }
        const a = anchors[slot]!;
        const u = still / life;

        // — Billboard basis. A ground burst gets a CYLINDRICAL billboard (up
        //   locked to world +Y) so its plume climbs the screen; an airburst
        //   gets the full camera basis, which is what makes a fireball read
        //   as a ball rather than a disc.
        let rX = camRight.x, rY = camRight.y, rZ = camRight.z;
        let uX = camUp.x, uY = camUp.y, uZ = camUp.z;
        if (a.orient === 'plume') {
          toCam.set(
            camera.position.x - a.at[0],
            0,
            camera.position.z - a.at[2],
          );
          const horiz = Math.hypot(toCam.x, toCam.z);
          if (horiz > 1e-4) {
            // right = normalize(cross(worldUp, toCamera)), so the quad's
            // front face looks back at the camera.
            rX = toCam.z / horiz; rY = 0; rZ = -toCam.x / horiz;
          } else {
            rX = 1; rY = 0; rZ = 0;
          }
          uX = 0; uY = 1; uZ = 0;
        }

        fire.count += emitParticles(
          'fire', fire, fireParams, slot, fireCounts[slot]!,
          a, life, rX, rY, rZ, uX, uY, uZ,
        );
        if (lickCounts[slot]! > 0) fire.count += emitLicks(slot, a, still, camera);
        smoke.count += emitParticles(
          'smoke', smoke, smokeParams, slot, smokeCounts[slot]!,
          a, life, rX, rY, rZ, uX, uY, uZ,
        );

        // — Embers: CPU-stepped, pooled, no allocation. ————————————————
        const eBase = slot * L.maxEmberPerBurst;
        for (let i = 0; i < emberCounts[slot]!; i++) {
          const idx = eBase + i;
          const o = idx * EMBER_STRIDE;
          const localU = still / (emberLife * emberParams[o + 5]!);
          if (localU >= 1) continue;
          const e = embers[idx]!;
          stepEmber(e, dt, EMBER_GRAVITY_MPS2, EMBER_DRAG);
          const heat = Math.pow(1 - localU, 1.6) * emberParams[o + 7]!;
          if (heat <= 0.004) continue;
          // The streak lies along the ember's screen-space velocity.
          const speed = Math.hypot(e.vx, e.vy, e.vz);
          const along = speed > 1e-3 ? Math.atan2(
            e.vx * uX + e.vy * uY + e.vz * uZ,
            e.vx * rX + e.vy * rY + e.vz * rZ,
          ) : 0;
          const halfLen = a.halfHeightM * emberParams[o + 4]! * (0.6 + 0.7 * heat);
          noteQuad(extentAcc.ember, e.px, e.py, e.pz, halfLen, halfLen * 0.16);
          writeQuad(
            ember, ember.count, e.px, e.py, e.pz,
            halfLen, halfLen * 0.16, along,
            rX, rY, rZ, uX, uY, uZ,
            emberParams[o + 6]!, localU, heat, 0,
          );
          ember.count++;
        }

        // — Shockwave. ————————————————————————————————————————————————
        if (ringLive[slot]! && u < RING_LIFE_FRAC) {
          const ru = u / RING_LIFE_FRAC;
          const rs = ringEnvelope(
            ru, RING_START_FRAC * a.halfHeightM, tuning.ringSpeedMps, ringLife,
          );
          const alpha = rs.alpha * tuning.ringOpacity;
          // The front stops growing at the plume's own scale (see ringReachH)
          // and fades where it stands — a wall of air that has run out of
          // explosion, not one still accelerating across the room.
          const ringRadius = Math.min(rs.radiusM, tuning.ringReachH * a.halfHeightM);
          if (alpha > 0.004) {
            const flat = a.ring === 'flat';
            // One sample per RING, and at its FRONT rather than its centre:
            // 48 segments of the same circle would swamp the quartiles, and the
            // ring's radius is the thing the shape question asks about.
            // Sampled at ONE point on the front, in +z: the ring is a circle, so
            // its radius is what the box should carry, not 48 samples of the
            // same circumference.
            noteQuad(extentAcc.ring, a.at[0], flat ? a.at[1] : a.centreY, a.at[2] + ringRadius,
              ringRadius, 0);
            if (a.halfHeightM > extentAcc.halfHeight) extentAcc.halfHeight = a.halfHeightM;
            writeRing(
              ring, ring.count,
              a.at[0], flat ? a.at[1] : a.centreY, a.at[2],
              ringRadius, flat, rX, rY, rZ, uX, uY, uZ,
              noiseSeedOf(slot, 0), alpha, 1 - ru,
            );
            ring.count += RING_SEGMENTS;
          }
        }

        const light = lightEnvelope(u) * tuning.lightIntensity;
        if (light > peak) peak = light;
      }

      peakLight = peak;
      geometry.upload();
    },
    dispose: geometry.dispose,
  };
}
