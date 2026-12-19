// src/lab/sdf-zombie/webgpu/zombie-gpu/tiles.ts
//
// Attach view bounds to the tile grid and diagnose near-plane reach.

import type { ComputeTileBinding } from '../tile-bin-compute';
import * as THREE from 'three/webgpu';
import type { ViewTileBinding, MarchUniforms } from './uniforms';
import { TILE_SIZE_PX } from '../tile-cull';
import { splitNearReach, REGION_MARGIN } from '../../head-split';

/** Wires an externally-owned GPU binding into a view: the material gets the
 *  binding's read-only storage nodes; bin() delegates; setEnabled flips this
 *  view's tileCfg gate. The binding itself is disposed by its creator. */
export function wireViewTiles(
  binding: ComputeTileBinding, tileCfg: THREE.Vector4,
): ViewTileBinding {
  let rayCull = false;
  return {
    bin(groups, camera, maxBlendK, grid) {
      const ok = binding.bin(groups, camera, maxBlendK, grid);
      // Stamp the ACTIVE grid for the shader on every bin — adaptive
      // resolution moves it under our feet. x is the enable gate and keeps
      // whatever setEnabled last set.
      tileCfg.set(
        tileCfg.x,
        Math.ceil(Math.max(1, grid.widthPx) / TILE_SIZE_PX),
        TILE_SIZE_PX,
        Math.ceil(Math.max(1, grid.heightPx) / TILE_SIZE_PX),
      );
      return ok;
    },
    setEnabled(on) {
      tileCfg.x = on ? (rayCull ? 2 : 1) : 0;
    },
    setRayCull(on) {
      rayCull = on;
      if (tileCfg.x > 0) tileCfg.x = on ? 2 : 1;
    },
    dispose() { /* owned by the caller */ },
  };
}

/** THE NEAR ACCEPT REACH, CHECKED (head-split.ts splitNearReach). An open split is sound up close only while the
 *  march's near accept reach stays within REGION_MARGIN; the game's defaults give 0.61 of it. A coarser SDF pass
 *  (aaCfg.x) or a larger last-step factor (perfCfg.w, ?laststep) can pass it, and then the region sphere may be
 *  drawn as a ball round the head at about 1.8 m. Nothing closes the split for it (it would vanish at melee range):
 *  a dev build says so once. */
let nearReachWarned = false;
export function warnNearReach(u: MarchUniforms): void {
  if (nearReachWarned || !import.meta.env.DEV) return;
  const a = u.aaCfg.value;
  const reach = splitNearReach({ coneK: a.x, strength: a.y, near: a.z, fadeM: a.w, secant: u.perfCfg.value.w });
  if (reach <= REGION_MARGIN) return;
  nearReachWarned = true;
  console.warn(`[head-split] the march's near accept reach is ${(reach * 1000).toFixed(0)} mm, over REGION_MARGIN `
    + `(${REGION_MARGIN * 1000} mm): an open head's region sphere can be drawn as a surface near 1.8 m `
    + `(aaCfg ${a.toArray().map(v => +v.toPrecision(3)).join(', ')}; last-step ${u.perfCfg.value.w})`);
}
