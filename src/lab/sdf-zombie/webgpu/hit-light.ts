// src/lab/sdf-zombie/webgpu/hit-light.ts
//
// THE LIGHT WHERE ROUNDS LAND: the torch, the strongest few lights nearby and the ambient, once a frame, as shader
// uniforms. Wall debris is lit by it and bullet holes take their relief from it. Which lights: debris-lights.ts.
import * as THREE from 'three/webgpu';
import { uniform, uniformArray } from 'three/tsl';
import type { Vec3 } from '../types';
import { DEBRIS_LIGHTS, DEBRIS_LIGHT_FLOATS, packDebrisLights } from './debris-lights';
import type { GameContext } from './game-context';
import { lightingRoomIdAt } from './game-level-rooms';
import { simTimeMs } from './sim-clock';

export interface HitLight {
  /** Ambient from above and from below (vec3 nodes). */
  readonly sky: any; readonly ground: any; // eslint-disable-line @typescript-eslint/no-explicit-any
  /** Light `i`'s three lanes (debris-lights.ts). */
  lane(i: number, k: 0 | 1 | 2): any; // eslint-disable-line @typescript-eslint/no-explicit-any
  /** Light `at` until the world clock passes `until` (s); then where the player is. */
  watch(at: Vec3, until: number): void;
  /** Once a step, before what reads it. */
  step(ctx: GameContext): void;
}

export function createHitLight(): HitLight {
  const packed = new Float32Array(DEBRIS_LIGHTS * DEBRIS_LIGHT_FLOATS);
  const lanes = Array.from({ length: packed.length / 4 }, () => new THREE.Vector4());
  const above = new THREE.Color(0, 0, 0), below = new THREE.Color(0, 0, 0), list = uniformArray(lanes, 'vec4');
  let at: Vec3 | null = null, until = 0, clock = 0;
  return {
    sky: uniform(above), ground: uniform(below),
    lane: (i, k) => list.element(i * 3 + k),
    watch(p, t) { at = p; until = t; },
    step(ctx) {
      const now = simTimeMs() / 1000;
      if (now > until || now < clock) at = null;   // a replay rewinds the clock
      clock = now;
      const p = at ?? ctx.player.player.pos, { hemi, hemiBase } = ctx.lighting;
      packDebrisLights(ctx.world.light?.list?.list ?? [], [p[0], p[1], p[2]], lightingRoomIdAt(ctx, p[0], p[2]), ctx.lighting.flashlight.spot.decay, packed);
      lanes.forEach((v, i) => v.fromArray(packed, i * 4));
      // The rig's full fill: where a level's probes take over part of the hemisphere light, they stand for the same amount.
      above.copy(hemi.color).multiplyScalar(hemiBase); below.copy(hemi.groundColor).multiplyScalar(hemiBase);
      for (const o of ctx.boot.handle.scene.children) if (o instanceof THREE.AmbientLight && o.visible) for (const c of [above, below]) {
        c.r += o.color.r * o.intensity; c.g += o.color.g * o.intensity; c.b += o.color.b * o.intensity;
      }
    },
  };
}
