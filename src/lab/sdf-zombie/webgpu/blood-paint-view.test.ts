// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { uniform } from 'three/tsl';
import { createBloodPaintView } from './blood-paint-view';
import type { Stamp } from '../blood-spatter';

const floorStamp = (x: number, z: number): Stamp => ({ pos: [x, 0, z], normal: [0, 1, 0], kind: 'floor', dir: [1, 0, 0],
  radius: 0.05, shape: 'splat', length: 0, seed: 0.37 });

function fixture(initialLayers?: number) {
  const parent = new THREE.Group();
  const view = createBloodPaintView({ parent, renderer: {} as THREE.WebGPURenderer, clock: uniform(0), lightsFor: () => null, initialLayers });
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(8, 8).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial());
  floor.updateMatrixWorld(true);
  const p = floor.geometry.toNonIndexed().getAttribute('position').array as Float32Array;
  view.addReceiver(floor, new Float32Array(p), 1);
  return { view, parent };
}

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
});
