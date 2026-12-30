// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three/webgpu';
import { STAIN_CAP } from '../blood-surface';
import { createBloodSim } from '../blood-sim';
import { createSurfaceBloodView } from './surface-blood-view';
import { BS_ROUGHNESS_WGSL, SBROUGHNESS_WGSL, SBSURFACE_WGSL, wgslFloat } from './surface-blood.wgsl';
import { BP_NORMAL_WGSL, BP_ROUGHNESS, BP_SHADE_WGSL } from './blood-paint.wgsl';

describe('surface blood receiver bridge', () => {
  function fixture() {
    const scene = new THREE.Scene(), level = new THREE.Group(), sim = createBloodSim();
    const wall = new THREE.Mesh(new THREE.PlaneGeometry(4, 4), new THREE.MeshStandardMaterial());
    wall.position.set(0, 1, -2); level.add(wall); scene.add(level);
    const view = createSurfaceBloodView({ scene, level, sim, renderer: {} as THREE.WebGPURenderer,
      roomFor: () => 1, lightsFor: () => null });
    return { view, wall, sim };
  }
  it('lands on the separate pieces of a merged level, not on the merged mesh', () => {
    const scene = new THREE.Scene(), level = new THREE.Group(), geo = new THREE.PlaneGeometry(4, 4);
    const pieces = [-2, -3].map((z) => { const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial()); m.position.z = z; m.updateMatrixWorld(true); return m; });
    const merged = new THREE.Mesh(geo, new THREE.MeshStandardMaterial()); merged.userData.mergedSurfaces = 2;
    level.add(merged); scene.add(level);
    const view = createSurfaceBloodView({ scene, level, pieces, sim: createBloodSim(), renderer: {} as THREE.WebGPURenderer,
      roomFor: () => 1, lightsFor: () => null });
    view.setEnabled(true); view.advance(0);
    expect(view.stats().receivers).toBe(2);
    expect(view.sweep([0, 0, 1], [0, 0, -4])).toMatchObject({ receiver: 0, pos: [0, 0, -2] });
    view.dispose();
  });
  it('is lazy when off and excludes transparent glass', () => {
    const { view, wall } = fixture();
    expect(view.stats().receivers).toBe(0); expect(view.enabled).toBe(false);
    (wall.material as THREE.MeshStandardMaterial).transparent = true;
    view.setEnabled(true); expect(view.stats().receivers).toBe(0); view.dispose();
  });
  it('queries world coordinates, deposits locally, batches and follows receiver motion', () => {
    const { view, wall } = fixture(); view.setEnabled(true); view.advance(0);
    const hit = view.sweep([0, 1, 0], [0, 1, -3])!;
    expect(hit.pos).toEqual([0, 1, -2]); expect(hit.normal).toEqual([0, 0, 1]);
    view.deposit(hit, { vel: [0, 0, -3], size: 0.05 }); view.sync();
    expect(view.stats().stains).toBe(1); expect(view.stats().vertices).toBeGreaterThan(0);
    const mesh = view.group.children[0] as THREE.Mesh;
    const before = mesh.geometry;
    wall.position.x = 3; view.advance(1); view.sync();
    expect(mesh.matrix.elements[12]).toBe(3); expect(mesh.geometry).toBe(before);
    expect(view.sweep([0, 1, 0], [0, 1, -3])).toBeNull();
    expect(view.sweep([3, 1, 0], [3, 1, -3])).not.toBeNull();
    view.setEnabled(false); expect(view.stats().stains).toBe(1);
    view.setEnabled(true); expect(view.stats().stains).toBe(1);
    view.clear(); expect(view.stats().vertices).toBe(0); view.dispose();
  });
  it('keeps preview emission bounded and requires a real surface', () => {
    const { view, sim } = fixture(); view.setEnabled(true);
    expect(view.burst([10, 0, 0], [10, 0, -3])).toBe(false);
    for (let i = 0; i < 20; i++) expect(view.burst([0, 1, 0], [0, 1, -3], 80)).toBe(true);
    expect(sim.droplets).toHaveLength(600); view.dispose();
  });
  it('lands on a rotated, raised receiver instead of world height zero', () => {
    const { view, wall } = fixture(); wall.rotation.x = -Math.PI / 2; wall.position.set(0, 3, 0);
    view.setEnabled(true); view.advance(0);
    const hit = view.sweep([0, 4, 0], [0, 2, 0])!;
    expect(hit.pos[1]).toBeCloseTo(3); expect(hit.normal[1]).toBeCloseTo(1);
    view.deposit(hit, { vel: [0, -3, 0], size: 0.05 }); view.sync();
    expect(view.snapshot()[0]!.pos[1]).toBeCloseTo(3); view.dispose();
  });
});

