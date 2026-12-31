// src/lab/sdf-zombie/webgpu/game-level-load.ts
//
// Load the selected level and art, or build the default ring, then seed colliders and visibility.

import * as THREE from 'three/webgpu';
import { ENGINE_CAPABILITIES, authoredLevel, missingCapabilities, ringLevel, sectorActiveLevel } from './active-level';
import { parseLevel } from './sector-json';
import { scaleMoods, stripMoods } from './sector-moods';
import { EMIT_PUSH } from './game-sector-light';
import { loadLevelArt } from './game-level-art';
import type { GameContext } from './game-context';

export async function loadGameLevel(ctx: GameContext): Promise<void> {
  // The world: grey-box meshes from the same layout that feeds collision.
  // -----------------------------------------------------------------------
  // --- ACTIVE LEVEL (Level Format v1 — spec 2026-09-23). ?level=<id> loads
  // public/assets/levels/<id>.level.json (&state=<name> picks a state); no
  // param is the ring testbed, bit-identical to before.
  {
    const q = new URLSearchParams(location.search);
    const levelParam = q.get('level');
    if (levelParam) {
      const res = await fetch(`/assets/levels/${levelParam}.level.json`);
      if (!res.ok) throw new Error(`level ${levelParam}: HTTP ${res.status}`);
      const def = parseLevel(await res.json(), { state: q.get('state') ?? undefined, emitPush: EMIT_PUSH });
      const moods = Number(q.get('moods') ?? 1);
      if (moods === 0) stripMoods(def);
      else if (moods > 0 && moods !== 1) scaleMoods(def, moods);
      const missing = missingCapabilities(def, ENGINE_CAPABILITIES);
      if (missing.length > 0) throw new Error(`level ${def.id} needs engine support for: ${missing.join(', ')}`);
      ctx.world.level = def.sectors ? sectorActiveLevel(def) : authoredLevel(def);
      ctx.world.artScene = await loadLevelArt(levelParam, def.art);
    } else {
      ctx.world.level = ringLevel();
    }
  }
  // The same array object for the session (movers hold the reference);
  // refreshGateColliders (game-level-rooms) rewrites it in place.
  ctx.world.colliders = [...ctx.world.level.staticColliders, ...ctx.world.level.gateColliders(ctx.world.openGates)];
  // ---- ACTOR VISIBILITY CULL STATE ---------------------------------------
  //
  // EVERY binding updateVisibleActors closes over lives here, above the draw
  // callback that calls it. The function itself is a hoisted declaration;
  // const/let are not. Getting this partly right is worse than not at all: a
  // first pass moved the state but left CULL_DWELL_MS behind, and boot
  // happened to reach `actors` but not the constant before the first frame,
  // so the cull threw on every frame while the picture still looked fine.
  // If you add a binding this function reads, add it HERE.
  ctx.world.actors = [];
  // Declared HERE, above the draw callback that closes over it, not beside
  // updateVisibleActors further down. `function updateVisibleActors` is a
  // hoisted declaration, but const/let are not: with the state declared later,
  // a frame rendering during boot threw "Cannot access 'cullCounts' before
  // initialization" and the cull silently never ran (HUD stuck at bodies
  // 0/15). It was a RACE — more boot work tipped it — which is exactly the
  // kind of bug that hides until something unrelated changes.
  ctx.world.frustum = new THREE.Frustum();
  ctx.world.projScreen = new THREE.Matrix4();
  ctx.world.bodySphere = new THREE.Sphere(new THREE.Vector3(), 1.1);
  ctx.world.lastSeenMs = new Map<number, number>();
  /** SIM FRAME INDEX (determinism stage 1, 2026-09-14). Incremented once at the
   *  top of every `tick(dt)`; the bake swap is pinned to a frame relative to
   *  submit so its landing frame does not depend on WORKER SPEED (see
   *  finishChunkBake). Reads only — the single writer is `tick`. */
  ctx.demo.simFrame = 0;
  /** THE SIM CLOCK now lives in `sim-clock.ts` (module state, so the demo
   *  player can reset it). The cull dwell below reads `simTimeMs()` —
   *  millisecond SIM time advanced only by `tick(dt)`, never wall time; see the
   *  module header for why the dwell is on it. Deliberately NOT a local `let`
   *  here: the hoisting trap documented above (a `let` read by a hoisted
   *  function from a later declaration threw "Cannot access ... before
   *  initialization" during boot and silently disabled the whole cull) cannot
   *  happen to a module import, whose binding is initialised before this body
   *  runs. */
  /** DEMO HOLD (2026-09-10, deterministic demo recordings stage 2). While ON,
   *  the render-side subsampling that is intentionally wall-clock or
   *  frame-counter driven is pinned to a value derived from the DEMO CLOCK, so
   *  two runs of one recording hash identically:
   *
   *    - the actor visual animation phase (`view.setTime`) comes off
   *      `simClockMs` instead of `performance.now() / 1000`;
   *    - the gather's `frameSeed` is measured from the frame the demo started,
   *      not from the absolute dispatch counter.
   *
   *  Both are PIXEL-ONLY: neither feeds sim state, so holding them cannot
   *  change what the simulation does — which is exactly why they are a
   *  recording seam and not a gameplay flag. OFF by default and OFF in
   *  normal play, so the shipped defaults are untouched; it is inert unless a
   *  demo is being recorded or replayed (see the frame hash:
   *  webgpu/demo-hash.ts). */
  ctx.demo.hold = false;
  /** The gather dispatch counter at demo entry, so the seed is a function of
   *  frames-since-entry rather than of how long the page happened to boot. */
  ctx.demo.seedBase = 0;
  ctx.render.actorCullEnabled = true;
  /** Run 5b: the distance band the refine twins are drawn in — from
   *  `scripts/lib/upscale-framing.mjs` DISTANCE_M.medium = [1.5, 3.5].
   *  Owner: close bodies are most of the pixels and the least visible gain
   *  (the march already resolves them), far bodies are cheap either way, so
   *  the twin only earns its cost in the middle. Hysteresis keeps a body
   *  walking along the edge from flickering. */
  ctx.render.refineBand = { near: 1.5, far: 3.5, hysteresis: 0.25 };
  /** Run 5b: the twin lighting tail every view should be on — so a LATE SPAWN
   *  does not fall back to the default while the rest of the room is on the
   *  other tail (same idiom as boneCullMode). */
  ctx.render.refineTailWanted = 'slim';
  /** Bodies whose refine twin was drawn this frame (reset each cull pass). */
  ctx.render.refinedBodies = 0;
  ctx.render.visibleActors = [];
  // The visual-actor set starts EMPTY and the cull ships ON; both are
  // (re)computed or re-parsed below/next tick. Reset here for the same
  // reason visibleActors is — a demo replay must not inherit the previous
  // run's sets.
  ctx.render.visualActors = new Set();
  ctx.render.drawnActors = ctx.render.visibleActors;
  ctx.render.drawnVisual = ctx.render.visualActors;
  ctx.render.visualCullEnabled = true;
  ctx.world.cullCounts = { visible: 0, total: 0 };
  ctx.world.coverage = { screenFrac: 0, nearestM: 0, biggestFrac: 0 };
  ctx.world.sightA = [0, 0, 0];
}
