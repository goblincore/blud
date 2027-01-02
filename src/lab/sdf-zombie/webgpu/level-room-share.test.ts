// src/lab/sdf-zombie/webgpu/level-room-share.test.ts
import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { createRoomShare, groupRooms, perMesh } from './level-room-share';
import { ProbeLightingNode, createProbeLevelSlots } from './probe-lighting-node';
import { LevelListLightingNode } from './level-list-node';
import { storage } from 'three/tsl';

const draw = (node: unknown, object: THREE.Object3D) => (node as { update(f: unknown): void }).update({ object });
const buffer = () => storage(new THREE.StorageBufferAttribute(4, 4), 'vec4').toReadOnly();

function rig() {
  const gather = buffer(), list = buffer();
  const probes = new Map([1, 2, 3].map(r => [r, new ProbeLightingNode(createProbeLevelSlots(gather))]));
  const cheap = new Map([1, 2, 3].map(r => [r, new LevelListLightingNode(list)]));
  for (const [r, n] of probes) { n.slots.probeCfg.value.set(r, 0, 0, 0); cheap.get(r)!.setPicks([r, -1, -1, -1, -1, -1, -1, -1]); }
  const share = createRoomShare(probes, cheap, gather, list);
  const look = new THREE.MeshStandardNodeMaterial();
  const meshes = [1, 2, 3].map(r => { const m = new THREE.Mesh(new THREE.BufferGeometry(), look); share.add(m, r); return m; });
  return { share, meshes, probes };
}
const keyOf = (m: THREE.Mesh) => (m.material as THREE.NodeMaterial).customProgramCacheKey();
const lightsOf = (m: THREE.Mesh) => (m.material as unknown as { lightsNode: THREE.LightsNode }).lightsNode.getLights() as unknown[];

describe('one build for the same surface in every room', () => {
  const a = new THREE.PointLight(), b = new THREE.PointLight();

  it('groups rooms by their lights, whatever the order', () => {
    const { groups, of } = groupRooms(new Map([[1, [a, b]], [2, [b, a]], [3, [a]]]));
    expect(groups.length).toBe(2);
    expect([of.get(1), of.get(2), of.get(3)]).toEqual([0, 0, 1]);
  });

  it('rooms with equal lights have one shader key; a room with its own light has another', () => {
    const { share, meshes } = rig();
    share.relight(new Map([[1, [a, b]], [2, [a, b]], [3, [a]]]));
    expect(keyOf(meshes[0]!)).toBe(keyOf(meshes[1]!));
    expect(keyOf(meshes[2]!)).not.toBe(keyOf(meshes[0]!));
    expect(lightsOf(meshes[2]!)).not.toContain(b);
    expect(share.materials().length).toBe(2);
  });

  it('each mesh is drawn with its own room\'s values, read live', () => {
    const { share, meshes, probes } = rig();
    share.relight(new Map([[1, [a]], [2, [a]], [3, [a]]]));
    const probe = lightsOf(meshes[0]!).find(l => l instanceof ProbeLightingNode) as ProbeLightingNode;
    const cheap = lightsOf(meshes[0]!).find(l => l instanceof LevelListLightingNode) as LevelListLightingNode;
    for (const [i, room] of [[0, 1], [2, 3], [1, 2]] as const) {
      for (const n of [probe.slots.probeCfg, probe.slots.probeTex, cheap.picksA, cheap.count]) draw(n, meshes[i]!);
      expect(probe.slots.probeCfg.value.x).toBe(room);
      expect(probe.slots.probeTex.value).toBe(probes.get(room)!.slots.probeTex.value);
      expect(cheap.picksA.value.x).toBe(room);
      expect(cheap.count.value).toBe(1);
    }
    probes.get(1)!.slots.probeCfg.value.x = 9;
    draw(probe.slots.probeCfg, meshes[0]!);
    expect(probe.slots.probeCfg.value.x).toBe(9);
  });

  it('a light added later reaches every room, and regroups them', () => {
    const { share, meshes } = rig();
    share.relight(new Map([[1, [a]], [2, [a]], [3, [a]]]));
    const before = keyOf(meshes[0]!);
    share.relight(new Map([[1, [a, b]], [2, [a]], [3, [a, b]]]));
    expect(lightsOf(meshes[0]!)).toContain(b);
    expect(lightsOf(meshes[1]!)).not.toContain(b);
    expect(lightsOf(meshes[2]!)).toContain(b);
    expect(keyOf(meshes[0]!)).not.toBe(before);
    expect(keyOf(meshes[2]!)).toBe(keyOf(meshes[0]!));
  });

  it('perMesh falls back to its start value for a mesh it does not know', () => {
    const known = new THREE.Object3D(), n = perMesh(5, o => (o === known ? 7 : undefined));
    draw(n, known); expect(n.value).toBe(7);
    draw(n, new THREE.Object3D()); expect(n.value).toBe(5);
  });
});
