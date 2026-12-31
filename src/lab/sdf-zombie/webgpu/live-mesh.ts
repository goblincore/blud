// src/lab/sdf-zombie/webgpu/live-mesh.ts
//
// Living enemies as meshes (?livemesh=0 off): converted like a dead body, from a copy of one pose, then bent
// to follow the body every frame. Notes: docs/dev-notes/2026-12-31-bending-mesh/.
import * as THREE from 'three/webgpu';
import { compute, instanceIndex, storage, uint, uniform, vec2, vec3, float, wgslFn } from 'three/tsl';
import type { CorpseKit, CorpseWorkshop } from './corpse-mesh-kit';
import { BAKE_WORDS } from './corpse-mesh.wgsl';
import { REC_ANCHOR_BAND, REC_NOISE_YAW, REC_VEC4S, REC_WIND_ALIVE } from './crowd-records';
import type { CrowdType } from './crowd-type';
import type { ZombieActor } from './game-actor';
import type { GameContext } from './game-context';
import { withPassLabel } from './gpu-pass-timing';
import { LIVE_BIND, LIVE_BODIES, LIVE_INDEX, LIVE_TYPES, LIVE_VERTS, liveBendText, POOL } from './live-mesh.wgsl';
import { LIVE_PRIMS, primPose, shapeOf, writeBindTable, writeMoves, type PrimPose } from './live-mesh-plan';
import { DATA_ROWS, ROW_PRIM_SHAPE } from './march/layout';
import { MAX_CORNERS, MAX_VERTS } from './corpse-mesh-kit';
import { buildSurfaceEntry } from './zombie-gpu/march-entries';

/** Seconds after a hit when a wound has its lasting shape: torn flesh rises and wobbles first (march/crown-flag.ts CROWN_MOTION). */
const SETTLED = 1.5;
/** Metres within which a body's points are nudged onto its surface. */
const NUDGE_WITHIN = 2.5;

interface Body { actor: ZombieActor; type: CrowdType; slot: number; pool: number; verts: number; bind: PrimPose[]; mesh: THREE.Mesh }

