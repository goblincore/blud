// src/lab/sdf-zombie/webgpu/skeleton-spike/renderer/batches.ts
//
// Pool instance draws per geometry, prewarm new batches and retire unused revisions.

import * as THREE from 'three/webgpu';
import { NO_OWNER_PICKS, type PicksLike } from '../../bone-instancer';
import { SPLIT_INSTANCE_FLOATS } from '../mesh-split';
import { SEGMENT_MATRIX_FLOATS, ensureSegmentMatrices, instancedShareOf, setSegmentMatrix } from '../segment-instance';
import { markLive } from '../../mark-live';
import { ensureLights, eyeGlowRows, splitRows } from './instances';
import type { Materials } from './materials';

/** Updates a segment batch may sit unused before it is dropped (a stale revision's geometry). */
export const BATCH_IDLE_UPDATES = 120;
// Warm one new geometry per frame outside boot. A degenerate draw builds the
// shared pipeline before a wound exposes the bone. Keep every batch whose
// geometry is still referenced, even when none of its actors are visible.
export const PREWARM_PER_UPDATE = 1;
/** The warm draw's instance: shrunk to a point far below the floor, so it rasterises nothing (a tiny scale, not 0:
 *  the instance normal transform inverts the matrix). */
const WARM_MATRIX = new THREE.Matrix4().makeScale(1e-6, 1e-6, 1e-6).setPosition(0, -1000, 0);

