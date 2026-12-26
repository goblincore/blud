// src/lab/sdf-zombie/webgpu/zombie-gpu/tiles.ts
//
// Attach view bounds to the tile grid.

import type { ComputeTileBinding } from '../tile-bin-compute';
import * as THREE from 'three/webgpu';
import type { ViewTileBinding } from './uniforms';
import { TILE_SIZE_PX } from '../tile-cull';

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
