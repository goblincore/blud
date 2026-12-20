// src/lab/sdf-zombie/webgpu/spawn/crowd.ts
//
// Reserve a shared atlas band during character construction and attach the finished view before scene registration.

import type { GameContext } from '../game-context';
import type * as THREE from 'three/webgpu';
import type { BuildResult } from '../../build-body';
import { bodyPrimStride } from '../../validate';
import type { CrowdType } from '../crowd-type';
import { crowdTypeFor } from '../game-crowd-types';
import type { GpuViewOpts, ZombieGpuView } from '../zombie-gpu';

export interface CrowdSlot { type: CrowdType; slot: number }

export function reserveCrowdSlot(ctx: GameContext, name: string, roomId: number, built: BuildResult): CrowdSlot | null {
  // Materials bind their texture at creation. The fallback draw must sample the same
  // band as the crowd, even while the shared shader is still compiling.
  if (!ctx.crowd.on) return null;
  const stride = bodyPrimStride(built);
  const t = crowdTypeFor(ctx, name, roomId, stride);
  if (t.atlas.stride < stride) {
    console.warn(`[crowd] ${name}: body needs a ${stride}-wide atlas, type has ${t.atlas.stride}; drawing per-body`);
    return null;
  }
  const slot = t.reserveSlot();
  if (slot < 0) { console.warn('[crowd] type full', name); return null; }
  return { type: t, slot };
}

export function crowdBindings({ type, slot }: CrowdSlot): GpuViewOpts {
  return { sink: type.atlas.sink(slot), sinkTexture: type.atlas.texture, records: type.records, slot };
}

export function attachCrowdView(ctx: GameContext, view: ZombieGpuView, crowdAttach: CrowdSlot) {
  const t = crowdAttach.type;
  t.attachAt(view, crowdAttach.slot);
  if (!ctx.crowd.sourceView.has(t)) ctx.crowd.sourceView.set(t, view);
  ctx.crowd.typeOfView.set(view, t);
  // attach/detach is the crowd's visibility gate, so the per-body proxy
  // and its depth-pre twin stay in the scene but hidden. They ARE drawn
  // while the crowd program is not ready: the draw fn re-shows them each
  // frame (`setBodies` only does so with the depth gate ON — the cold-cache
  // flesh bug), which is the degrade that keeps members visible.
  view.object.visible = false;
  if (view.depthPreObject) view.depthPreObject.visible = false;
  // The per-body fallback marches out of the SHARED record buffer, so tell
  // the view's own material which record slot it owns: instCfg.z is the
  // base slot mapBody loads (z = 0 only for the old single-owner case).
  // instCfg.y stays 0 (the per-body entry) and instCfg.x is 1.
  (view.instCfg.value as THREE.Vector4).z = crowdAttach.slot;
  // Stage-a gap: one segVolumeMeta per type, so only the first instance
  // can bone-cull in 'segment' pose mode. Cluster culling needs no
  // per-instance pose and stays honest for every instance.
  view.setBoneCullMode('cluster');
  if (view.refineObject) {
    view.refineObject.visible = false;
    if (!ctx.crowd.refineWarned) {
      ctx.crowd.refineWarned = true;
      console.warn('[crowd] refine twins are not supported in crowd mode (stage 3)');
    }
  }
}
