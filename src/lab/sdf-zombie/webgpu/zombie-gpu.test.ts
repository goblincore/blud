// src/lab/sdf-zombie/webgpu/zombie-gpu.test.ts
//
// Packed-channel checks for the noise root shift (motion-polish). The anchor
// itself is guarded by tripwires in march.wgsl.test.ts; these pin the CPU side:
// WHICH channel carries it, what its default is, and who overwrites it.
import { describe, it, expect, vi } from 'vitest';
import { CROWN_MODE, crownReachK } from './march/crown-flag';
// @ts-expect-error — node:fs available in vitest via happy-dom/node
import { readFileSync } from 'node:fs';
import {
  createZombieGpuView, createChunkGpuView, createSharedChunkGpuMaterial,
  defaultUniforms, blankFaceTexture, woundReachBound, writeViewRecord, fallbackLightListNode, CHUNK_FRESNEL,
} from './zombie-gpu';
import { createFallbackHandVolumeTexture } from './hand-volume';
import { buildBody, DEFAULT_BUILD_OPTS } from '../build-body';
import { ZOMBIE } from '../body';
import { makeChunk } from '../gib-chunks';
import { ROW_CLUSTER_BOUNDS, ROW_GROUP_BOUNDS, ROW_PRIM_A, ROW_PRIM_BEND } from './march.wgsl';
import { REC_ANCHOR_BAND, REC_COUNTS, REC_GORE, REC_HALF_REV, REC_HEAD_AXES, REC_LIGHTS, REC_SPLIT_A, REC_SPLIT_N, REC_SPLIT_R, REC_VEC4S, createCrowdRecords } from './crowd-records';
import { createCrowdPrimAtlas } from './crowd-atlas';
import {
  SPLIT_REOPEN_FRAC, forcedSplit, headFrameOf, splitBound, splitDrawDistance, splitFrame, splitHoldBall, splitWarpOf,
  type SplitWarp,
} from '../head-split';
import { packBody } from '../pack';
import { FISHEYE_DEFAULTS } from './fisheye';
import { GAME_AA, GAME_AA_FADE_M, GAME_AA_NEAR, GAME_LAST_STEP_DEFAULT } from './game-march-accept';
import { headShape } from './flame-anchors';
import { TILE_CULL_PAD, tileCullSphere } from './tile-cull';
import { SPLIT_BOUND, splitAblate } from './split-ablate';
import { BASE_PRIM_STRIDE, MAX_PRIMS } from '../validate';
import { encodeSurfaceClass } from './deferred-surface';
import type { Primitive } from '../types';
import * as THREE from 'three/webgpu';

const body = buildBody(ZOMBIE, DEFAULT_BUILD_OPTS);

/** The march material as NodeMaterial-shaped — mrtNode/outputNode/colorNode/
 *  depthNode are NodeMaterial slots, null unless the builder set them. */
type MarchMat = {
  mrtNode: { outputNodes: Record<string, unknown> } | null;
  outputNode: unknown; colorNode: unknown; depthNode: unknown;
  side: THREE.Side; depthWrite: boolean;
};

describe('noise root shift — packed channel (faceCfg3.zw)', () => {
  it('defaults to zero: a statue body keeps world-anchored noise, as before', () => {
    const view = createZombieGpuView(body, {});
    expect(view.uniforms.faceCfg3.value.z).toBe(0);
    expect(view.uniforms.faceCfg3.value.w).toBe(0);
    view.dispose();
  });

  it('setRootShift writes ground-plane xz without touching flicker or time', () => {
    const view = createZombieGpuView(body, {});
    view.setTime(12.5);
    view.setRootShift(1.25, -0.75);
    const v = view.uniforms.faceCfg3.value;
    expect(v.x).toBeCloseTo(0.45, 6); // glowFlicker slot untouched
    expect(v.y).toBeCloseTo(12.5, 6); // time slot untouched
    expect(v.z).toBeCloseTo(1.25, 6);
    expect(v.w).toBeCloseTo(-0.75, 6);
    view.dispose();
  });

  it('a chunk view re-anchors the channel to its own position on every update', () => {
    // The chunk's gore mottle must ride the CHUNK, not the body it left (and
    // not the world). The template's root shift is copied at spawn and then
    // overwritten per update — the sequence below exercises exactly that.
    const template = createZombieGpuView(body, {});
    template.setRootShift(2, 3); // stale body shift, must not stick
    const prims = body.prims.filter(p => p.limb === 'armL').slice(0, 2);
    const chunk = makeChunk('armL', [0.4, 1, -0.2], [1, 2, 0], 0.1, [0, 0, 1]);
    const view = createChunkGpuView(chunk, prims, template.uniforms);
    expect(view.uniforms.faceCfg3.value.z).toBeCloseTo(0.4, 6);
    expect(view.uniforms.faceCfg3.value.w).toBeCloseTo(-0.2, 6);
    view.update({ ...chunk, pos: [1.5, 0.3, 2.5] });
    expect(view.uniforms.faceCfg3.value.z).toBeCloseTo(1.5, 6);
    expect(view.uniforms.faceCfg3.value.w).toBeCloseTo(2.5, 6);
    view.dispose();
    template.dispose();
  });

  it('morph() replaces the local endpoints; the next update() draws them, the bound stays', () => {
    // Head damage's dangling eye: a hand-posed piece bent each frame without a re-pack.
    const template = createZombieGpuView(body, {});
    const prims = body.prims.filter(p => p.limb === 'armL').slice(0, 2);
    const chunk = makeChunk('armL', [0.4, 1, -0.2], [0, 0, 0], 0.1, [0, 0, 1], () => 0.5);
    const view = createChunkGpuView(chunk, prims, template.uniforms);
    const extent = view.bakeData().extent;
    view.morph([{ a: [0, 0, 0], b: [0, -0.05, 0] }, { a: [0.01, 0, 0], b: [0.01, -0.02, 0] }]);
    view.update({ ...chunk, pos: [1, 2, 3], quat: [0, 0, 0, 1], squash: 0 });
    const d = view.bakeData();
    expect(d.flesh[0]!.a).toEqual([1, 2, 3]);
    expect(d.flesh[0]!.b[1]).toBeCloseTo(1.95, 6);
    expect(d.flesh[1]!.a[0]).toBeCloseTo(1.01, 6);
    expect(d.flesh[0]!.radius).toBe(prims[0]!.radius);
    expect(d.extent).toBe(extent);
    view.dispose();
    template.dispose();
  });

  it('morph() with a scale re-scales that prim (the popped eye grows); without one the scale stays', () => {
    const template = createZombieGpuView(body, {});
    const prims = body.prims.filter(p => p.limb === 'armL').slice(0, 2);
    const chunk = makeChunk('armL', [0.4, 1, -0.2], [0, 0, 0], 0.1, [0, 0, 1], () => 0.5);
    const view = createChunkGpuView(chunk, prims, template.uniforms);
    view.morph([{ a: [0, 0, 0], b: [0, -0.05, 0], scale: [0.5, 0.5, 0.5] }, { a: [0.01, 0, 0], b: [0.01, -0.02, 0] }]);
    view.update({ ...chunk, pos: [1, 2, 3], quat: [0, 0, 0, 1], squash: 0 });
    const d = view.bakeData();
    expect(d.flesh[0]!.scale).toEqual([0.5, 0.5, 0.5]);
    expect(d.flesh[1]!.scale).toEqual(prims[1]!.scale);
    view.dispose();
    template.dispose();
  });

  it('a morphed piece draws in a proxy box fitted to its bent prims, not the rotation-proof cube', () => {
    // The dangling eye's origin is its socket: the reset() cube (extent · 2.8, centred there) straddled the
    // whole face and cost ~4 ms a frame. The fitted box holds every prim and sits around them.
    const template = createZombieGpuView(body, {});
    const prims = body.prims.filter(p => p.limb === 'armL').slice(0, 2);
    const chunk = makeChunk('armL', [0.4, 1, -0.2], [0, 0, 0], 0.1, [0, 0, 1], () => 0.5);
    const view = createChunkGpuView(chunk, prims, template.uniforms);
    view.update({ ...chunk, pos: [1, 2, 3], quat: [0, 0, 0, 1], squash: 0 });
    const cube = view.object.scale.x;
    view.morph([{ a: [0, 0, 0], b: [0, -0.1, 0] }, { a: [0, -0.1, 0], b: [0, -0.2, 0] }]);
    view.update({ ...chunk, pos: [1, 2, 3], quat: [0, 0, 0, 1], squash: 0 });
    const s = view.object.scale, c = view.object.position;
    expect(Math.max(s.x, s.y, s.z)).toBeLessThan(cube);
    expect(c.y).toBeLessThan(2);                                   // centred on the hanging prims, not the origin
    const half = view.uniforms.bodyHalf.value;
    expect(half.x).toBeCloseTo(s.x / 2, 6);
    for (const p of view.bakeData().flesh) for (const e of [p.a, p.b]) {
      expect(Math.abs(e[1] - c.y)).toBeLessThanOrEqual(half.y);   // every endpoint inside the box
      expect(Math.abs(e[0] - c.x)).toBeLessThanOrEqual(half.x);
    }
    // A reset (the view recycled as an ordinary gib) goes back to the cube.
    view.reset(chunk, prims, undefined, [], template.uniforms);
    expect(view.object.scale.x).toBeCloseTo(view.object.scale.y, 9);
    view.dispose();
    template.dispose();
  });
});

