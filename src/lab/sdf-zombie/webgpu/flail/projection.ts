// src/lab/sdf-zombie/webgpu/flail/projection.ts
//
// Project the grip, bolt, ball and world targets through the current lens for the flail debug API.

import * as THREE from 'three/webgpu';
import type { GameContext } from '../game-context';
import { reticleNdc } from '../fisheye';
import type { FlailDebug } from './contract';
import type { FlailModel } from './model';

export function createFlailProjection(ctx: GameContext, model: FlailModel) {
  const { rig, ball, haft, anchorLocal } = model;
  /** A world point → screen NDC through the fisheye lens (gate readback only). */
  function screenNdc(w: THREE.Vector3): [number, number] {
    const cam = ctx.boot.handle.camera;
    cam.updateMatrixWorld();
    const v = w.clone().project(cam);
    const lens = ctx.render.postAa?.lens;
    const p = lens ? reticleNdc({ x: v.x, y: v.y }, lens) : { x: v.x, y: v.y };
    return [p.x, p.y];
  }
  /** Gate readback only (never per frame): where the ball, bolt and grip are on screen. */
  function ndcNow(): FlailDebug['ndc'] {
    const cam = ctx.boot.handle.camera;
    rig.updateMatrixWorld(true);
    const b = ball.getWorldPosition(new THREE.Vector3());
    const r = b.clone().add(new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0).multiplyScalar(0.06));
    const k = haft.localToWorld(anchorLocal.clone());
    const g = haft.getWorldPosition(new THREE.Vector3());
    const bn = screenNdc(b), rn = screenNdc(r);
    return { ball: bn, bolt: screenNdc(k), grip: screenNdc(g), ballR: Math.hypot(rn[0] - bn[0], rn[1] - bn[1]) };
  }

  return {
    ndcNow,
    toScreen(x: number, y: number, z: number) {
      const cam = ctx.boot.handle.camera;
      cam.updateMatrixWorld();
      const v = new THREE.Vector3(x, y, z).project(cam);
      if (v.z > 1) return null;
      return screenNdc(new THREE.Vector3(x, y, z));
    },
  };
}