export function createBatches(group: THREE.Group, layer: number, materials: Materials) {
  // INSTANCED DRAWS (optimisation pass, 2026-09-26; owner: "instance the skeleton bones"). One
  // instanced draw per segment geometry (shared across actors through the cache) and one for every
  // seated eye, filled per update with this frame's drawn segments. It was one THREE.Mesh per live
  // segment per actor (~250 draws on Night Train). The shaders read `positionGeometry`, not
  // `positionLocal`: the instancing folds the instance matrix into positionLocal, and the
  // segment-local appearance (patches, teeth, iris) must stay in the segment's own frame.
  // SHARED BUILDS (2026-10-28, segment-instance.ts): a batch is a plain Mesh on an InstancedBufferGeometry of its own
  // (instancedShareOf the segment's: the same vertex buffers) with the instance matrix as a named attribute, not an
  // InstancedMesh, which three keys by uuid: every batch of a material shares one node build and pipeline. `count` is
  // the batch's instances this update; the draw's is its geometry's `instanceCount` (the mesh's own stays 1).
  interface Batch { mesh: THREE.Mesh<THREE.InstancedBufferGeometry>; count: number; eye: boolean; organ: boolean; split: boolean; idle: number; owners: unknown[]; warm?: boolean; warmBase?: THREE.BufferGeometry }
  /** The batch's instance-matrix rows (segment-instance.ts), at least `cap` of them. */
  const rowsOf = (b: Batch, cap = 0) => ensureSegmentMatrices(b.mesh.geometry, cap);
  /** Take a batch out of the scene. Its draw geometry is this renderer's own (a closed batch's instancedShareOf, a
   *  split batch's twin, splitGeometryOf): disposed here, or three keeps it (its instance buffers, and through it the
   *  vertex data) for good. Disposing it also frees the GPU buffers of the vertex attributes it SHARES with the
   *  segment's geometry; three makes those again when another batch of that geometry is next drawn (checked on the
   *  GPU: NOTES.md, B7). The segment's geometry itself is the cache's, or the eye's: not ours to dispose. */
  const dropBatch = (geo: THREE.BufferGeometry, b: Batch) => {
    group.remove(b.mesh); b.mesh.dispose();
    b.mesh.geometry.dispose();
    batches.delete(geo);
  };
  const batches = new Map<THREE.BufferGeometry, Batch>();
  const referenced = new Map<THREE.BufferGeometry, boolean>();
  let warmBudget = PREWARM_PER_UPDATE, pending = 0, warmSplits = false;
  // The split copies' geometry for a segment (or the eye) geometry: the SAME vertex attributes and index (shared
  // objects, so one set of GPU buffers), and instance attributes of its own. The batch map is keyed by the geometry a
  // batch draws, so a closed batch and its split twin never share instance data.
  const splitGeometries = new WeakMap<THREE.BufferGeometry, THREE.InstancedBufferGeometry>();
  const splitGeometryOf = (base: THREE.BufferGeometry): THREE.InstancedBufferGeometry => {
    let g = splitGeometries.get(base);
    if (!g) {
      // A plate's twin is a plate, and a bone's twin is under its bone's paint: batchFor picks the material by the
      // user data instancedShareOf carries.
      const twin = instancedShareOf(base);
      // Disposed with its batch (dropBatch): the next split of this segment makes a new twin.
      twin.addEventListener('dispose', () => { if (splitGeometries.get(base) === twin) splitGeometries.delete(base); });
      g = twin;
      splitGeometries.set(base, g);
    }
    return g;
  };
  /** The batch that draws `geometry`. `split`: `geometry` is a splitGeometryOf, drawn on the split materials. */
  const batchFor = (geometry: THREE.BufferGeometry, eye: boolean, split = false, organ = false): Batch => {
    let b = batches.get(geometry);
    if (!b) {
      // A split batch draws its twin (already this renderer's instanced share); a closed one a share of its own.
      const drawGeometry = split ? geometry as THREE.InstancedBufferGeometry : instancedShareOf(geometry);
      if (!split) drawGeometry.userData.segmentBase = geometry;   // segment-instance.ts batchDraws
      const mesh = new THREE.Mesh(drawGeometry, materials.forBatch(geometry, eye, split, organ));
      mesh.name = organ ? 'skeleton-organs' : (eye ? 'skeleton-fleshy-eyes' : 'skeleton-segments') + (split ? '-split' : '');
      mesh.frustumCulled = false;
      mesh.layers.set(layer);
      ensureLights(drawGeometry, 16, split);
      group.add(mesh);
      b = { mesh, count: 0, eye, organ, split, idle: 0, owners: [] };
      batches.set(geometry, b);
    }
    return b;
  };
  const push = (b: Batch, m: THREE.Matrix4, owner: unknown) => {
    // Grown in place: new instance attributes on the same mesh (its render object, build and pipeline stay).
    const rows = rowsOf(b);
    if (b.count >= rows.count) ensureLights(b.mesh.geometry, rows.count * 2, b.split);
    b.owners[b.count] = owner;
    setSegmentMatrix(rowsOf(b), b.count++, m);
  };
  const redEyes = new WeakSet<object>();
  const show = { bones: true, eyes: true, organs: true };
  /** Test/diagnostic view of this update's instanced draws. */
  const drawn: { owner: unknown; eye: boolean; organ: boolean; matrix: THREE.Matrix4; geometry: THREE.BufferGeometry; piece: 0 | 1 | 2 | null }[] = [];
  /** Take `owner`'s instances out of the batches that draw `base` (closed, and its split twin) as they stand: the
   *  matrix goes to zero scale, and the diagnostics' list drops them. The next update leaves them out by itself. */
  const zeroM = new THREE.Matrix4().makeScale(0, 0, 0);
  const undraw = (owner: object, base: THREE.BufferGeometry) => {
    for (const g of [base, splitGeometries.get(base)]) {
      const b = g && batches.get(g);
      if (!b) continue;
      for (let i = 0; i < b.count; i++) if (b.owners[i] === owner) { const rows = rowsOf(b); setSegmentMatrix(rows, i, zeroM); rows.needsUpdate = true; }
      for (let i = drawn.length - 1; i >= 0; i--) if (drawn[i]!.owner === owner && drawn[i]!.geometry === g) drawn.splice(i, 1);
    }
  };
  /** `owner`'s light row as its bones are drawn now: from the first batch that draws one of its instances (every
   *  instance of an owner carries the same row). Null when nothing of it is drawn. Free debris copies it: a plate or
   *  a fragment has a light row of its own, so two victims in different rooms cannot overwrite it. */
  const lightRowOf = (owner: object): { picks: [number, number, number, number]; fill: number } | null => {
    for (const batch of batches.values()) {
      const slot = batch.owners.indexOf(owner);
      if (slot < 0 || slot >= batch.count) continue;
      const lights = batch.mesh.geometry.getAttribute('iLights');
      return { picks: [lights.getX(slot), lights.getY(slot), lights.getZ(slot), lights.getW(slot)], fill: batch.mesh.geometry.getAttribute('iFill').getX(slot) };
    }
    return null;
  };

  function begin() {
    drawn.length = 0;
    for (const b of batches.values()) b.count = 0;
    // Every closed segment geometry a live source references this update (organ flag as the value): the pre-warm's
    // list, and what keeps an undrawn batch from being dropped as idle.
    referenced.clear();
  }

  function finish() {
    // PRE-WARM: a batch for each referenced geometry that has none (within this update's budget), drawn below as
    // one degenerate instance so three builds its nodes and pipeline now and not on the first hit that exposes it.
    warmSplits = false;
    let budget = warmBudget;
    warmBudget = PREWARM_PER_UPDATE;
    pending = 0;
    for (const [geo, organ] of referenced) {
      if (batches.has(geo)) continue;
      if (budget <= 0) { pending++; continue; }
      batchFor(geo, false, false, organ).warm = true;
      budget--;
    }
    for (const [geo, b] of batches) {
      b.mesh.geometry.instanceCount = b.count;
      b.owners.length = b.count;
      b.mesh.visible = b.count > 0 && (b.organ ? show.organs : b.eye ? show.eyes : show.bones);
      if (b.eye && (b.count || b.warm)) {
        const glow = eyeGlowRows(b.mesh.geometry, rowsOf(b).count);
        for (let i = 0; i < b.count; i++) glow.setX(i, Number(redEyes.has(b.owners[i] as object)));
        markLive(glow, b.count);
      }
      if (b.count > 0) {
        markLive(rowsOf(b), b.count, SEGMENT_MATRIX_FLOATS); b.idle = 0;
        if (b.split) markLive(splitRows(geo), b.count, SPLIT_INSTANCE_FLOATS);
      } else if (b.warm) {
        // The pre-warm draw: one instance that rasterises nothing, this update only (the next sets count 0 again).
        setSegmentMatrix(rowsOf(b), 0, WARM_MATRIX);
        markLive(rowsOf(b), 1, SEGMENT_MATRIX_FLOATS);
        b.mesh.geometry.instanceCount = 1;
        b.mesh.visible = true;
      }
      // A segment geometry no source references any more (a revision replaced it: a sever, an anatomy change)
      // drops its batch after a while; the cache owns the geometry itself. One a source still references stays,
      // drawn or not: dropping it would rebuild its nodes and pipeline on its next draw (PREWARM_PER_UPDATE).
      else if (!b.eye) {
        b.idle = referenced.has(b.warmBase ?? geo) ? 0 : b.idle + 1;
        if (b.idle > BATCH_IDLE_UPDATES) dropBatch(geo, b);
      }
      b.warm = false;
    }
  }

  return {
    redEyes, begin, finish, push, batchFor, splitGeometryOf, undraw, lightRowOf, referenced, show, drawn,
    get warmSplits() { return warmSplits; },
    clear() {
      for (const [geo, b] of [...batches]) dropBatch(geo, b);
      referenced.clear();
      pending = 0;
      drawn.length = 0;
    },
    get draws() { let n = 0; for (const b of batches.values()) if (b.count > 0) n++; return n; },
    prewarmNext(n = Infinity, splits = false) { warmBudget = Math.max(0, n); warmSplits = splits; },
    get prewarmPending() { return pending; },
    syncLights(lightsOf: (owner: unknown) => PicksLike | null | undefined, fillOf?: (owner: unknown) => number) {
      for (const b of batches.values()) {
        if (b.count === 0) continue;
        const attr = b.mesh.geometry.getAttribute('iLights') as THREE.InstancedBufferAttribute;
        const fAttr = b.mesh.geometry.getAttribute('iFill') as THREE.InstancedBufferAttribute;
        const arr = attr.array as Float32Array;
        const fArr = fAttr.array as Float32Array;
        for (let i = 0; i < b.count; i++) {
          const owner = b.owners[i];
          const l = lightsOf(owner);
          const o = i * 4;
          if (l) { arr[o] = l.x; arr[o + 1] = l.y; arr[o + 2] = l.z; arr[o + 3] = l.w; }
          else { arr[o] = NO_OWNER_PICKS; arr[o + 1] = NO_OWNER_PICKS; arr[o + 2] = NO_OWNER_PICKS; arr[o + 3] = NO_OWNER_PICKS; }
          fArr[i] = l && fillOf ? fillOf(owner) : 1;
        }
        markLive(attr, b.count);
        markLive(fAttr, b.count);
      }
    },
    ownerLights(owner: unknown) {
      const out: number[][] = [];
      for (const b of batches.values()) {
        const arr = (b.mesh.geometry.getAttribute('iLights') as THREE.InstancedBufferAttribute).array as Float32Array;
        for (let i = 0; i < b.count; i++) if (b.owners[i] === owner) out.push(Array.from(arr.subarray(i * 4, i * 4 + 4)));
      }
      return out;
    },
    ownerFill(owner: unknown) {
      const out: number[] = [];
      for (const b of batches.values()) {
        const arr = (b.mesh.geometry.getAttribute('iFill') as THREE.InstancedBufferAttribute).array as Float32Array;
        for (let i = 0; i < b.count; i++) if (b.owners[i] === owner) out.push(arr[i]!);
      }
      return out;
    },
  };
}

export type Batches = ReturnType<typeof createBatches>;