// THE HEAD SPLIT rides the record (crowd-records.ts REC_SPLIT_*), and the posed body is its one source: the view copies
// `split` from the body it is handed in update(), so a closed or torn pose (no split) writes zeros.
describe('the head split in the view record', () => {
  const warp: SplitWarp = { n: [1, 0, 0], d0: 0.25, h: [0.5, 1.5, -0.25], a: [0, 0, -1], thetaP: 0.5, thetaM: -0.25, r: 0.375, full: 0.55, stage: 0.5 };
  const lanes = (floats: Float32Array, slot: number) =>
    Array.from(floats.subarray((slot * REC_VEC4S + REC_SPLIT_N) * 4, (slot * REC_VEC4S + REC_SPLIT_R + 1) * 4));
  const OPEN = [1, 0, 0, 0.5, 0.5, 1.5, -0.25, 0.25, 0, 0, -1, -0.25, 0.375, 0, 0, 0];
  const ZERO = new Array(16).fill(0);

  it('update() writes the posed body\'s split, and zeros again once the pose carries none', () => {
    const view = createZombieGpuView(body, {});
    expect(lanes(view.records.floats, 0)).toEqual(ZERO);
    view.update({ ...body, split: warp });
    expect(lanes(view.records.floats, 0)).toEqual(OPEN);
    // The setters re-write the record from the view's state: the split stays until the next pose.
    view.setTime(1.5);
    view.setHeadRotation([0, 0, 0, 1]);
    expect(lanes(view.records.floats, 0)).toEqual(OPEN);
    view.update({ ...body, split: null });
    expect(lanes(view.records.floats, 0)).toEqual(ZERO);
    view.update({ ...body, split: warp });
    view.update(body);
    expect(lanes(view.records.floats, 0)).toEqual(ZERO);
    view.dispose();
  });

  it('a view built from an open pose is open from its first record write, before any update()', () => {
    const view = createZombieGpuView({ ...body, split: warp }, {});
    view.syncRecord();
    expect(lanes(view.records.floats, 0)).toEqual(OPEN);
    view.setTime(0.5);
    expect(lanes(view.records.floats, 0)).toEqual(OPEN);
    view.update(body);
    expect(lanes(view.records.floats, 0)).toEqual(ZERO);
    view.dispose();
  });

  it('a view moved to another slot takes its split along; a fresh view on a slot a split view held writes zeros', () => {
    const records = createCrowdRecords(3);
    const atlas = createCrowdPrimAtlas(3);
    const a = createZombieGpuView(body, {});
    a.update({ ...body, split: warp });
    a.rebind({ sink: atlas.sink(1), records, slot: 1 });
    expect(lanes(records.floats, 1)).toEqual(OPEN);
    // The actor is gone: its slot is freed (crowd-type.ts detach), then handed to a new body's view.
    records.alive(1, false);
    expect(lanes(records.floats, 1)).toEqual(ZERO);
    const b = createZombieGpuView(body, {});
    b.rebind({ sink: atlas.sink(1), records, slot: 1 });
    records.alive(1, true);
    expect(lanes(records.floats, 1)).toEqual(ZERO);
    b.update(body);
    expect(lanes(records.floats, 1)).toEqual(ZERO);
    // Without the free in between, too: the new view's own write closes the slot.
    a.rebind({ sink: atlas.sink(2), records, slot: 2 });
    expect(lanes(records.floats, 2)).toEqual(OPEN);
    b.rebind({ sink: atlas.sink(2), records, slot: 2 });
    expect(lanes(records.floats, 2)).toEqual(ZERO);
    a.dispose(); b.dispose(); atlas.texture.dispose();
  });

  it('writeViewRecord carries the view\'s OWN head axes into its slot (the crowd shares one headAxes uniform)', () => {
    const records = createCrowdRecords(3);
    const a = defaultUniforms(blankFaceTexture());
    const b = defaultUniforms(blankFaceTexture());
    a.headAxes.value.set(0.0897, 0.137, 0.1055);
    b.headAxes.value.set(0.1867, 0.0456, 0.2196);   // a melted head
    writeViewRecord(records, 1, a, new THREE.Vector3());
    writeViewRecord(records, 2, b, new THREE.Vector3());
    const at = (slot: number) => Array.from(records.floats.slice((slot * REC_VEC4S + REC_HEAD_AXES) * 4, (slot * REC_VEC4S + REC_HEAD_AXES) * 4 + 3))
      .map(v => +v.toFixed(4));
    expect(at(1)).toEqual([0.0897, 0.137, 0.1055]);
    expect(at(2)).toEqual([0.1867, 0.0456, 0.2196]);
  });

  it('writeViewRecord with no split (chunks, the FPV arm) writes zeros over whatever the slot held', () => {
    const records = createCrowdRecords(2);
    const u = defaultUniforms(blankFaceTexture());
    writeViewRecord(records, 1, u, new THREE.Vector3(), undefined, warp);
    expect(lanes(records.floats, 1)).toEqual(OPEN);
    writeViewRecord(records, 1, u, new THREE.Vector3());
    expect(lanes(records.floats, 1)).toEqual(ZERO);
  });
});

