// src/lab/sdf-zombie/webgpu/game-demo-readback.ts
//
// Provide GPU readbacks for replay image hashes and instance diagnostics.

import { INSTANCE_FLOATS } from './bone-instancer';
import type { GameContext } from './game-context';

export function setupDemoReadback(ctx: GameContext): void {
  // --- DEMO HASH READBACK (deterministic demo recordings stage 2, 2026-09-10).
  // The two GPU layers the frame hash digests, read back WITH the caller's
  // padding intact: demo-hash.ts owns de-padding, because doing it in two
  // places is how a stride gets miscounted twice. See webgpu/demo-hash.ts for
  // why these two layers and not the composited frame.
  const readMarchTargetForHash = async (): Promise<{
    width: number; height: number; floatsPerTexel: number; data: ArrayLike<number>;
  }> => {
    const t = ctx.render.sdfLayer.marchTarget;
    const w = t.width, h = t.height;
    // 4 floats per texel is the march target's contract (rgba32f). Asserted
    // rather than assumed: a format change would otherwise be hashed as
    // garbage that still looks like a number.
    const floatsPerTexel = 4;
    if (!w || !h) throw new Error(`frameHash: marchTarget is ${w}x${h}`);
    const data = await ctx.boot.handle.renderer.readRenderTargetPixelsAsync(t, 0, 0, w, h);
    return { width: w, height: h, floatsPerTexel, data: data as ArrayLike<number> };
  };
  /** The gather's dynamic probe layer, or null when the gather is not bound
   *  (a legitimate boot: `?probedyn=0` and the lab pages have none). */
  const readProbeDynForHash = async (): Promise<Float32Array | null> =>
    ctx.probes.gather ? await ctx.probes.gather.readback() : null;
  /** THE GATHER'S PACKED INPUTS — the bone capsules it gathers against, and the
   *  live count. Hashing these separates "two boots posed the bodies
   *  differently" from "the gather diverged on identical inputs", which is the
   *  open question from the 2026-09-10 frame-hash runs. See DemoHashDeps. */
  const readInstancesForHash = async (): Promise<{ data: ArrayLike<number>; count: number; floatsPerInstance: number } | null> =>
    // `probeLastCapsules` is the module-scope mirror of the draw callback's own
    // `probeCapsuleCount` (the count is written there and published here), which
    // is the only one this scope can see.
    ({ data: ctx.probes.capsuleArrays.ab, count: ctx.probes.lastCapsules, floatsPerInstance: INSTANCE_FLOATS });

  /** THE ONE frame-hash dependency set. Kept as a single object on purpose:
   *  this was four inline object literals, and they SILENTLY DRIFTED — two grew
   *  `readInstances` and two did not, so the instances layer vanished from a
   *  run with no error. A hash whose layer set depends on which call site asked
   *  is not a hash. */
  ctx.boot.frameHashDeps = {
    readMarchTarget: readMarchTargetForHash,
    readProbeDyn: readProbeDynForHash,
    readInstances: readInstancesForHash,
  };
}
