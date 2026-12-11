// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { uniform } from 'three/tsl';
import { createBloodPaintView } from './blood-paint-view';
import { MASK_BANK, maskBankSize } from '../blood-paint-mask';
import type { Stamp } from '../blood-spatter';

const floorStamp = (x: number, z: number): Stamp => ({ pos: [x, 0, z], normal: [0, 1, 0], kind: 'floor', dir: [1, 0, 0],
  width: 0.0575, height: 0.05, look: 'wet', seed: 0.37 });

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
  it('starts each empty overlay with every attribute the material reads (one program key from warm-up on)', () => {
    const { view, parent } = fixture();
    const names = (o: THREE.Object3D) => Object.keys((o as THREE.Mesh).geometry.attributes).sort();
    const empty = names(parent.children[0]!);
    expect(empty).toEqual(['normal', 'paintLayer', 'position', 'stainData', 'stainTangent', 'uv']);
    expect(vertices(parent.children[0]!)).toBe(0);
    view.stamp(floorStamp(0.25, 0.25), 0); view.sync();
    expect(names(parent.children[0]!)).toEqual(empty);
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
  it('overlays a tile still pending once when a receiver arrives between the stamp and sync', () => {
    const late = floorSoup(2);
    const a = fixture();
    a.view.stamp(floorStamp(0.25, 0.25), 0); a.view.addReceiver(late.mesh, late.world, 3); a.view.sync();
    const b = fixture();
    b.view.addReceiver(late.mesh, late.world, 3); b.view.stamp(floorStamp(0.25, 0.25), 0); b.view.sync();
    expect(a.view.stats().overlayVertices).toBe(b.view.stats().overlayVertices);
  });
  it('still uploads after clear when a render took the pending full upload before the next sync', () => {
    const { view } = fixture();
    view.stamp(floorStamp(0.25, 0.25), 0); view.sync();
    view.clear();
    view.texture().clearLayerUpdates(); // a render uploaded the cleared texture
    const version = view.texture().version;
    view.stamp(floorStamp(0.25, 0.25), 1); view.sync();
    expect(view.texture().version).toBeGreaterThan(version);
  });
  it('dispose removes the overlays and disposes the texture and materials', () => {
    const { view, parent } = fixture();
    view.stamp(floorStamp(0.25, 0.25), 0); view.sync();
    const meshes = parent.children.slice() as THREE.Mesh[];
    expect(meshes.length).toBe(1);
    const disposed: string[] = [];
    view.texture().addEventListener('dispose', () => disposed.push('texture'));
    for (const m of meshes) {
      (m.material as THREE.Material).addEventListener('dispose', () => disposed.push('material'));
      m.geometry.addEventListener('dispose', () => disposed.push('geometry'));
    }
    view.dispose();
    expect(parent.children.length).toBe(0);
    expect(disposed.sort()).toEqual(['geometry', 'material', 'texture']);
  });
  it('a rebase between syncs reaches the shader\'s tile base', () => {
    const { view } = fixture();
    view.stamp(floorStamp(0.25, 0.25), 0); view.sync();
    expect(view.tileBase(0)).toBe(0);
    view.stamp(floorStamp(0.25, 0.25), 100); // > 63 s after the base: the tile rebases to 100 - 62 (in 0.25 s steps)
    view.sync();
    expect(view.tileBase(0)).toBeCloseTo(38, 6);
  });
  it('warms the brush in sync, a step a frame, only while enabled, and not in precompile', async () => {
    const parent = new THREE.Group();
    const view = createBloodPaintView({ parent, renderer: { compileAsync: async () => {} } as unknown as THREE.WebGPURenderer,
      clock: uniform(0), lightsFor: () => null });
    await view.precompile(new THREE.PerspectiveCamera());
    expect(view.warmed()).toBe(false);
    view.setEnabled(false);
    for (let k = 0; k < 100; k++) view.sync();
    expect(view.warmed()).toBe(false);
    for (let k = 0; k < 100; k++) view.sync(false); // enabled, but the caller says not now
    view.setEnabled(true);
    for (let k = 0; k < 100; k++) view.sync(false);
    expect(view.warmed()).toBe(false);
    view.setEnabled(true);
    let frames = 0;
    while (!view.warmed() && frames < 2000) { view.sync(); frames++; }
    // ~1.5 ms a frame: well over one frame, and within the worst case of a sprite row or one stamp a step
    expect(view.warmed()).toBe(true);
    expect(frames).toBeGreaterThan(1); expect(frames).toBeLessThan(2000);
    expect(maskBankSize()).toBe(MASK_BANK.buckets * 2);
    view.dispose();
  });
  it('with materialFor it draws with the given material and neither compiles nor disposes it', async () => {
    const parent = new THREE.Group(), shared = new THREE.MeshStandardNodeMaterial();
    let compiles = 0, disposed = 0;
    shared.addEventListener('dispose', () => disposed++);
    const view = createBloodPaintView({ parent, renderer: { compileAsync: async () => { compiles++; } } as unknown as THREE.WebGPURenderer,
      clock: uniform(0), lightsFor: () => null, materialFor: () => shared });
    const floor = floorSoup(8); view.addReceiver(floor.mesh, floor.world, 1);
    expect((parent.children[0] as THREE.Mesh).material).toBe(shared);
    await view.precompile(new THREE.PerspectiveCamera());
    view.dispose();
    expect(compiles).toBe(0); expect(disposed).toBe(0);
  });
  it('clamps maxTiles to the device texture array layers, and to 256 with a backend but no device yet', () => {
    const parent = new THREE.Group(), floor = floorSoup(8);
    const make = (renderer: unknown) => {
      const view = createBloodPaintView({ parent, renderer: renderer as THREE.WebGPURenderer, clock: uniform(0), lightsFor: () => null, initialLayers: 1 });
      view.addReceiver(floor.mesh, floor.world, 1);
      return view;
    };
    const small = make({ backend: { device: { limits: { maxTextureArrayLayers: 2 } } } });
    for (let i = 0; i < 4; i++) small.stamp(floorStamp(i + 0.25, 0.25), 0);
    small.sync();
    expect(small.stats().tiles).toBe(2); expect(small.stats().maxTiles).toBe(2);
    expect(make({ backend: {} }).stats().maxTiles).toBe(256);
    expect(make({}).stats().maxTiles).toBe(1024);
  });
});