describe('blood paint routing', () => {
  function paintFixture(paint: boolean, budget?: { stampBudgetMs?: number; now?: () => number }) {
    const scene = new THREE.Scene(), level = new THREE.Group(), sim = createBloodSim();
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(8, 8).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial());
    const wall = new THREE.Mesh(new THREE.PlaneGeometry(4, 4), new THREE.MeshStandardMaterial());
    wall.position.set(0, 1, -2); level.add(floor, wall); scene.add(level);
    const view = createSurfaceBloodView({ scene, level, sim, renderer: {} as THREE.WebGPURenderer,
      roomFor: () => 1, lightsFor: () => null, paint, ...budget });
    view.setEnabled(true); view.advance(0);
    return view;
  }
  it('retains unrelated receiver buffers, refreshes merged marks and clears evicted receivers', () => {
    const view = paintFixture(false);
    try {
      const [floor, wall] = view.group.children as THREE.Mesh[];
      const wallHit = view.sweep([0, 1, 0], [0, 1, -3])!;
      const drop = { vel: [0, 0, -3] as [number, number, number], size: 0.05 };
      const empty = floor!.geometry;
      view.deposit(wallHit, drop);
      view.sync();
      expect(floor!.geometry).toBe(empty);
      const first = wall!.geometry;
      for (let i = 0; i < 32; i++) view.deposit(wallHit, drop);
      view.sync();
      expect(wall!.geometry).not.toBe(first);
      const capped = wall!.geometry;
      view.advance(1);
      view.deposit(wallHit, drop);
      view.sync();
      expect(wall!.geometry).not.toBe(capped);
      expect(wall!.geometry.getAttribute('stainData').getY(0)).toBe(1);
      const merged = wall!.geometry;
      for (let i = 0; i < STAIN_CAP; i++) {
        const x = (i % 16) * 0.25 - 2, z = Math.floor(i / 16) * 0.25 - 1;
        view.deposit(view.sweep([x, 1, z], [x, -1, z])!, { vel: [0, -4, 0], size: 0.05 });
        if (!i) {
          view.sync();
          expect(wall!.geometry).toBe(merged);
          expect(wall!.visible).toBe(true);
        }
      }
      view.sync();
      expect(view.stats().evicted).toBe(1);
      expect(wall!.visible).toBe(false);
      expect(wall!.geometry.getAttribute('position').count).toBe(0);
      expect(floor!.visible).toBe(true);
      view.clear();
      expect(floor!.visible).toBe(false);
    } finally { view.dispose(); }
  });

  it('floor landings are baked, wall landings stay geometry stains', () => {
    const view = paintFixture(true);
    view.deposit(view.sweep([0.25, 1, 0.25], [0.25, -1, 0.25])!, { vel: [0, -4, 0], size: 0.05 });
    view.deposit(view.sweep([0, 1, 0], [0, 1, -3])!, { vel: [0, 0, -3], size: 0.05 });
    view.sync();
    expect(view.stats().stains).toBe(1); expect(view.stats().paint!.queued).toBe(0);
    expect(view.stats().paint!.stamps).toBe(1); expect(view.stats().paint!.tiles).toBeGreaterThan(0);
    view.dispose();
  });
  it('every floor landing stamps: burst pieces and small drops alike (no thinning)', () => {
    const view = paintFixture(true, { stampBudgetMs: Infinity });
    const hit = view.sweep([0.25, 1, 0.25], [0.25, -1, 0.25])!;
    for (let k = 0; k < 30; k++) view.deposit(hit, { vel: [0, -4, 0], size: 0.01, burst: true });
    for (let k = 0; k < 30; k++) view.deposit(hit, { vel: [0, -4, 0], size: 0.01 });
    expect(view.stats().paint!.stamps).toBe(0); expect(view.stats().paint!.queued).toBe(60); // stamped in sync()
    view.sync();
    expect(view.stats().paint!.stamps).toBe(60); expect(view.stats().paint!.queued).toBe(0);
    expect(view.stats().stains).toBe(0);
    view.dispose();
  });
  it('a queue longer than the budget drains over frames, in order', () => {
    let t = 0;
    // each stamp "takes" 0.4 ms on this clock; the budget is 1 ms: three stamps a frame (0.4, 0.8, 1.2)
    const view = paintFixture(true, { stampBudgetMs: 1, now: () => t });
    const order: number[] = [];
    const real = view.paint!.stamp.bind(view.paint!);
    vi.spyOn(view.paint!, 'stamp').mockImplementation((s, c) => { order.push(Math.round(s.pos[0] * 100)); t += 0.4; return real(s, c); });
    for (let k = 0; k < 8; k++) view.deposit(view.sweep([k * 0.3, 1, 0.25], [k * 0.3, -1, 0.25])!, { vel: [0, -4, 0], size: 0.05 });
    const per: number[] = [];
    for (let f = 0; f < 4; f++) { view.sync(); per.push(view.stats().paint!.stamps); }
    expect(per).toEqual([3, 6, 8, 8]);
    expect(order).toEqual([0, 30, 60, 90, 120, 150, 180, 210]);
    expect(view.stats().paint!.queued).toBe(0);
    view.dispose();
  });
  it('a zero budget still stamps one landing a frame', () => {
    const view = paintFixture(true, { stampBudgetMs: 0 });
    const hit = view.sweep([0.25, 1, 0.25], [0.25, -1, 0.25])!;
    for (let k = 0; k < 3; k++) view.deposit(hit, { vel: [0, -4, 0], size: 0.05 });
    view.sync(); expect(view.stats().paint!.stamps).toBe(1); expect(view.stats().paint!.queued).toBe(2);
    view.sync(); view.sync(); expect(view.stats().paint!.stamps).toBe(3);
    view.dispose();
  });
  it('a stamp the paint refuses becomes a stain when it is drained', () => {
    const view = paintFixture(true);
    vi.spyOn(view.paint!, 'stamp').mockReturnValue(false);
    view.deposit(view.sweep([0.25, 1, 0.25], [0.25, -1, 0.25])!, { vel: [0, -4, 0], size: 0.05 });
    expect(view.stats().stains).toBe(0);
    view.sync();
    expect(view.stats().stains).toBe(1); expect(view.snapshot()[0]!.pos[1]).toBeCloseTo(0, 6);
    view.dispose();
  });
  it('clear() empties the queue', () => {
    const view = paintFixture(true, { stampBudgetMs: 0 });
    const hit = view.sweep([0.25, 1, 0.25], [0.25, -1, 0.25])!;
    for (let k = 0; k < 5; k++) view.deposit(hit, { vel: [0, -4, 0], size: 0.05 });
    view.clear();
    expect(view.stats().paint!.queued).toBe(0);
    view.sync(); expect(view.stats().paint!.stamps).toBe(0); expect(view.stats().stains).toBe(0);
    view.dispose();
  });
  it('a queue still over 48 after the budget drains the rest that frame, up to a hard 4 ms', () => {
    let t = 0;
    const view = paintFixture(true, { stampBudgetMs: 1, now: () => t });
    const real = view.paint!.stamp.bind(view.paint!);
    vi.spyOn(view.paint!, 'stamp').mockImplementation((s, c) => { t += 0.5; return real(s, c); });
    const hit = view.sweep([0.25, 1, 0.25], [0.25, -1, 0.25])!;
    for (let k = 0; k < 60; k++) view.deposit(hit, { vel: [0, -4, 0], size: 0.05 });
    view.sync();
    // 0.5 ms a stamp: the 1 ms budget takes 2, leaving 58 > 48, so it goes on to 4 ms: 8 in all
    expect(view.stats().paint!.stamps).toBe(8); expect(view.stats().paint!.queued).toBe(52);
    expect(view.stats().paint!.stampMsLastFrame).toBe(4);
    view.sync(); expect(view.stats().paint!.queued).toBe(44);
    view.sync(); expect(view.stats().paint!.queued).toBe(42); // at or under 48: the plain budget again
    view.dispose();
  });
  it('turning paint off mid-queue sends the queued landings to stains, with the look they landed with', () => {
    const view = paintFixture(true, { stampBudgetMs: 0 });
    const hit = view.sweep([0.25, 1, 0.25], [0.25, -1, 0.25])!;
    view.setLook('smear');
    for (let k = 0; k < 4; k++) view.deposit(view.sweep([k * 0.6, 1, 0.25], [k * 0.6, -1, 0.25])!, { vel: [0, -4, 0], size: 0.05 });
    view.setLook('auto');
    view.setPaint(false);
    view.sync();
    expect(view.stats().paint!.queued).toBe(0); expect(view.stats().paint!.stamps).toBe(0);
    expect(view.stats().stains).toBe(4);
    expect(view.snapshot().every(s => s.look === 'smear')).toBe(true);
    expect(hit).not.toBeNull();
    view.dispose();
  });
  it('a refused stamp\'s stain keeps the look it landed with', () => {
    const view = paintFixture(true);
    vi.spyOn(view.paint!, 'stamp').mockReturnValue(false);
    view.setLook('smear');
    view.deposit(view.sweep([0.25, 1, 0.25], [0.25, -1, 0.25])!, { vel: [0, -4, 0], size: 0.05 });
    view.setLook('wet');
    view.sync();
    expect(view.snapshot()[0]!.look).toBe('smear');
    view.dispose();
  });
  it('the panel\'s forced look reaches the stamp', () => {
    const view = paintFixture(true);
    const seen: string[] = [];
    vi.spyOn(view.paint!, 'stamp').mockImplementation(s => { seen.push(s.look); return true; });
    const hit = view.sweep([0.25, 1, 0.25], [0.25, -1, 0.25])!;
    view.deposit(hit, { vel: [0, -4, 0], size: 0.05 });
    view.setLook('smear'); view.deposit(hit, { vel: [0, -4, 0], size: 0.05 });
    view.sync();
    expect(seen).toEqual(['wet', 'smear']);
    view.dispose();
  });
  it('a landing on a 10 degree ramp becomes a stain, not a stamp', () => {
    const scene = new THREE.Scene(), level = new THREE.Group();
    const ramp = new THREE.Mesh(new THREE.PlaneGeometry(4, 4).rotateX(-Math.PI / 2 + (10 * Math.PI) / 180), new THREE.MeshStandardMaterial());
    level.add(ramp); scene.add(level);
    const view = createSurfaceBloodView({ scene, level, sim: createBloodSim(), renderer: {} as THREE.WebGPURenderer,
      roomFor: () => 1, lightsFor: () => null, paint: true });
    view.setEnabled(true); view.advance(0);
    const hit = view.sweep([0.2, 2, 0.2], [0.2, -2, 0.2])!;
    expect(hit.normal[1]).toBeCloseTo(Math.cos((10 * Math.PI) / 180), 6);
    view.deposit(hit, { vel: [0, -4, 0], size: 0.05 }); view.sync();
    expect(view.stats().stains).toBe(1); expect(view.stats().paint!.stamps).toBe(0); expect(view.stats().paint!.queued).toBe(0);
    view.dispose();
  });
  for (const tag of ['barrel', 'door', 'dynamic'] as const) {
    it(`a floor landing on a ${tag} receiver (it moves or hides) becomes a stain`, () => {
      const scene = new THREE.Scene(), level = new THREE.Group();
      const lid = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial());
      lid.userData[tag] = tag === 'dynamic' ? true : 'b1';
      level.add(lid); scene.add(level);
      const view = createSurfaceBloodView({ scene, level, sim: createBloodSim(), renderer: {} as THREE.WebGPURenderer,
        roomFor: () => 1, lightsFor: () => null, paint: true });
      view.setEnabled(true); view.advance(0);
      view.deposit(view.sweep([0.2, 1, 0.2], [0.2, -1, 0.2])!, { vel: [0, -4, 0], size: 0.05 }); view.sync();
      expect(view.stats().stains).toBe(1); expect(view.stats().paint!.stamps).toBe(0);
      expect(view.stats().paint!.overlayVertices).toBe(0);
      view.dispose();
    });
  }
  it('enabled after a precompile that skipped it (disabled), it compiles and warms the brush then', async () => {
    const scene = new THREE.Scene(), level = new THREE.Group();
    level.add(new THREE.Mesh(new THREE.PlaneGeometry(4, 4).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial())); scene.add(level);
    let compiles = 0;
    const view = createSurfaceBloodView({ scene, level, sim: createBloodSim(),
      renderer: { compileAsync: async () => { compiles++; } } as unknown as THREE.WebGPURenderer,
      roomFor: () => 1, lightsFor: () => null, paint: true });
    await view.precompile(new THREE.PerspectiveCamera());
    expect(compiles).toBe(0); expect(view.paint!.warmed()).toBe(false);
    view.setEnabled(true);
    await new Promise(r => setTimeout(r, 0));
    expect(compiles).toBeGreaterThan(0);
    for (let k = 0; k < 2000 && !view.paint!.warmed(); k++) view.sync(); // the brush warms ~1.5 ms a frame
    expect(view.paint!.warmed()).toBe(true);
    view.dispose();
  });
  it('surface blood off: paint on, 100 syncs, the brush does not warm', () => {
    const scene = new THREE.Scene(), level = new THREE.Group();
    level.add(new THREE.Mesh(new THREE.PlaneGeometry(4, 4).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial())); scene.add(level);
    const view = createSurfaceBloodView({ scene, level, sim: createBloodSim(), renderer: {} as THREE.WebGPURenderer,
      roomFor: () => 1, lightsFor: () => null, paint: true });
    expect(view.enabled).toBe(false); expect(view.paint!.enabled).toBe(true);
    for (let k = 0; k < 100; k++) view.sync();
    expect(view.paint!.warmed()).toBe(false);
    view.dispose();
  });
  it('a texture swap on growth reaches the shared room material', () => {
    const scene = new THREE.Scene(), level = new THREE.Group();
    level.add(new THREE.Mesh(new THREE.PlaneGeometry(8, 8).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial())); scene.add(level);
    const view = createSurfaceBloodView({ scene, level, sim: createBloodSim(), renderer: {} as THREE.WebGPURenderer,
      roomFor: () => 1, lightsFor: () => null, paint: { initialLayers: 1 } });
    view.setEnabled(true); view.advance(0);
    view.deposit(view.sweep([0.25, 1, 0.25], [0.25, -1, 0.25])!, { vel: [0, -4, 0], size: 0.05 }); view.sync();
    const first = view.paint!.texture();
    const sample = view.paint!.sampler().at(1, 0) as unknown as { value: unknown }; // made before the growth
    expect(sample.value).toBe(first);
    view.deposit(view.sweep([2.25, 1, 0.25], [2.25, -1, 0.25])!, { vel: [0, -4, 0], size: 0.05 }); view.sync();
    const now = view.paint!.texture();
    expect(now).not.toBe(first);
    // the paint and its stains draw with the room's one material, whose samples clone the view's texture node:
    // a sample built from that material's sampler reads the grown texture
    const paintMesh = view.group.children.find(c => c.name.startsWith('blood-paint:')) as THREE.Mesh;
    const stainMeshes = view.group.children.filter(c => c !== paintMesh && (c as THREE.Mesh).isMesh) as THREE.Mesh[];
    expect(stainMeshes.every(s => s.material === paintMesh.material)).toBe(true);
    expect(sample.value).toBe(now);
    view.dispose();
  });
  it('paint and stains in a room share one material: one blood program per room', () => {
    const view = paintFixture(true);
    view.deposit(view.sweep([0.25, 1, 0.25], [0.25, -1, 0.25])!, { vel: [0, -4, 0], size: 0.05 });   // floor: paint
    view.deposit(view.sweep([0, 1, 0], [0, 1, -3])!, { vel: [0, 0, -3], size: 0.05 });               // wall: stain
    view.sync();
    const meshes = view.group.children.filter(c => (c as THREE.Mesh).isMesh && c.visible) as THREE.Mesh[];
    const overlay = meshes.find(m => m.name.startsWith('blood-paint:'))!, decal = meshes.find(m => m.name.startsWith('surface-blood:'))!;
    expect(overlay.material).toBe(decal.material);
    const names = (m: THREE.Mesh) => Object.keys(m.geometry.attributes).sort();
    expect(names(overlay)).toEqual(names(decal));
    expect(new Set(view.group.children.map(c => (c as THREE.Mesh).material)).size).toBe(1); // one room here
    view.dispose();
  });
  it('a paint overlay vertex is paint (stainData.w 0), a stain vertex a stain (w 1)', () => {
    const view = paintFixture(true);
    view.deposit(view.sweep([0.25, 1, 0.25], [0.25, -1, 0.25])!, { vel: [0, -4, 0], size: 0.05 });
    view.deposit(view.sweep([0, 1, 0], [0, 1, -3])!, { vel: [0, 0, -3], size: 0.05 });
    view.sync();
    const w = (name: string) => {
      const m = view.group.children.find(c => c.name.startsWith(name) && c.visible) as THREE.Mesh;
      const a = m.geometry.getAttribute('stainData'); return new Set(Array.from({ length: a.count }, (_, i) => a.getW(i)));
    };
    expect([...w('blood-paint:')]).toEqual([0]); expect([...w('surface-blood:')]).toEqual([1]);
    view.dispose();
  });
  it('setPaint(false) sends floor landings back to geometry stains (the A/B)', () => {
    const view = paintFixture(true);
    view.setPaint(false);
    view.deposit(view.sweep([0.25, 1, 0.25], [0.25, -1, 0.25])!, { vel: [0, -4, 0], size: 0.05 });
    expect(view.stats().stains).toBe(1); expect(view.stats().paint!.stamps).toBe(0);
    view.dispose();
  });
  it('wall landings are not thinned with paint on: every small drop stays a stain', () => {
    const view = paintFixture(true);
    const hit = view.sweep([0, 1, 0], [0, 1, -3])!;
    for (let k = 0; k < 30; k++) view.deposit(hit, { vel: [0, 0, -3], size: 0.01 });
    // drops on one spot merge into one stain: stains + merged counts every landing that reached the stain path
    const st = view.stats();
    expect(st.stains + st.merged).toBe(30); expect(st.paint!.stamps).toBe(0);
    view.dispose();
  });
  it('without the paint option nothing changes', () => {
    const view = paintFixture(false);
    view.deposit(view.sweep([0.25, 1, 0.25], [0.25, -1, 0.25])!, { vel: [0, -4, 0], size: 0.01 });
    expect(view.stats().stains).toBe(1); expect(view.stats().paint).toBeNull();
    view.dispose();
  });
});

describe('no drying', () => {
  it('the old stain shading has no clock: it never dries', () => {
    expect(SBSURFACE_WGSL).not.toMatch(/clock|drySeconds/);
    expect(SBROUGHNESS_WGSL).not.toMatch(/clock|drySeconds/);
  });
  it('the paint roughness goes into the WGSL as a float literal, whole', () => {
    expect(BS_ROUGHNESS_WGSL).toContain(`return ${String(BP_ROUGHNESS)};`);
    expect(wgslFloat(0.19)).toBe('0.19'); expect(wgslFloat(0.125)).toBe('0.125'); expect(wgslFloat(1)).toBe('1.0');
  });
  it('the paint shading has no drying term and no world-keyed waves (they tiled)', () => {
    expect(BP_SHADE_WGSL).not.toMatch(/drySeconds|wetNow/);
    expect(BP_NORMAL_WGSL).not.toMatch(/sin\(/);
  });
  it('paint coverage recovers the mask (R / 0.55), so the smear\'s 0.35 halo stays translucent', () => {
    expect(BP_SHADE_WGSL).toContain('clamp(paint.r / 0.55, 0.0, 1.0)');
  });
});
