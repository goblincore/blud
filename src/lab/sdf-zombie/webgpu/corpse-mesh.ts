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
import { createLiveMeshes, type LiveMeshes } from './live-mesh';
import { wantsMarch } from './live-mesh-plan';
import { createCrowdGate, showsMesh, unwatched } from './live-mesh-switch';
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
/** Seconds a living body must keep its limbs before it is meshed. */
const LIVE_CALM = 0.05;
/** The same for a wounded one. The torn flesh of a new wound springs up and settles for about a second (CROWN_MOTION), which only
 *  the march shows: a hit body is marched from that frame on, and a mesh takes over when nothing moves any more. */
const WOUND_CALM = 0.7;
/** Work a frame may take on: grid blocks searched, or vertices shaded. */
export const SLICE = { blocks: 1024, verts: 2048 };

interface Shown { actor: ZombieActor; type: CrowdType; slot: number; mesh: THREE.Mesh }
interface Job {
  id: number; actor: ZombieActor; type: CrowdType; slot: number; kit: CorpseKit;
  /** The slot the conversion reads: the body's own, or a living body's frozen copy. */
  from: number; living: boolean;
  centre: THREE.Vector3; half: THREE.Vector3; distort: number;
  phase: 'start' | 'search' | 'wait' | 'shade' | 'dead';
  retried: boolean; blocks: number; at: number; verts: number; corners: number; frames: number;
}

