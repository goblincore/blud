// src/lab/sdf-zombie/webgpu/game-blood-setup.ts
//
// Create the blood simulation, then connect its views and sever callbacks after goo and panel setup.

import type { ZombieActor } from './game-actor';
import type { Wound } from '../damage';
import type { Droplet } from '../blood-sim';
import { createBloodSim } from '../blood-sim';
import { BleedRegistry } from '../bleed-registry';
import type { GutChain } from '../entrails';
import { createBloodView } from './blood-view-gpu';
import { createSurfaceBloodView } from './surface-blood-view';
import { makeChunk } from '../gib-chunks';
import { chunkExtent } from '../extent';
import type { ChunkGpuView } from './zombie-gpu';
import { createMeatGib } from './game-meat-gib';
import { createKitEye } from './game-kit-eye';
import { createKitPrewarm } from './game-kit-prewarm';
import { createLevelPrewarm } from './game-level-prewarm';
import { spawnMeshGib } from './game-mesh-gibs';
import { primsLongAxis } from './game-gib-spawn';
import { registerBleed } from './game-bleed';
import { withCtx } from './game-context';
import { actorSpawnCentre } from './game-hit-trace';
import { createPieceView, dressPieceView, spawnChunkPiece } from './game-chunk-pieces';
import { applyInitialGooVisibility } from './game-render-goo';
import type { GameContext } from './game-context';
import { lightingRoomIdAt } from './game-level-rooms';

export function setupBlood(ctx: GameContext): void {
  const { scene } = ctx.boot.handle;
  const roomIdAt = withCtx(ctx, lightingRoomIdAt);
  // BLEED (bleeding-wounds spec, 2026-08-31). Wounds ooze/spurt/gush per
  // calibre; flying chunks trail droplets; everything settles into floor
  // splats. The pure sim lives in blood-sim.ts, the ledger in
  // bleed-registry.ts; this block owns anchors + the seeded stream.
  // Ships ON (it is the feature); __sdfGame.setBleed(false) is the off
  // gate, and OFF must be pixel-identical to the pre-feature page.
  // -----------------------------------------------------------------------
  ctx.vfx.bloodSim = createBloodSim();
  ctx.vfx.surfaceBlood = createSurfaceBloodView({
    scene, level: ctx.world.levelGroup, pieces: ctx.world.surfacePieces, sim: ctx.vfx.bloodSim, renderer: ctx.boot.handle.renderer,
    roomFor: mesh => typeof mesh.userData.room === 'number' ? mesh.userData.room : roomIdAt(mesh.position.x, mesh.position.z),
    lightsFor: mesh => ctx.world.levelLightLists.get(typeof mesh.userData.room === 'number' ? mesh.userData.room : roomIdAt(mesh.position.x, mesh.position.z)) ?? null,
    // BLOOD PAINT (phase A): floor landings baked into a texture. The renderer has finished init() above
    // (createLabRenderer), so the paint view's tile budget is clamped to the real device limit.
    paint: new URLSearchParams(location.search).get('bloodpaint') === '0' ? false
      : { initialLayers: ((n: number) => (Number.isFinite(n) && n >= 1 ? n : undefined))(
        Math.floor(Number(new URLSearchParams(location.search).get('bloodpaintlayers') ?? NaN))) },
  });
  // ON by default since 2026-12-08 (owner: all blood fx default on this branch); ?surfaceblood=0 turns it off.
  ctx.vfx.surfaceBlood.setEnabled(new URLSearchParams(location.search).get('surfaceblood') !== '0');
  ctx.boot.deferredApi?.router.register(ctx.vfx.surfaceBlood.group, 'forward');
  import.meta.hot?.dispose(() => ctx.vfx.surfaceBlood?.dispose());
  ctx.vfx.bleed = new BleedRegistry();

  // -----------------------------------------------------------------------
  // STABLE EMITTER STREAM IDS (blood-connections provenance, 2026-09-13).
  // blood-connections only ever fuses droplets that share a stream tag, so
  // the tag must be a real emitter identity — never a proximity guess.
  //
  // A wound's id is ALLOCATED ONCE (WeakMap on the wound reference the
  // registry stores) and reused by every per-frame droplet and its impact
  // gout, so two adjacent wounds are always two streams. Trail droplets take
  // a namespaced chunk id. Nothing here rolls an RNG and stepBlood never
  // reads `stream`, so the shipped physics is bit-identical.
  // -----------------------------------------------------------------------
  ctx.boot.nextEmitterStream = 1;
  ctx.vfx.woundStreamIds = new WeakMap<Wound, number>();
}

