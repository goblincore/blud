// src/lab/sdf-zombie/webgpu/game-reprojection.ts
//
// Alternates full scene renders with camera-only presents in the live FPS loop.
import * as THREE from 'three/webgpu';
import type { GameContext } from './game-context';
import { canReproject, displayRate } from './reprojection';

interface Sample {
  at: number;
  kind: 'real' | 'warp' | 'repeat';
  angle: number;
  done?: number;
}

export function installReprojection(ctx: GameContext): void {
  const rate = displayRate(location.search);
  const params = new URLSearchParams(location.search);
  const measure = params.get('presentstats') === '1';
  if (!rate && !measure) return;
  const { handle } = ctx.boot;
  const cam = handle.camera;
  const post = ctx.render.postAa;
  const rotation = new THREE.Quaternion();
  const eye = new THREE.Vector3();
  const projection = new THREE.Matrix4();
  const toOld = new THREE.Matrix4();
  const map = new THREE.Matrix4();
  let last = -Infinity;
  let ready = false;
  const log: Sample[] = [];
  const queue = (handle.renderer.backend as unknown as {
    device?: { queue: { onSubmittedWorkDone(): Promise<void> } }
  }).device?.queue;
  if (measure) Object.assign(window, { __presentLog: log });
  function sample(at: number, kind: Sample['kind'], angle: number): void {
    if (!measure) return;
    const entry: Sample = { at, kind, angle };
    log.push(entry);
    if (log.length > 1800) log.splice(0, 600);
    void queue?.onSubmittedWorkDone().then(() => { entry.done = performance.now(); }, () => {});
  }
  function saveCamera(): void {
    rotation.copy(cam.quaternion);
    eye.copy(cam.position);
    projection.copy(cam.projectionMatrix);
    toOld.makeRotationFromQuaternion(rotation).transpose().premultiply(projection);
  }
  if (rate) handle.setFrameCap(rate);
  handle.setLivePresenter((draw, now) => {
    const angle = rotation.angleTo(cam.quaternion);
    const valid = rate && ready && canReproject(rate, now - last,
      angle, eye.distanceTo(cam.position), !projection.equals(cam.projectionMatrix));
    last = now;
    if (valid) {
      // P_old * inverse(R_old) * R_new * inverse(P_new). Translation would reveal hidden surfaces.
      map.makeRotationFromQuaternion(cam.quaternion).multiply(cam.projectionMatrixInverse).premultiply(toOld);
      if (post.presentRotation(map)) {
        ready = false;
        sample(now, angle > 1e-5 ? 'warp' : 'repeat', angle);
        return;
      }
    }
    draw();
    saveCamera();
    ready = true;
    sample(now, 'real', angle);
  });
}
