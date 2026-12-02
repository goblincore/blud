// src/lab/sdf-zombie/webgpu/game-seams-body-discs.ts
//
// The dream preview's body mask seam (docs/dev-notes/2026-11-30-dream-look-test/live.html): where the drawn bodies
// are on screen, as discs (body-discs.ts). Plain data, computed only when asked: nothing in the game calls it, so
// the game is unchanged unless a page does.
import * as THREE from 'three/webgpu';
import type { GameContext } from './game-context';
import { bodyDiscs } from './body-discs';
import { shellAmpOf } from './game-hit-trace';
import { buildOuterHullInstances } from './shell-hull-outer';

export function createBodyDiscSeams(ctx: GameContext) {
  const vp = new THREE.Matrix4();
  return {
    /**
     * The bodies the game is drawing, as screen discs through the lens: `discs` is flat [u, v, r, ...] (u, v 0..1 of
     * the displayed frame with v = 0 at the top, r in screen heights), built from each body's outer hull spheres
     * grown by `margin` metres. `calls` is the renderer's running count of render calls: it moves when the game
     * has drawn since the last ask (the game does not draw on every display frame). No per-pixel occlusion: a
     * body half behind a wall keeps all its discs.
     */
    bodyDiscs(margin = 0.04): { calls: number; discs: number[] } {
      const { camera, renderer } = ctx.boot.handle;
      camera.updateMatrixWorld();
      vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      const bodies = ctx.world.actors.filter(a => ctx.render.visualActors.has(a)).map(a => a.posed());
      const spheres = buildOuterHullInstances(bodies, { shellAmp: shellAmpOf(ctx) });
      return {
        calls: renderer.info.calls,
        discs: bodyDiscs(spheres, vp.elements, camera.projectionMatrix.elements[5]!, ctx.render.postAa.lens, margin),
      };
    },
  };
}