// THE HEAD SPLIT'S BOUNDS. What the view hands a reader that tests a WORLD ray or a screen position follows the
// split of the body it was handed: the screen tiles' group spheres and the cluster row the depth pre-pass's miss cull
// reads grow by head-split.ts splitBound (to hold the split's hold ball), and so does the proxy box. The group row
// stays the closed head's.
describe('the head split in the view\'s bounds', () => {
  const skull = headShape(body)!;
  const warp = splitWarpOf(forcedSplit('middle', 1, 0.036, 1)!, headFrameOf(skull, [0, 0, 0, 1]))!;
  const frame = splitFrame(warp)!;
  const row = (view: ReturnType<typeof createZombieGpuView>, r: number, col: number): number[] => {
    const data = (view.dataTexture as THREE.DataTexture).image.data as Float32Array;
    return Array.from(data.subarray((r * BASE_PRIM_STRIDE + col) * 4, (r * BASE_PRIM_STRIDE + col) * 4 + 4));
  };
  // The body's own layout, not authored indices: the head's and a leg's cluster, and their groups (pack.ts).
  const packed = packBody(body);
  const cluster = (limb: (l: string) => boolean) => body.clusters.findIndex(c => limb(c.limb));
  const groupsOf = (c: number) => Array.from({ length: packed.clusterGroups[c * 4 + 1]! }, (_, i) => packed.clusterGroups[c * 4]! + i);
  const HEAD = cluster(l => l === 'head'), LEG = cluster(l => l.startsWith('leg'));
  const HEAD_GROUPS = groupsOf(HEAD), LEG_GROUPS = groupsOf(LEG);
  const k4 = 4 * packed.maxBlendK;
  /** A cluster row against a sphere: the view grows the PACKED (float32) sphere, so to float precision. */
  const expectRow = (got: number[], b: { centre: readonly number[]; radius: number }) => {
    [...b.centre, b.radius].forEach((v, i) => expect(got[i]!).toBeCloseTo(v, 5));
  };
  /** The proxy box's world min / max (the mesh is the box; update() scales it). */
  const box = (view: ReturnType<typeof createZombieGpuView>) => {
    const h = view.uniforms.bodyHalf.value, c = view.object.position;
    return { min: [c.x - h.x, c.y - h.y, c.z - h.z], max: [c.x + h.x, c.y + h.y, c.z + h.z] };
  };

  const at = (d: number): [number, number, number] => [warp.h[0], warp.h[1], warp.h[2] + d];
  /** The game's accept law on a view (game-march-accept.ts; one pixel of the default 600-row SDF pass). */
  const setGameAccept = (view: ReturnType<typeof createZombieGpuView>) => {
    view.uniforms.aaCfg.value.set(Math.tan(FISHEYE_DEFAULTS.renderFovDeg * Math.PI / 360) / 600, GAME_AA, GAME_AA_NEAR, GAME_AA_FADE_M);
    view.uniforms.perfCfg.value.w = GAME_LAST_STEP_DEFAULT;
  };

  it('the fixture reads the body: a head and a leg cluster, each with groups', () => {
    expect(HEAD).toBeGreaterThanOrEqual(0);
    expect(LEG).toBeGreaterThanOrEqual(0);
    expect(HEAD_GROUPS.length).toBeGreaterThan(1);
    expect(LEG_GROUPS.length).toBeGreaterThan(0);
  });

  it('an open pose grows the head\'s tile groups and cluster sphere by splitBound; a closed pose restores them', () => {
    const view = createZombieGpuView(body, {});
    const closedGroups = view.getTileGroups().map(g => ({ ...g }));
    const closedHead = row(view, ROW_CLUSTER_BOUNDS, HEAD), closedLeg = row(view, ROW_CLUSTER_BOUNDS, LEG);
    const closedGroupRow = HEAD_GROUPS.map(g => row(view, ROW_GROUP_BOUNDS, g));

    view.update({ ...body, split: warp });
    const open = view.getTileGroups();
    expect(open.length).toBe(closedGroups.length);
    // The head's groups: each is the rule's sphere for its closed one, with the march's reach for that group; the
    // ones that grew hold their closed sphere. Ranges, distortion and flags ride along.
    let grew = 0, tight = 0;
    for (const g of HEAD_GROUPS) {
      const c = closedGroups[g]!;
      const want = splitBound(frame, c.center, c.radius, k4 * Math.max(c.distort, 1));
      const grown = want.radius > c.radius;
      // A grown sphere is padded (tile-cull.ts TILE_CULL_PAD) and names the group's own sphere for the per-step cull.
      expect({ centre: open[g]!.center, radius: open[g]!.radius }, `group ${g}`).toEqual({ centre: [...want.centre], radius: want.radius + (grown ? TILE_CULL_PAD : 0) });
      expect(Math.hypot(...c.center.map((v, i) => v - open[g]!.center[i]!)) + c.radius).toBeLessThanOrEqual(open[g]!.radius + 1e-9);
      expect({ ...open[g]!, center: 0, radius: 0, cullOffset: 0 }).toEqual({ ...c, center: 0, radius: 0, cullOffset: 0 });
      // THE PER-STEP CULL'S SPHERE, as the march rebuilds it in float32 (tileCullSphere): it holds the closed group's
      // own sphere, so a cull on it is as sound as on the closed head, and it lies inside the grown one.
      const cull = tileCullSphere(open[g]!);
      const off = Math.hypot(...c.center.map((v, i) => v - cull.center[i]!));
      expect(off + c.radius, `group ${g}: the cull sphere holds the closed one`).toBeLessThanOrEqual(cull.radius);
      expect(cull.radius, `group ${g}: and is no larger than the grown one`).toBeLessThanOrEqual(open[g]!.radius);
      if (grown) {
        grew++;
        expect(open[g]!.cullOffset).toEqual(c.center.map((v, i) => v - want.centre[i]!));
        // Where the grown sphere is not the hold ball itself the two touch from inside: the cull sphere is the
        // closed one to within the pad and float32's rounding.
        if (want.radius > frame.rho + 1e-9) { expect(cull.radius - c.radius).toBeLessThan(1e-5); tight++; }
        expect(cull.radius).toBeLessThan(open[g]!.radius);
      } else {
        expect(open[g]!.cullOffset).toBeUndefined();
        expect(cull).toEqual({ center: c.center.map(Math.fround), radius: Math.fround(c.radius) });
      }
    }
    expect(grew).toBeGreaterThan(0);
    // A leg's groups are the closed ones, untouched.
    for (const g of LEG_GROUPS) expect(open[g]).toEqual(closedGroups[g]);
    // The cluster row (the depth pre-pass's miss cull): the head's sphere by the same rule, a leg's unchanged.
    const hc = body.clusters[HEAD]!;
    const wantHead = splitBound(frame, hc.center, hc.radius, k4 * Math.max(packed.clusterGroups[HEAD * 4 + 2]!, 1));
    expect(wantHead.radius).toBeGreaterThan(hc.radius);
    expectRow(row(view, ROW_CLUSTER_BOUNDS, HEAD), wantHead);
    expect(row(view, ROW_CLUSTER_BOUNDS, LEG)).toEqual(closedLeg);
    // The group row is the closed head's: the cluster walk's group cull reads it at a piece's un-warped point.
    expect(HEAD_GROUPS.map(g => row(view, ROW_GROUP_BOUNDS, g))).toEqual(closedGroupRow);

    view.update(body);
    expect(view.getTileGroups()).toEqual(closedGroups);
    expect(row(view, ROW_CLUSTER_BOUNDS, HEAD)).toEqual(closedHead);

    // Every group of the body that grew, not only the head's (the neck and the shoulders reach the hold ball too):
    // the same holds, and some of them touch the grown sphere from inside.
    view.update({ ...body, split: warp });
    const all = view.getTileGroups();
    let others = 0;
    for (let g = 0; g < all.length; g++) {
      const c = closedGroups[g]!, cull = tileCullSphere(all[g]!);
      expect(Math.hypot(...c.center.map((v, i) => v - cull.center[i]!)) + c.radius, `group ${g}`).toBeLessThanOrEqual(cull.radius);
      if (all[g]!.cullOffset && !HEAD_GROUPS.includes(g)) { others++; if (cull.radius - c.radius < 1e-5) tight++; }
    }
    console.log(`tile groups under a full middle split: ${grew} of the head's ${HEAD_GROUPS.length} grew, ${others} others; ${tight} cull spheres are the closed sphere to 1e-5 m`);
    expect(tight).toBeGreaterThan(0);

    // The dev switch (split-ablate.ts SPLIT_BOUND.tileCull): the grown sphere with no cull sphere of its own, the
    // tree before 2026-10-06.
    splitAblate.boundsOff = SPLIT_BOUND.tileCull;
    view.update({ ...body, split: warp });
    for (const g of HEAD_GROUPS) {
      const c = closedGroups[g]!, want = splitBound(frame, c.center, c.radius, k4 * Math.max(c.distort, 1));
      expect(view.getTileGroups()[g]!.cullOffset).toBeUndefined();
      expect(view.getTileGroups()[g]!.radius).toBe(want.radius);
    }
    splitAblate.boundsOff = 0;
    view.dispose();
  });

  it('the bounds are the split of the body handed in, whatever the view held before: a re-pack keeps them', () => {
    const view = createZombieGpuView(body, {});
    view.update({ ...body, split: warp });
    const open = view.getTileGroups().map(g => ({ ...g }));
    const head = row(view, ROW_CLUSTER_BOUNDS, HEAD);
    // setBoneCullMode re-packs the last body: the same split, the same bounds.
    view.setBoneCullMode('cluster');
    expect(view.getTileGroups()).toEqual(open);
    expect(row(view, ROW_CLUSTER_BOUNDS, HEAD)).toEqual(head);
    view.dispose();
  });

  it('the proxy box (the mesh, bodyHalf and the record\'s box) holds the hold ball while the pose is open', () => {
    // A split whose ball pokes out of the closed box: the hinge moved up to the crown.
    const high: SplitWarp = { ...warp, h: [skull.centre[0], skull.centre[1] + 0.25, skull.centre[2]] };
    const b = splitHoldBall(high);
    const view = createZombieGpuView(body, {});
    const closed = box(view);
    expect(closed.max[1]!).toBeLessThan(b.centre[1] + b.radius);
    view.update({ ...body, split: high });
    const open = box(view);
    for (let i = 0; i < 3; i++) {
      expect(open.min[i]!).toBeLessThanOrEqual(b.centre[i]! - b.radius);
      expect(open.max[i]!).toBeGreaterThanOrEqual(b.centre[i]! + b.radius);
    }
    // The mesh is that box, and the record carries it (the ray window and the crowd rect read it there).
    const half = view.uniforms.bodyHalf.value, geo = (view.object as THREE.Mesh).geometry as THREE.BoxGeometry;
    expect(geo.parameters.width * view.object.scale.x).toBeCloseTo(half.x * 2, 6);
    const f = view.records.floats;
    expect(Array.from(f.subarray(REC_HALF_REV * 4, REC_HALF_REV * 4 + 3))).toEqual([half.x, half.y, half.z].map(Math.fround));
    view.update(body);
    expect(box(view)).toEqual(closed);
    view.dispose();
  });

  it('AT RANGE the record is written closed and the bounds stay open: setSplitEye past the split\'s draw distance', () => {
    const lanes = (f: Float32Array) => Array.from(f.subarray(REC_SPLIT_N * 4, (REC_SPLIT_R + 1) * 4));
    const ZERO = new Array(16).fill(0);
    const view = createZombieGpuView(body, {});
    setGameAccept(view);
    view.update({ ...body, split: warp });
    const open = view.getTileGroups().map(g => ({ ...g })), head = row(view, ROW_CLUSTER_BOUNDS, HEAD);
    const far = splitDrawDistance(warp, { coneK: view.uniforms.aaCfg.value.x, strength: GAME_AA, secant: GAME_LAST_STEP_DEFAULT });
    expect(far).toBeGreaterThan(12);
    expect(far).toBeLessThan(13);
    // No eye yet: drawn.
    expect(lanes(view.records.floats)[0]).toBe(warp.n[0]);
    view.setSplitEye(at(far - 0.01));
    expect(lanes(view.records.floats)[0]).toBe(warp.n[0]);
    view.setSplitEye(at(far + 0.01));
    expect(lanes(view.records.floats)).toEqual(ZERO);
    // Every later record write keeps it closed (the setters, the next pose), and the bounds are still the open head's.
    view.setTime(2);
    view.update({ ...body, split: warp });
    expect(lanes(view.records.floats)).toEqual(ZERO);
    expect(view.getTileGroups()).toEqual(open);
    expect(row(view, ROW_CLUSTER_BOUNDS, HEAD)).toEqual(head);
    // Well inside: open again at once, without a new pose.
    view.setSplitEye(at(2));
    expect(lanes(view.records.floats)[0]).toBe(warp.n[0]);
    // The distance is the view's own accept law: a pixel twice as coarse closes it at this eye; no secant opens it.
    view.setSplitEye(at(far * 0.7));
    expect(lanes(view.records.floats)[0]).toBe(warp.n[0]);
    view.uniforms.aaCfg.value.x *= 2;
    view.syncRecord();
    expect(lanes(view.records.floats)).toEqual(ZERO);
    view.uniforms.perfCfg.value.w = 0;
    view.syncRecord();
    expect(lanes(view.records.floats)[0]).toBe(warp.n[0]);
    // No eye: drawn at any distance (the labs, a view nobody feeds).
    setGameAccept(view);
    view.setSplitEye(at(500));
    expect(lanes(view.records.floats)).toEqual(ZERO);
    view.setSplitEye(null);
    expect(lanes(view.records.floats)[0]).toBe(warp.n[0]);
    view.dispose();
  });

  it('a split closed for range opens again only inside SPLIT_REOPEN_FRAC of the distance: a hovering eye does not flip it', () => {
    const view = createZombieGpuView(body, {});
    setGameAccept(view);
    view.update({ ...body, split: warp });
    const far = splitDrawDistance(warp, { coneK: view.uniforms.aaCfg.value.x, strength: GAME_AA, secant: GAME_LAST_STEP_DEFAULT });
    expect(SPLIT_REOPEN_FRAC * far).toBeLessThan(far - 0.3);
    // From inside, an eye going +-0.3 m round the cut-off: it closes on the first step out and stays closed.
    view.setSplitEye(at(far - 0.3));
    expect(view.splitDrawn).toBe(warp);
    const seen: boolean[] = [];
    for (let i = 0; i < 12; i++) {
      view.setSplitEye(at(far + (i % 2 === 0 ? 0.3 : -0.3)));
      if (i % 3 === 0) view.setTime(i);   // any record write asks again
      seen.push(view.splitDrawn !== null);
    }
    expect(seen).toEqual(new Array(12).fill(false));
    // It opens again once well inside, and then holds up to the cut-off.
    view.setSplitEye(at(SPLIT_REOPEN_FRAC * far + 0.01));
    expect(view.splitDrawn).toBeNull();
    view.setSplitEye(at(SPLIT_REOPEN_FRAC * far - 0.01));
    expect(view.splitDrawn).toBe(warp);
    view.setSplitEye(at(far - 0.01));
    expect(view.splitDrawn).toBe(warp);
    // The range is forgotten with the split or the eye: a head split afresh just inside the cut-off is drawn.
    view.setSplitEye(at(far + 0.3));
    expect(view.splitDrawn).toBeNull();
    view.update(body);
    view.setSplitEye(at(far - 0.3));
    view.update({ ...body, split: warp });
    expect(view.splitDrawn).toBe(warp);
    view.setSplitEye(at(far + 0.3));
    view.setSplitEye(null);
    view.setSplitEye(at(far - 0.3));
    expect(view.splitDrawn).toBe(warp);
    view.dispose();
  });

  it('splitDrawn is the split the record carries: the pose\'s, or null for a closed pose or one closed for range', () => {
    const lanes = (f: Float32Array) => Array.from(f.subarray(REC_SPLIT_N * 4, (REC_SPLIT_R + 1) * 4));
    const view = createZombieGpuView(body, {});
    setGameAccept(view);
    expect(view.splitDrawn).toBeNull();
    view.update({ ...body, split: warp });
    expect(view.splitDrawn).toBe(warp);
    view.setSplitEye(at(40));
    expect(view.splitDrawn).toBeNull();
    expect(lanes(view.records.floats)).toEqual(new Array(16).fill(0));
    view.setSplitEye(at(1));
    expect(view.splitDrawn).toBe(warp);
    expect(lanes(view.records.floats)[0]).toBe(warp.n[0]);
    view.update(body);
    expect(view.splitDrawn).toBeNull();
    // Built from an open pose: drawn from the start. The eye the view keeps is a copy.
    const eye: [number, number, number] = [warp.h[0], warp.h[1], warp.h[2] + 1];
    const born = createZombieGpuView({ ...body, split: warp }, {});
    setGameAccept(born);
    expect(born.splitDrawn).toBe(warp);
    born.setSplitEye(eye);
    eye[2] = warp.h[2] + 100;
    born.syncRecord();
    expect(born.splitDrawn).toBe(warp);
    view.dispose(); born.dispose();
  });

  it('warns once when the live accept law makes the near reach pass REGION_MARGIN under a drawn split', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const view = createZombieGpuView(body, {});
      setGameAccept(view);
      view.update({ ...body, split: warp });
      view.uniforms.perfCfg.value.w = 6;
      view.syncRecord();
      expect(warn).not.toHaveBeenCalled();
      // A closed head does not care.
      view.update(body);
      view.uniforms.perfCfg.value.w = 7;
      view.syncRecord();
      expect(warn).not.toHaveBeenCalled();
      view.update({ ...body, split: warp });
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0]![0])).toMatch(/near accept reach is \d+ mm, over REGION_MARGIN/);
      view.syncRecord();
      view.update({ ...body, split: warp });
      expect(warn).toHaveBeenCalledTimes(1);
      view.dispose();
    } finally { warn.mockRestore(); }
  });

  it('a view built from an open pose is bounded for it from the start', () => {
    const view = createZombieGpuView({ ...body, split: warp }, {});
    const hc = body.clusters[HEAD]!;
    expectRow(row(view, ROW_CLUSTER_BOUNDS, HEAD), splitBound(frame, hc.center, hc.radius, k4 * Math.max(packed.clusterGroups[HEAD * 4 + 2]!, 1)));
    expect(HEAD_GROUPS.some(g => view.getTileGroups()[g]!.radius > packed.groupBounds[g * 4 + 3]!)).toBe(true);
    view.dispose();
  });
});

