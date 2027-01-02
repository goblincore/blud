// src/lab/sdf-zombie/webgpu/game-seams-lighting-probes.ts
//
// The window.__sdfGame lighting members: probe weight, level probe weight and gain, kit actor listing and kit environment scale.
//
// Members lifted verbatim out of game-main.ts's `window.__sdfGame` literal.
// Every one needed nothing but the GameContext, so this factory takes no deps.
//
// Plan: docs/superpowers/plans/2026-09-17-game-main-decomposition.md

import type { GameContext } from './game-context';
import { withCtx } from './game-context';
import { applyHemi } from './game-level-lights';
import { pushProbeWeight } from './game-probe-weight';
import { restampLevelProbes } from './game-bone-cull';

export function createLightingProbeSeams(ctx: GameContext) {
  return {
    setProbeWeight: withCtx(ctx, pushProbeWeight),
    /** LEVEL surfaces reading the probes (P3/P4 step 3): weight 0 = the
     *  pre-probe level (hemisphere at full, nodes add nothing); gain -1 =
     *  each room's hemisphere-matched level. The hemisphere fades with the
     *  weight so the flip does not brighten the room. */
    setLevelProbes: (weight: number, gain = -1) => {
      ctx.lighting.levelProbeWeight = Math.max(0, Math.min(1, weight)); ctx.lighting.levelProbeGain = gain;
      applyHemi(ctx); restampLevelProbes(ctx);
      return { weight: ctx.lighting.levelProbeWeight, gain: ctx.lighting.levelProbeGain };
    },
    /** The near-light proxies (near-lights.ts): which real light each holds this frame, and how many lights each
     *  held weapon's list shades. `on` false = `?nearlights=0` or deferred: the default list, every light. */
    nearLights: () => ({
      on: ctx.lighting.nearLights !== null,
      slots: ctx.lighting.nearLights?.slots() ?? null,
      heldList: ctx.weapon.heldLights?.list.getLights().length ?? null,
    }),
    /** The cheap level tier: on/off, and per room the list indices its node shades (-1 = empty). */
    get levelListInfo() {
      return {
        on: ctx.lighting.levelListOn,
        rooms: [...ctx.lighting.levelListNodes].map(([id, n]) => [id, [...n.picksA.value.toArray(), ...n.picksB.value.toArray()]]),
      };
    },
    /** The polygon kit (armour, clothing) of each live actor: id, room, character name, whether its glTF has loaded. */
    kitActors: () => ctx.world.actors.map(a => ({ id: a.id, room: a.room, name: a.character?.entry.name ?? null, kit: !!a.character?.kit })),
    /** Measurement/tuning: scale every live kit material's environment reflection (1 = as authored). The kit is lit by a
     *  fixed studio environment map, not by the level's light, so this is the lever the armour's brightness hangs on. */
    setKitEnv: (scale: number) => {
      let n = 0;
      for (const a of ctx.world.actors) {
        a.character?.kit?.object.traverse(o => {
          const m = (o as { material?: unknown }).material;
          for (const mat of Array.isArray(m) ? m : m ? [m] : []) {
            const std = mat as { isMeshStandardMaterial?: boolean; envMapIntensity: number; userData: Record<string, number> };
            if (!std.isMeshStandardMaterial) continue;
            std.userData.envBase ??= std.envMapIntensity;
            std.envMapIntensity = std.userData.envBase! * scale;
            n++;
          }
        });
      }
      return n;
    },
    get levelProbes() {
      return {
        weight: ctx.lighting.levelProbeWeight, gain: ctx.lighting.levelProbeGain, hemi: ctx.lighting.hemi.intensity, hemiBase: ctx.lighting.hemiBase,
        wired: ctx.lighting.levelProbeNodes.size, materials: ctx.world.levelNodeMaterials.length, shared: ctx.lighting.roomShare?.materials().length ?? 0,
        lights: [...ctx.world.levelLightLists].map(([id, l]) => [id, l.getLights().length]),
        rooms: [...ctx.lighting.levelProbeNodes].map(([id, n]) => [id, n.slots.probeCfg.value.x, n.slots.probeCfg.value.y, n.slots.probeDynCfg.value.x, n.slots.probeDynCfg.value.y]),
      };
    },
  };
}
