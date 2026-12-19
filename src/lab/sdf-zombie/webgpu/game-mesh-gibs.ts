// src/lab/sdf-zombie/webgpu/game-mesh-gibs.ts
//
// MESH GIBS (melee head damage, plan Task 11; spec §14 decision 3). A plain three mesh riding the SAME gib
// physics as the SDF chunks: a gib-chunks `Chunk` built with makeChunk, stepped with stepChunk against
// chunkCollidersAt in the chunk loop (game-main, next to the SDF chunk step), and posed from it every frame —
// position, rotation and the landing squash (squashFactors, world axes after the rotation, the chunkPoint
// transform). Used by the modelled brain and anatomical skull fragments.
//
// The list lives on ctx.gibs.meshGibs, with separate bounded pools for skull plates, torn meat chunks, the chainsaw's
// meat and other meshes.
// rebuildCast clears them all. Brain meshes share their owner's geometry/material; skull fragments own
// their geometry (including light rows) and dispose it on removal, while retaining the shared material.
import * as THREE from 'three/webgpu';
import type { GameContext } from './game-context';
import type { MeshGibOpts } from './game-state-boot';
import type { MeshGib } from './game-state-gibs';
import type { Vec3 } from '../types';
import { chunkSettled, makeChunk, squashFactors, stepChunk } from '../gib-chunks';
import { chunkCollidersAt, seatChunkSpawn } from './game-hit-trace';

export const MESH_GIB_CAP = 8;
/** Torn meat chunks (game-meat-gib.ts) keep their own pool, so a slug's burst never evicts a brain. */
export const MEAT_GIB_CAP = 16;
/** The chainsaw's torn chunks (game-bleed.ts throwSawFlesh) keep their own pool too: a long grind evicts its own
 *  oldest chunks, never a gun crater's. */
export const SAW_MEAT_GIB_CAP = 10;
/** A complete skull has fourteen plates; keep its pool separate from brains. */
export const SKULL_GIB_CAP = 32;

/** The bounded pool a mesh gib's tag puts it in, and that pool's cap. */
export type MeshGibPool = 'mesh' | 'meat' | 'saw-meat' | 'skull';
export function meshGibPool(tag: string): MeshGibPool {
  return tag === 'skull' || tag === 'meat' || tag === 'saw-meat' ? tag : 'mesh';
}
export function meshGibCap(tag: string): number {
  const pool = meshGibPool(tag);
  return pool === 'skull' ? SKULL_GIB_CAP : pool === 'meat' ? MEAT_GIB_CAP : pool === 'saw-meat' ? SAW_MEAT_GIB_CAP : MESH_GIB_CAP;
}

/** Mesh gib ids (MeshGib.id): the blood-trail clocks key on them. */
let nextMeshGibId = 0;

const _m = new THREE.Matrix4();
const _s = new THREE.Matrix4();
const _q = new THREE.Quaternion();

/** Pose the object from its chunk: T(pos) · S(squash, world axes) · R(quat). */
function pose(g: MeshGib): void {
  const c = g.state;
  _q.set(c.quat[0], c.quat[1], c.quat[2], c.quat[3]);
  _m.makeRotationFromQuaternion(_q);
  const { sx, sy, sz } = squashFactors(c);
  _m.premultiply(_s.makeScale(sx, sy, sz));
  _m.setPosition(c.pos[0], c.pos[1], c.pos[2]);
  g.object.matrix.copy(_m);
  g.object.matrixWorldNeedsUpdate = true;
}

function remove(ctx: GameContext, g: MeshGib): void {
  ctx.boot.deferredApi?.router.unregister(g.object);
  g.object.removeFromParent();
  if(g.tag==='skull')g.object.traverse(o=> {
    const mesh=o as THREE.Mesh;
    if(mesh.isMesh && mesh.geometry.userData.ownedSkullDebris)mesh.geometry.dispose();
  });
  g.onRemove?.(g.object);
}

/** ctx.boot.spawnMeshGib: add `object` to the scene riding a new chunk. */
export function spawnMeshGib(
  ctx: GameContext, object: THREE.Object3D, pos: Vec3, vel: Vec3, angVel: Vec3, radius: number, opts?: MeshGibOpts,
): void {
  // A fixed rng: the tumble draw is overridden by `angVel`, and must not consume rngStreams.misc.
  // Sector levels (plan 3b): clamped inside the level from opts.from (the body centre) and seeded with its floor.
  const state = seatChunkSpawn(ctx, makeChunk('head', [...pos] as Vec3, [...vel] as Vec3, radius, opts?.longAxis ?? [0, 1, 0], () => 0.5, 'gob',
    { angVel: [...angVel] as Vec3 }, opts?.support), opts?.from);
  if (opts?.restitution !== undefined) state.restitution = opts.restitution;
  object.matrixAutoUpdate = false;
  ctx.boot.handle.scene.add(object);
  ctx.boot.deferredApi?.router.register(object, 'mesh', 'level-only');
  const g: MeshGib = { state, object, tag: opts?.tag ?? 'mesh', id: ++nextMeshGibId, onRemove: opts?.onRemove };
  pose(g);
  ctx.gibs.meshGibs.push(g);
  const pool = meshGibPool(g.tag);
  const cap = meshGibCap(g.tag);
  const samePool = (q: MeshGib) => meshGibPool(q.tag) === pool;
  while (ctx.gibs.meshGibs.filter(samePool).length > cap) {
    const index = ctx.gibs.meshGibs.findIndex(samePool);
    remove(ctx,ctx.gibs.meshGibs.splice(index,1)[0]!);
  }
}

/** One physics step for every mesh gib (a settled one is left alone: nothing about it can change). */
export function stepMeshGibs(ctx: GameContext, dt: number): void {
  for (const g of ctx.gibs.meshGibs) {
    if (chunkSettled(g.state)) continue;
    g.state = stepChunk(g.state, dt, chunkCollidersAt(ctx, g.state.pos));
    pose(g);
  }
}

/** Take every mesh gib out of the scene (a cast rebuild / level reset). */
export function clearMeshGibs(ctx: GameContext): void {
  for (const g of ctx.gibs.meshGibs) remove(ctx, g);
  ctx.gibs.meshGibs.length = 0;
}
