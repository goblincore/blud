// src/lab/sdf-zombie/webgpu/game-seams-body-discs.ts
//
// The dream preview's body mask seam (docs/dev-notes/2026-11-30-dream-look-test/live.html): where the drawn bodies
// are on screen, as discs (body-discs.ts). Plain data, computed only when asked: nothing in the game calls it, so
// the game is unchanged unless a page does.
import * as THREE from 'three/webgpu';
import type { BuiltBody } from '../types';
import type { GameContext } from './game-context';
import { bodyInSight } from './actor-sight';
import { bodyDiscs } from './body-discs';
import { shellAmpOf } from './game-hit-trace';
import { buildOuterHullInstances } from './shell-hull-outer';

export function createBodyDiscSeams(ctx: GameContext) {
  const vp = new THREE.Matrix4();
  const eyeAt = new THREE.Vector3();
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
    /**
     * The same discs, one list a body, with the actor's id: `bodies[i].discs` is flat [u, v, r, ...] as above. For
     * a page or a capture that treats each enemy apart (its own noise, its own seed). `kind` is which character it
     * is (the registry name: 'soldier', 'flayer', ...), for one that treats each TYPE apart. `head` is the same for the
     * body's head alone (its `limb: 'head'` clusters still alive; [] for a headless body or a head off screen), for
     * a capture that treats the face apart from the flesh. `seen` and `headSeen` say whether the camera has a
     * clear line to any part of the body, and to its head (actor-sight.ts, the march cull's own test, which errs
     * toward seen): the discs alone do not, and with the culls off every body in the level has them, walls or
     * no walls. A body with no disc on screen is left out.
     */
    bodyDiscsById(margin = 0.04): { calls: number; bodies: { id: number; kind: string; seen: boolean; headSeen: boolean; discs: number[]; head: number[] }[] } {
      const { camera, renderer } = ctx.boot.handle;
      camera.updateMatrixWorld();
      vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      const focalY = camera.projectionMatrix.elements[5]!;
      const discsOf = (body: BuiltBody) =>
        bodyDiscs(buildOuterHullInstances([body], { shellAmp: shellAmpOf(ctx) }), vp.elements, focalY, ctx.render.postAa.lens, margin);
      camera.getWorldPosition(eyeAt);
      const eye: [number, number, number] = [eyeAt.x, eyeAt.y, eyeAt.z];
      const inSight = (clusters: BuiltBody['clusters']) => bodyInSight(eye, clusters, ctx.world.colliders, ctx.world.sightOccluder ?? undefined);
      const bodies = ctx.world.actors.filter(a => ctx.render.visualActors.has(a)).map(a => {
        const posed = a.posed();
        const headOnly = posed.clusters.filter(c => c.limb === 'head' && c.alive);
        return {
          id: a.id, kind: a.characterName(), seen: inSight(posed.clusters), headSeen: headOnly.length > 0 && inSight(headOnly),
          discs: discsOf(posed), head: headOnly.length > 0 ? discsOf({ ...posed, clusters: headOnly }) : [],
        };
      }).filter(b => b.discs.length > 0);
      return { calls: renderer.info.calls, bodies };
    },
  };
}
