// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { uniform } from 'three/tsl';
import { createBloodPaintView } from './blood-paint-view';
import type { Stamp } from '../blood-spatter';

const floorStamp = (x: number, z: number): Stamp => ({ pos: [x, 0, z], normal: [0, 1, 0], kind: 'floor', dir: [1, 0, 0],
  radius: 0.05, shape: 'splat', length: 0, seed: 0.37 });

function floorSoup(size: number): { mesh: THREE.Mesh; world: Float32Array } {
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(size, size).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial());
  mesh.updateMatrixWorld(true);
  const p = mesh.geometry.toNonIndexed().getAttribute('position').array as Float32Array;
  return { mesh, world: new Float32Array(p) };
}

function fixture(initialLayers?: number, maxTiles?: number) {
  const parent = new THREE.Group();
  const view = createBloodPaintView({ parent, renderer: {} as THREE.WebGPURenderer, clock: uniform(0), lightsFor: () => null, initialLayers, maxTiles });
  const floor = floorSoup(8);
  view.addReceiver(floor.mesh, floor.world, 1);
  return { view, parent };
}
const vertices = (o: THREE.Object3D) => (o as THREE.Mesh).geometry.getAttribute('position')?.count ?? 0;

describe('blood paint view', () => {
  it('builds one overlay per room for the painted tiles and uploads only dirty layers', () => {
    const { view, parent } = fixture();
    expect(view.stamp(floorStamp(0.25, 0.25), 0)).toBe(true);
    view.sync();
    const st = view.stats();
    expect(st.tiles).toBe(1); expect(st.overlayVertices).toBeGreaterThan(0);
    expect(st.dirtyLastFrame).toBe(1); expect(st.uploadBytesLastFrame).toBe(128 * 128 * 2);
    expect(parent.children.length).toBe(1);
    view.sync();
    expect(view.stats().dirtyLastFrame).toBe(0);
  });
  it('swaps in a bigger texture when the store grows, and keeps drawing every tile', () => {
    const { view } = fixture(1);
    view.stamp(floorStamp(0.25, 0.25), 0); view.sync();
    const first = view.texture();
    view.stamp(floorStamp(1.25, 0.25), 0); view.sync();
    expect(view.texture()).not.toBe(first);
    expect(view.texture().image.depth).toBe(2);
    expect(view.stats().grows).toBe(1); expect(view.stats().tiles).toBe(2);
  });
  it('ignores non-floor stamps, clears to nothing, and hides with setEnabled(false)', () => {
    const { view, parent } = fixture();
    expect(view.stamp({ ...floorStamp(0, 0), kind: 'wall' }, 0)).toBe(false);
    view.stamp(floorStamp(0.25, 0.25), 0); view.sync();
    view.clear(); view.sync();
    expect(view.stats().tiles).toBe(0); expect(view.stats().overlayVertices).toBe(0);
    view.setEnabled(false); expect(view.enabled).toBe(false);
    expect(parent.children.every(c => !c.visible)).toBe(true);
    view.dispose();
  });
  it('stops at maxTiles', () => {
    const { view } = fixture(1, 4);
    for (let i = 0; i < 6; i++) view.stamp(floorStamp(i + 0.25, 0.25), 0);
    view.sync();
    expect(view.stats().tiles).toBe(4); expect(view.stats().dropped).toBe(2); expect(view.stats().maxTiles).toBe(4);
  });
  it('a clear between a growing stamp and sync still leaves the texture on the store texels, uploaded whole', () => {
    const { view } = fixture(1);
    view.stamp(floorStamp(0.25, 0.25), 0); view.sync();
    view.stamp(floorStamp(1.25, 0.25), 0); // grows the store; not synced yet
    view.clear(); view.sync();
    const st = view.stats();
    expect(view.texture().image.depth).toBe(st.capacity);
    expect((view.texture().image.data as Uint8Array).byteLength).toBe(st.textureBytes);
    expect(st.uploadBytesLastFrame).toBe(st.textureBytes);
  });
  it('reports a whole-texture upload on the sync after clear', () => {
    const { view } = fixture();
    view.stamp(floorStamp(0.25, 0.25), 0); view.sync();
    view.clear(); view.stamp(floorStamp(0.25, 0.25), 1); view.sync();
    expect(view.stats().uploadBytesLastFrame).toBe(view.stats().textureBytes);
    view.stamp(floorStamp(0.25, 0.25), 2); view.sync();
    expect(view.stats().uploadBytesLastFrame).toBe(128 * 128 * 2);
  });
  it('makes every room its overlay on addReceiver (hidden until painted), so precompile warms them all', () => {
    const { view, parent } = fixture();
    const other = floorSoup(2); other.mesh.position.x = 20; other.mesh.updateMatrixWorld(true);
    view.addReceiver(other.mesh, other.world, 2);
    expect(parent.children.length).toBe(2);
    expect(parent.children.every(c => !c.visible)).toBe(true);
  });
  it('gives a receiver added after painting overlays for the tiles already there', () => {
    const { view, parent } = fixture();
    view.stamp(floorStamp(0.25, 0.25), 0); view.sync();
    const late = floorSoup(2);
    view.addReceiver(late.mesh, late.world, 3);
    view.sync();
    const room3 = parent.children.find(c => c.name === 'blood-paint:room-3')!;
    expect(vertices(room3)).toBeGreaterThan(0); expect(room3.visible).toBe(true);
  });
});
