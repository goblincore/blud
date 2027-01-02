// src/lab/sdf-zombie/webgpu/game-probe-room-setup.ts
//
// Bake room probe grids and bind per-room light lists to level materials.

import * as THREE from 'three/webgpu';
import { ProbeLightingNode, createProbeLevelSlots, levelLightsNode } from './probe-lighting-node';
import { LevelListLightingNode } from './level-list-node';
import { LIGHT_PRESETS } from '../material';
import type { LevelRoom } from './level-def';
import { SKY_PRESETS } from './outdoor-presets';
import { createRoomProbes, type ProbeWorkerLike } from './room-probes';
import { createProbeGatherBinding } from './probe-gather-compute';
import { PROBE_MAX_CAPSULES } from '../probe-dynamic';
import { stampLevelProbeRoom } from './game-hit-trace';
import { withCtx } from './game-context';
import { levelSceneLights, relightShared } from './game-level-lights';
import { createRoomShare } from './level-room-share';
import type { GameContext } from './game-context';
import { lightingRoomIdAt } from './game-level-rooms';

export function setupRoomProbes(ctx: GameContext, mark: (name: string) => void): void {
  // PER-ROOM PROBE GRIDS (lighting P3 step 2). Baked in a worker at boot from
  // each room's paint, accents and furniture; stamped onto a body at spawn
  // below. ?probes=0 keeps every body on the P1 path (probeCfg.x = 0, which
  // is bit-identical) for the parity and bench drivers. The gain defaults to
  // each room's matched level — the level of today's P1 at ambientGain 4 —
  // so only the direction and hue of the ambient change, not its brightness.
  ctx.probes.probesParam = new URLSearchParams(location.search).get('probes');
  ctx.probes.probesOff = ctx.probes.probesParam === '0' || ctx.probes.probesParam === 'off';
  ctx.world.roomProbes = createRoomProbes({
    rooms: ctx.world.level.rooms, furniture: ctx.world.level.furniture,
    // Outdoor v1 §7: an open room bakes against its sky (through the top and
    // above its edge) with the moon as its key. Closed rooms are unchanged.
    skyFor: r => {
      const lr = r as Partial<LevelRoom>;
      return lr.sky ? { radiance: SKY_PRESETS[lr.sky].ambient, above: (lr.floor ?? 0) + (lr.edge?.height ?? r.height) } : null;
    },
    lightFor: r => {
      const lr = r as Partial<LevelRoom>;
      const P = LIGHT_PRESETS['practical-hard-key'];
      if (!lr.sky) return { dir: P.keyDir, keyColor: P.keyColor, keyIntensity: P.keyIntensity, fillIntensity: P.fillIntensity };
      const m = SKY_PRESETS[lr.sky].moon;
      return { dir: m.dir, keyColor: m.color, keyIntensity: m.intensity, fillIntensity: P.fillIntensity };
    },
    light: {
      dir: LIGHT_PRESETS['practical-hard-key'].keyDir,
      keyColor: LIGHT_PRESETS['practical-hard-key'].keyColor,
      keyIntensity: LIGHT_PRESETS['practical-hard-key'].keyIntensity,
      fillIntensity: LIGHT_PRESETS['practical-hard-key'].fillIntensity,
    },
    workerFactory: () => new Worker(new URL('../probe-grid.worker.ts', import.meta.url), { type: 'module' }) as unknown as ProbeWorkerLike,
    onReady: (roomId) => {
      if (import.meta.env.DEV) console.info(`[room-probes] room ${roomId} baked`);
      stampLevelProbeRoom(ctx, roomId);
    },
  });
  if (ctx.probes.probesOff) ctx.world.roomProbes.setProbes(0, -1);
  ctx.probes.gather = createProbeGatherBinding(ctx.boot.handle.renderer, {
    maxProbes: 10 * 4 * 10, maxBoxes: 16, maxCapsules: PROBE_MAX_CAPSULES, maxLights: 8,
  });

  // -----------------------------------------------------------------------
  mark('room-probes-start');
  // LEVEL SURFACES READING THE PROBES (lighting P3/P4 step 3; plan
  // docs/superpowers/plans/2026-09-10-level-probe-lighting.md). ONE
  // ProbeLightingNode per room, shared by every level surface of that room,
  // bound to the room's static grid (through roomProbes, like a body) and
  // to the gather's dynamic storage node (the same node the bodies bind, so
  // walls and flesh read one buffer). `material.lightsNode` REPLACES the
  // scene's light list, so each room's list re-lists every scene light —
  // the hemisphere, the ambient, the accents, the flashlight and its shadow
  // twin — and refreshLevelLights re-lists again when the muzzle-flash
  // PointLight arrives with the gun. Forward path only: in deferred mode
  // the level is a G-buffer producer and its lighting is the deferred
  // stage's. Materials are converted to node materials up front with
  // three's own fromMaterial so lightsNode is a first-class property and
  // rides the pipeline cache key.
  // -----------------------------------------------------------------------
  const roomIdAt = withCtx(ctx, lightingRoomIdAt);
  if (!ctx.boot.deferredMode) {
    const gatherNode = ctx.probes.gather.probeDynNode;
    for (const r of ctx.world.level.rooms) {
      const slots = createProbeLevelSlots(gatherNode);
      const node = new ProbeLightingNode(slots);
      ctx.lighting.levelProbeNodes.set(r.id, node);
      // The cheap level tier: one node per room, fed by writeLightList. The list exists already (createDynamicLight ran).
      if (ctx.lighting.levelListOn && ctx.world.light?.list) ctx.lighting.levelListNodes.set(r.id, new LevelListLightingNode(ctx.world.light.list.node));
      // The room's grid lands on these four slots when its bake arrives;
      // the cfg is the LEVEL's (stampLevelProbeRoom), not the bodies' —
      // bind() would write the body weight and the 4x-fill gain there.
      ctx.world.roomProbes.bind({
        probeTex: slots.probeTex, probeMin: slots.probeMin, probeInvExtent: slots.probeInvExtent,
        probeDims: slots.probeDims, probeCfg: { value: new THREE.Vector4() },
      }, r.id);
      stampLevelProbeRoom(ctx, r.id);
    }
    for (const [roomId, node] of ctx.lighting.levelProbeNodes) {
      const cheap = ctx.lighting.levelListNodes.get(roomId);
      ctx.world.levelLightLists.set(roomId, levelLightsNode(levelSceneLights(ctx, roomId), node, cheap ? [cheap] : []));
    }
    // fromMaterial is three's own classic-to-node conversion (NodeLibrary.js);
    // it is what the builder calls per pipeline, just not in the typings.
    const library = ctx.boot.handle.renderer.library as unknown as { fromMaterial(m: THREE.Material): THREE.NodeMaterial | null };
    const share = ctx.lighting.roomShare = new URLSearchParams(location.search).get('roomshare') === '0' ? null
      : createRoomShare(ctx.lighting.levelProbeNodes, ctx.lighting.levelListNodes, gatherNode, ctx.world.light?.list?.node);
    const listed = new Set<THREE.NodeMaterial>(ctx.world.levelNodeMaterials);
    for (const mesh of ctx.world.levelGroup.children) {
      if (!(mesh instanceof THREE.Mesh)) continue;
      if (mesh.userData.skipLevelLights) continue; // unlit art (the train's window scenery)
      // Art carries its room (mesh key §5); generated surfaces go by position.
      const room = typeof mesh.userData.room === 'number' ? mesh.userData.room as number : roomIdAt(mesh.position.x, mesh.position.z);
      const list = ctx.world.levelLightLists.get(room);
      if (!list) continue;
      if (share && mesh.userData.sharesLook) { share.add(mesh, room); continue; }
      const nm = library.fromMaterial(mesh.material as THREE.Material);
      if (!nm) continue;
      nm.lightsNode = list;
      mesh.material = nm;
      // A material shared by several meshes of one room (the barrels' per-zone set) is listed once.
      if (!listed.has(nm)) { listed.add(nm); ctx.world.levelNodeMaterials.push(nm); }
    }
    relightShared(ctx);
  }
}