/** `living`: also mesh enemies that are still up, bent to follow them (live-mesh.ts). */
export function createCorpseMeshes(ctx: GameContext, living: { cell: number; crowd?: number; forced?: boolean } | null = null) {
  const { scene, camera, renderer } = ctx.boot.handle;
  const queue = createCorpseQueue();
  const kits = new Map<CrowdType, CorpseKit | 'building' | 'failed'>();
  const shown = new Map<number, Shown>();
  const refused = new Map<string, number>();
  /** Settled bodies in the world, and types with one still waiting for their shaders. */
  let dead = 0;
  const wanted = new Set<CrowdType>();
  let live: LiveMeshes | null = null, alive = 0;
  let shop: CorpseWorkshop | null = null, building = false, job: Job | null = null, enabled = true, showLiving = true, wasActive = false;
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

  /** Living bodies marched for their shape (live-mesh-plan.ts wantsMarch), and whether that rule is on. */
  const close = new Set<number>();
  /** Living bodies whose mesh is on screen. One can be finished and wait: it takes over when nobody looks (live-mesh-switch.ts). */
  const showing = new Set<number>();
  const crowd = createCrowdGate(living?.crowd), aim = new THREE.Vector3(), lastAim = new THREE.Vector3();
  /** The last changes between mesh and march, and why each was allowed: for tests. */
  const switches: object[] = [];
  let mix = true, turned = 0, over = 0;
  function upClose(a: ZombieActor): boolean {
    const wounds = [...a.wounds(), ...a.bakedWounds()], p = a.rigJoints().points[0]!;
    const yes = wantsMarch({
      distance: Math.hypot(p[0] - camera.position.x, p[2] - camera.position.z), wounds: wounds.length,
      sawn: wounds.some(w => w.sawn), cutting: wounds.some(w => w.live), sawOut: ctx.weapon.slotState.live === 'chainsaw', marched: close.has(a.id), tilted: !!a.boundRig().rig.tilt,
    });
    if (yes) close.add(a.id); else close.delete(a.id);
    return yes;
  }

  function liveRefusal(a: ZombieActor): string | null {
    if ((fleshMode?.value ?? 0) !== 0) return 'a flesh shader is on';
    if (!a.ownShape()) return 'coming apart';
    return live?.refusal(a) ?? null;
  }

  /** Off while a frame has to repeat exactly (demoHold), and with a flesh look fixed by the address, which the bake lacks. */
  function offReason(): string | null {
    if (!enabled) return 'switched off';
    if (ctx.demo.hold && !living?.forced) return 'a replay is running';
    if (!ctx.crowd.on) return 'the crowd renderer is off';
    if (FLESH_LAYER && !LIVE_FLESH) return 'the flesh shader is fixed by the address';
    return null;
  }
  const active = () => offReason() === null;

  const thaw = (j: Job) => { if (j.living && j.from !== j.slot) live!.thaw(j.type, j.from); };

  function remove(id: number) {
    if (job?.id === id) { job.phase = 'dead'; thaw(job); job = null; }
    if (live?.has(id)) { live.release(id); showing.delete(id); corpseMeshes.hidden.delete(id); }
    const s = shown.get(id);
    if (!s) return;
    shown.delete(id);
    corpseMeshes.hidden.delete(id);
    scene.remove(s.mesh);
    s.mesh.geometry.dispose();
  }

  function clear() {
    for (const id of [...shown.keys()]) remove(id);
    for (const id of live?.stats().bodies ?? []) remove(id);
    if (job) remove(job.id);
    queue.clear();
  }

  /** Before the crowds sync, so a body that changed marches again in this very frame. */
  function check() {
    const now = performance.now(), dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    for (const id of close) if (!ctx.world.actors.some(a => a.id === id)) close.delete(id);
    // One owner per body: while this runs, the older worker-made soldier mesh (soldier-corpse-bake.ts) stands down.
    if (active() !== wasActive) { wasActive = active(); ctx.world.soldierCorpses?.setEnabled(!wasActive); }
    if (!wasActive) { if (shown.size || job || live?.stats().bodies.length) clear(); return; }
    const drawn = new Set(ctx.render.drawnActors);
    const bodies: CorpseState[] = [];
    camera.getWorldDirection(aim);
    // Over about 0.1 s: a short frame can carry a long frame's turn.
    const fade = Math.exp(-dt / 0.1);
    turned = turned * fade + aim.angleTo(lastAim); over = over * fade + dt;
    const turn = over > 0 ? turned / over : 0;
    lastAim.copy(aim);
    const crowded = !mix || (living !== null && crowd.update(ctx.render.drawnActors.reduce((n, a) => n + (a.debug().phase === 'standing' ? 1 : 0), 0), dt));
    refused.clear();
    wanted.clear();
    dead = alive = 0;
    const count = (why: string) => refused.set(why, (refused.get(why) ?? 0) + 1);
    for (const a of ctx.world.actors) {
      const up = a.debug().phase !== 'settled';
      if (up && !living) continue;
      if (up) alive++; else dead++;
      const why = refusal(a) ?? (up ? liveRefusal(a) : null), kit = a.crowd && kits.get(a.crowd.type);
      const built = typeof kit === 'object';
      // Held, not refused: a mesh it already has stays good, out of sight.
      const near = up && why === null && mix && upClose(a), held = up && (near || !crowded);
      if (why) count(why);
      else if (!built) { count(kit === 'failed' ? 'shaders failed' : 'waiting for shaders'); wanted.add(a.crowd!.type); }
      else if (!drawn.has(a) && !shown.has(a.id) && !live?.has(a.id)) count('out of view');
      else if (up && !live?.has(a.id) && job?.type !== a.crowd!.type && !a.crowd!.type.hasFreeSlot()) count('no spare slot');
      else if (held) count(near ? 'wounded up close' : 'no crowd');
      const points = a.rigJoints().points, p = points[0]!, look = fleshMode?.value ?? 0, hurt = a.damageRevision();
      bodies.push({
        id: a.id, eligible: why === null, ready: built && drawn.has(a) && (!up || (!held && live?.room() === true)),
        key: up ? `${look}/up/${hurt}/${a.crowd && live ? live.shape(a, a.crowd.type, a.crowd.slot) : ''}/${a.body.prims.reduce((n, q) => n + (q.dead ? 1 : 0), 0)}`
          : `${look}/${hurt}/${poseKey(points)}`,
        calm: !up ? undefined : hurt > 0 ? WOUND_CALM : LIVE_CALM,
        distance: Math.hypot(p[0] - camera.position.x, p[1] - camera.position.y, p[2] - camera.position.z),
      });
    }
    const { drop, next } = queue.update(bodies, dt);
    for (const id of drop) remove(id);
    if (live) for (const a of ctx.world.actors) {
      if (!live.has(a.id)) continue;
      const p = a.rigJoints().points[0]!;
      const on = showsMesh({
        shown: showing.has(a.id), needsMarch: mix && close.has(a.id), crowded,
        unwatched: !mix || unwatched({ drawn: drawn.has(a), x: p[0] - camera.position.x, z: p[2] - camera.position.z, aimX: aim.x, aimZ: aim.z, turn }),
      });
      if (on !== showing.has(a.id)) switches.push({ id: a.id, mesh: on, drawn: drawn.has(a), near: close.has(a.id), turn: +turn.toFixed(2), x: p[0] - camera.position.x, z: p[2] - camera.position.z, aim: Math.atan2(aim.x, aim.z), at: Math.round(now) }), switches.splice(0, switches.length - 40);
      if (on) showing.add(a.id); else { showing.delete(a.id); if (crowded && !close.has(a.id)) count('watched'); }
      if (on && showLiving) corpseMeshes.hidden.add(a.id); else corpseMeshes.hidden.delete(a.id);
    }
    const depthFirst = (fleshMode?.value ?? 0) > 2; // the two networks cost more a pixel than drawing the mesh twice
    for (const s of shown.values()) { s.mesh.visible = drawn.has(s.actor); s.mesh.children[0]!.visible = depthFirst; }
    if (next !== null) begin(ctx.world.actors.find(a => a.id === next)!);
  }

  function begin(actor: ZombieActor) {
    const { type, slot } = actor.crowd!;
    const kit = kits.get(type);
    if (typeof kit !== 'object') return;
    const up = actor.debug().phase !== 'settled';
    let from = up ? -1 : slot, groups = actor.view.getTileGroups();
    // A living body converts from its rest pose, where no two parts touch: skin that meets in the pose it is made in stays
    // joined for good (a head thrown back onto the shoulders came up again without a neck).
    if (up) actor.inRestPose(() => { from = live!.freeze(type, slot); groups = actor.view.getTileGroups(); });
    if (from < 0) { queue.later(actor.id); return; }
    const b = groupBounds(groups, 0.02 + CORPSE_OUTSET);
    job = {
      id: actor.id, actor, type, slot, kit, from, living: up, centre: new THREE.Vector3(...b.centre), half: new THREE.Vector3(...b.half),
      distort: Math.max(MIN_DISTORT, ...groups.map(g => g.distort)),
      phase: 'start', retried: false, blocks: 0, at: 0, verts: 0, corners: 0, frames: 0,
    };
    kit.bakeCfg.value.x = groups.length;
    queue.start(actor.id);
  }

  function fail(j: Job, why: string) {
    console.warn(`[corpse-mesh] body ${j.id} stays marched: ${why}`);
    j.phase = 'dead';
    thaw(j);
    job = null;
    queue.finish(false);
  }

  /** One frame's slice of the running conversion. */
  function work(j: Job) {
    j.frames++;
    const { kit } = j;
    if (j.phase === 'start') {
      // A crowd uploads only the bodies it draws; make sure of this one.
      j.type.atlas.flush(undefined, new Set([j.from]));
      kit.slotCfg.value.z = kit.bakeCfg.value.z = j.from;
      kit.origin.value.copy(j.centre);
      const run = kit.nets.begin(j.centre, j.half, j.centre, j.living ? living!.cell : CELL, CORPSE_OUTSET / VERT_PULL_TARGET, j.distort);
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
    if (j.living) {
      const why = live!.adopt(j.actor, j.type, j.slot, j.from, kit, j.centre, j.verts, j.corners);
      if (why) { fail(j, why); return; }
      thaw(j);
      done(j);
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
    mesh.visible = false;
    done(j);
  }

  function done(j: Job) {
    if (!j.living) corpseMeshes.hidden.add(j.id); // from the next frame: this frame's march is already set up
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
      if (living) live ??= createLiveMeshes(ctx, shop);
      const ok = await kit.build(breathe);
      // The dead of this type keep their meshes if this one fails.
      if (ok && live && !await live.build(t, kit, breathe)) console.warn('[corpse-mesh] living meshes did not build for a type');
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
    // After the conversion's slice: a mesh that replaces another is posed in the frame it arrives.
    if (live) live.bend(new Set(showLiving ? ctx.render.drawnActors : []), corpseMeshes.hidden);
    // A mesh is lit from its body's own record (lights, flash), which a crowd uploads only when it draws something.
    for (const s of shown.values()) s.type.records.flush();
  }

  corpseMeshes.check = check;
  corpseMeshes.beforeDraw = beforeDraw;
  return {
    setEnabled(on: boolean) { enabled = on; },
    setNudges: (n: number, all?: boolean) => live?.setNudges(n, all),
    /** Off: every living body is a mesh, whatever it looks like and whoever looks. */
    setMix(on: boolean) { mix = on; },
    /** Living enemies in view before any becomes a mesh; 0 = always. */
    setCrowd(n: number) { crowd.setOn(n); },
    stretch: async (id: number) => await live?.stretch(id) ?? null,
    /** March the living again without giving up their meshes, to compare one pose both ways. */
    showLiving(on: boolean) { showLiving = on; },
    stats: () => ({
      enabled, active: active(), meshes: [...shown.keys()], converting: job?.id ?? null, converted, lastFrames: frames,
      triangles: [...shown.values()].reduce((n, s) => n + s.mesh.geometry.index!.count / 3, 0),
      kits: [...kits.values()].map(k => typeof k === 'object' ? 'ready' : k), refused: Object.fromEntries(refused), limits: GRID_LIMITS, dead, off: offReason(), living: living ? { ...live?.stats(), alive, shown: showLiving, showing: [...showing], crowded: crowd.crowded(), crowd: crowd.limit(), switches } : null,
    }),
  };
}