describe('shared gib chunk material', () => {
  it('reuses one externally-owned material while keeping per-chunk uniforms isolated', () => {
    // Regression: creating a fresh NodeMaterial per gib chunk makes Three run
    // its multi-second node builder/generator path once per render object.
    // The lab owns one prebuilt material; chunk views own only their mutable
    // data texture and uniforms.
    const shared = createSharedChunkGpuMaterial();
    const prims = body.prims.filter(p => p.limb === 'armL').slice(0, 2);
    const chunkA = makeChunk('armL', [0.4, 1, -0.2], [1, 2, 0], 0.1, [0, 0, 1]);
    const chunkB = makeChunk('armL', [-0.6, 0.7, 0.9], [-1, 1, 0], 0.1, [0, 0, 1]);
    const template = createZombieGpuView(body, {});

    const viewA = createChunkGpuView(chunkA, prims, template.uniforms, undefined, undefined, shared);
    const viewB = createChunkGpuView(chunkB, prims, template.uniforms, undefined, undefined, shared);

    expect((viewA.object as THREE.Mesh).material).toBe(shared.material);
    expect((viewB.object as THREE.Mesh).material).toBe(shared.material);
    expect(viewA.uniforms).not.toBe(viewB.uniforms);
    viewA.update({ ...chunkA, pos: [1.25, 0.4, -1.5] });
    expect(viewA.uniforms.faceCfg3.value.z).toBeCloseTo(1.25, 6);
    expect(viewB.uniforms.faceCfg3.value.z).toBeCloseTo(-0.6, 6);

    let sharedDisposed = false;
    shared.material.addEventListener('dispose', () => { sharedDisposed = true; });
    viewA.dispose();
    viewB.dispose();
    expect(sharedDisposed).toBe(false);
    shared.dispose();
    expect(sharedDisposed).toBe(true);
    template.dispose();
  });

  it('syncRecord lands a view\'s light picks in its own record slot the same frame (Task 12)', () => {
    // The game picks after update() (the actor light loop runs later in the frame), so the view
    // must re-write its record then; each view owns its slot, so two gibs pick independently.
    const shared = createSharedChunkGpuMaterial(undefined, undefined, fallbackLightListNode());
    const template = createZombieGpuView(body, {});
    const prims = body.prims.filter(p => p.limb === 'armL').slice(0, 2);
    const a = createChunkGpuView(makeChunk('armL', [0.4, 1, -0.2], [1, 2, 0], 0.1, [0, 0, 1]), prims, template.uniforms, undefined, undefined, shared);
    const b = createChunkGpuView(makeChunk('armL', [-2, 1, 1], [1, 2, 0], 0.1, [0, 0, 1]), prims, template.uniforms, undefined, undefined, shared);
    const lightsOf = (v: typeof a) => {
      const slot = (v.instCfg.value as THREE.Vector4).z;
      const o = slot * REC_VEC4S * 4 + REC_LIGHTS * 4;
      return Array.from(shared.records.floats.slice(o, o + 4));
    };
    expect(lightsOf(a)).toEqual([-1, -1, -1, -1]);
    a.uniforms.bodyLights.value.set(2.5, 0.25, -1, -1);
    b.uniforms.bodyLights.value.set(7.75, -1, -1, -1);
    a.syncRecord();
    b.syncRecord();
    expect(lightsOf(a)).toEqual([2.5, 0.25, -1, -1]);
    expect(lightsOf(b)).toEqual([7.75, -1, -1, -1]);
    a.dispose(); b.dispose(); shared.dispose(); template.dispose();
  });

  it('a gib chunk view has no fresnel and no list back rim; its origin body keeps both (owner, 2026-09-27)', () => {
    const shared = createSharedChunkGpuMaterial(undefined, undefined, fallbackLightListNode());
    const template = createZombieGpuView(body, {});
    template.uniforms.surfCfg.value.z = 0.5;
    const prims = body.prims.filter(p => p.limb === 'armL').slice(0, 2);
    const v = createChunkGpuView(makeChunk('armL', [0.4, 1, -0.2], [1, 2, 0], 0.1, [0, 0, 1]), prims, template.uniforms, undefined, undefined, shared);
    expect(CHUNK_FRESNEL).toBe(0);
    expect(v.uniforms.surfCfg.value.z).toBe(0);
    expect(v.uniforms.lightListCfg.value.y).toBe(1);
    expect(template.uniforms.surfCfg.value.z).toBe(0.5);
    expect(template.uniforms.lightListCfg.value.y).toBe(0);
    // a recycled view copies the template again and stays rim-free
    v.reset(makeChunk('armL', [0, 1, 0], [0, 1, 0], 0.1, [0, 0, 1]), prims, undefined, undefined, template.uniforms);
    expect(v.uniforms.surfCfg.value.z).toBe(0);
    expect(v.uniforms.lightListCfg.value.y).toBe(1);
    v.dispose(); shared.dispose(); template.dispose();
  });

  it('reconfigures a bounded mesh slot without allocating a new render object', () => {
    const shared = createSharedChunkGpuMaterial();
    const template = createZombieGpuView(body, {});
    template.uniforms.faceCfg.value.x = 1;
    const armPrims = body.prims.filter(p => p.limb === 'armL').slice(0, 2);
    const headPrims = body.prims.filter(p => p.limb === 'head').slice(0, 4);
    const arm = makeChunk('armL', [0.4, 1, -0.2], [1, 2, 0], 0.1, [0, 0, 1]);
    const head = makeChunk('head', [-0.2, 1.5, 0.3], [-1, 1, 0], 0.2, [0, 1, 0]);
    const view = createChunkGpuView(arm, armPrims, template.uniforms, undefined, undefined, shared);
    const object = view.object;
    const uniforms = view.uniforms;

    // The lab recycles at its 40-chunk cap. Repeated churn must keep the
    // object/material identity that keys Three's RenderObject cache while
    // replacing the field data and head/limb-specific configuration.
    for (let i = 0; i < 80; i++) {
      const next = i % 2 === 0 ? head : arm;
      view.reset(next, i % 2 === 0 ? headPrims : armPrims);
      expect(view.object).toBe(object);
      expect(view.uniforms).toBe(uniforms);
    }
    expect(view.uniforms.counts.value.x).toBe(armPrims.length);
    expect(view.uniforms.faceCfg.value.x).toBe(0);
    view.reset(head, headPrims);
    expect(view.uniforms.counts.value.x).toBe(headPrims.length);
    expect(view.uniforms.faceCfg.value.x).toBe(1);

    view.dispose();
    shared.dispose();
    template.dispose();
  });
});

