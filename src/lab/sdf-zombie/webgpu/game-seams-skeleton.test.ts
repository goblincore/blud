// src/lab/sdf-zombie/webgpu/game-seams-skeleton.test.ts
//
// The split skull's two seams against the real segment mesh renderer: what they set, and what they refuse.
import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { HEAD_SPLIT } from '../head-split';
import type { GameContext } from './game-context';
import { createSkeletonSeams } from './game-seams-skeleton';
import { ORGAN_MESHES, SegmentMeshCache } from './skeleton-spike/mesh';
import { ORGAN_DETAIL_SETS } from './skeleton-spike/mesh-organ';
import { createSegmentMeshRenderer } from './skeleton-spike/mesh-renderer';
import { ensureSegmentMatrices, instancedShareOf } from './skeleton-spike/segment-instance';
import { createSkeletonSources } from './skeleton-spike/contract';
import { parseBlob } from '../blob-parse';
import { compileBlob } from '../blob-compile';
import { buildBody, DEFAULT_BUILD_OPTS } from '../build-body';
import { bindRig } from '../rig-bind';
import zombieSrc from '../characters/zombie.blob?raw';

const make = (withRenderer = true) => {
  const cache = new SegmentMeshCache();
  const renderer = withRenderer ? createSegmentMeshRenderer(cache) : null;
  const seams = createSkeletonSeams({ render: { segMeshRenderer: renderer } } as unknown as GameContext);
  return { seams, renderer, done: () => { renderer?.dispose(); cache.dispose(); } };
};
const J = HEAD_SPLIT.skull.jag;

describe('__sdfGame.skullSplit: the split skull\'s look, live', () => {
  it('reads the values in force; null without the mesh skeleton', () => {
    const { seams, done } = make();
    expect(seams.skullSplit()).toEqual({
      follow: null, zigAmp: J.zigAmp, zigLen: J.zigLen, chipAmp: J.chipAmp, chipLen: J.chipLen,
      wobble: J.wobble, wobbleAlong: J.wobbleAlong, wobbleUp: J.wobbleUp, upFreq: J.upFreq,
      inside: HEAD_SPLIT.skull.inside.map(v => expect.closeTo(v, 6)),
      rim: [...HEAD_SPLIT.skull.rim.color], rimWidth: HEAD_SPLIT.skull.rim.width,
    });
    done();
    expect(make(false).seams.skullSplit({ follow: 1 })).toBeNull();
  });
  it('sets what it is given and leaves the rest: a share, a table, the table back; the fracture; the wall and rim', () => {
    const { seams, renderer, done } = make();
    expect((seams.skullSplit({ follow: 0.5, zigAmp: 0.008 }) as { follow: unknown }).follow).toBe(0.5);
    expect(renderer!.splitLook.follow).toBe(0.5);
    expect(renderer!.splitLook.jag.value.toArray()).toEqual([0.008, J.zigLen, J.chipAmp, J.chipLen]);
    const table = [[0.55, 0.2], [1, 0.9]] as const;
    seams.skullSplit({ follow: table });
    expect(renderer!.splitLook.follow).toBe(table);
    expect(renderer!.splitLook.jag.value.x).toBe(0.008);   // untouched by a later set
    seams.skullSplit({ follow: null, wobbleAlong: 0, upFreq: 1.1 });
    expect(renderer!.splitLook.follow).toBeNull();
    expect(renderer!.splitLook.jagShape.value.toArray()).toEqual([J.wobble, 0, J.wobbleUp, 1.1]);
    const out = seams.skullSplit({ inside: [0, 1, 0], rim: [1, 0, 0], rimWidth: 0 }) as { inside: number[]; rim: number[]; rimWidth: number };
    expect([out.inside, out.rim, out.rimWidth]).toEqual([[0, 1, 0], [1, 0, 0], 0]);
    done();
  });
  it('refuses a set with anything that is not finite, whole: false, and nothing changes', () => {
    const { seams, done } = make();
    const before = seams.skullSplit();
    for (const bad of [
      { follow: NaN }, { follow: Infinity }, { follow: '1' }, { follow: [] }, { follow: [[0.8, 0.1], [0.5, 0.3]] }, { follow: [[0.5, NaN]] },
      { zigAmp: NaN }, { zigAmp: 0.008, chipLen: Infinity }, { wobble: '0.4' }, { rimWidth: NaN },
      { inside: [0, 1] }, { rim: [0, NaN, 0] }, { follow: 0.5, upFreq: NaN }, null, 3,
    ]) {
      expect(seams.skullSplit(bad as never), JSON.stringify(bad)).toBe(false);
      expect(seams.skullSplit()).toEqual(before);
    }
    done();
  });
});

