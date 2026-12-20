// src/lab/sdf-zombie/webgpu/skeleton-spike/renderer/pose.ts
//
// Share the last drawn head transform, split hinges and fracture settings between hits and draws.

import * as THREE from 'three/webgpu';
import type { BoneFieldSource } from '../contract';
import { HEAD_SPLIT, skullPieceAngle, skullSplitOf, type SkullSplit, type SplitWarp } from '../../../head-split';
import { type SplitJag } from '../mesh-split';
import type { SegmentMeshRenderer } from './contract';

export function createHeadPose(splitLook: SegmentMeshRenderer['splitLook']) {
  const one = new THREE.Vector3(1, 1, 1);
  const axisV = new THREE.Vector3(), hingeV = new THREE.Vector3(), shiftV = new THREE.Vector3();
  const jagNow: SplitJag = { ...HEAD_SPLIT.skull.jag };
  /** The fracture the split materials draw with (splitLook's two uniforms, which the tuning seam sets), as the pure
   *  rule's SplitJag. */
  const liveJag = (): SplitJag => {
    const j = splitLook.jag.value, sh = splitLook.jagShape.value;
    jagNow.zigAmp = j.x; jagNow.zigLen = j.y; jagNow.chipAmp = j.z; jagNow.chipLen = j.w;
    jagNow.wobble = sh.x; jagNow.wobbleAlong = sh.y; jagNow.wobbleUp = sh.z; jagNow.upFreq = sh.w;
    return jagNow;
  };
  /** The turn of `piece`'s copy of the split `skull`, written into `out`: T(h) R(a, angle) T(-h), the piece's bone
   *  angle about the hinge line, in the world (it premultiplies a world matrix). Null for a piece that does not turn
   *  (the rest, a half whose bone stays): its copy is where the closed head has it. */
  const pieceTurn = (skull: SkullSplit, piece: 0 | 1 | 2, out: THREE.Matrix4): THREE.Matrix4 | null => {
    const angle = skullPieceAngle(skull, piece);
    if (angle === 0) return null;
    const w = skull.frame.w;
    hingeV.set(w.h[0], w.h[1], w.h[2]);
    out.makeRotationAxis(axisV.set(w.a[0], w.a[1], w.a[2]), angle);
    return out.setPosition(shiftV.copy(hingeV).applyMatrix4(out).negate().add(hingeV));
  };
  let extraOf: ((owner: object, segment: string) => ArrayLike<number> | null) | undefined;
  let splitOf: { warp(owner: object, segment: string): SplitWarp | null; seed?(owner: object): number } | undefined;
  /** The skull's own split of `owner`'s `segment`, for the split the march draws there (the last update's `split`
   *  hook; null: closed). The draw and the hit path both ask here, so a shot meets the copies that are drawn. */
  const skullSplitFor = (owner: object, segment: string): SkullSplit | null => {
    const drawnSplit = splitOf?.warp(owner, segment) ?? null;
    return drawnSplit ? skullSplitOf(drawnSplit, splitLook.follow, splitOf?.seed?.(owner) ?? 0) : null;
  };
  const headMatrix = (owner: object, source: BoneFieldSource): THREE.Matrix4 => {
    const p = source.pose();
    const m = new THREE.Matrix4().compose(new THREE.Vector3(...p.origin),new THREE.Quaternion(...p.quat),one);
    const extra = extraOf?.(owner,'head');
    if (extra) m.premultiply(new THREE.Matrix4().fromArray(extra));
    return m;
  };
  return {
    liveJag, pieceTurn, headMatrix, skullSplitFor,
    hasSplit: (owner: object) => !!splitOf?.warp(owner, 'head'),
    update(extra: typeof extraOf, split: typeof splitOf) {
      extraOf = extra;
      splitOf = split;
    },
  };
}

export type HeadPose = ReturnType<typeof createHeadPose>;
