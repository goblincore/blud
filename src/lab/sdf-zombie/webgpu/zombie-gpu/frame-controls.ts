// src/lab/sdf-zombie/webgpu/zombie-gpu/frame-controls.ts
//
// Select shared motion, edge, wounded-body and flesh shader modes across views.

import { LIVE_WOUNDED_LEAN } from '../march/wound-work.wgsl';
import { uniform } from 'three/tsl';
import { graphicsSettings, type FleshPreset } from '../game-graphics';
import { LIVE_FLESH } from '../march/flesh-net-flag';

/** MOTION VECTORS (2026-09-22, MOTION-VECTORS-PLAN.md): rendered-frame counter, ticked once per
 *  sdf-layer render(). A body's packer advances prev <- cur on its first upload in a NEW frame, so
 *  "prev" is always the pose the previous rendered frame used — a dt = 0 re-update, a setter re-pack
 *  or a debug step(0) inside one frame cannot collapse prev onto cur. */
export let motionFrame = 0;
export function tickMotionFrame(): void { motionFrame++; }
/** Motion vectors step 2: whether every body writes the object-motion attachment (meltCfg.y), set by
 *  the sdf layer while temporal accumulation runs. Applied in each body's per-frame update(), so
 *  bodies spawned later pick it up too. */
export let motionOutAll = false;
export function setMotionOutAll(on: boolean): void { motionOutAll = on; }
/** NEAR-MISS EDGE (checker edge experiment 2026-09-23): meltCfg.y = 2 also makes a missed ray write
 *  its closest approach instead of discarding (MARCH_TRACE_POST). Implies the motion write (> 0.5). */
export let edgeOutAll = false;
export function setEdgeOutAll(on: boolean): void { edgeOutAll = on; }

// Shared by existing and newly spawned actors, including the crowd compute pass.
export const woundedLeanMode = LIVE_WOUNDED_LEAN ? uniform(Number(graphicsSettings(location.search).woundedLean)) : null;
export function setWoundedLean(enabled: boolean): void {
  if (woundedLeanMode) woundedLeanMode.value = Number(enabled);
}

// The original material skips both optional looks. Mode 2 adds the corpse skin.
const fleshModes = { original: 0, flesh: 1, corpse: 2, lite: 3, net: 4 } as const;
export const fleshMode = LIVE_FLESH ? uniform(fleshModes[graphicsSettings(location.search).flesh]) : null;
export function setFleshShader(preset: FleshPreset): void {
  if (fleshMode) fleshMode.value = fleshModes[preset];
}