describe('baked hand volume binding (X1.26 task B3)', () => {
  it('defaultUniforms carries the five volume uniforms, all primitive-mode', () => {
    const u = defaultUniforms(blankFaceTexture());
    expect(u.volumePose0.value.w).toBe(0); // enable flag OFF
    expect(u.volumePose1.value.equals(new THREE.Vector4(0, 0, 0, 1))).toBe(true);
    expect(u.volumeMin.value.lengthSq()).toBe(0);
    expect(u.volumeInvExtent.value.lengthSq()).toBe(0);
    expect(u.volumeWarp.value.lengthSq()).toBe(0);
  });

  it('body and chunk views default to primitive mode and bind the fallback volume', () => {
    // The call-site guarantee: every march material carries a 3D texture
    // binding. volumeTexture is part of each view interface, so a factory
    // that omitted it would not compile.
    const template = createZombieGpuView(body, {});
    expect(template.uniforms.volumePose0.value.w).toBe(0);
    expect(template.volumeTexture).toBeInstanceOf(THREE.Data3DTexture);
    expect(template.volumeTexture.type).toBe(THREE.HalfFloatType);

    const prims = body.prims.filter(p => p.limb === 'armL').slice(0, 2);
    const chunk = makeChunk('armL', [0.4, 1, -0.2], [1, 2, 0], 0.1, [0, 0, 1]);
    const view = createChunkGpuView(chunk, prims, template.uniforms);
    expect(view.uniforms.volumePose0.value.w).toBe(0);
    expect(view.volumeTexture).toBeInstanceOf(THREE.Data3DTexture);
    view.dispose();
    template.dispose();
  });

  it('a self-created fallback is disposed WITH the view; a shared one is not', () => {
    // Ownership: the lab renderer may share ONE fallback across every
    // non-volume view and dispose it once itself — a view disposing a shared
    // texture would pull the binding out from under its neighbours (the same
    // hazard setFaceTexture documents for face sheets).
    const ownView = createZombieGpuView(body, {});
    let ownDisposed = false;
    ownView.volumeTexture.addEventListener('dispose', () => { ownDisposed = true; });
    ownView.dispose();
    expect(ownDisposed).toBe(true);

    const shared = createFallbackHandVolumeTexture();
    let sharedDisposed = false;
    shared.addEventListener('dispose', () => { sharedDisposed = true; });
    const sharedView = createZombieGpuView(body, { volumeTex: shared });
    expect(sharedView.volumeTexture).toBe(shared);
    sharedView.dispose();
    expect(sharedDisposed).toBe(false); // caller still owns it
    shared.dispose();
    expect(sharedDisposed).toBe(true);
  });
});

describe('clip frame uniform (X1.27 task C3)', () => {
  const source = (name: string): string => readFileSync('src/lab/sdf-zombie/webgpu/zombie-gpu/' + name + '.ts', 'utf8');

  it('defaultUniforms carries volumeClip with FALLBACK frame semantics [0,0,0,1]', () => {
    const u = defaultUniforms(blankFaceTexture());
    expect(u.volumeClip.value).toEqual(new THREE.Vector4(0, 0, 0, 1));
    // w=1 means the 1-cubed fallback slab; x=y=0, z=0 sample texel 0 of it.
  });

  it('forwards volumeClip beside volumeWarp in ALL march call sites', () => {
    // Tripwire, not behaviour: the TSL call is named-arg matched against the
    // WGSL signature, so a missing entry is a silent uniform mismatch.
    // The body binds both cone and depth. Crowd depth and the shared march bind one each.
    for (const [name, count] of Object.entries({ 'body-passes': 2, 'crowd-material': 1, 'march-material': 1 })) {
      const src = source(name);
      expect(src.match(/volumeWarp: u\.volumeWarp,/g), name).toHaveLength(count);
      expect(src.match(/volumeWarp: u\.volumeWarp,\s*\n\s*volumeClip: u\.volumeClip,/g), name).toHaveLength(count);
    }
  });

  it('depth-prepass twin — fog off, positionally-last inputs, fallback identity', () => {
    const body = source('body-passes');
    const march = source('march-material');
    // THE FOG TRAP: this material renders through the main scene, and scene
    // fog was smoothstep-mixing exactly such a written distance toward
    // fogColor with range (8da0bdd). A fogged prepass would re-create the
    // decay that killed the occluder pre-pass — starts drifting PAST surfaces
    // at range, deleting geometry. fog = false is not optional.
    expect(source('crowd-material')).toMatch(/depthPreMaterial\.fog = false;/);
    expect(body).toMatch(/depthPreMaterial\.fog = false;/);
    // MARCH_BODY's depthPre inputs are bound POSITIONALLY LAST in the entry
    // literal — after windDrift, same commit as the WGSL inputs (meltCfg rule).
    expect(body).toMatch(/perfCfg: u\.perfCfg,[\s\S]*?inst: records\.node as never,[\s\S]*?instCfg,[\s\S]*?\) as unknown as \{ div/);
    expect(march).toMatch(/depthPreTex: texture\(depthPre \? depthPre\.texture : fallbackDepthPreTexture\(\)\)/);
    // Without a source, cfg is the all-zero constant — the fetch's disabled
    // identity. The 1x1 fallback texture carries value 0 so even a stray
    // read is "no start".
        // Without a source, cfg is the shared all-zero vec4 UNIFORM — the
    // fetch's disabled identity. It is deliberately NOT a composed constant
    // node: vec4-of-uniform-scalars breaks three's WGSL generation
    // (JoinNode -> getTypeFromLength null), console-only error, dead
    // uniforms, unlit-black bodies (2026-09-05).
    expect(march).toMatch(/depthPreCfg: \(depthPre \? depthPre\.uniforms\.cfg : fallbackDepthPreUniform\(\)\) as never/);
    expect(source('depth-sources')).toMatch(/cfg: uniform\(new THREE\.Vector4\(0, 0, 0, 0\)\)/);
  });
});

describe('melt stops the body walking', () => {
  // The melt bypasses collapse.ts on purpose (that is what stops it toppling),
  // so nothing else told the rig it had died: gait and wander kept running and
  // the finished PUDDLE walked around the floor. Captures never showed it —
  // melt-capture.mjs freezes motion to hold the pose, so the harness that
  // makes the melt measurable is exactly what hid this.
  it('startMelt freezes motion and wander, stopMelt restores them', () => {
    const src = readFileSync('src/lab/sdf-zombie/webgpu/lab-main.ts', 'utf8');
    const start = src.slice(src.indexOf('function startMelt()'));
    const startBody = start.slice(0, start.indexOf('\n  }'));
    expect(startBody).toContain('setMotionEnabled(false)');
    expect(startBody).toContain('setWander(false)');
    // Saved BEFORE the freeze, or the restore puts back the frozen values.
    expect(startBody).toContain('meltPrevMotion = { motion: motionEnabled, wander: wanderOn }');

    const stop = src.slice(src.indexOf('function stopMelt()'));
    const stopBody = stop.slice(0, stop.indexOf('\n  }'));
    expect(stopBody).toContain('setMotionEnabled(meltPrevMotion.motion)');
    expect(stopBody).toContain('setWander(meltPrevMotion.wander)');
    expect(stopBody).toContain('meltPrevMotion = null');
  });
});