describe('__sdfGame.meshEyes: an actor\'s eyes as this frame draws them', () => {
  it('gives each eye\'s world centre, radius and piece; none for an actor that draws none; null without the renderer or the actor', () => {
    const a = { id: 7 }, b = { id: 8 };
    const at = (x: number, r: number) => new THREE.Matrix4().makeTranslation(x, 2, 3).scale(new THREE.Vector3(r, r, r));
    const drawn = [
      { owner: a, eye: false, piece: null, matrix: at(9, 1) }, { owner: a, eye: true, piece: null, matrix: at(-0.03, 0.019) },
      { owner: a, eye: true, piece: 2, matrix: at(0.03, 0.019) }, { owner: b, eye: false, piece: null, matrix: at(5, 1) },
    ];
    const seams = createSkeletonSeams({ world: { actors: [a, b] }, render: { segMeshRenderer: { drawn } } } as unknown as GameContext);
    const eyes = seams.meshEyes(7)!;
    expect(eyes.map(e => e.piece)).toEqual([null, 2]);
    expect(eyes.map(e => e.centre)).toEqual([[-0.03, 2, 3], [0.03, 2, 3]]);
    for (const e of eyes) expect(e.radius).toBeCloseTo(0.019, 12);
    expect(seams.meshEyes(8)).toEqual([]);
    expect(seams.meshEyes(9)).toBeNull();
    expect(createSkeletonSeams({ world: { actors: [a] }, render: { segMeshRenderer: null } } as unknown as GameContext).meshEyes(7)).toBeNull();
  });
});

describe('__sdfGame.meshSkeletonShow: draw or hide the bone meshes and the eyes', () => {
  it('reads and sets the two flags; refuses what is not a boolean; null without the mesh skeleton', () => {
    const { seams, renderer, done } = make();
    expect(seams.meshSkeletonShow()).toEqual({ bones: true, eyes: true, organs: true });
    expect(seams.meshSkeletonShow({ eyes: false })).toEqual({ bones: true, eyes: false, organs: true });
    expect(renderer!.show).toEqual({ bones: true, eyes: false, organs: true });
    expect(seams.meshSkeletonShow({ bones: false, eyes: true })).toEqual({ bones: false, eyes: true, organs: true });
    expect(seams.meshSkeletonShow({ organs: false })).toEqual({ bones: false, eyes: true, organs: false });
    for (const bad of [{ bones: 0 }, { eyes: 'no' }, { bones: true, eyes: null }, { organs: 1 }, null, 1]) {
      expect(seams.meshSkeletonShow(bad as never), JSON.stringify(bad)).toBe(false);
      expect(renderer!.show).toEqual({ bones: false, eyes: true, organs: false });
    }
    done();
    expect(make(false).seams.meshSkeletonShow({ bones: false })).toBeNull();
  });
});