export function connectBloodViews(ctx: GameContext): void {
  const { scene } = ctx.boot.handle;
  const roomIdAt = withCtx(ctx, lightingRoomIdAt);
  // The lab's droplet renderer, game-tuned: depth-WRITING cutout droplets
  // (the SDF composite's depth test then occludes droplets both ways — see
  // BloodViewOpts.dropletDepthWrite) at sim size (the lab's 0.45 is close-
  // camera compensation; BLOOD_TRAIL.size is already game-camera tuned).
  // Splats keep the lab's soft depthWrite:false — the floor's depth already
  // arbitrates them, and their 0.005 m lift beats z-fighting.
  // dropletViewScale 0.5: the owner's first-look verdict (2026-08-31) was
  // "really big" at FPV range — the lab's own 0.45 compensation exists for
  // exactly this. 0.5 keeps them a hair beefier than the lab since the game
  // wants the blood to READ; the deeper look change (gooey spray + mist
  // instead of sprite blobs) is a tracked exploration, not a scale knob.
  // X1.bleed-look pass 1 (owner: "big oval blood cells"): aggressive filament
  // stretch with volume-conserving thinning (fast spray reads as streaks, slow
  // drips stay beads) + a mist haze mesh (alphaHash so it survives the
  // composite's depth test while reading soft).
  ctx.vfx.bloodView = createBloodView({
    dropletDepthWrite: true,
    dropletViewScale: 0.5,
    stretch: { k: 0.5, max: 3.5, thin: true },
    mist: true,
    // Round 2 (owner): "ribbons and blood trails to create cohesive lines of
    // fluid" — beads sweep tapered strips through their path history.
    ribbons: true,
  });
  for (const o of ctx.vfx.bloodView.objects) {
    o.visible = true; // ships ON (it is the feature); setBleed(false) hides
    scene.add(o);
  }

  applyInitialGooVisibility(ctx);
  // The bleed stream is `rngStreams.bleed` (rng.ts): ONE seeded stream for
  // EVERY bleed decision (spawns, trails, splat stamps) — advanced only while
  // bleed is enabled, so setBleed(false) freezes the subsystem exactly (OFF
  // mid-stream = ON-stream-paused).
  ctx.vfx.bleedEnabled = true;

  // GUT ROPES — at most one per body (entrails-spawn.shouldSpill): the first
  // qualifying cavity wound spawns, a second TEARS the rope free instead of
  // growing another, which bounds both the verlet sim and the goo particle
  // count. The chain owns node positions (entrails.ts); the sim only holds
  // this rope's 'gut' droplets — stepBlood skips that kind — so the goo pass
  // draws the rope as fused metaballs riding the wound's emit point.
  ctx.vfx.gutRopes = new Map<number, { chain: GutChain; wound: Wound; droplets: Droplet[] }>();
  /** Bleed's own sim clock — an accumulator, never wall time, so hand-
   *  stepped captures are deterministic. */
  ctx.vfx.bleedClock = 0;
  ctx.vfx.lastSplashShot = new WeakMap<ZombieActor, number>();

  // Wire every actor's severs into the chunk spawner (template = that
  // actor's own look — the chunk shades like the flesh it came from), and
  // each sever's stump wound into the bleed ledger (the gushing emitter —
  // the wound is the actor's own reference, so the anchor rides the body).
  ctx.boot.onSeverDispatch = (a, piece, stumpWound) => {
    ctx.telemetry.telemetry.event('sever', { actor: a.id, limb: piece.limb });
    spawnChunkPiece(ctx, piece, { uniforms: a.view.uniforms, volumeTexture: a.view.volumeTexture }, piece.vel, actorSpawnCentre(ctx, a));
    if (stumpWound) registerBleed(ctx, a, stumpWound, 'stump');
  };
  ctx.boot.onGoreDispatch = (a, pieces) => {
    const from = actorSpawnCentre(ctx, a);
    for (const p of pieces) {
      spawnChunkPiece(ctx, { ...p, spinAngVel: p.angVel },
        { uniforms: a.view.uniforms, volumeTexture: a.view.volumeTexture }, p.vel, from);
    }
  };
  /** A kinematic SDF piece riding an actor (head-damage's dangling eye): no
   *  physics, never baked or evicted, one draw. `prims` are world-space at
   *  `pos`; each frame the caller moves it and bends it. Its view is a pooled
   *  one (a spare, else a new one on the shared material) kept OUT of
   *  `liveChunks`/`chunks` and listed in `bake.attachedViews`, so
   *  spawnChunkPiece's eviction never sees it; dispose() hands it back to
   *  `spareViews` hidden, exactly as a shot-apart live piece is released. */
  /** A mesh gib (the head damage's modelled brain): game-mesh-gibs.ts. */
  ctx.boot.spawnMeshGib = (object, pos, vel, angVel, radius, opts) => spawnMeshGib(ctx, object, pos, vel, angVel, radius, opts);
  // Torn meat chunks off gun craters (game-meat-gib.ts; MotionProfile.gore.chunks), lit like the brain: the level's
  // light list for the room they are thrown in.
  ctx.boot.meatGib = createMeatGib(ctx, {
    lightsAt: p => ctx.world.levelLightLists.get(roomIdAt(p[0], p[2])) ?? null,
    // The saw's buckets are warmed once slot 9 has been selected, not before (game-chainsaw.ts everEquipped).
    sawEquipped: () => ctx.weapon.chainsaw?.everEquipped() ?? false,
  });
  // The popping kit eye (game-kit-eye.ts): the teratoma's eyeball hangs out on a stalk, then snaps off.
  ctx.boot.kitEye = createKitEye(ctx, { lightsAt: p => ctx.world.levelLightLists.get(roomIdAt(p[0], p[2])) ?? null });
  // Every cast kit mesh drawn once, one a step, before the player first sees it (game-kit-prewarm.ts).
  ctx.boot.kitPrewarm = createKitPrewarm(ctx);
  // Every level mesh (sector batches, barrels, pickups) drawn once, nearest first, one build a step (game-level-prewarm.ts).
  ctx.boot.levelPrewarm = createLevelPrewarm(ctx);
  ctx.boot.attachPiece = (a, prims, pos, opts) => {
    // Zero velocity, and a fixed rng: makeChunk's tumble draws must not
    // consume rngStreams.misc (every other piece's sequence stays put).
    // 'torso', not 'head': a head chunk wears the face projection.
    const state = makeChunk('torso', pos, [0, 0, 0], chunkExtent(prims, pos),
      primsLongAxis(ctx, prims, pos), () => 0.5, 'gob');
    const template = { uniforms: a.view.uniforms, volumeTexture: a.view.volumeTexture };
    let view: ChunkGpuView | undefined = ctx.bake.spareViews.pop();
    if (view) {
      view.reset(state, prims, undefined, [], template.uniforms);
      dressPieceView(ctx, view, 'gob', false);
    } else {
      try {
        view = createPieceView(ctx, state, prims, undefined, [], template, 'gob', false);
      } catch (err) {
        if (!ctx.bake.attachWarned) {
          ctx.bake.attachWarned = true;
          console.warn('[attachPiece] shared chunk material is full; the piece is not drawn', err);
        }
        return { update() {}, dispose() {} };
      }
    }
    const v = view;
    // opts.clean: no torn-meat gore mask. reset() sets lodCfg.w = 1 on every
    // flesh chunk (and a setPackBones flip re-runs reset), so it is cleared
    // here and again before every update() — update() syncs it into the
    // view's record. A later reset (the view recycled as a gib) sets it back.
    const clean = () => { if (opts?.clean) v.uniforms.lodCfg.value.w = 0; };
    clean();
    ctx.bake.attachedViews.push(v);
    let live = true;
    return {
      update(at, localEnds) {
        if (!live) return;
        clean();
        v.morph(localEnds);
        v.update({ ...state, pos: at, quat: [0, 0, 0, 1], squash: 0 });
      },
      dispose() {
        if (!live) return;
        live = false;
        const i = ctx.bake.attachedViews.indexOf(v);
        if (i >= 0) ctx.bake.attachedViews.splice(i, 1);
        v.object.visible = false;
        ctx.bake.spareViews.push(v);
      },
    };
  };
}
