// src/lab/sdf-zombie/webgpu/game-gib-setup.ts
//
// Create chunk materials, baking jobs, corpse caches and gib asset factories.

import { createSoldierCorpseBakes } from './soldier-corpse-bake';
import * as THREE from 'three/webgpu';
import type { GameContext } from './game-context';
import type { MarchUniforms } from './zombie-gpu';
import type { Vec3 } from '../types';
import type { Quat } from '../vec';
import { makeSpritePieceSet } from './gib-sprite-pieces';
import { GibAssetRuntime } from './gib-asset-runtime';
import { createChunkBakeJobs } from './chunk-bake-jobs';
import { createBakedChunkMaterial } from './baked-chunks';
import { mulberry32 } from '../melt-bones';
import { createSharedChunkGpuMaterial } from './zombie-gpu';
import { MAX_CHUNK_BUDGET } from './game-dynamite-tuning';
import { withCtx } from './game-context';
import { registerLitChunkMaterial } from './game-chunk-bake';
import { cancelChunkBake } from './game-chunk-bake';

export function setupGibs(ctx: GameContext): void {
  const { scene } = ctx.boot.handle;
  // DEFERRED MODE: the shared chunk material carries the surface mode for
  // every detached chunk (one graph per output mode — the task-2 contract);
  // the legacy prev source is only bound in legacy mode.
  ctx.bake.material = createSharedChunkGpuMaterial(
    ctx.boot.deferredMode ? undefined : ctx.render.sdfLayer.prev,
    ctx.boot.deferredMode
      ? { output: 'surface', shadowReceiver: 'level-only', maxChunks: MAX_CHUNK_BUDGET }
      : { maxChunks: MAX_CHUNK_BUDGET },
    ctx.world.light?.list?.node,
  );
  ctx.bake.views = [];
  ctx.bake.spareViews = [];
  ctx.bake.liveChunks = [];
  ctx.bake.jobs = createChunkBakeJobs(() => new Worker(
    new URL('./chunk-bake.worker.ts', import.meta.url), { type: 'module' },
  ));
  // Completed corpses arrive asynchronously. A persistent registered parent
  // gives every replacement mesh the same route and removes it automatically
  // from the router when damage restores the live SDF body.
  ctx.world.soldierCorpseGroup = new THREE.Group();
  ctx.world.soldierCorpseGroup.name = 'soldier-corpses';
  scene.add(ctx.world.soldierCorpseGroup);
  ctx.boot.deferredApi?.router.register(ctx.world.soldierCorpseGroup, 'mesh', 'level-only');
  ctx.world.soldierCorpses = createSoldierCorpseBakes(ctx.world.soldierCorpseGroup, () => {
    if (!ctx.bake.mat) {
      // Whichever finishes first (corpse or detached chunk) must seed the
      // same mode-aware shared material.
      ctx.bake.mat = registerLitChunkMaterial(ctx, createBakedChunkMaterial(
        ctx.boot.deferredMode
          ? { output: 'surface', shadowReceiver: 'level-only', bakedAo: true }
          : { bakedAo: true, fleshResponse: true, lightList: ctx.world.light?.list?.node },
      ));
      ctx.bake.seed?.(ctx.bake.mat);
    }
    return ctx.bake.mat.material;
  });
  const disposeCorpses = () => ctx.world.soldierCorpses?.dispose();
  window.addEventListener('pagehide', disposeCorpses);
  import.meta.hot?.dispose(() => { disposeCorpses(); window.removeEventListener('pagehide',disposeCorpses); });
  // ——— THE GORE-PART SHOWCASE ————————————————————————————————————————————
  //
  // The owner asked for gibs to become "chunky meaty textured and blood stained
  // mesh parts" (see docs/dev-notes/2026-09-11-gibs-as-classic-gore-parts), and
  // whether they READ that way is his judgement, not a measurement. So the parts
  // get a bench he can walk up to before any of it is wired into a blast — the
  // same courtesy `?explosionfx` gave the burst. `?goreparts=1` lays a grid of
  // them out in front of the spawn; `__sdfGame.goreShowcase()` re-lays it
  // wherever he is standing.
  //
  // It renders through the EXISTING mesh gore path — one shared
  // `createBakedChunkMaterial`, the same `bakeColor` attribute, the same
  // router registration — so what he looks at is what a gib will render, with no
  // second material to drift.
  ctx.vfx.goreShowcase = null;
  ctx.vfx.gorePartMat = null;
  /** (detailAmp, bumpAmp, bloodAmp, noiseScale) for the parts' procedural detail
   *  layer. Live: `__sdfGame.goreDetail({detail, bump, blood, noise})` rewrites it
   *  so the layer can be A/B'd in one boot rather than argued about across two.
   *
   *  THE FOURTH TERM IS THE ONE THAT MATTERED. The owner's report — "when i saw the
   *  mesh they had no texture no nothing just albedo" — was measured to be the noise
   *  DOMAIN, not the amplitudes: these parts are built at final size (0.075-0.115 m)
   *  with no mesh scale, and the bump's frequencies are 6-43 per unit, so an entire
   *  part spanned LESS THAN ONE NOISE CYCLE. The bump was a smooth ramp, and the
   *  measurement said so outright: mean |difference to the neighbouring pixel|
   *  17.095 with the layer on vs 17.083 with it off, a ratio of 1.001. Scaling the
   *  domain is what produces actual per-pixel relief. */
  ctx.vfx.gorePartDetail = new THREE.Vector4(1, 1.6, 0.9, 12);
  /** `look` for the gore materials — the bakedChunkUniforms default until
   *  `__sdfGame.goreLook()` moves it. See that API for why it is tunable. */
  ctx.vfx.goreLookCfg = new THREE.Vector4(0.65, 0.5, 1.2, 0.6);
  /** (burnAmp, wetGain, bloodDark, stainScale) — the STAIN half. Defaults chosen
   *  from the owner's verdict that the blood was too pale and too dry to read as
   *  blood and that there were no burn stains at all: near-black venous blood
   *  (bloodDark 0.85), driven hard into the highlight so it out-speculars the
   *  flesh (wetGain 1.0), a full char field (burnAmp 1.0), and stains at a much
   *  broader DOMAIN than the bump (stainScale 2.5) so they read as patches rather
   *  than speckle. */
  ctx.vfx.gorePartStain = new THREE.Vector4(1, 1, 0.85, 2.5);
  ctx.vfx.goreShowcaseOn = ctx.boot.search.get('goreparts') === '1';

  // ——— THE SPRITE BENCH ————————————————————————————————————————————————
  //
  // The same bench, rendered the way the REFERENCE game does it: billboarded
  // cut-out sprites instead of 3D parts. The owner asked for exactly this
  // ("generate spritesheets ... cut those up randomly and use them in the gibs
  // ... sure you trade 3d but its not important in this case"), and the point of
  // this mode is to answer ONE question — does a billboard read as gore in this
  // room? — before any generation work is spent.
  //
  // The atlas here is the DEV-ONLY Blood extract (public/assets/gibs-placeholder,
  // gitignored: never commit, never ship). A generated sheet replaces it.
  ctx.gibs.atlas = null;
  ctx.vfx.spriteBenchGroup = null;
  ctx.vfx.spriteBenchSprites = [];
  /** Which atlas the bench is showing. `sheet` is the one that ships. */
  ctx.gibs.atlasSource = 'placeholder';

  // THE BLAST'S OWN SPRITES. One set for the whole page, in its own group so a
  // sprite piece is separable from the marched views in the scene graph, in the
  // deferred router, and in a capture. Empty and unused until
  // `?gibrender=sprite` puts something in it — the shipped path never touches it.
  ctx.vfx.spritePieces = makeSpritePieceSet();
  scene.add(ctx.vfx.spritePieces.group);
  ctx.boot.deferredApi?.router.register(ctx.vfx.spritePieces.group, 'mesh', 'level-only');
  /** One warning, not one per body per blast. See `gibActor`'s fallback. */
  ctx.gibs.spriteAtlasWarned = false;

  /**
   * THE CARVED GIB LIBRARY — one per archetype, built on FIRST USE and reused by
   * every zombie for the rest of the session (the owner's own design: "all
   * zombies use the same gib library").
   *
   * Built from the COMPILED archetype, not the TS fallback: `makeZombie()` carries
   * no authored bones, so a library built from it would have no skeleton in it —
   * and the skeleton is the thing the carve exists to put back.
   *
   * The palette is read off a live actor's view uniforms so the pieces match the
   * bodies in THIS level, and a shared material is used for every piece: the
   * carved meshes carry a baked albedo + wound mask per vertex, and the
   * `goreDetail` layer supplies the per-pixel bump and blood on top, exactly as
   * the gore-parts bench does.
   */
  ctx.bake.carvedLibrary = null;
  ctx.bake.carvedMaterial = null;
  ctx.bake.carvedBuildMs = 0;
  ctx.bake.carvedWarned = false;

  /**
   * THE OFFLINE GIB ASSET RUNTIME (2026-09-16 offline-gib-assets task 2).
   *
   * The committed `public/assets/lab/gibs/*` sets are loaded ONCE per archetype
   * (asynchronously, off the boot path) and their immutable rest geometry and
   * material are shared by every piece. A spawn takes a per-instance geometry
   * from the pool and deforms it to the pose/slough the body is being drawn
   * with, so the first mesh frame is the last SDF frame — no rest-pose snap and
   * no crossfade hiding a shape change.
   *
   * Assets are the owner-approved default; `?gibrender=march` is the control.
   * A body gibbed before the load resolves falls
   * back to marched pieces for that blast, never to no gore.
   */
  ctx.gibs.assetMaterial = null;
  /** ONE NEW face material per asset head. The face layer's `headCentre`,
   *  `headQuat` and `headAxes` are WORLD-space and therefore per-actor, so a
   *  shared material could only ever project the face at one actor's frame
   *  ("no shared mutable face uniforms across actors"). The handle owns nothing
   *  but the material: the face TEXTURE stays the actor's external atlas, which
   *  is why retirement of the actor cannot blank a flying head's face. */
  ctx.gibs.assetHeadFactory = {
    create: (source: unknown): { material: THREE.Material; setFrame: (f: { centre: Vec3; quat: Quat; axes: Vec3 }) => void; dispose: () => void } => {
      const u = source as import('./zombie-gpu').MarchUniforms;
      const built = registerLitChunkMaterial(ctx, createBakedChunkMaterial({
        goreDetail: true, bakedAo: true, fleshResponse: true, face: u, lightList: ctx.world.light?.list?.node,
      }));
      built.uniforms.goreCfg.value.set(
        ctx.vfx.gorePartDetail.x, ctx.vfx.gorePartDetail.y, ctx.vfx.gorePartDetail.z, ctx.vfx.gorePartDetail.w,
      );
      built.uniforms.goreCfg2.value.set(
        ctx.vfx.gorePartStain.x, ctx.vfx.gorePartStain.y, ctx.vfx.gorePartStain.z, ctx.vfx.gorePartStain.w,
      );
      ctx.bake.seed?.(built);
      return {
        material: built.material,
        setFrame: (f) => {
          const fu = built.faceUniforms;
          if (!fu) return;
          fu.headCentre.value.set(f.centre[0], f.centre[1], f.centre[2]);
          fu.headQuat.value.set(f.quat[0], f.quat[1], f.quat[2], f.quat[3]);
          fu.headAxes.value.set(f.axes[0], f.axes[1], f.axes[2]);
        },
        dispose: () => {
          const i = ctx.world.litChunkMaterials.indexOf(built);
          if (i >= 0) ctx.world.litChunkMaterials.splice(i, 1);
          built.dispose();
        },
      };
    },
  };
  ctx.gibs.assetRuntime = createGibAssetRuntime(ctx);

  ctx.bake.input = null;
  ctx.bake.lastSwapMs = 0;
  ctx.bake.lastRequestMs = 0;
  /** The sim frame a bake job was submitted on (finishChunkBake waits for the
   *  next one) and the frame a swap actually landed on (reported). */
  ctx.bake.submitFrame = -1;
  ctx.bake.lastSwapFrame = -1;
  window.addEventListener('pagehide', withCtx(ctx, cancelChunkBake));
  window.addEventListener('pagehide', () => { ctx.gibs.pendingGibImpulses.length = 0; });
  import.meta.hot?.dispose(() => {
    cancelChunkBake(ctx);
    window.removeEventListener('pagehide', withCtx(ctx, cancelChunkBake));
  });
  /** Set by the measurement seam below: pieces exist, fly and bake exactly as
   *  they would, and are simply not drawn. */
  ctx.bake.hidden = false;
  /** Whether BONE pieces are drawn — see setBonePiecesVisible. */
  ctx.render.bonesVisible = true;
  ctx.bake.nextId = 1;
  /** The flesh bits' own throwaway stream for spawnChunkPiece (see there). */
  ctx.gibs.fleshSpawnRng = mulberry32(0xf1e5b175);
}