describe('__sdfGame.skullDrawn: an actor\'s split skull copies among this frame\'s bone draws', () => {
  const positionAttr = () => new THREE.Float32BufferAttribute([0, 0, 0], 3);
  const geo = (position = positionAttr()) => {
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.setAttribute('position', position);
    ensureSegmentMatrices(geometry, 1);
    return geometry;
  };
  // A closed batch draws a separate geometry with the same vertex attributes.
  const shared = (base: THREE.BufferGeometry) => {
    const geometry = instancedShareOf(base);
    geometry.userData.segmentBase = base;
    ensureSegmentMatrices(geometry, 1);
    return geometry;
  };
  const M = new THREE.Matrix4().makeTranslation(1, 2, 3), m = M.toArray();
  it('lists the copies by piece (bone or eye) and counts the actor\'s draws; a closed head has none; null without the renderer or the actor', () => {
    const a = { id: 7 }, b = { id: 8 };
    const bone = geo(), boneSplit = geo(), eye = geo(), eyeSplit = geo();
    const draw = (owner: unknown, geometry: unknown, piece: 0 | 1 | 2 | null) => ({ owner, eye: geometry === eye || geometry === eyeSplit, piece, matrix: M, geometry });
    const drawn = [draw(a, bone, null), draw(a, boneSplit, 0), draw(a, boneSplit, 1), draw(a, boneSplit, 2), draw(a, eyeSplit, 1), draw(a, eyeSplit, 2), draw(b, bone, null), draw(b, eye, null)];
    // The bone materials say which paint they draw; the eyes' say nothing.
    const children = [[shared(bone), 'skeleton-bone', 1], [boneSplit, 'skeleton-bone-split', 2], [shared(eye), 'skeleton-eye'], [eyeSplit, 'skeleton-eye-split']]
      .map(([geometry, name, sculptPaint]) => ({ geometry, material: { name, userData: sculptPaint === undefined ? {} : { sculptPaint } } }));
    const seams = createSkeletonSeams({ world: { actors: [a, b] }, render: { segMeshRenderer: { drawn, object: { children } }, skeletonSources: new Map() } } as unknown as GameContext);
    const row = (eyeRow: boolean, piece: number | null, material: string, paint: 1 | 2 | null) => ({ eye: eyeRow, piece, matrix: m, material, plate: null, head: false, paint });
    expect(seams.skullDrawn(7)).toEqual({
      draws: 6,
      copies: [row(false, 0, 'skeleton-bone-split', 2), row(false, 1, 'skeleton-bone-split', 2), row(false, 2, 'skeleton-bone-split', 2), row(true, 1, 'skeleton-eye-split', null), row(true, 2, 'skeleton-eye-split', null)],
      whole: [row(false, null, 'skeleton-bone', 1)],
      character: null,
    });
    expect(seams.skullDrawn(8)).toEqual({ draws: 2, copies: [], whole: [row(false, null, 'skeleton-bone', 1), row(true, null, 'skeleton-eye', null)], character: null });
    expect(seams.skullDrawn(9)).toBeNull();
    expect(createSkeletonSeams({ world: { actors: [a] }, render: { segMeshRenderer: null } } as unknown as GameContext).skullDrawn(7)).toBeNull();
  });
  it('names the plate of each bone drawn plate by plate, closed or as its twin\'s copy; the whole skull and an eye have none', () => {
    const a = { id: 7 }, head = { segment: 'head' };
    // A plate's split twin has a geometry of its own on the plate's position attribute.
    const frontalAt = positionAttr(), mandibleAt = positionAttr();
    const frontal = geo(frontalAt), mandible = geo(mandibleAt), mandibleTwin = geo(mandibleAt), merged = geo(), eye = geo();
    const pieces = [{ id: 'frontal', geometry: frontal }, { id: 'mandible', geometry: mandible }];
    const draw = (geometry: unknown, piece: 0 | 1 | 2 | null) => ({ owner: a, eye: geometry === eye, piece, matrix: M, geometry });
    const drawn = [draw(frontal, null), draw(mandibleTwin, 0), draw(mandibleTwin, 2), draw(merged, null), draw(eye, null)];
    const children = [[shared(frontal), 'skeleton-plate'], [mandibleTwin, 'skeleton-plate-split'], [shared(eye), 'skeleton-eye']].map(([geometry, name]) => ({ geometry, material: { name, userData: {} } }));
    const seams = createSkeletonSeams({
      world: { actors: [a] },
      // The cache's mesh for the head is the merged skull.
      render: { segMeshRenderer: { drawn, object: { children } }, segMeshCache: { skullKitOf: () => ({ head: () => ({ pieces }) }), get: () => ({ geometry: merged }) }, skeletonSources: new Map([[a, { name: 'zombie', sources: [head] }]]) },
    } as unknown as GameContext);
    const out = seams.skullDrawn(7)!;
    expect(out.copies.map(c => [c.plate, c.piece, c.material])).toEqual([['mandible', 0, 'skeleton-plate-split'], ['mandible', 2, 'skeleton-plate-split']]);
    // A geometry no batch draws (none here for the merged skull) has no material to name.
    expect(out.whole.map(c => [c.plate, c.eye, c.material])).toEqual([['frontal', false, 'skeleton-plate'], [null, false, null], [null, true, 'skeleton-eye']]);
    // Every plate and the merged skull are the head; an eye is not. A plate's material draws neither paint.
    expect(out.copies.map(c => [c.head, c.paint])).toEqual([[true, null], [true, null]]);
    expect(out.whole.map(c => [c.head, c.paint])).toEqual([[true, null], [true, null], [false, null]]);
    expect(out.character).toBe('zombie');
  });
  it('says which row is the sculpted head and which paint each bone is under', () => {
    const a = { id: 7 }, head = { segment: 'head' }, headAt = positionAttr();
    const headGeo = geo(headAt), headTwin = geo(headAt), limb = geo(), eye = geo();
    const draw = (geometry: unknown, piece: 0 | 1 | 2 | null) => ({ owner: a, eye: geometry === eye, organ: false, piece, matrix: M, geometry });
    const children = [[shared(headGeo), 'skeleton-bone', 2], [headTwin, 'skeleton-bone-split', 2], [shared(limb), 'skeleton-bone', 1], [shared(eye), 'skeleton-eye']]
      .map(([geometry, name, sculptPaint]) => ({ geometry, material: { name, userData: sculptPaint === undefined ? {} : { sculptPaint } } }));
    const seamsOf = (drawn: unknown[]) => createSkeletonSeams({
      world: { actors: [a] },
      render: { segMeshRenderer: { drawn, object: { children } }, segMeshCache: { skullKitOf: () => null, get: () => ({ geometry: headGeo }) }, skeletonSources: new Map([[a, { name: 'cultist', sources: [head] }]]) },
    } as unknown as GameContext);
    const closed = seamsOf([draw(headGeo, null), draw(limb, null), draw(eye, null)]).skullDrawn(7)!;
    expect(closed.whole.map(c => [c.head, c.paint, c.material])).toEqual([[true, 2, 'skeleton-bone'], [false, 1, 'skeleton-bone'], [false, null, 'skeleton-eye']]);
    expect(closed.character).toBe('cultist');
    // A split copy is drawn from the head's twin: the same position attribute, so it is the head too.
    const open = seamsOf([draw(headTwin, 0), draw(headTwin, 1), draw(limb, null)]).skullDrawn(7)!;
    expect(open.copies.map(c => [c.head, c.paint, c.material])).toEqual([[true, 2, 'skeleton-bone-split'], [true, 2, 'skeleton-bone-split']]);
    expect(open.whole.map(c => [c.head, c.paint])).toEqual([[false, 1]]);
  });
});

