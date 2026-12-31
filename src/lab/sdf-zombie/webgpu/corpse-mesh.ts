// src/lab/sdf-zombie/webgpu/corpse-mesh.ts
//
// Draw dead bodies as triangle meshes made on the GPU, instead of marching them, once they lie still.
//
// A mesh sits on SDF_LAYER and lands in the march target with the colour, depth and alpha a marched body writes, so
// the upscaler, the composite and the SD skin pass cannot tell them apart. A conversion runs in small slices, one body
// at a time; a body that changes goes back to the march in the same frame. ?corpsemesh=0 turns it off.
// Notes: docs/dev-notes/2026-12-31-gpu-corpse-mesh/.
import * as THREE from 'three/webgpu';
import { createCorpseKit, createCorpseWorkshop, emptyBody, fillBody, GRID_LIMITS, type CorpseKit, type CorpseWorkshop } from './corpse-mesh-kit';
import { extractionFault, groupBounds, poseKey } from './corpse-mesh-plan';
import { createCorpseQueue, type CorpseState } from './corpse-mesh-queue';
import { corpseMeshes } from './corpse-mesh-state';
import { CORPSE_OUTSET } from './corpse-mesh.wgsl';
import type { CrowdType } from './crowd-type';
import type { ZombieActor } from './game-actor';
import type { GameContext } from './game-context';
import { withPassLabel } from './gpu-pass-timing';
import { FLESH_LAYER, LIVE_FLESH } from './march/flesh-net-flag';
import { meshWalkEligible } from './march/lean-walk.wgsl';
import { TILE_MAX_ENTRIES } from './tile-cull';
import { fleshMode } from './zombie-gpu/frame-controls';

/** Metres a cell. */
const CELL = 0.014;
/** The extractor lands vertices at this share of its band (surface-nets.wgsl.ts). */
const VERT_PULL_TARGET = 0.6;
/** The block test's allowance for groups whose field under-reports distance. */
const MIN_DISTORT = 1.7;
/** A quad without a corner is a hole where the block test skipped a live block: search again this much wider, once. */
const RETRY_DISTORT = 2;
/** Work a frame may take on: grid blocks searched, or vertices shaded. */
export const SLICE = { blocks: 1024, verts: 2048 };

interface Shown { actor: ZombieActor; type: CrowdType; slot: number; mesh: THREE.Mesh }
interface Job {
  id: number; actor: ZombieActor; type: CrowdType; slot: number; kit: CorpseKit;
  centre: THREE.Vector3; half: THREE.Vector3; distort: number;
  phase: 'start' | 'search' | 'wait' | 'shade' | 'dead';
  retried: boolean; blocks: number; at: number; verts: number; corners: number; frames: number;
}

