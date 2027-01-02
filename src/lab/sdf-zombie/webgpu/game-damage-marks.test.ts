// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { MARK_STRIDE } from '../damage-marks';
import type { Vec3 } from '../types';
import type { GameContext } from './game-context';
import type { Projectile } from './game-weapon';
import { createDamageMarks } from './game-damage-marks';
import { createSurfaceHits } from './game-surface-hits';
import { createHitLight } from './hit-light';
import { BAKE_ROWS, MARK_TILE } from '../mark-atlas';
import { createDamageMarksView } from './damage-marks-view';

const quad = (w: number, h: number, pos: Vec3, rotX = 0, rotY = 0): THREE.Mesh => {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial());
  m.position.set(...pos); m.rotation.set(rotX, rotY, 0); return m;
};
/** A shut split door in the plane z = -2: leaf 0 covers x -1..0 and slides to -x, leaf 1 mirrors it. */
function doorMesh(): THREE.Mesh {
  const g = new THREE.BufferGeometry(), pos: number[] = [], nor: number[] = [], slide: number[] = [];
  for (const [x0, x1, dx] of [[-1, 0, -1], [0, 1, 1]] as const) for (const [x, y] of [[x0, 0], [x1, 0], [x1, 2], [x0, 0], [x1, 2], [x0, 2]] as const) {
    pos.push(x, y, -2); nor.push(0, 0, 1); slide.push(dx, 0, 0);
  }
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('leafSlide', new THREE.Float32BufferAttribute(slide, 3));
  const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial()); m.userData.door = 'd'; return m;
}
function game(meshes: THREE.Object3D[], world: Record<string, unknown> = {}) {
  const scene = new THREE.Scene(), levelGroup = new THREE.Group();
  levelGroup.add(...meshes); scene.add(levelGroup);
  const ctx = { boot: { handle: { scene } }, world: { levelGroup, surfacePieces: [], gateMeshes: new Map(), level: { def: null }, ...world }, vfx: {} } as unknown as GameContext;
  const hits = createSurfaceHits(ctx), marks = createDamageMarks(ctx, hits);
  return { ctx, hits, marks, step() { hits.step(); marks.step(); } };
}
const round = (vel: Vec3): Projectile => ({ pos: [0, 0, 0], vel, ageSec: 0, radius: 0.02, kind: 'pellet' });
/** The drawn vertices: [x, y, z] of every one that is not blank. */
function drawn(m: ReturnType<typeof createDamageMarks>): Vec3[] {
  const d = m.view.holes.data, out: Vec3[] = [];
  for (let i = 0; i < d.length; i += MARK_STRIDE) if (d[i + 11] || d[i + 10] || d[i + 9]) out.push([d[i]!, d[i + 1]!, d[i + 2]!]);
  return out;
}