describe('__sdfGame.skullPlates / skullFragments: the anatomical skull\'s plates and the fragments in flight', () => {
  it('lists each fitted plate\'s pivot in the head segment\'s frame; null without the kit, the actor or its head', () => {
    const a = { id: 7 }, b = { id: 8 }, head = { segment: 'head' }, spine = { segment: 'axial:x-y' };
    const pieces = [{ id: 'frontal', pivot: [0, 0.1, 0.06], min: [-0.05, 0.07, 0.03], max: [0.05, 0.17, 0.09] }, { id: 'mandible', pivot: [0, 0.02, 0.05], min: [-0.05, -0.02, 0.01], max: [0.05, 0.07, 0.09] }];
    const asked: unknown[] = [];
    const ctx = (kit: unknown) => ({
      world: { actors: [a, b] },
      render: { segMeshCache: { skullKitOf: () => kit }, skeletonSources: new Map<unknown, unknown>([[a, { sources: [spine, head] }], [b, { sources: [spine] }]]) },
    }) as unknown as GameContext;
    const seams = createSkeletonSeams(ctx({ head: (s: unknown) => { asked.push(s); return { pieces }; } }));
    expect(seams.skullPlates(7)).toEqual(pieces);
    expect(asked).toEqual([head]);
    // Copies: the caller cannot move the kit's own pivot or box.
    for (const k of ['pivot', 'min', 'max'] as const) expect(seams.skullPlates(7)![0]![k]).not.toBe(pieces[0]![k]);
    expect(seams.skullPlates(8)).toBeNull();   // no head segment
    expect(seams.skullPlates(9)).toBeNull();   // no such actor
    expect(createSkeletonSeams(ctx(null)).skullPlates(7)).toBeNull();   // the sculpted skull: no plates
    expect(createSkeletonSeams(ctx({ head: () => null })).skullPlates(7)).toBeNull();   // a head the kit does not fit
  });
  it('skullShot hands one round\'s ray to the renderer\'s fractureSkull with the actor\'s sources; refuses a ray or a round that is not one', () => {
    const a = { id: 7 }, sources = [{ segment: 'head' }];
    const calls: unknown[][] = [];
    const renderer = { fractureSkull: (...args: unknown[]) => { calls.push(args); return 1; } };
    const seams = createSkeletonSeams({ world: { actors: [a] }, render: { segMeshRenderer: renderer, skeletonSources: new Map([[a, { sources }]]) } } as unknown as GameContext);
    expect(seams.skullShot(7, [1, 2, 3], [0, 0, -1])).toBe(1);
    expect(seams.skullShot(7, [1, 2, 3], [0, 0, -1], 'slug')).toBe(1);
    expect(calls).toEqual([[a, sources, [1, 2, 3], [0, 0, -1], 'pellet'], [a, sources, [1, 2, 3], [0, 0, -1], 'slug']]);
    for (const bad of [[[1, 2], [0, 0, -1]], [[1, 2, NaN], [0, 0, -1]], [[1, 2, 3], '0,0,-1'], [[1, 2, 3], [0, 0, -1], 'axe']]) {
      expect((seams.skullShot as (...args: unknown[]) => unknown)(7, ...bad), JSON.stringify(bad)).toBe(false);
    }
    expect(calls).toHaveLength(2);
    expect(seams.skullShot(9, [1, 2, 3], [0, 0, -1])).toBeNull();   // no such actor
    expect(createSkeletonSeams({ world: { actors: [a] }, render: { segMeshRenderer: null } } as unknown as GameContext).skullShot(7, [1, 2, 3], [0, 0, -1])).toBeNull();
  });
  it('skullRay asks the renderer what a ray meets, with the actor\'s sources, and damages nothing; refuses a ray or a reach that is not one', () => {
    const a = { id: 7 }, sources = [{ segment: 'head' }];
    const calls: unknown[][] = [], met = { plate: 'frontal', piece: 1, distance: 0.21 };
    const renderer = { skullRay: (...args: unknown[]) => { calls.push(args); return met; } };
    const seams = createSkeletonSeams({ world: { actors: [a] }, render: { segMeshRenderer: renderer, skeletonSources: new Map([[a, { sources }]]) } } as unknown as GameContext);
    expect(seams.skullRay(7, [1, 2, 3], [0, 0, -1])).toBe(met);
    expect(seams.skullRay(7, [1, 2, 3], [0, 0, -1], 0.6)).toBe(met);
    expect(calls).toEqual([[a, sources, [1, 2, 3], [0, 0, -1], undefined], [a, sources, [1, 2, 3], [0, 0, -1], 0.6]]);
    for (const bad of [[[1, 2], [0, 0, -1]], [[1, 2, NaN], [0, 0, -1]], [[1, 2, 3], '0,0,-1'], [[1, 2, 3], [0, 0, -1], 0], [[1, 2, 3], [0, 0, -1], NaN], [[1, 2, 3], [0, 0, -1], '1']]) {
      expect((seams.skullRay as (...args: unknown[]) => unknown)(7, ...bad), JSON.stringify(bad)).toBe(false);
    }
    expect(calls).toHaveLength(2);
    expect(seams.skullRay(9, [1, 2, 3], [0, 0, -1])).toBeNull();   // no such actor
    expect(createSkeletonSeams({ world: { actors: [a] }, render: { segMeshRenderer: null } } as unknown as GameContext).skullRay(7, [1, 2, 3], [0, 0, -1])).toBeNull();
  });
  it('lists the skull fragments among the mesh gibs, oldest first, by plate', () => {
    // A fragment is a group holding one mesh; a sculpted head's fragment is on a bone material that says its paint, an
    // anatomical plate's on one that says none.
    const gib = (tag: string, name: string, pos: number[], vel: number[], userData: object = {}) => ({ tag, object: { name, children: [{ material: { userData } }] }, state: { pos, vel } });
    const meshGibs = [gib('skull', 'skull-fragment:frontal', [1, 2, 3], [0, 4, 0]), gib('brain', 'brain', [5, 5, 5], [0, 0, 0]), gib('skull', 'skull-fragment:parietal-left', [2, 2, 2], [1, 1, 1], { sculptPaint: 2 }), gib('skull', 'skull-fragment:mandible', [3, 3, 3], [0, 0, 1], { sculptPaint: 1 })];
    const seams = createSkeletonSeams({ gibs: { meshGibs } } as unknown as GameContext);
    expect(seams.skullFragments()).toEqual([
      { plate: 'frontal', pos: [1, 2, 3], vel: [0, 4, 0], paint: null }, { plate: 'parietal-left', pos: [2, 2, 2], vel: [1, 1, 1], paint: 2 }, { plate: 'mandible', pos: [3, 3, 3], vel: [0, 0, 1], paint: 1 },
    ]);
    expect(seams.skullFragments()[0]!.pos).not.toBe(meshGibs[0]!.state.pos);
  });
  it('skullFragmentsShow hides and shows the skull fragments, and nothing else among the mesh gibs', () => {
    const gib = (tag: string) => ({ tag, object: { name: tag, visible: true, children: [] }, state: { pos: [0, 0, 0], vel: [0, 0, 0] } });
    const meshGibs = [gib('skull'), gib('brain'), gib('skull')];
    const seams = createSkeletonSeams({ gibs: { meshGibs } } as unknown as GameContext);
    expect(seams.skullFragmentsShow(false)).toBe(2);
    expect(meshGibs.map(g => g.object.visible)).toEqual([false, true, false]);
    expect(seams.skullFragmentsShow(true)).toBe(2);
    expect(meshGibs.map(g => g.object.visible)).toEqual([true, true, true]);
  });
});

