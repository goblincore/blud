// src/lab/sdf-zombie/webgpu/dream-relight-capture.ts
//
// Capture a matched set of raw zombie renders under independent lamps in Solo Studio.

import { Vector3 } from 'three/webgpu';
import { headQuatOf } from '../rig-bind';
import { snapshotActor } from './dream-motion';
import { createStudioCamera } from './dream-studio';
import type { GameContext } from './game-context';

interface Lamp { name: string; azimuth: number; elevation: number; power: number }

export function createRelightCapture(ctx: GameContext) {
  const render = createStudioCamera(ctx);
  let running = false;
  return async (framing: { yaw: number; distance: number; height: number }, lamps: Lamp[]) => {
    const a = ctx.world.actors[0];
    if (!a || running) throw new Error('Expected one idle Solo subject');
    const { yaw } = a.pose();
    const actor = snapshotActor(0, a.drawnBody().clusters, yaw, headQuatOf(a.boundRig(), yaw));
    const u = a.view.uniforms;
    const restore = [u.spotCfg.value, u.lightListCfg.value, u.levelShadowCfg.value] as const;
    const previous = restore.map(v => v.clone());
    running = true;
    ctx.boot.loopControl.suspend();
    try {
      // Only the analytic lamp moves. Discard camera-bound shadow maps and
      // the light list, which would otherwise replace the analytic key.
      u.lightListCfg.value.x = u.levelShadowCfg.value.x = 0;
      const frames = [];
      for (const lamp of lamps) {
        const position = new Vector3(), axis = new Vector3();
        const shot = render(actor, framing, eye => {
          const { azimuth: az, elevation: el } = lamp;
          const r = framing.distance;
          position.set(Math.sin(az)*Math.cos(el), Math.sin(el), Math.cos(az)*Math.cos(el));
          axis.copy(position).negate();
          position.multiplyScalar(r).z -= r;
          u.spotPos.value.copy(position).applyMatrix4(eye.matrixWorld);
          u.spotAxis.value.copy(axis).transformDirection(eye.matrixWorld);
          // Zero selects the gallery key in the native march. Keep the
          // dungeon's off-state floor and a broad cone over the whole body.
          u.spotCfg.value.set(Math.max(.0001, lamp.power), .74, .62, 24);
        });
        if (!shot) throw new Error('No torso for relighting capture');
        const { raw, camera } = shot;
        const { width, height } = raw;
        const pixels = await ctx.boot.handle.renderer.readRenderTargetPixelsAsync(raw, 0, 0, width, height);
        if (!(pixels instanceof Float32Array) || pixels.length !== width * height * 4) {
          throw new Error('Expected a full RGBA32F march target, got ' + pixels.constructor.name);
        }
        // CDP returns by value. Send only the SDF hits, retaining their
        // pixel index, linear RGB and hardware depth as exact float bits.
        const packed = new Uint32Array(width*height*5);
        const bits = new Uint32Array(pixels.buffer, pixels.byteOffset, pixels.length);
        let n = 0;
        for (let i = 0; i < pixels.length; i += 4) {
          const z = pixels[i+3]!;
          if (z <= 0 || z >= 1) continue;
          packed[n++] = i/4;
          for (let j = 0; j < 4; j++) packed[n++] = bits[i+j]!;
        }
        if (n < 5000) throw new Error('No valid SDF subject in frame');
        const bytes = new Uint8Array(packed.buffer, 0, n*4);
        let text = '';
        for (let i = 0; i < bytes.length; i += 16384) {
          text += String.fromCharCode(...bytes.subarray(i, i+16384));
        }
        frames.push({ lamp, position: position.toArray(), axis: axis.toArray(), config: u.spotCfg.value.toArray(),
          width, height, projectionInverse: camera.projectionMatrixInverse.toArray(), data: btoa(text) });
      }
      return frames;
    } finally {
      restore.forEach((v,i) => v.copy(previous[i]!));
      ctx.boot.loopControl.release();
      running = false;
    }
  };
}