describe('chunk bend transform', () => {
  // A bent bar that keeps a LOCAL control point while its endpoints are
  // rewritten to world space straightens as the chunk turns. On the melt's
  // released ribcage that is the whole defect: ribs are two BENT bars per
  // hoop, and hoops whose control points no longer match their endpoints
  // collapse into rods — "a linear bundle of sticks" (owner, 2026-09-03).
  it('writes the TRANSFORMED control point into the bend row', () => {
    // The real behavioural check: read ROW_PRIM_BEND straight out of the
    // dataTexture the march samples. A source tripwire cannot catch a gutted
    // writeBend — the text stays there — so this is the assertion that does.
    const quat: [number, number, number, number] = [0.3826834, 0, 0, 0.9238795];
    const bone: Primitive = {
      a: [1, 2, 3], b: [1, 2.4, 3], radius: 0.02, scale: [1, 1, 1], blendK: 0,
      limb: 'armL', cluster: 2, op: 'bone', bend: [0.1, 0, 0.05],
    };
    const spawn = makeChunk('armL', [1, 2, 3], [0, 0, 0], 0.2, [0, 1, 0], () => 0.5, 'limb');
    const view = createChunkGpuView(
      { ...spawn, quat }, [{ ...bone, op: 'add', radius: 0.05, bend: undefined }],
      defaultUniforms(blankFaceTexture()), undefined, undefined, undefined, [bone]);

    const readBend = (row: number): number[] => {
      const data = (view.dataTexture as THREE.DataTexture).image.data as Float32Array;
      const o = (ROW_PRIM_BEND * BASE_PRIM_STRIDE + row) * 4;
      return [data[o]!, data[o + 1]!, data[o + 2]!];
    };

    // Update at two different orientations: the control point must MOVE with
    // the chunk. A bend left in local space is identical in both, which is
    // exactly the straightening the ribcage showed.
    view.update({ ...spawn, quat });
    const atA = readBend(1); // row 0 is the flesh prim, row 1 the bone
    view.update({ ...spawn, quat: [0, 0.7071068, 0, 0.7071068] });
    const atB = readBend(1);

    expect(Math.hypot(...atA)).toBeGreaterThan(1e-6);
    const moved = Math.hypot(atA[0]! - atB[0]!, atA[1]! - atB[1]!, atA[2]! - atB[2]!);
    expect(moved).toBeGreaterThan(1e-3);
  });

  it('carries a bent bone through the chunk transform', () => {
    // Rotated chunk: identity would pass whether or not the bend transforms.
    const chunk = { ...makeChunk('armL', [1, 2, 3], [0, 0, 0], 0.2, [0, 1, 0], () => 0.5, 'limb'),
      quat: [0.3826834, 0, 0, 0.9238795] as [number, number, number, number] };
    const bone: Primitive = {
      a: [1, 2, 3], b: [1, 2.4, 3], radius: 0.02, scale: [1, 1, 1], blendK: 0,
      limb: 'armL', cluster: 2, op: 'bone', bend: [0.1, 0, 0.05],
    };
    const view = createChunkGpuView(
      chunk, [{ ...bone, op: 'add', radius: 0.05, bend: undefined }],
      defaultUniforms(blankFaceTexture()), undefined, undefined, undefined, [bone]);
    view.update(chunk);
    const posed = view.posedBones()[0]!;
    // The bend must survive as a real displacement — a straightened bar
    // reports (0,0,0) — and must not be the untransformed authored value.
    expect(posed.bend).toBeDefined();
    const mag = Math.hypot(...posed.bend!);
    expect(mag).toBeGreaterThan(1e-6);
    expect(posed.bend).not.toEqual(bone.bend);
  });
});

describe('bone tubes plumbing', () => {
  it('chunk view exposes posedBones in world space with squash applied, and skips bone rows when packBones is off', () => {
    const chunk = makeChunk('armL', [1, 2, 3], [0, 0, 0], 0.2, [0, 1, 0], () => 0.5, 'limb');
    const bone: Primitive = { a: [1, 2, 3], b: [1, 2.2, 3], radius: 0.02, scale: [1, 1, 1], blendK: 0, limb: 'armL', cluster: 2, op: 'bone' };
    const view = createChunkGpuView(chunk, [/* one flesh prim */ { ...bone, op: 'add', radius: 0.05 }], defaultUniforms(blankFaceTexture()), undefined, undefined, undefined, [bone]);
    view.setPackBones(false);
    view.update(chunk);
    const pb = view.posedBones();
    expect(pb.length).toBe(1);
    expect(pb[0]!.op).toBe('bone');
    // a is recentred on the chunk origin then re-placed at chunk.pos: identity at spawn
    expect(pb[0]!.a.map(v => +v.toFixed(6))).toEqual([1, 2, 3]);
    expect(view.uniforms.counts2.value.x).toBe(0);   // no bone rows
    expect(view.packsBones()).toBe(false);
    view.setPackBones(true);
    view.update(chunk);
    expect(view.uniforms.counts2.value.x).toBe(1);
    expect(view.packsBones()).toBe(true);
    view.dispose();
  });
});

describe('wound union-reach bound (close-up wound-cull task, 2026-09-05)', () => {
  // applyWounds tests ONE sphere before its wound loop; the sphere must
  // contain every wound's reach, or the cull stops being a value no-op.
  // reach = radius * max(2, 2*rimOffset + 3*rimWidth) + 4*blendK + 0.25 —
  // the shader's own per-wound early-out formula, read off the uniforms.
  const wounds: [number, number, number][] = [
    [0.10, 1.20, 0.05], [0.24, 1.26, 0.11], [0.17, 1.12, 0.03],
    [0.03, 1.30, 0.09], [-0.06, 1.16, 0.06],
  ];
  const radii = [0.13, 0.13, 0.04, 0.04, 0.04];
  // defaultUniforms values: blendK 0.015, rimOffset 1.15, rimWidth 0.42.
  const blendK = 0.015, rimOffset = 1.15, rimWidth = 0.42;
  const reachOf = (r: number) =>
    r * Math.max(2, 2 * rimOffset + 3 * rimWidth) + 4 * blendK + 0.25;

  it('encloses every wound reach sphere — and a shrunken radius FAILS the check', () => {
    const [cx, cy, cz, R] = woundReachBound(wounds, radii, wounds.length, blendK, rimOffset, rimWidth);
    expect(R).toBeGreaterThan(0);
    const encloses = (r: number) => wounds.every((w, i) =>
      Math.hypot(w[0] - cx, w[1] - cy, w[2] - cz) + reachOf(radii[i]!) <= r + 1e-9);
    expect(encloses(R)).toBe(true);
    // Mutation verify: any shrink that matters must go red. 1% smaller than
    // the true bound must fail to enclose — if this assertion ever passes on
    // a shrunken R, the bound was never tight and the test proves nothing.
    expect(encloses(R * 0.99)).toBe(false);
  });

  it('zero wounds yield radius 0 (the loop never runs, as before)', () => {
    expect(woundReachBound([], [], 0, blendK, rimOffset, rimWidth)).toEqual([0, 0, 0, 0]);
  });

  it('setWounds writes the computed bound; the seam gates on the radius only', () => {
    const view = createZombieGpuView(body, {});
    // Fresh view: the no-cull identity, so a body that never uploads wounds
    // (and the chunk torn-end path, which never computes a bound) marches
    // exactly the pre-cull field.
    expect(view.uniforms.woundBound.value.w).toBe(1e9);
    const types = wounds.map(() => 1);
    const ages = wounds.map(() => 0);
    view.setWounds(wounds, radii, types, ages);
    // With crowns on (crown-flag.ts, the default) the reach is floored by the crown's.
    const [cx, cy, cz, R] = woundReachBound(wounds, radii, wounds.length, blendK, rimOffset, rimWidth, CROWN_MODE !== 'off' ? crownReachK() : 0);
    const v = view.uniforms.woundBound.value;
    expect([v.x, v.y, v.z, v.w]).toEqual([cx, cy, cz, R]); // ships ON
    // The A/B seam flips the radius to the no-cull identity and back —
    // centre untouched, computed radius restored without a re-upload.
    view.setWoundCull(false);
    expect(view.uniforms.woundBound.value.w).toBe(1e9);
    expect(view.uniforms.woundBound.value.x).toBe(cx);
    view.setWoundCull(true);
    expect(view.uniforms.woundBound.value.w).toBe(R);
    view.dispose();
  });
});