export function createGibAssetRuntime(ctx: GameContext): GibAssetRuntime {
  return new GibAssetRuntime({
    materialFactory: {
      create: () => {
        // Same procedural detail layer the carve uses, plus the baked flesh
        // response (this set carries `bakeResponse`/`bakeFresnel`/`bakeAnchor`,
        // so the per-pixel detail rides the asset's own rest-frame anchor).
        ctx.gibs.assetMaterial = registerLitChunkMaterial(ctx, createBakedChunkMaterial({
          goreDetail: true, bakedAo: true, fleshResponse: true, lightList: ctx.world.light?.list?.node,
        }));
        ctx.gibs.assetMaterial.uniforms.goreCfg.value.set(
          ctx.vfx.gorePartDetail.x, ctx.vfx.gorePartDetail.y, ctx.vfx.gorePartDetail.z, ctx.vfx.gorePartDetail.w,
        );
        ctx.gibs.assetMaterial.uniforms.goreCfg2.value.set(
          ctx.vfx.gorePartStain.x, ctx.vfx.gorePartStain.y, ctx.vfx.gorePartStain.z, ctx.vfx.gorePartStain.w,
        );
        ctx.bake.seed?.(ctx.gibs.assetMaterial);
        return ctx.gibs.assetMaterial.material;
      },
    },
    onLoad: (lib) => {
      console.log(`[gib-assets] ${lib.archetype}: ${lib.pieces.length} pieces, ${lib.verts} verts, `
        + `${lib.bytes.bin} bin bytes (library build ${lib.builtMs.toFixed(0)} ms)`);
    },
    headMaterialFactory: ctx.gibs.assetHeadFactory,
  });
}
