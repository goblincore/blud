// src/lab/sdf-zombie/webgpu/skeleton-spike/renderer/frame.ts
//
// Refresh actor slots and pose the visible bones, eyes and exposed organs for one forward frame.

import type { RenderResources } from './setup';
import * as THREE from 'three/webgpu';
import { teethSkin } from '../../dream-skin.wgsl';
import { splitsHead } from '../../../head-split';
import { segmentBoundSphere } from '../organ-reach';
import type { SegmentMeshRenderer } from './contract';
import type { Damage } from './damage';
import { createDraws } from './draw';
import { organNeeded, segmentDrawn, segmentNeeded } from './visibility';

export function createFrame(resources: RenderResources, damage: Damage) {
  const { cache, group, batches, pose, eyes, prepareGeometry } = resources;
  const { eyeSeats, eyeGeometry } = eyes;
  const { batchFor, splitGeometryOf, referenced } = batches;
  const { skullSplitFor } = pose;
  const extraM = new THREE.Matrix4();
  interface Slot { keys: string[]; eyes: { index: number; center: readonly [number, number, number]; radius: number }[][] }
  const slots: Slot[] = [];
  const stats = {
    actors: 0, segments: 0, rigid: 0, limb: 0, hidden: 0, verts: 0, tris: 0,
    overflow: 0, clamped: 0, droppedQuads: 0, organs: 0,
  };
  const eyeM = new THREE.Matrix4(), tmpM = new THREE.Matrix4();
  const one = new THREE.Vector3(1, 1, 1), pv = new THREE.Vector3(), qv = new THREE.Quaternion();
  const { drawPieces, drawBone, centreV, segM } = createDraws(batches, pose, stats);

  const update: SegmentMeshRenderer['update'] = (entries, owners, shown, exposed, extra, split, reach) => {
    pose.update(extra, split);
    stats.actors = entries.length;
    stats.segments = stats.rigid = stats.limb = stats.hidden = stats.organs = 0;
    stats.verts = stats.tris = 0;
    stats.overflow = stats.clamped = stats.droppedQuads = 0;
    batches.begin();
    eyes.prune(owners);
    batchFor(eyeGeometry, true);
    entries.forEach((srcs, ai) => {
      let slot = slots[ai];
      if (!slot) { slot = { keys: [], eyes: [] }; slots[ai] = slot; }
      const owner = owners?.[ai] ?? slot;
      slot.keys.length = Math.min(slot.keys.length, srcs.length);
      slot.eyes.length = Math.min(slot.eyes.length, srcs.length);
      const lost = eyes.missing(owner);
      srcs.forEach((s, si) => {
        const baked = cache.get(s);
        prepareGeometry(baked.geometry, s);
        referenced.set(baked.geometry, s.kind === 'organ');
        if (batches.warmSplits && s.segment === 'head' && splitsHead(s.character)) {
          const skull = batchFor(splitGeometryOf(baked.geometry), false, true);
          skull.warm = true;
          // Only a boot-warmed twin stays as long as its unsplit source.
          skull.warmBase = baked.geometry;
          batchFor(splitGeometryOf(eyeGeometry), true, true).warm = true;
        }
        if (slot!.keys[si] !== baked.key) {
          // Revision swap (anatomy/sever re-derive): the eye seats come from the new source.
          slot!.keys[si] = baked.key;
          slot!.eyes[si] = [...eyeSeats(s).entries()].map(([index, e]) => ({ index, center: e.center, radius: e.radius }));
        }
        const eyes = (slot!.eyes[si] ?? []).filter(e => !lost?.has(e.index));
        stats.segments++;
        if (s.rigidity === 'rigid') stats.rigid++; else stats.limb++;
        if (baked.overflow) stats.overflow++;
        if (baked.clamped) stats.clamped++;
        if (baked.droppedQuads) stats.droppedQuads += baked.droppedQuads;
        // Visual-actor cull + bone exposure cull: a culled segment is simply not an instance
        // this frame (no pose read, no write).
        const organ = s.kind === 'organ';
        // A sculpted skull that has been thrown as fragments is not drawn again, whatever the source says.
        if (!organ && s.segment === 'head' && damage.isExploded(owner)) { stats.hidden++; return; }
        const live = segmentDrawn(s.isLive(), owner, shown)
          && (organ ? (!exposed || exposed.has(owner)) : segmentNeeded(owner, eyes.length > 0, exposed));
        if (!live) { stats.hidden++; return; }
        const pose = s.pose();
        if (organ) {
          // An organ is drawn only where one of its owner's wounds reaches it (the pose is read first: the bound
          // is the posed one). No extra affine, no split, no eyes.
          const bound = segmentBoundSphere(s.bounds, pose);
          if (!organNeeded(owner, exposed, reach ? reach(owner as object) : undefined, bound.centre, bound.radius)) { stats.hidden++; return; }
          pv.set(pose.origin[0], pose.origin[1], pose.origin[2]);
          qv.set(pose.quat[0], pose.quat[1], pose.quat[2], pose.quat[3]);
          segM.compose(pv, qv, one);
          stats.organs += drawPieces(baked.geometry, false, segM, owner, null, centreV, 0, true);
          stats.verts += baked.verts;
          stats.tris += baked.tris;
          return;
        }
        pv.set(pose.origin[0], pose.origin[1], pose.origin[2]);
        qv.set(pose.quat[0], pose.quat[1], pose.quat[2], pose.quat[3]);
        segM.compose(pv, qv, one);
        // The group sits at the scene origin, so the instance matrix IS the
        // world matrix and a world-space affine premultiplies it.
        const x = extra?.(owner as object, s.segment) ?? null;
        if (x) segM.premultiply(extraM.fromArray(x));
        // The head split: the skull's own split for the one the march draws (null: closed, and the draws below
        // are the closed ones).
        const skull = skullSplitFor(owner as object, s.segment);
        const scale = skull ? segM.getMaxScaleOnAxis() : 1;
        // An anatomical skull that has lost plates (skull-fracture.ts) is drawn as its surviving plates, each one
        // a segment geometry of its own; whole, it is the one merged geometry `baked`.
        const fitted = cache.skullKitOf(s.character)?.head(s) ?? null;
        const missing = fitted ? damage.missingPlates(owner) : 0;
        // The eye seats keep an intact skull live. Its outer plates can break
        // through Hollow's temples in the turntable. Keep drawing the eyes.
        const buried = teethSkin && s.character === 'zombie' && s.segment === 'head'
          && !skull && exposed && !exposed.has(owner);
        if (fitted && missing) {
          for (let i = 0; i < fitted.pieces.length; i++) {
            if (missing & (1 << i)) continue;
            const plate = fitted.pieces[i]!;
            prepareGeometry(plate.geometry, s);
            drawBone(plate.geometry, plate.min, plate.max, plate.geometry.getAttribute('position').count, plate.geometry.index!.count / 3, owner, skull, scale);
          }
        } else if (!buried) {
          // The whole skull's box: the bone envelope holds the envelope fit, and a skull fitted to the flesh
          // (FittedSkull.fit) brings its own, which may stand outside it.
          const box = fitted?.fit ?? s.bounds;
          drawBone(baked.geometry, box.min, box.max, baked.verts, baked.tris, owner, skull, scale);
        }
        for (const e of eyes) {
          eyeM.copy(segM).multiply(tmpM.makeTranslation(e.center[0], e.center[1], e.center[2]))
            .multiply(tmpM.makeScale(e.radius, e.radius, e.radius));
          if (skull) centreV.setFromMatrixPosition(eyeM);
          drawPieces(eyeGeometry, true, eyeM, owner, skull, centreV, e.radius * scale);
        }
      });
    });
    slots.length = entries.length;
    batches.finish();
    group.visible = stats.segments > 0;
  };
  return {
    update, stats,
    clear() {
      slots.length = 0;
      pose.update(undefined, undefined);
      stats.actors = stats.segments = stats.rigid = stats.limb = stats.hidden = 0;
      stats.verts = stats.tris = stats.overflow = stats.clamped = stats.droppedQuads = stats.organs = 0;
      group.visible = false;
    },
  };
}
