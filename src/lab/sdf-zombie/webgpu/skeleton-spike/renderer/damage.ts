// src/lab/sdf-zombie/webgpu/skeleton-spike/renderer/damage.ts
//
// Resolve skull rays, projectile passes, eye impacts and whole-head destruction against the drawn pose.

import type { RenderResources } from './setup';
import * as THREE from 'three/webgpu';
import type { BoneFieldSource } from '../contract';
import { SKULL_REACH, damageSkull, explodeSkull, intactSkull, type SkullDamage } from '../../../skull-fracture';
import type { Vec3 } from '../../../types';
import {
  skullCopiesBound, skullOwnerAt, skullShotCast, skullSplitRayHit,
  skullStruck, type SkullHeadFrame, type SkullShotStep, type SkullStrikes,
} from '../skull-split-hit';
import type { SegmentMeshRenderer } from './contract';
import { createDebris } from './debris';
import { createFragments } from './fragments';

export function createDamage(resources: RenderResources) {
  const { cache, pose, batches, eyes, spawnSkull } = resources;
  const { skullSplitFor, headMatrix, liveJag, pieceTurn } = pose;
  const { eyeGeometry } = eyes;
  const { undraw } = batches;
  const turnM = new THREE.Matrix4();
  const { detach, dropSegments } = createDebris(resources);
  const fragments = createFragments(resources);
  const { explodeSculpt } = fragments;
  let skullDamage = new WeakMap<object, SkullDamage>();
  /** The live head of `sources` that carries the anatomical skull (undefined: none). */
  const skullSourceOf = (sources: readonly BoneFieldSource[]) => sources.find(s => s.segment === 'head' && s.isLive() && cache.skullKitOf(s.character)?.supports(s));
  /** What the world ray `point` + t `direction`, `reach` long, meets on `owner`'s anatomical skull where it is drawn
   *  (`hit` null: no bone), with the skull, its split and its damage as the ray found them. Null: no such skull. */
  const meetSkull = (owner: object, sources: readonly BoneFieldSource[], point: Vec3, direction: Vec3, reach: number) => {
    const skullSource = skullSourceOf(sources);
    const skull = skullSource && cache.skullKitOf(skullSource.character)?.head(skullSource);
    if (!skullSource || !skull || !spawnSkull) return null;
    const matrix = headMatrix(owner, skullSource), inverse = matrix.clone().invert();
    // The closed head's frame, the plates' own. A closed head's ray is taken into it as it always was.
    const frame: SkullHeadFrame = {
      toLocal: p => new THREE.Vector3(...p).applyMatrix4(inverse).toArray() as Vec3,
      toWorld: p => new THREE.Vector3(...p).applyMatrix4(matrix).toArray() as Vec3,
      dirToLocal: v => new THREE.Vector3(...v).transformDirection(inverse).toArray() as Vec3,
    };
    const split = skullSplitFor(owner, skullSource.segment);
    const before = skullDamage.get(owner) ?? intactSkull(skull.pieces.length);
    const hit = skullSplitRayHit(skull.pieces, before, split, frame, [...point] as Vec3, [...direction] as Vec3, liveJag(), reach);
    return { skullSource, skull, split, before, hit };
  };
  /** Cast that ray and damage the plate it meets (null: none). A plate that breaks leaves from the copy the ray met. */
  const castSkull = (
    owner: object, sources: readonly BoneFieldSource[], point: Vec3, direction: Vec3, kind: 'pellet' | 'slug', reach: number,
  ): { released: number; plate: number | null } => {
    const met = meetSkull(owner, sources, point, direction, reach);
    if (!met) return { released: 0, plate: null };
    const { hit, split } = met;
    const result = damageSkull(met.before, hit ? hit.plate : null, kind);
    skullDamage.set(owner, result.state);
    // The plate that breaks is the one that was hit: it leaves from the copy the ray met.
    detach(owner, met.skullSource, met.skull, result.detached, [...direction] as Vec3, split && hit ? () => pieceTurn(split, hit.piece, turnM) : null);
    return { released: result.detached.length, plate: hit ? hit.plate : null };
  };
  const fractureSkull = (owner: object, sources: readonly BoneFieldSource[], point: Vec3, direction: Vec3, kind: 'pellet' | 'slug'): number =>
    castSkull(owner, sources, point, direction, kind, SKULL_REACH).released;
  /** One step of a projectile at `owner`'s skull (skull-split-hit.ts skullShotCast decides the ray). The head is OPEN
   *  when the march draws its split (the last update's hook) and its skull is the anatomical one: only then does the
   *  step's start, a step with no flesh, or the projectile's memory `by` matter. Returns the plates released. */
  const shootSkull = (owner: object, sources: readonly BoneFieldSource[], step: SkullShotStep, kind: 'pellet' | 'slug', by?: SkullStrikes): number => {
    const source = spawnSkull && pose.hasSplit(owner) ? skullSourceOf(sources) : undefined;
    const skull = source && cache.skullKitOf(source.character)?.head(source);
    const open = !!source && !!skull;
    const cast = skullShotCast(open, step, open && skullStruck(by, owner), () => {
      // Every copy of the skull, the closed bone's sphere turned about the hinge.
      const m = headMatrix(owner, source!), sphere = skull!.mesh.geometry.boundingSphere!;
      return skullCopiesBound(sphere.center.clone().applyMatrix4(m).toArray() as Vec3, sphere.radius * m.getMaxScaleOnAxis(), skullSplitFor(owner, 'head'));
    });
    if (!cast) return 0;
    const hit = castSkull(owner, sources, cast.origin, cast.direction, kind, cast.reach);
    if (open && by && hit.plate !== null) (by.skulls ??= []).push(owner);
    return hit.released;
  };

  const controls: Pick<SegmentMeshRenderer,
    'fractureSkull' | 'skullPass' | 'skullRay' | 'impact' | 'skullState' | 'explodeSkull' | 'dropSegments' | 'fragmentStats'
  > = {
    fractureSkull,
    skullPass: (owner, sources, from, to, direction, kind, by) => shootSkull(owner, sources,{ from, to, direction, flesh: null }, kind, by),
    skullRay(owner, sources, point, direction, reach = SKULL_REACH) {
      const met = meetSkull(owner, sources, point, direction, reach), hit = met?.hit;
      return met && hit ? { plate: met.skull.pieces[hit.plate]!.id, piece: hit.piece, distance: hit.distance } : null;
    },
    impact(owner, sources, point, direction, kind, step) {
      if (step) shootSkull(owner, sources,{ from: step.from, to: [...point], direction: [...direction], flesh: [...point] }, kind, step.by);
      else fractureSkull(owner, sources, point, direction, kind);
      return eyes.eject(owner, sources, point, direction, kind);
    },
    skullState(owner) {
      const missing = skullDamage.get(owner)?.missing ?? 0;
      // (Every skull asset's plates are SKULL_PIECES, in that order: any kit of the page names them.)
      return { missing, pieces: cache.skullKit ? cache.skullKit.source.filter((_, i)=>missing & (1<<i)).map(p=>p.id) : [] };
    },
    dropSegments,
    fragmentStats: fragments.fragmentStats,
    explodeSkull(owner, sources, direction) {
      const source = sources.find(s => s.segment === 'head' && cache.skullKitOf(s.character)?.supports(s));
      const skull = source && cache.skullKitOf(source.character)?.head(source);
      // No anatomical skull on this head: the sculpted mesh is cut into fragments.
      if (!source || !skull || !spawnSkull) return explodeSculpt(owner, sources, direction);
      const result = explodeSkull(skullDamage.get(owner) ?? intactSkull(skull.pieces.length));
      skullDamage.set(owner, result.state);
      // A plate the fracture runs through is drawn in two copies; the fragment is the whole plate, and goes with the
      // piece that owns its pivot.
      const split = skullSplitFor(owner, source.segment), jag = liveJag();
      detach(owner, source, skull, result.detached, direction, split ? (_index, pivot) => pieceTurn(split, skullOwnerAt(split, pivot, jag), turnM) : null);
      // The skull and its seated eyes stop being drawn in this call, as the sculpted head's do: the next update may
      // be a frame away (a held half-rate frame skips it), and that frame would show the skull and its thrown plates
      // together. Whole, the skull is one merged geometry; with plates lost it is its surviving plates.
      undraw(owner, cache.get(source).geometry);
      for (const piece of skull.pieces) undraw(owner, piece.geometry);
      undraw(owner, eyeGeometry);
      return result.detached.length;
    },
  };
  return {
    controls,
    isExploded: fragments.isExploded,
    missingPlates: (owner: object) => skullDamage.get(owner)?.missing ?? 0,
    clear() {
      skullDamage = new WeakMap();
      fragments.clear();
    },
  };
}
export type Damage = ReturnType<typeof createDamage>;
