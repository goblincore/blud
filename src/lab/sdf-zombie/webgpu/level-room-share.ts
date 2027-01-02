// src/lab/sdf-zombie/webgpu/level-room-share.ts
//
// One shader build for the same surface in every room: a light list shared by rooms whose real lights are the same.
//
// three keys a shader build by node id. Each room has its own ProbeLightingNode and LevelListLightingNode, so a list made
// of them splits every surface's build by room, though only VALUES differ. Here the two nodes are made once and read the
// drawn mesh's room as it is drawn (onObjectUpdate); the per-room nodes stay the place the values are written.
//
// Rooms whose real lights differ (an accent, a moon) need different shaders, so they get different lists (groupRooms).
// Opt in with `userData.sharesLook` on a mesh whose material may be worn by meshes of several rooms. The per-room
// lists (ctx.world.levelLightLists) are untouched: loose things that change rooms still use those.
import * as THREE from 'three/webgpu';
import { texture, uniform } from 'three/tsl';
import { ProbeLightingNode, levelLightsNode, type ProbeLevelSlots, type UniformOf } from './probe-lighting-node';
import { LevelListLightingNode } from './level-list-node';

/** Rooms with the same lights, in first-seen order: `groups[i]` is the lights, `of` a room's group. */
export function groupRooms<L extends { id: number }>(rooms: ReadonlyMap<number, readonly L[]>): { groups: (readonly L[])[]; of: Map<number, number> } {
  const at = new Map<string, number>(), groups: (readonly L[])[] = [], of = new Map<number, number>();
  for (const [room, lights] of rooms) {
    const key = lights.map(l => l.id).sort((a, b) => a - b).join(',');
    let i = at.get(key);
    if (i === undefined) { at.set(key, i = groups.length); groups.push(lights); }
    of.set(room, i);
  }
  return { groups, of };
}

/** A value that belongs to the mesh being drawn, not to its material. `of` returns the live value (it is read at every
 *  draw); undefined keeps `start`. The node holds the last mesh's value between draws: never write to it. */
export function perMesh<T>(start: T, of: (mesh: THREE.Object3D) => T | undefined): UniformOf<T> {
  const node = uniform(start as never) as unknown as UniformOf<T> & { onObjectUpdate(f: (frame: { object: THREE.Object3D | null }) => unknown): unknown };
  node.onObjectUpdate(({ object }) => (object ? of(object) : undefined) ?? start);
  return node;
}

interface Sharer { mesh: THREE.Mesh; room: number; looks: THREE.NodeMaterial[] }
export interface RoomShare {
  /** Light `mesh` as `room` from now on. Its material must be a node material. */
  add(mesh: THREE.Mesh, room: number): void;
  /** Give every shared mesh its room's list. Call again when the scene's lights change. */
  relight(lights: ReadonlyMap<number, readonly THREE.Light[]>): void;
  /** The materials in use. */
  materials(): THREE.NodeMaterial[];
}

/** `probes` and `cheap`: each room's own nodes, whose values the shared pair reads. `gather` and `list` are the buffers
 *  every room reads alike. */
export function createRoomShare(probes: ReadonlyMap<number, ProbeLightingNode>, cheap: ReadonlyMap<number, LevelListLightingNode>,
  gather: unknown, list: unknown): RoomShare {
  const roomOf = new WeakMap<THREE.Object3D, number>();
  const slotsOf = (o: THREE.Object3D): ProbeLevelSlots | undefined => probes.get(roomOf.get(o)!)?.slots;
  const picksOf = (o: THREE.Object3D): LevelListLightingNode | undefined => cheap.get(roomOf.get(o)!);

  const fallback = new THREE.DataTexture(new Float32Array(12), 3, 1, THREE.RGBAFormat, THREE.FloatType);
  fallback.needsUpdate = true;
  const probeTex = texture(fallback);
  (probeTex as unknown as { onObjectUpdate(f: (frame: { object: THREE.Object3D | null }) => void): void })
    .onObjectUpdate(({ object }) => { probeTex.value = (object && slotsOf(object)?.probeTex.value) ?? fallback; });
  const probe = new ProbeLightingNode({
    probeTex, probeDyn: gather, ownedFallback: fallback,
    probeMin: perMesh(new THREE.Vector3(), o => slotsOf(o)?.probeMin.value),
    probeInvExtent: perMesh(new THREE.Vector3(), o => slotsOf(o)?.probeInvExtent.value),
    probeDims: perMesh(new THREE.Vector4(1, 1, 1, 0), o => slotsOf(o)?.probeDims.value),
    probeCfg: perMesh(new THREE.Vector4(), o => slotsOf(o)?.probeCfg.value),
    probeDynCfg: perMesh(new THREE.Vector4(), o => slotsOf(o)?.probeDynCfg.value),
  });
  const picks = cheap.size === 0 ? [] : [new LevelListLightingNode(list, {
    picksA: perMesh(new THREE.Vector4(-1, -1, -1, -1), o => picksOf(o)?.picksA.value),
    picksB: perMesh(new THREE.Vector4(-1, -1, -1, -1), o => picksOf(o)?.picksB.value),
    count: perMesh(0, o => picksOf(o)?.count.value),
  })];

  const sharers: Sharer[] = [];
  /** A material's twin for each light list. They share every other node, so an equal list is an equal shader. */
  const looksOf = new Map<THREE.NodeMaterial, THREE.NodeMaterial[]>();
  const lists: THREE.LightsNode[] = [];
  return {
    add(mesh, room) {
      const m = mesh.material as THREE.NodeMaterial;
      let looks = looksOf.get(m);
      if (!looks) looksOf.set(m, looks = []);
      roomOf.set(mesh, room);
      sharers.push({ mesh, room, looks });
    },
    relight(lights) {
      const { groups, of } = groupRooms(lights);
      groups.forEach((g, i) => {
        const fresh = levelLightsNode(g, probe, picks);
        if (lists[i]) lists[i]!.setLights(fresh.getLights()); else lists[i] = fresh;
      });
      for (const s of sharers) {
        const i = of.get(s.room);
        if (i === undefined) continue;
        if (!s.looks[i]) {
          const first = s.mesh.material as THREE.NodeMaterial;
          const nm = s.looks.length === 0 ? first : first.clone();
          nm.name = first.name;
          nm.lightsNode = lists[i]!;
          s.looks[i] = nm;
        }
        s.mesh.material = s.looks[i]!;
      }
      for (const looks of looksOf.values()) for (const m of looks) if (m) m.needsUpdate = true;
    },
    materials: () => [...looksOf.values()].flat().filter(Boolean),
  };
}
