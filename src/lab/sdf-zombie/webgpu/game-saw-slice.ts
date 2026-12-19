// src/lab/sdf-zombie/webgpu/game-saw-slice.ts
//
// Release a sawn zombie into paired SDF pieces with their own clipped skeleton and organ meshes.
import * as THREE from 'three/webgpu';
import type { Vec3 } from '../types';
import { planSlice, worldSlice, type SlicePlane } from '../saw-slice';
import { squashFactors, type Chunk } from '../gib-chunks';
import type { GameContext } from './game-context';
import type { ZombieActor } from './game-actor';
import { releaseSkeletonActor } from './game-skeleton-actors';
import { retireActor } from './game-gib-spawn';
import { spawnChunkPiece } from './game-chunk-pieces';
import { buildSawAnatomy } from './skeleton-spike/saw-anatomy';
import { attachSawSpill, type SawSpill } from './game-saw-spill';
import { attachSawTissue, type TissuePair } from './game-saw-tissue';

export interface SawSliceDebug {
  actorId: number;
  boneCaps: number;
  organCaps: number;
  boneTriangles: number;
  organTriangles: number;
  pieces: SlicePlane[];
  loose: SlicePlane[];
}

export interface SliceAttachment {
  update(state: Chunk, visible: boolean, dt?: number): void;
  dispose(): void;
}

/** The proxy box changes size as the body turns. Give its anatomy the chunk transform directly,
 * using a sibling in the mesh pass. Its lifetime is the live piece's, even if the GPU view recycles. */
function attach(ctx: GameContext, object: THREE.Group, origin: Vec3, tissue?: TissuePair, spill?: SawSpill): SliceAttachment {
  object.matrixAutoUpdate = false;
  const rotation = new THREE.Quaternion();
  const scale = new THREE.Matrix4();
  const offset = new THREE.Matrix4().makeTranslation(-origin[0], -origin[1], -origin[2]);
  ctx.boot.handle.scene.add(object);
  ctx.boot.deferredApi?.router.register(object, 'mesh', 'level-only');
  return {
    update(state, visible, dt = 0) {
      const { sx, sy, sz } = squashFactors(state);
      object.matrix.makeRotationFromQuaternion(rotation.set(...state.quat)).premultiply(scale.makeScale(sx, sy, sz))
        .setPosition(...state.pos).multiply(offset);
      object.matrixWorldNeedsUpdate = true;
      object.visible = visible && ctx.render.bonesVisible;
      tissue?.moved(dt);
      spill?.moved(dt, state.floorY);
    },
    dispose() {
      tissue?.release();
      ctx.boot.deferredApi?.router.unregister(object);
      object.removeFromParent();
      object.traverse(o => {
        if (!(o instanceof THREE.Mesh)) return;
        o.geometry.dispose();
        o.material.dispose();
      });
    },
  };
}

export function sliceZombie(ctx: GameContext, actor: ZombieActor, point: Vec3, normal: Vec3, bar: Vec3, chain: Vec3) {
  if (!ctx.world.actors.includes(actor)) return null;
  // fleshEviction protects flying eyes ahead of ordinary pieces. Reserve room for
  // the whole cut so a loose limb cannot evict a half we just spawned.
  let available = ctx.bake.maxChunks;
  for (const piece of ctx.bake.liveChunks) if (piece.tag === 'eye') available--;
  if (available < 2) return null;
  const prims = actor.posed().prims;
  const plan = planSlice(prims, point, normal, bar, chain);
  if (!plan || available < 2 + plan.loose.length) return null;
  const { halves, loose } = plan;
  // Read the posed kit before removing its source. No substitute bones if this renderer has no mesh cache.
  const anatomy = buildSawAnatomy(ctx, actor, point, normal, loose);
  if (!anatomy) return null;
  const template = { uniforms: actor.view.uniforms, volumeTexture: actor.view.volumeTexture };
  const from = actor.pose().pos;
  const groups = [anatomy.positive, anatomy.negative, ...anatomy.separate];
  const lights = ctx.world.levelLightLists?.get(actor.room);
  const tissue = attachSawTissue(prims, point, normal, anatomy.positive, anatomy.negative, lights, bar);
  const spill = attachSawSpill(anatomy.organLoops, normal, bar, anatomy.positive, anatomy.negative, lights);
  const ids = [...halves, ...loose].map((h, i) => {
    const piece = spawnChunkPiece(ctx, {
      limb: loose[i - 2]?.limb ?? (h.prims.some(p => p.limb === 'head') ? 'head' : 'torso'),
      origin: h.origin, prims: h.prims, tornAt: [], bones: [], slice: h.plane,
      support: h.support, spinAngVel: h.spin, restitution: 0.18, wallRestitution: 0.2,
    }, template, h.velocity, from);
    // Fit the box to the local prim bounds. A tumbling body's circumsphere can fill the screen.
    piece.view.morph([]);
    piece.attachment = attach(ctx, groups[i]!, h.origin, i < 2 ? tissue : undefined, spill?.group === groups[i] ? spill : undefined);
    piece.attachment.update(piece.state, piece.view.object.visible);
    return piece.id;
  });
  // The pieces own copies of the segment geometry. Return the vacated crowd slot now, since
  // rebuildCast only visits actors still in the roster. The chunk template retains the look.
  releaseSkeletonActor(ctx, actor);
  retireActor(ctx, actor);
  // Don't keep the actor or its geometry alive for the debug readback after the pieces recycle.
  const summary = { actorId: actor.id, ...anatomy.stats };
  const planes = (list: number[]) => list.flatMap(id => {
    const c = ctx.bake.liveChunks.find(p => p.id === id)?.state;
    return c?.slice ? [worldSlice(c, c.slice)] : [];
  });
  return (): SawSliceDebug => ({ ...summary, pieces: planes(ids.slice(0, 2)), loose: planes(ids.slice(2)) });
}