describe('__sdfGame.setOrgans / organs (organs as mesh, 2026-10-06)', () => {
  const world = (rows: number[]) => {
    const calls: boolean[][] = rows.map(() => []);
    const actors = rows.map((r, i) => ({
      id: i + 1,
      view: { uniforms: { counts2: { value: { x: r } } }, setPackOrgans: (on: boolean) => { calls[i]!.push(on); } },
    }));
    return { actors, calls };
  };
  it('flips the mode and every mesh-skeleton actor\'s organ packing; other actors are left alone', () => {
    const cache = new SegmentMeshCache();
    const renderer = createSegmentMeshRenderer(cache);
    const { actors, calls } = world([0, 0, 8]);
    const ctx = {
      render: { segMeshRenderer: renderer, organMode: 'mesh', skeletonSources: new Map([[actors[0], {}], [actors[1], {}]]) },
      world: { actors },
    };
    const seams = createSkeletonSeams(ctx as unknown as GameContext);
    expect(seams.setOrgans('sdf')).toBe('sdf');
    expect(ctx.render.organMode).toBe('sdf');
    expect(calls).toEqual([[true], [true], []]);
    expect(seams.setOrgans('mesh')).toBe('mesh');
    expect(calls).toEqual([[true, false], [true, false], []]);
    // Not a mode: nothing changes.
    expect(seams.setOrgans('tubes' as never)).toBe('mesh');
    expect(calls[0]).toHaveLength(2);
    const o = seams.organs();
    expect(o.mode).toBe('mesh');
    expect(o.drawn).toBe(0);
    expect(o.packed).toEqual([{ id: 1, rows: 0 }, { id: 2, rows: 0 }, { id: 3, rows: 8 }]);
    expect(o.tint).toEqual([0.72, 0.32, 0.30, 1].map(v => expect.closeTo(v, 6)));
    expect(seams.setOrganLook('veined')).toEqual(seams.organs().look);
    expect(seams.organs().look).not.toEqual(o.look);
    renderer.dispose(); cache.dispose();
  });
  it('without the mesh skeleton the mode is fixed', () => {
    const { actors, calls } = world([8]);
    const ctx = { render: { segMeshRenderer: null, organMode: 'sdf', skeletonSources: new Map() }, world: { actors } };
    const seams = createSkeletonSeams(ctx as unknown as GameContext);
    expect(seams.setOrgans('mesh')).toBe('sdf');
    expect(calls).toEqual([[]]);
    expect(seams.organs()).toEqual({
      mode: 'sdf', drawn: 0, look: null, tint: null, mesh: null, detailSets: ORGAN_DETAIL_SETS, drawnVerts: 0, drawnTris: 0,
      drawnBy: [], packed: [{ id: 1, rows: 8 }],
    });
    expect(seams.organSegments(1)).toEqual([]);
    expect(seams.setOrganLook('wet')).toBeNull();
    expect(seams.setOrganMesh('nets-5mm')).toBeNull();
  });

  it('setOrganMesh names the cache\'s organ mesh spec; organs() counts what the organ instances draw (organs, low-poly)', () => {
    const body = buildBody(compileBlob(parseBlob(zombieSrc)), DEFAULT_BUILD_OPTS);
    const sources = createSkeletonSources(body, bindRig(body), { character: 'zombie', organs: true });
    const cache = new SegmentMeshCache();
    const renderer = createSegmentMeshRenderer(cache);
    const { actors } = world([0]);
    const ctx = {
      render: { segMeshRenderer: renderer, segMeshCache: cache, organMode: 'mesh', skeletonSources: new Map([[actors[0], { sources }]]) },
      world: { actors },
    };
    const seams = createSkeletonSeams(ctx as unknown as GameContext);
    const draw = () => renderer.update([sources], [actors[0]!], undefined, new Set([actors[0]]), undefined, undefined, () => [{ pos: [0, 1.03, 0.12], radius: 0.08 }]);
    expect(seams.setOrganMesh()).toBe('tubes');
    draw();
    expect(seams.organs()).toMatchObject({ mesh: 'tubes', drawn: 2, drawnVerts: 528, drawnTris: 1024 });
    expect(seams.organSegments(1).map(s => s.mesh)).toMatchObject([{ mesher: 'tubes', verts: 438, tris: 848 }, { mesher: 'tubes', verts: 90, tris: 176 }]);
    // The 2026-10-06 extraction, at the next update.
    expect(seams.setOrganMesh('nets-5mm')).toBe('nets-5mm');
    expect(cache.organMesh).toBe(ORGAN_MESHES['nets-5mm']);
    draw();
    expect(seams.organs()).toMatchObject({ mesh: 'nets-5mm', drawn: 2, drawnVerts: 4038, drawnTris: 8084 });
    expect(seams.organSegments(1).map(s => s.mesh!.mesher)).toEqual(['nets', 'nets']);
    // Not a name: nothing changes. A spec that is none of the named ones reads as 'custom'.
    expect(seams.setOrganMesh('cubes' as never)).toBe('nets-5mm');
    expect(seams.setOrganMesh('toString' as never)).toBe('nets-5mm');
    cache.organMesh = { kind: 'nets', cell: 0.02, normals: 'faces' };
    expect(seams.setOrganMesh()).toBe('custom');
    expect(seams.setOrganMesh('tubes')).toBe('tubes');
    // The detail strengths a sheet flips through are looks setOrganLook takes.
    expect(seams.setOrganLook(seams.organs().detailSets.plain)!.detail.slice(0, 3)).toEqual([0, 0, 0]);
    renderer.dispose(); cache.dispose();
  });
});
