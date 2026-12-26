// src/lab/sdf-zombie/webgpu/skeleton-spike/renderer/geometry.ts
//
// Prepare per-vertex feature coordinates and organ attributes once per cached segment.

import * as THREE from 'three/webgpu';
import type { BoneFieldSource } from '../contract';
import type { SegmentMeshCache } from '../mesh';
import { meshAppearanceCoord } from '../mesh-appearance';
import { sculptPaintOf } from '../sculpt-variant';
import { SOLDIER_BONE, SOLDIER_MUSCLE } from '../sculpt-paint';
import { isSoldierHead } from '../mesh-skull-2';

export function createGeometryPreparer(cache: SegmentMeshCache) {
  const preparedGeometry = new WeakSet<THREE.BufferGeometry>();
  const prepareGeometry = (geometry: THREE.BufferGeometry, source: BoneFieldSource) => {
    if (preparedGeometry.has(geometry)) return;
    preparedGeometry.add(geometry);
    const pos = geometry.getAttribute('position');
    if (source.kind === 'organ') {
      // The organ material reads no meshFeature, and always organTube: a swept mesh brings its own; an extracted one
      // has no tube coordinates (zero: meshOrganDetail leaves its normal alone) and no crease (w = 1).
      if (!geometry.getAttribute('organTube')) {
        const tube = new Float32Array(pos.count * 4);
        for (let i = 3; i < tube.length; i += 4) tube[i] = 1;
        geometry.setAttribute('organTube', new THREE.BufferAttribute(tube, 4));
      }
      return;
    }
    geometry.userData.sculptPaint = sculptPaintOf(cache.sculpt, source.character);
    const feature = new Float32Array(pos.count * 4);
    // 0.5: a skeleton-kit piece (mesh-appearance.ts meshBoneSurface wears it as clean bone, like the skull).
    const soldierBone = source.character === 'soldier' && geometry.userData.sculptPaint === 2;
    const muscle: Float32Array | undefined = soldierBone ? geometry.userData.muscle : undefined;
    const kind = source.segment === 'head' ? (isSoldierHead(source.character) ? 2 : 1)
      : soldierBone ? SOLDIER_BONE : geometry.userData.skeletonKit ? 0.5 : 0;
    for (let i = 0; i < pos.count; i++) {
      const q = meshAppearanceCoord(source.bounds, [pos.getX(i), pos.getY(i), pos.getZ(i)]);
      feature.set([q[0], q[1], q[2], muscle?.[i] ? SOLDIER_MUSCLE : kind], i * 4);
    }
    geometry.setAttribute('meshFeature', new THREE.BufferAttribute(feature, 4));
  };
  return prepareGeometry;
}
