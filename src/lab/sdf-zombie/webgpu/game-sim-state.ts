// src/lab/sdf-zombie/webgpu/game-sim-state.ts
//
// Builds the plain sim snapshot sim-state-hash.ts digests, from the live
// GameContext. Reads only; never mutates. What it covers is the replay's
// measure, so a field that the sim carries but this skips is a divergence the
// hash cannot see — add to it rather than trust it blindly.

import type { GameContext } from './game-context';
import { hashSimState, type SimStateHash, type SimStateSnap } from './sim-state-hash';
import { simTimeMs } from './sim-clock';

export function simStateSnap(ctx: GameContext): SimStateSnap {
  const p = ctx.player.player;
  return {
    simFrame: ctx.demo.simFrame,
    simMs: simTimeMs(),
    player: { pos: [...p.pos], vel: [...p.vel], yaw: p.yaw, pitch: p.pitch, grounded: !!p.grounded },
    health: ctx.world.loop?.vitals.health ?? -1,
    weapon: `${ctx.weapon.slotState.live}:${ctx.weapon.shells}:${ctx.weapon.slugMode ? 1 : 0}`,
    actors: ctx.world.actors.map((a) => {
      const pose = a.pose();
      const wounds = a.wounds();
      const woundKey: number[] = [];
      for (const w of wounds) woundKey.push(w.primIdx, w.radius, w.local[0], w.local[1], w.local[2]);
      const d = a.mind().debug();
      const state = `${d.state}|${d.alert ? 1 : 0}|${d.swingT}|${d.holdSecs}|${d.cooldown}`;
      return {
        id: a.id,
        pos: [...pose.pos],
        yaw: pose.yaw,
        state,
        wounds: wounds.length,
        woundKey,
        flags: `${a.burnPhase()}|${a.melting() ? 1 : 0}|${a.motionFrame()?.collapsed ? 1 : 0}`,
      };
    }),
    counts: {
      actors: ctx.world.actors.length,
      chunks: ctx.bake.liveChunks.length,
      droplets: ctx.vfx.bloodSim.droplets.length,
      splats: ctx.vfx.bloodSim.splats.length,
      pellets: ctx.weapon.pellets.length,
    },
  };
}

export function simStateHash(ctx: GameContext): SimStateHash {
  return hashSimState(simStateSnap(ctx));
}

/** Push this tick's state hash onto `trace` (the recorder's / replay's). When
 *  a diagnosing script sets `window.__demoSnapTrace = [from, to]` BEFORE the
 *  page boots (CDP addScriptToEvaluateOnNewDocument), traced frames in that
 *  range also keep their full snapshot and per-part hashes in
 *  `window.__demoSnaps`, so two runs can be diffed part by part
 *  (scripts/sdf-demo-replay-check.mjs DEMO_DUMP=1). Off by default. */
export function traceSimState(ctx: GameContext, trace: string[]): void {
  const h = simStateHash(ctx);
  trace.push(h.hash);
  const w = window as unknown as { __demoSnapTrace?: [number, number]; __demoSnaps?: unknown[] };
  const at = w.__demoSnapTrace;
  if (!at) return;
  const n = trace.length - 1;
  if (n < at[0] || n >= at[1]) return;
  (w.__demoSnaps ??= []).push({ n, parts: h.parts, snap: simStateSnap(ctx) });
}