// Hybrid deferred M1 task 2: the opt-in surface output. The G-buffer WGSL
// itself is pinned in deferred-sdf.test.ts; these pin the VIEW side — that
// no existing caller opts in implicitly, that the legacy depth-alpha output
// survives, and that a surface view keeps the whole view contract.
describe('deferred surface output mode (hybrid deferred M1 task 2)', () => {
  const marchMat = (view: ReturnType<typeof createZombieGpuView>): MarchMat =>
    (view.object as THREE.Mesh).material as unknown as MarchMat;

  it('an ordinary createZombieGpuView(body, existingOpts) stays on legacy output', () => {
    const view = createZombieGpuView(body, {});
    const mat = marchMat(view);
    // No MRT anywhere, and the legacy lit RGB + clip-depth-in-alpha output
    // (the sdf-layer composite's depth channel) is intact.
    expect(mat.mrtNode).toBeNull();
    expect(mat.outputNode).toBeTruthy();
    expect(mat.colorNode).toBeTruthy();
    expect(mat.depthNode).toBeTruthy();
    expect(mat.side).toBe(THREE.BackSide);
    expect(mat.depthWrite).toBe(true);
    view.dispose();
  });

  it('output: surface emits the five named attachments and NO legacy colour/alpha output', () => {
    const view = createZombieGpuView(body, { output: 'surface' });
    const mat = marchMat(view);
    expect(mat.mrtNode).toBeTruthy();
    const names = Object.keys(mat.mrtNode!.outputNodes);
    expect(names.sort()).toEqual(
      ['albedoRoughness', 'normalMetalness', 'emissionClass', 'surfaceDepth', 'surfaceParams'].sort(),
    );
    // The mrtNode IS the output struct (the task-1 MRTNode mechanism), so the
    // legacy colorNode/outputNode must NOT be set — a stray lit/depth-alpha
    // output would fight the MRT contract.
    expect(mat.colorNode).toBeNull();
    expect(mat.outputNode).toBeNull();
    // The hardware depthNode still carries the traced hit depth: the proxy
    // box depth-tests exactly as the lit path does.
    expect(mat.depthNode).toBeTruthy();
    expect(mat.depthWrite).toBe(true);
    expect(mat.side).toBe(THREE.BackSide);
    view.dispose();
  });

  it('a surface view keeps the full view contract: same uniforms block, same setters, same disposal', () => {
    const view = createZombieGpuView(body, { output: 'surface' });
    // Same uniform block shape the lit view binds — one binding block feeds
    // both entries (the 81-input parser pin lives in deferred-sdf.test.ts).
    expect(view.uniforms.counts.value.x).toBeGreaterThan(0);
    // Proxy geometry and the cone twin are present and unchanged.
    expect(view.object).toBeInstanceOf(THREE.Mesh);
    expect(view.coneObject).toBeInstanceOf(THREE.Mesh);
    // The mutators all run against the surface view unchanged.
    const wounds: [number, number, number][] = [[0, 1.0, 0.35]];
    view.setWounds(wounds, [0.2], [1], [0]);
    expect(view.uniforms.woundCfg.value.x).toBe(1);
    view.setRootShift(0.5, -0.25);
    expect(view.uniforms.faceCfg3.value.z).toBeCloseTo(0.5, 6);
    view.setFaceTexture(blankFaceTexture(), new THREE.Vector4(1, 1, 0, 0), 0.5);
    expect(view.uniforms.faceCfg2.value.y).toBeCloseTo(0.5, 6);
    view.update(body);
    expect(view.getTileGroups().length).toBeGreaterThan(0);
    // Owns and disposes its own fallback volume like the lit view.
    view.dispose();
  });

  it('the cone and depth-prepass twins never enter surface mode', () => {
    // The deferred SDF scene gets view.object only; the twins keep their
    // own single-output materials regardless of the view's output mode.
    const view = createZombieGpuView(body, { output: 'surface' });
    const coneMat = (view.coneObject as THREE.Mesh).material as unknown as MarchMat;
    expect(coneMat.mrtNode).toBeNull();
    expect(coneMat.outputNode).toBeTruthy();
    view.dispose();
  });

  it('surfaceClass metadata: default stays M1 class 2; shadowReceiver level-only packs bit 4', () => {
    // M2 task 2: the emission-class channel is an unlit uniform seeded by
    // GpuViewOpts.shadowReceiver. The M1 fixture passes no receiver — its
    // bodies must encode EXACTLY class 2 ('full' sets no bit).
    const def = createZombieGpuView(body, { output: 'surface' });
    const defMat = marchMat(def) as unknown as { surfaceClass?: { value: number } };
    expect(defMat.surfaceClass?.value).toBe(encodeSurfaceClass(2, 'full'));
    expect(defMat.surfaceClass?.value).toBe(2);
    def.dispose();

    // The game requests level-only receivers for flesh explicitly.
    const lvl = createZombieGpuView(body, { output: 'surface', shadowReceiver: 'level-only' });
    const lvlMat = marchMat(lvl) as unknown as { surfaceClass?: { value: number } };
    expect(lvlMat.surfaceClass?.value).toBe(encodeSurfaceClass(2, 'level-only'));
    expect(lvlMat.surfaceClass?.value).toBe(18);
    lvl.dispose();
  });
});

describe('M2 task 2 — surface output options on the chunk factories', () => {
  /** The per-draw bound nodes exposed by createSharedChunkGpuMaterial.
   *  node.update({ object }) performs EXACTLY the rebinding a render of
   *  `object` performs (three's onObjectUpdate sets node.update; the
   *  renderer calls it per object with the same frame shape). */
  type BoundNode<T> = { value: T; update: (frame: { object: THREE.Object3D }) => void };
  interface SharedHandle {
    material: { mrtNode: { outputNodes: Record<string, unknown> } | null; colorNode: unknown; outputNode: unknown };
    dataNode: BoundNode<THREE.Texture>;
    volumeNode: BoundNode<THREE.Texture>;
    instCfgNode: BoundNode<THREE.Vector4>;
    records: { floats: Float32Array; capacity: number };
    uniformNodes: { counts: BoundNode<THREE.Vector4> };
    dispose(): void;
  }

  it('two chunks with distinct data under ONE surface material rebind texture/uniform per draw', () => {
    const shared = createSharedChunkGpuMaterial(undefined, {
      output: 'surface', shadowReceiver: 'level-only',
    }) as unknown as SharedHandle;

    // ONE graph per output mode: surface mode emits the MRT, never the lit
    // output, and both chunk views share the exact same material object.
    expect(shared.material.mrtNode).toBeTruthy();
    expect(Object.keys(shared.material.mrtNode!.outputNodes).sort())
      .toEqual(['albedoRoughness', 'emissionClass', 'normalMetalness', 'surfaceDepth', 'surfaceParams']);
    expect(shared.material.colorNode).toBeNull();
    expect(shared.material.outputNode).toBeNull();

    const prims = body.prims.filter(p => p.limb === 'armL').slice(0, 2);
    const chunkA = makeChunk('armL', [0.4, 1, -0.2], [1, 2, 0], 0.1, [0, 0, 1]);
    const chunkB = makeChunk('armL', [-0.6, 0.7, 0.9], [-1, 1, 0], 0.1, [0, 0, 1]);
    const template = createZombieGpuView(body, {});
    const viewA = createChunkGpuView(chunkA, prims, template.uniforms,
      undefined, undefined, shared as never, undefined, { output: 'surface' });
    const viewB = createChunkGpuView(chunkB, prims, template.uniforms,
      undefined, undefined, shared as never, undefined, { output: 'surface' });

    expect(viewA.object).not.toBe(viewB.object);
    expect((viewA.object as THREE.Mesh).material).toBe(shared.material as never);
    expect((viewB.object as THREE.Mesh).material).toBe(shared.material as never);
    expect(viewA.dataTexture).not.toBe(viewB.dataTexture);
    expect(viewA.uniforms).not.toBe(viewB.uniforms);

    // THE per-draw observation: simulate each draw's object update and read
    // the bound values the pipeline would upload for that draw.
    shared.dataNode.update({ object: viewA.object });
    expect(shared.dataNode.value).toBe(viewA.dataTexture);
    shared.uniformNodes.counts.update({ object: viewA.object });
    expect(shared.uniformNodes.counts.value).toBe(viewA.uniforms.counts.value);

    shared.dataNode.update({ object: viewB.object });
    expect(shared.dataNode.value).toBe(viewB.dataTexture);
    shared.uniformNodes.counts.update({ object: viewB.object });
    expect(shared.uniformNodes.counts.value).toBe(viewB.uniforms.counts.value);

    // The volume slot rebinds too, and both chunks share the SAME shared
    // volume texture here (template owns it) — distinct-data still holds via
    // the data texture and uniforms above.
    shared.volumeNode.update({ object: viewA.object });
    expect(shared.volumeNode.value).toBe(viewA.volumeTexture);

    viewA.dispose();
    viewB.dispose();
    shared.dispose();
    template.dispose();
  });

  it('uploads a moving slice plane on the chunk and clears it completely on view reuse', () => {
    const shared = createSharedChunkGpuMaterial(undefined, { maxChunks: 1 });
    const template = createZombieGpuView(body, {});
    const prims = body.prims.filter(p => p.limb === 'torso');
    const chunk = makeChunk('torso', [0, 1, 0], [0, 0, 0], 0.5, [0, 1, 0]);
    const view = createChunkGpuView({ ...chunk, slice: { center: [0, 0.2, 0], normal: [0, 1, 0] } },
      prims, template.uniforms, undefined, undefined, shared);
    const f = shared.records.floats;
    expect(f[4 * REC_SPLIT_R + 2]).toBe(1);
    expect(f[4 * REC_SPLIT_N + 1]).toBe(1);
    expect(f[4 * REC_SPLIT_N + 5]).toBeCloseTo(1.2);
    expect(view.uniforms.lodCfg.value.w).toBe(0);
    view.update({ ...chunk, quat: [1, 0, 0, 0], slice: { center: [0, 0.2, 0], normal: [0, 1, 0] } });
    expect(f[4 * REC_SPLIT_N + 1]).toBe(-1);
    expect(f[4 * REC_SPLIT_N + 5]).toBeCloseTo(0.8);
    expect(f[4 * REC_SPLIT_R + 3]).toBe(0);
    view.update({ ...chunk, quat: [1, 0, 0, 0], slice: { center: [0, 0, 0], normal: [1, 0, 0], up: [0, 1, 0] } });
    expect(f[4 * REC_SPLIT_A + 1]).toBeCloseTo(-1);
    expect(f[4 * REC_SPLIT_R + 3]).toBe(1);
    view.reset(chunk, prims);
    expect(Array.from(f.subarray(4 * REC_SPLIT_N, 4 * (REC_SPLIT_R + 1)))).toEqual(new Array(16).fill(0));
    expect(view.uniforms.lodCfg.value.w).toBe(1);
    view.dispose();
    shared.dispose();
    template.dispose();
  });

  it('task 7c: shared chunk records — instCfg.z follows the chunk slot and band stays 0', () => {
    const shared = createSharedChunkGpuMaterial(undefined, { maxChunks: 4 }) as unknown as SharedHandle;
    const prims = body.prims.filter(p => p.limb === 'armL').slice(0, 2);
    const template = createZombieGpuView(body, {});
    const chunkA = makeChunk('armL', [0.4, 1, -0.2], [1, 2, 0], 0.1, [0, 0, 1]);
    const chunkB = makeChunk('armL', [-0.6, 0.7, 0.9], [-1, 1, 0], 0.1, [0, 0, 1]);
    const viewA = createChunkGpuView(chunkA, prims, template.uniforms, undefined, undefined, shared as never);
    const viewB = createChunkGpuView(chunkB, prims, template.uniforms, undefined, undefined, shared as never);

    // Slot allocation is lowest-first off the shared pool.
    expect((viewA.object.userData.__sdfChunkMaterialState as { slot: number }).slot).toBe(0);
    expect((viewB.object.userData.__sdfChunkMaterialState as { slot: number }).slot).toBe(1);

    // The per-draw base-slot node follows the rendered object.
    shared.instCfgNode.update({ object: viewA.object });
    expect(shared.instCfgNode.value.z).toBe(0);
    shared.instCfgNode.update({ object: viewB.object });
    expect(shared.instCfgNode.value.z).toBe(1);

    // Each slot holds that chunk's counts, at band 0 (the chunk binds its own
    // single-band data texture per draw — the slot indexes the record only).
    const f = shared.records.floats;
    expect(f[0 * REC_VEC4S * 4 + REC_COUNTS * 4]).toBeGreaterThan(0);
    expect(f[1 * REC_VEC4S * 4 + REC_COUNTS * 4]).toBeGreaterThan(0);
    expect(f[0 * REC_VEC4S * 4 + REC_ANCHOR_BAND * 4 + 3]).toBe(0);
    expect(f[1 * REC_VEC4S * 4 + REC_ANCHOR_BAND * 4 + 3]).toBe(0);

    viewA.dispose();
    viewB.dispose();
    shared.dispose();
    template.dispose();
  });

  it('existing calls stay lit: default chunk material and chunk views have no MRT', () => {
    const shared = createSharedChunkGpuMaterial() as unknown as SharedHandle;
    expect(shared.material.mrtNode).toBeNull();
    expect(shared.material.colorNode).toBeTruthy();

    const template = createZombieGpuView(body, {});
    const prims = body.prims.filter(p => p.limb === 'armL').slice(0, 2);
    const chunk = makeChunk('armL', [0.4, 1, -0.2], [1, 2, 0], 0.1, [0, 0, 1]);
    const view = createChunkGpuView(chunk, prims, template.uniforms);
    const mat = (view.object as THREE.Mesh).material as unknown as MarchMat;
    expect(mat.mrtNode).toBeNull();
    expect(mat.outputNode).toBeTruthy();
    view.dispose();
    shared.dispose();
    template.dispose();
  });

  it('a non-shared chunk view in surface mode emits the MRT with the requested receiver', () => {
    const template = createZombieGpuView(body, {});
    const prims = body.prims.filter(p => p.limb === 'armL').slice(0, 2);
    const chunk = makeChunk('armL', [0.4, 1, -0.2], [1, 2, 0], 0.1, [0, 0, 1]);
    const view = createChunkGpuView(chunk, prims, template.uniforms,
      undefined, undefined, undefined, undefined, { output: 'surface', shadowReceiver: 'level-only' });
    const mat = (view.object as THREE.Mesh).material as unknown as MarchMat & { surfaceClass?: { value: number } };
    expect(mat.mrtNode).toBeTruthy();
    expect(mat.colorNode).toBeNull();
    expect(mat.outputNode).toBeNull();
    expect(mat.surfaceClass?.value).toBe(18);
    view.dispose();
    template.dispose();
  });
});