describe('damage marks in the game', () => {
  it('puts a stopped round on the drawn wall, though the collision box stands proud of it', () => {
    const { hits, marks } = game([quad(6, 4, [0, 1, -2])]);
    hits.round(round([0, 0, -80]), [0, 1, 0], [0, 1, -1.8], true, 'pellet');
    expect(marks.stats().holes).toBe(1);
    for (const p of drawn(marks)) expect(p[2]).toBeCloseTo(-2, 2);
  });
  it('leaves nothing where a round stopped on something not drawn', () => {
    const { hits, marks } = game([quad(6, 4, [0, 1, -2])]);
    hits.round(round([0, 0, -80]), [0, 1, 0], [0, 1, -1], true, 'pellet');
    expect(marks.stats().holes).toBe(0);
  });
  it('marks a room ceiling and floor the round itself flies on past, once a round', () => {
    const { hits, marks } = game([quad(9, 9, [0, 3, 0], Math.PI / 2), quad(9, 9, [0, 0, 0], -Math.PI / 2)]);
    const up = round([0, 80, 0]);
    hits.round(up, [0, 2.5, 0], [0, 3.6, 0], false, 'pellet'); hits.round(up, [0, 2.5, 0], [0, 3.6, 0], false, 'pellet');
    expect(marks.stats().holes).toBe(1);
    hits.round(round([0, -35, 0]), [0, 0.3, 0], [0, -0.3, 0], false, 'round');
    expect(marks.stats().holes).toBe(2);
  });
  it('carries a hole with its door leaf as it slides, and back', () => {
    const open = Float64Array.of(0);
    const { marks, step } = game([doorMesh()], { doors: { field: { defs: [{ id: 'd' }], open } } });
    marks.shot([0.5, 1, 0], [0.5, 1, -3], 'pellet'); step();
    const mid = () => { const p = drawn(marks); return p.reduce((s, q) => s + q[0], 0) / p.length; };
    const shut = mid(); expect(shut).toBeCloseTo(0.5, 1);
    open[0] = 0.75; step(); expect(mid()).toBeCloseTo(shut + 0.75, 5);
    // a shot through the gap meets nothing; one at the leaf where it now stands does, and lands there
    expect(marks.shot([0.3, 1, 0], [0.3, 1, -3], 'pellet')).toBe(false);
    expect(marks.shot([1.2, 1, 0], [1.2, 1, -3], 'pellet')).toBe(true);
    expect(Math.max(...drawn(marks).map(p => p[0]))).toBeGreaterThan(1.2);
    open[0] = 0; step(); expect(Math.max(...drawn(marks).map(p => p[0]))).toBeLessThan(1);
  });
  it('drops the marks on a gate that opens', () => {
    const gate = quad(2, 2, [0, 1, -1]);
    const { marks, step } = game([gate, quad(6, 4, [0, 1, -2])], { gateMeshes: new Map([['g', gate]]) });
    marks.shot([0, 1, 0], [0, 1, -3], 'slug'); step(); expect(marks.stats().holes).toBe(1);
    gate.visible = false; step(); expect(marks.stats().holes).toBe(0);
    marks.shot([0, 1, 0], [0, 1, -3], 'slug');
    expect(drawn(marks).every(p => Math.abs(p[2] + 2) < 0.01)).toBe(true);
  });
  it('lays a blast over the following frames, one surface a frame, and takes no marks on a barrel', () => {
    const drum = quad(1, 1, [0, 0.5, -0.5]); drum.userData.barrel = 'b1';
    const { marks, step } = game([drum, quad(9, 9, [0, 0, 0], -Math.PI / 2), quad(9, 4, [0, 2, -1])]);
    marks.blast([0, 0.1, 0]); expect(marks.stats()).toMatchObject({ soot: 0, waiting: 2, surfaces: 2 });
    step(); expect(marks.stats().soot).toBe(1); step(); step(); expect(marks.stats()).toMatchObject({ soot: 2, waiting: 0 });
  });
  it('off: hides them, takes no new ones, keeps the old, and gives the barrels their own scorch back', () => {
    const shown: boolean[] = [];
    const { marks } = game([quad(6, 4, [0, 1, -2])], { barrels: { showScorches: (on: boolean) => shown.push(on) } });
    marks.shot([0, 1, 0], [0, 1, -3], 'pellet'); marks.setEnabled(false);
    expect(marks.view.mesh.visible).toBe(false); expect(marks.shot([0, 1, 0], [0, 1, -3], 'pellet')).toBe(false);
    marks.blast([0, 1, -1.9]); expect(marks.stats().waiting).toBe(0);
    marks.setEnabled(true); expect(marks.stats().holes).toBe(1); expect(shown).toEqual([false, true, false]);
  });
});

describe('the marks view', () => {
  it('uploads only what changed, keeps holes and soot apart, and always draws one triangle', () => {
    const v = createDamageMarksView(null, { holes: 4, holeVertices: 12, soot: 2, sootVertices: 12 });
    const buffer = (v.mesh.geometry.getAttribute('position') as THREE.InterleavedBufferAttribute).data;
    expect(buffer.usage).not.toBe(THREE.DynamicDrawUsage); // three would upload all of it every frame
    v.sync(null); expect(v.mesh.geometry.drawRange.count).toBe(3); expect(buffer.updateRanges).toEqual([]);
    const tri = new Array<number>(3 * MARK_STRIDE).fill(1);
    v.ring('pellet').add(tri, 0, null, 0); v.sync(null);
    expect(buffer.updateRanges).toEqual([{ start: 0, count: 3 * MARK_STRIDE }]);
    buffer.clearUpdateRanges();
    v.ring('scorch').add(tri, 0, null, 0); v.sync(new THREE.Fog(0, 1, 9));
    expect(buffer.updateRanges).toEqual([{ start: 12 * MARK_STRIDE, count: 3 * MARK_STRIDE }]);
    expect(buffer.array[12 * MARK_STRIDE]).toBe(1); expect(v.mesh.geometry.drawRange.count).toBe(15);
    v.dispose();
  });
  it('draws deep holes only once asked and their tiles are baked', () => {
    const v = createDamageMarksView(createHitLight());
    v.sync(null); expect(v.reliefDrawn()).toBe(false);
    v.setRelief(true); v.sync(null); expect(v.reliefDrawn()).toBe(false);
    for (let i = 0; i < 24 * (MARK_TILE / BAKE_ROWS + 1); i++) v.sync(null);
    expect(v.reliefDrawn()).toBe(true);
    v.setRelief(false); v.sync(null); expect(v.reliefDrawn()).toBe(false); v.dispose();
  });
  it('multiplies the frame and leaves its alpha and depth alone', () => {
    const m = createDamageMarksView().mesh.material as THREE.Material;
    expect(m).toMatchObject({ blending: THREE.CustomBlending, blendSrc: THREE.DstColorFactor, blendDst: THREE.ZeroFactor,
      blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor, depthWrite: false, fog: false });
  });
});