export function createLiveMeshes(ctx: GameContext, shop: CorpseWorkshop) {
  const { scene, camera, renderer } = ctx.boot.handle;
  const backend = renderer.backend as unknown as {
    device: GPUDevice; get(o: object): { buffer?: GPUBuffer }; createAttribute(a: object): void; createStorageAttribute(a: object): void; createIndexAttribute(a: object): void;
  };
  const count = LIVE_BODIES * LIVE_VERTS;
  const LIVE_CORNERS = LIVE_VERTS * 6 + 1536;
  const pool = new THREE.StorageBufferAttribute(new Uint32Array(POOL.size * 4), 4);
  const points = new THREE.StorageBufferAttribute(new Float32Array(count * 4), 4);
  const word0 = new THREE.StorageBufferAttribute(new Uint32Array(count * 4), 4);
  const words = new THREE.InterleavedBuffer(new Uint32Array(count * BAKE_WORDS * 4), BAKE_WORDS * 4);
  const attributes: Record<string, THREE.BufferAttribute | THREE.InterleavedBufferAttribute> = { position: points, bake0: word0 };
  for (let i = 1; i < BAKE_WORDS; i++) attributes[`bake${i}`] = new THREE.InterleavedBufferAttribute(words, 4, i * 4);
  for (const a of [pool, points, word0]) backend.createStorageAttribute(a);
  backend.createAttribute(attributes.bake1!);

  /** One geometry a pool slot, kept for good. three frees every buffer of a geometry it lets go, and these are shared. */
  const geometries = Array.from({ length: LIVE_BODIES }, () => {
    const g = new THREE.BufferGeometry();
    for (const [name, a] of Object.entries(attributes)) g.setAttribute(name, a as THREE.BufferAttribute);
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 2); // never culled; left out, three reads every point for one (16 ms)
    g.setIndex(new THREE.BufferAttribute(new Uint32Array(LIVE_CORNERS), 1));
    g.setDrawRange(0, 3);
    return g;
  });
  const meshes = new Map<string, THREE.Mesh>();
  const meshOf = (kit: CorpseKit, at: number, type: number) => {
    const key = `${at}/${type}`;
    let mesh = meshes.get(key);
    if (!mesh) {
      mesh = kit.meshOf(geometries[at]!, 0);
      for (const m of [mesh, mesh.children[0]!]) m.frustumCulled = false;
      meshes.set(key, mesh);
    }
    return mesh;
  };

  // ---- shared by all types: bind a finished conversion to its body
  const bindCfg = uniform(new THREE.Vector4()), origin = uniform(new THREE.Vector3());
  const poolNode = storage(pool, 'uvec4');
  const bindNode = compute(wgslFn(LIVE_BIND)({
    cfg: bindCfg, origin, id: uint(instanceIndex), verts: storage(shop.nets.cellPosAttr, 'float'),
    stored: storage(shop.stored, 'uvec4'), pool: poolNode, word0: storage(word0, 'uvec4'),
  } as never) as never, MAX_VERTS, [64]);
  const corners = uniform(0), base = uniform(0);
  const indexNode = compute(wgslFn(LIVE_INDEX)({
    soup: storage(shop.nets.soupAttr, 'vec4'), index: storage(shop.index, 'uint'), corners, base, i: instanceIndex,
  } as never), MAX_CORNERS, [64]);
  const run = (node: unknown, n: number) => { (node as { count: number }).count = n; renderer.compute(node as never); };

  // ---- one bend shader a type
  const bendEntry = buildSurfaceEntry(liveBendText(), 'compute');
  const eye = uniform(new THREE.Vector3()), still = new THREE.Matrix4();
  const benders = new Map<CrowdType, { node: unknown; cfg: { value: THREE.Vector4 }; index: number }>();
  const failed = new Set<CrowdType>();
  let nudges = 4, everywhere = false;

  const bodies = new Map<number, Body>();
  const free = new Set(Array.from({ length: LIVE_BODIES }, (_, i) => i));
  const moves = new Float32Array(POOL.tableStride * 4), moveBits = new Uint32Array(moves.buffer);
  const order = new Uint32Array(LIVE_BODIES * 4), bindTable = new Float32Array(LIVE_PRIMS * 5 * 4);
  let bent = 0, close = 0, cpu = 0;

  const rows = (t: CrowdType, slot: number, yaw: number) => (i: number) => primPose(t.atlas.texels, t.atlas.stride, slot * DATA_ROWS, i, yaw);
  const yawOf = (t: CrowdType, slot: number) => t.records.floats[(slot * REC_VEC4S + REC_NOISE_YAW) * 4 + 3]!;
  const write = (at: number, data: ArrayBufferView<ArrayBuffer>) => backend.device.queue.writeBuffer(backend.get(pool).buffer!, at * 16, data);

  return {
    has: (id: number) => bodies.has(id),
    shape: (a: ZombieActor, t: CrowdType, slot: number) => shapeOf(t.atlas.texels, t.atlas.stride, slot * DATA_ROWS, a.body.prims.length, t.atlas.sink(slot).woundLayout),
    room: () => free.size > 0,
    refusal: (a: ZombieActor) => a.body.prims.length > LIVE_PRIMS ? 'too many primitives to bend' : failed.has(a.crowd!.type) ? 'living shaders not ready' : null,
    setNudges(n: number, all = false) { nudges = n; everywhere = all; },
    stats: () => ({ bodies: [...bodies.keys()], bent, nudged: close, cpu: +cpu.toFixed(2), nudges }),

    /** Compile what this type needs. False if the browser rejected any of it. */
    async build(type: CrowdType, kit: CorpseKit, breathe: () => Promise<void>): Promise<boolean> {
      failed.add(type); // until it is done
      if (benders.size >= LIVE_TYPES) return false;
      const cfg = uniform(new THREE.Vector4(benders.size, nudges, 0, 0));
      const { call } = kit.marchCall(bendEntry, kit.crowdCfg, vec3(0, 0, 0),
        { bendCfg: cfg, id: uint(instanceIndex), pool: poolNode, points: storage(points, 'vec4'), word0: storage(word0, 'uvec4') },
        { screenUV: vec2(0.5, 0.5), camPos: eye, view: uniform(still), proj: uniform(still), near: float(0.1), far: float(100), capture() {} });
      const node = compute(call as never, LIVE_BODIES * LIVE_VERTS, [64]);
      await renderer.compileComputeAsync([node, bindNode, indexNode] as never);
      await breathe();
      const sample = meshOf(kit, 0, benders.size);
      const drawn = await ctx.render.sdfLayer.precompileInBackground(sample, scene, camera);
      if (!drawn || [node, bindNode, indexNode].some(kit.broken)) return false;
      benders.set(type, { node, cfg: cfg as never, index: benders.size });
      failed.delete(type);
      return true;
    },

    /** Copy the body as its slot holds it into a spare one, for the conversion to read while the body moves on. */
    freeze(type: CrowdType, slot: number): number {
      const ghost = type.reserveSlot();
      if (ghost < 0) return -1;
      const band = type.atlas.stride * DATA_ROWS * 4, rec = REC_VEC4S * 4, f = type.records.floats;
      type.atlas.texels.copyWithin(ghost * band, slot * band, (slot + 1) * band);
      const sink = type.atlas.sink(ghost), { maxWounds, metaRow } = sink.woundLayout, t = type.atlas.texels;
      // A mesh cannot grow a wound: make it as the wound ends up. The march has shown nearly all of that by now (WOUND_CALM).
      for (let i = 0; i < maxWounds; i++) { const age = (metaRow * type.atlas.stride + i) * 4 + 1; t[age] = Math.max(t[age]!, SETTLED); }
      sink.markDirty();
      f.copyWithin(ghost * rec, slot * rec, (slot + 1) * rec);
      f[ghost * rec + REC_ANCHOR_BAND * 4 + 3] = ghost * DATA_ROWS;
      f[ghost * rec + REC_WIND_ALIVE * 4 + 3] = 1;
      type.records.dirty = true;
      return ghost;
    },
    thaw(type: CrowdType, ghost: number) {
      const band = type.atlas.stride * DATA_ROWS * 4;
      type.atlas.texels.fill(0, ghost * band, (ghost + 1) * band); // the next body here must not inherit this one's wound caps
      type.records.alive(ghost, false);
      type.detach(ghost);
    },

    /** Take over a finished conversion made from `ghost`. */
    adopt(actor: ZombieActor, type: CrowdType, slot: number, ghost: number, kit: CorpseKit, centre: THREE.Vector3, verts: number, soup: number) {
      if (verts > LIVE_VERTS || soup > LIVE_CORNERS) return 'more points than a living mesh may have';
      const old = bodies.get(actor.id), at = old?.pool ?? [...free][0];
      if (at === undefined) return 'no room';
      const prims = actor.body.prims, pose = rows(type, ghost, yawOf(type, ghost));
      writeBindTable(bindTable, type.atlas.texels, type.atlas.stride, ghost * DATA_ROWS, ROW_PRIM_SHAPE, prims as never);
      write(POOL.bind, bindTable);
      bindCfg.value.set(verts, at, prims.length, MAX_VERTS * 3);
      origin.value.copy(centre);
      run(bindNode, verts);
      corners.value = soup; base.value = at * LIVE_VERTS;
      run(indexNode, soup);
      const geometry = geometries[at]!, index = geometry.index!;
      geometry.setDrawRange(0, soup);
      if (!backend.get(index).buffer) backend.createIndexAttribute(index);
      const encoder = backend.device.createCommandEncoder({ label: 'live-mesh copy' }), stride = BAKE_WORDS * 16;
      encoder.copyBufferToBuffer(backend.get(shop.index).buffer!, 0, backend.get(index).buffer!, 0, soup * 4);
      encoder.copyBufferToBuffer(backend.get(shop.stored).buffer!, 0, backend.get(words).buffer!, at * LIVE_VERTS * stride, verts * stride);
      backend.device.queue.submit([encoder.finish()]);
      free.delete(at);
      if (old) scene.remove(old.mesh);
      const mesh = meshOf(kit, at, benders.get(type)!.index);
      mesh.userData.slot = slot;
      mesh.visible = false;
      scene.add(mesh);
      bodies.set(actor.id, { actor, type, slot, pool: at, verts, bind: prims.map((_, i) => pose(i)), mesh });
      return null;
    },

    /** Triangles pulled out of shape since the mesh was made (a side both 3 times its length and over 4 cm), for finding
     *  skin that fused in the bind pose: how many, their area in cm2, and where they are by the parts they join. */
    async stretch(id: number) {
      const b = bodies.get(id);
      if (!b) return null;
      const from = b.pool * LIVE_VERTS, index = geometries[b.pool]!.index!, n = geometries[b.pool]!.drawRange.count;
      const [rest, now, tri] = await Promise.all([
        renderer.getArrayBufferAsync(pool, null, from * 32, b.verts * 32), renderer.getArrayBufferAsync(points, null, from * 16, b.verts * 16),
        renderer.getArrayBufferAsync(index as never, null, 0, n * 4)]) as ArrayBuffer[];
      const r = new Float32Array(rest!), bits = new Uint32Array(rest!), p = new Float32Array(now!), t = new Uint32Array(tri!);
      const where: Record<string, number> = {};
      let count = 0, area = 0;
      const side = (v: Float32Array, i: number, j: number, w: number) => Math.hypot(v[i * w]! - v[j * w]!, v[i * w + 1]! - v[j * w + 1]!, v[i * w + 2]! - v[j * w + 2]!);
      for (let k = 0; k < n; k += 3) {
        const v = [t[k]! - from, t[k + 1]! - from, t[k + 2]! - from] as const;
        const l = [0, 1, 2].map(e => side(p, v[e]!, v[(e + 1) % 3]!, 4));
        if (![0, 1, 2].some(e => l[e]! > 0.04 && l[e]! > 3 * side(r, v[e]!, v[(e + 1) % 3]!, 8))) continue;
        const s = (l[0]! + l[1]! + l[2]!) / 2;
        count++;
        area += Math.sqrt(Math.max(0, s * (s - l[0]!) * (s - l[1]!) * (s - l[2]!))) * 1e4;
        const names = [...new Set(v.map(i => b.actor.body.prims[bits[i * 8 + 3]! & 255]!.bone))].sort().join('+');
        where[names] = (where[names] ?? 0) + 1;
      }
      return { count, area: Math.round(area), where };
    },

    release(id: number) {
      const b = bodies.get(id);
      if (!b) return;
      bodies.delete(id);
      free.add(b.pool);
      scene.remove(b.mesh);
    },

    /** Pose every drawn body's mesh. After the crowds synced, before anything draws. */
    bend(drawn: ReadonlySet<ZombieActor>, unmarched: ReadonlySet<number>) {
      const t0 = performance.now(), byType = new Map<CrowdType, Body[]>();
      bent = close = 0;
      for (const b of bodies.values()) {
        b.mesh.visible = drawn.has(b.actor) && unmarched.has(b.actor.id);
        if (!b.mesh.visible) continue;
        const list = byType.get(b.type) ?? [];
        list.push(b);
        byType.set(b.type, list);
        const c = b.actor.view.object.position, near = Math.hypot(c.x - camera.position.x, c.z - camera.position.z) < NUDGE_WITHIN;
        moveBits.set([b.actor.view.getTileGroups().length, b.slot, b.verts, near || everywhere ? 1 : 0], 0);
        if (near) close++;
        writeMoves(moves, 4, b.bind, rows(b.type, b.slot, yawOf(b.type, b.slot)));
        write(POOL.table + b.pool * POOL.tableStride, moves);
        bent++;
      }
      eye.value.copy(camera.position);
      for (const [type, list] of byType) {
        const { node, cfg, index } = benders.get(type)!;
        type.atlas.flush(undefined, new Set(list.map(b => b.slot)));
        type.records.flush();
        list.forEach((b, i) => { order[i * 4] = b.pool; });
        write(POOL.order + index * LIVE_BODIES, order);
        cfg.value.y = nudges;
        cfg.value.z = everywhere ? 1 : 0;
        withPassLabel('compute:live-mesh', () => run(node, list.length * LIVE_VERTS));
      }
      cpu = cpu * 0.95 + (performance.now() - t0) * 0.05;
    },
  };
}
export type LiveMeshes = ReturnType<typeof createLiveMeshes>;