describe('run 5b slim twin lighting tail (source pins)', () => {
  it('the WGSL gates the slim tail relies on still exist', async () => {
    const { MARCH_BODY_LIGHT } = await import('./march.wgsl');
    expect(MARCH_BODY_LIGHT).toContain('select(lodCfg.x > 0.5, surfCfg.w > 0.0, k == 0)');
    expect(MARCH_BODY_LIGHT).toContain('if (wsOn || ssOn) {');
    expect(MARCH_BODY_LIGHT).toContain('if (probeCfg.x > 0.0) {');
    expect(MARCH_BODY_LIGHT).toContain('if (probeDynCfg.x > 0.0 || probeDynCfg.y > 0.0)');
    expect(MARCH_BODY_LIGHT).toMatch(/bounceCfg\.x == 0/);
  });
});

// Per-body data-texture width (2026-09-24): a body over BASE_PRIM_STRIDE
// flesh + bone gets a wider texture; everything at or under it keeps 128.
describe('per-body data texture width', () => {
  /** The zombie with `extra` copies of its last flesh prim appended to its
   *  last cluster — a stand-in for a dense character (fold order intact). */
  const widened = (extra: number) => {
    const last = body.prims[body.prims.length - 1]!;
    const clusters = body.clusters.map((c, i) =>
      i === body.clusters.length - 1 ? { ...c, count: c.count + extra } : c);
    return { ...body, prims: [...body.prims, ...Array.from({ length: extra }, () => ({ ...last }))], clusters };
  };
  const total = (b: typeof body) => b.prims.length + (b.bonePrims?.length ?? 0);

  it('keeps the shipped zombie on the 128-wide base texture', () => {
    expect(total(body)).toBeLessThanOrEqual(BASE_PRIM_STRIDE);
    const view = createZombieGpuView(body, {});
    expect((view.dataTexture as THREE.DataTexture).image.width).toBe(BASE_PRIM_STRIDE);
    view.dispose();
  });

  it('sizes a denser body at 192 and writes its tail prims into their own columns', () => {
    const wide = widened(BASE_PRIM_STRIDE + 20 - total(body));
    expect(total(wide)).toBe(BASE_PRIM_STRIDE + 20);
    const view = createZombieGpuView(wide, {});
    const tex = view.dataTexture as THREE.DataTexture;
    expect(tex.image.width).toBe(192);
    view.update(wide);
    // The LAST flesh prim sits past column 128 — a 128-wide texture would have
    // wrapped it into the next row. Its radius (primA.w) must be there.
    const data = tex.image.data as Float32Array;
    const col = wide.prims.length - 1;
    expect(col).toBeGreaterThanOrEqual(BASE_PRIM_STRIDE - (wide.bonePrims?.length ?? 0));
    expect(data[(ROW_PRIM_A * 192 + col) * 4 + 3]).toBeCloseTo(wide.prims[col]!.radius, 6);
    expect(view.uniforms.counts.value.x).toBe(wide.prims.length);
    view.dispose();
  });

  it('fails loudly when a body outgrows the texture it was created for', () => {
    const view = createZombieGpuView(body, {});
    const wide = widened(BASE_PRIM_STRIDE + 1 - total(body));
    expect(() => view.update(wide)).toThrow(/128-wide data texture/);
    view.dispose();
  });
});

describe('per-body data texture width — stride floor', () => {
  it('a view given stride: MAX_PRIMS takes any live-edited body up to the ceiling', () => {
    const view = createZombieGpuView(body, { stride: MAX_PRIMS });
    expect((view.dataTexture as THREE.DataTexture).image.width).toBe(MAX_PRIMS);
    view.dispose();
  });
});

describe('per-eye glow switch (melee head damage v2)', () => {
  it('defaults to both eyes on, radius 0.07 uv', () => {
    const view = createZombieGpuView(body, {});
    expect(view.uniforms.faceEyeMask.value.toArray().map(v => +v.toFixed(6))).toEqual([1, 1, 0.07, 0]);
    view.dispose();
  });
  it('setEyeGlow switches one eye and the view record carries it as an off flag', () => {
    const view = createZombieGpuView(body, {});
    view.setEyeGlow('L', false);
    expect(view.uniforms.faceEyeMask.value.x).toBe(0);
    expect(view.uniforms.faceEyeMask.value.y).toBe(1);
    const r = createCrowdRecords(1);
    writeViewRecord(r, 0, view.uniforms, new THREE.Vector3());
    expect(r.floats[REC_GORE * 4 + 1]).toBe(1);
    expect(r.floats[REC_GORE * 4 + 2]).toBe(0);
    expect(r.floats[REC_GORE * 4 + 3]).toBeCloseTo(0.07, 6);
    view.setEyeGlow('L', true);
    view.setEyeGlow('R', false);
    expect(view.uniforms.faceEyeMask.value.toArray().slice(0, 2)).toEqual([1, 0]);
    view.dispose();
  });
});