export function createCorpseMeshes(ctx: GameContext) {
  const { scene, camera, renderer } = ctx.boot.handle;
  const queue = createCorpseQueue();
  const kits = new Map<CrowdType, CorpseKit | 'building' | 'failed'>();
  const shown = new Map<number, Shown>();
  const refused = new Map<string, number>();
  /** Settled bodies in the world, and types with one still waiting for their shaders. */
  let dead = 0;
  const wanted = new Set<CrowdType>();
  let shop: CorpseWorkshop | null = null, building = false, job: Job | null = null, enabled = true, wasActive = false;
  let last = performance.now(), converted = 0, frames = 0;
  const breathe = () => new Promise<void>(r => setTimeout(r, 50));

  function refusal(a: ZombieActor): string | null {
    if (!a.crowd) return 'not drawn by a crowd';
    if (!meshWalkEligible(a.crowd.type.records.floats, [a.crowd.slot])) return 'melting or split open';
    // Fire changes the skin without touching the body: wait it out, so the soot is baked at its final value.
    const fire = ctx.vfx.burning.registry.get(a);
    if (fire && (fire.burn > 0 || fire.dying)) return 'burning';
    if (a.crowd.type.uniforms.woundCfg2.value.z !== 0) return 'shell displacement is on';
    if (a.view.getTileGroups().length > TILE_MAX_ENTRIES) return 'too many groups';
    return null;
  }

  /** Off while a frame has to repeat exactly (demoHold), and with a flesh look fixed by the address, which the bake lacks. */
  function offReason(): string | null {
    if (!enabled) return 'switched off';
    if (ctx.demo.hold) return 'a replay is running';
    if (!ctx.crowd.on) return 'the crowd renderer is off';
    if (FLESH_LAYER && !LIVE_FLESH) return 'the flesh shader is fixed by the address';
    return null;
  }
  const active = () => offReason() === null;

  function remove(id: number) {
    if (job?.id === id) { job.phase = 'dead'; job = null; }
    const s = shown.get(id);
    if (!s) return;
    shown.delete(id);
    corpseMeshes.hidden.delete(id);
    scene.remove(s.mesh);
    s.mesh.geometry.dispose();
  }

  function clear() {
    for (const id of [...shown.keys()]) remove(id);
    if (job) remove(job.id);
    queue.clear();
  }

  /** Before the crowds sync, so a body that changed marches again in this very frame. */
  function check() {
    const now = performance.now(), dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    // One owner per body: while this runs, the older worker-made soldier mesh (soldier-corpse-bake.ts) stands down.
    if (active() !== wasActive) { wasActive = active(); ctx.world.soldierCorpses?.setEnabled(!wasActive); }
    if (!wasActive) { if (shown.size || job) clear(); return; }
    const drawn = new Set(ctx.render.drawnActors);
    const bodies: CorpseState[] = [];
    refused.clear();
    wanted.clear();
    dead = 0;
    const count = (why: string) => refused.set(why, (refused.get(why) ?? 0) + 1);
    for (const a of ctx.world.actors) {
      if (a.debug().phase !== 'settled') continue;
      dead++;
      const why = refusal(a), kit = a.crowd && kits.get(a.crowd.type);
      const built = typeof kit === 'object';
      if (why) count(why);
      else if (!built) { count(kit === 'failed' ? 'shaders failed' : 'waiting for shaders'); wanted.add(a.crowd!.type); }
      else if (!drawn.has(a) && !shown.has(a.id)) count('out of view');
      const points = a.rigJoints().points, p = points[0]!;
      bodies.push({
        id: a.id, key: `${fleshMode?.value ?? 0}/${a.damageRevision()}/${poseKey(points)}`, eligible: why === null, ready: built && drawn.has(a),
        distance: Math.hypot(p[0] - camera.position.x, p[1] - camera.position.y, p[2] - camera.position.z),
      });
    }
    const { drop, next } = queue.update(bodies, dt);
    for (const id of drop) remove(id);
    const depthFirst = (fleshMode?.value ?? 0) > 2; // the two networks cost more a pixel than drawing the mesh twice
    for (const s of shown.values()) { s.mesh.visible = drawn.has(s.actor); s.mesh.children[0]!.visible = depthFirst; }
    if (next !== null) begin(ctx.world.actors.find(a => a.id === next)!);
  }

  function begin(actor: ZombieActor) {
    const { type, slot } = actor.crowd!;
    const kit = kits.get(type);
    if (typeof kit !== 'object') return;
    const groups = actor.view.getTileGroups(), b = groupBounds(groups, 0.02 + CORPSE_OUTSET);
    job = {
      id: actor.id, actor, type, slot, kit, centre: new THREE.Vector3(...b.centre), half: new THREE.Vector3(...b.half),
      distort: Math.max(MIN_DISTORT, ...groups.map(g => g.distort)),
      phase: 'start', retried: false, blocks: 0, at: 0, verts: 0, corners: 0, frames: 0,
    };
    kit.bakeCfg.value.x = groups.length;
    queue.start(actor.id);
  }

  function fail(j: Job, why: string) {
    console.warn(`[corpse-mesh] body ${j.id} stays marched: ${why}`);
    j.phase = 'dead';
    job = null;
    queue.finish(false);
  }

  /** One frame's slice of the running conversion. */
  function work(j: Job) {
    j.frames++;
    const { kit } = j;
    if (j.phase === 'start') {
      // A crowd uploads only the bodies it draws; make sure of this one.
      j.type.atlas.flush(undefined, new Set([j.slot]));
      kit.slotCfg.value.z = kit.bakeCfg.value.z = j.slot;
      kit.origin.value.copy(j.centre);
      const run = kit.nets.begin(j.centre, j.half, j.centre, CELL, CORPSE_OUTSET / VERT_PULL_TARGET, j.distort);
      if (run.grid.clamped) { fail(j, 'larger than the grid'); return; }
      j.blocks = run.blockCount;
      j.phase = 'search';
    }
    if (j.phase === 'search') {
      const n = Math.min(SLICE.blocks, j.blocks - j.at);
      kit.nets.blocks(renderer, j.at, n);
      j.at += n;
      if (j.at < j.blocks) return;
      kit.nets.finish(renderer);
      j.phase = 'wait';
      kit.nets.readMeta(renderer).then((meta) => {
        if (j.phase !== 'wait') return;
        if (meta[3]! > 0 && !j.retried) { j.retried = true; j.distort *= RETRY_DISTORT; j.at = 0; j.phase = 'start'; return; }
        const fault = extractionFault(meta);
        if (fault) { fail(j, fault); return; }
        j.verts = meta[1]!; j.corners = meta[2]!; j.at = 0;
        kit.bakeCfg.value.y = j.verts;
        j.phase = 'shade';
      }, (err: Error) => { if (j.phase === 'wait') fail(j, err.message); });
      return;
    }
    if (j.phase !== 'shade') return;
    if (j.at < j.verts) {
      const n = Math.min(SLICE.verts, j.verts - j.at);
      kit.bake(j.at, n);
      j.at += n;
      return;
    }
    kit.index(j.corners);
    const body = emptyBody(j.verts, j.corners);
    fillBody(renderer, shop!, body);
    body.geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), j.half.length());
    const mesh = kit.meshOf(body.geometry, j.slot);
    mesh.position.copy(j.centre);
    mesh.updateMatrixWorld();
    scene.add(mesh);
    shown.set(j.id, { actor: j.actor, type: j.type, slot: j.slot, mesh });
    corpseMeshes.hidden.add(j.id); // from the next frame: this frame's march is already set up
    mesh.visible = false;
    converted++;
    frames = j.frames;
    job = null;
    queue.finish(true);
  }

  /** Build the shaders of one waiting type, off to the side. */
  function prepare() {
    if (building) return;
    const t = [...wanted, ...ctx.crowd.types.values()].find(k => !kits.has(k));
    if (!t) return;
    building = true;
    kits.set(t, 'building');
    void (async () => {
      await breathe();
      shop ??= createCorpseWorkshop();
      await breathe();
      const kit = createCorpseKit(ctx, t, shop);
      const ok = await kit.build(breathe);
      if (!ok) kit.dispose();
      kits.set(t, ok ? kit : 'failed');
    })().catch((err: unknown) => { console.warn('[corpse-mesh] shaders did not build', err); kits.set(t, 'failed'); })
      .finally(() => { building = false; });
  }

  /** After the crowds synced. */
  function beforeDraw() {
    if (!active()) return;
    if (ctx.boot.warmBackground?.isReady('crowd') ?? true) prepare();
    if (job) {
      const j = job;
      try { withPassLabel('compute:corpse-mesh', () => work(j)); } catch (err) { fail(j, String(err)); }
    }
    // A mesh is lit from its body's own record (lights, flash), which a crowd uploads only when it draws something.
    for (const s of shown.values()) s.type.records.flush();
  }

  corpseMeshes.check = check;
  corpseMeshes.beforeDraw = beforeDraw;
  return {
    setEnabled(on: boolean) { enabled = on; },
    stats: () => ({
      enabled, active: active(), meshes: [...shown.keys()], converting: job?.id ?? null, converted, lastFrames: frames,
      triangles: [...shown.values()].reduce((n, s) => n + s.mesh.geometry.index!.count / 3, 0),
      kits: [...kits.values()].map(k => typeof k === 'object' ? 'ready' : k), refused: Object.fromEntries(refused), limits: GRID_LIMITS, dead, off: offReason(),
    }),
  };
}
