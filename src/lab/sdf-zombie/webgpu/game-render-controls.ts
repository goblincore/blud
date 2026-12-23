// src/lab/sdf-zombie/webgpu/game-render-controls.ts
//
// Render helpers: SDF scale and adaptive scaling, fisheye and viewmodel FOV, actor culling, bone cull modes and the trained upscale.
//
// Extracted from game-main.ts's main() closure. Each function takes the
// GameContext explicitly instead of capturing main()'s scope.
//
// Plan: docs/superpowers/plans/2026-09-17-game-main-decomposition.md


import { bodyMaySee, guardHiddenMatrices } from './game-zone-cull';
import { type GameContext } from './game-context';
import * as THREE from 'three/webgpu';
import { visibleFovDeg } from './fisheye';
import { restingFov, stepDynamicFov, weaponFovAt } from './game-fov';
import { VIEWMODEL_REFERENCE_FOV_DEG, viewmodelFovScale } from './game-viewmodel';
import { type GibBlurSubject } from './gib-shutter-layer';
import { SDF_LAYER } from './sdf-layer';
import { type MarchUniforms } from './zombie-gpu';
import { type Vec3 } from '../types';
import { type OrganMode } from './skeleton-spike/selector';
import { billboardGib, makeGibSprite } from './gib-sprites';
import { bodyInSight } from './actor-sight';
import { type ZombieActor } from './game-actor';
import { gateRefineTwin } from './game-wound-streams';
import { arenaPending } from './arena-cycle';
import { simTimeMs } from './sim-clock';
import { headShape } from './game-zombie-face';
import { scaleForRung, stepAdaptive } from '../adaptive-scale';
import { parseUpscaleConfig, parseUpscaleModelJson } from './upscale/upscale-model';
import { type UpscaleInfo } from './upscale/upscale-stage';
import { resolveScaleWithUpscaler, upscaleMarchScale } from './upscale/upscale-scale-guard';

/** What `__sdfGame.fisheye`, `setFisheye` and `setRenderFov` all report.
 *  A shared function rather than three copies of the same object literal
 *  — and the setters' own return value, not just the getter, because an
 *  object-literal method can't write `return this.fisheye` and a shared
 *  local is the way around that. Reads renderFovDeg/k off the LENS, not
 *  the camera: the lens is what the blit actually applied, so this is
 *  what tells a console user their setRenderFov(500) landed on 179. */
export function fisheyeReport(ctx: GameContext) {
  const centerFovDeg = ctx.player.dynamicFov?.center ?? ctx.player.centerFovDeg;
  const viewmodelFovDeg = weaponFovAt(ctx.player.viewmodelFovDeg, ctx.player.dynamicFov);
  return {
    renderFovDeg: ctx.render.postAa.lens.renderFovDeg,
    centerFovDeg,
    visibleFovDeg: visibleFovDeg(ctx.render.postAa.lens),
    k: ctx.render.postAa.lens.k,
    // Report the live weapon angle so previews and console probes agree.
    viewmodelFovDeg,
    viewmodelScale: viewmodelFovScale(centerFovDeg, viewmodelFovDeg),
  };
}

/**
 * Compensate for the current centre FOV using the independent weapon angle.
 * Both angles can change during the same Dynamic transition.
 *
 * CALL THIS WHENEVER EITHER FOV MOVES. `setFisheye` and `setViewmodelFov`
 * both do; `setRenderFov` deliberately does NOT need to, because the scale is
 * measured against the CENTRE FOV (see viewmodelFovScale's doc) and the
 * render FOV is the sharpness/cost knob, not the framing one.
 *
 * `z` stays at 1: scaling depth would change where the view model sits
 * relative to the world it is composited against, and the whole point of the
 * (r, r, 1) form is that it leaves every depth — and therefore every
 * occlusion — exactly as authored. See viewmodelFovScale.
 *
 * Tolerates the rig not existing yet (boot order, headless gates): the caller
 * is the boot path itself and the seams, and a missing rig there means the
 * view model has not been built, not that the scale was lost.
 */
export function applyViewmodelFovScale(ctx: GameContext): number {
  const { dynamicFov, centerFovDeg, viewmodelFovDeg } = ctx.player;
  const s = viewmodelFovScale(dynamicFov?.center ?? centerFovDeg, weaponFovAt(viewmodelFovDeg, dynamicFov));
  ctx.weapon.fovRig?.scale.set(s, s, 1);
  return s;
}

// Only the final warp changes. The projection, march cone and input speeds
// stay fixed. Update before aiming the weapon and placing the reticle.
export function updateDynamicLens(ctx: GameContext, strafe: number, dt: number) {
  const prev = ctx.player.dynamicFov;
  if (!prev) return;
  const { yaw, pitch } = ctx.player.player;
  const next = ctx.world.sequence?.started ? restingFov(prev.tuning) : stepDynamicFov(prev, yaw, pitch, strafe, dt);
  ctx.player.dynamicFov = next;
  if (prev.center !== next.center) {
    ctx.render.postAa.setLens(ctx.boot.handle.camera.fov, next.center + ctx.weapon.impact.fovApplied);
  }
  if (prev.center !== next.center || prev.blend !== next.blend) applyViewmodelFovScale(ctx);
}

/** Re-exported so game-main's boot and the seams share ONE default rather
 *  than each spelling 60 out. */
export { VIEWMODEL_REFERENCE_FOV_DEG };

/**
 * This frame's gib-blur candidates. Built from the SAME lists the renderers
 * draw: sprite/asset/carve pieces (all `spritePieces.live`) and the marched
 * fallback chunks (`liveChunks`). Each carries its real drawn mesh, its
 * current `Chunk` and the layer it belongs on when NOT blurred, which is what
 * lets the layer put it back exactly. `ageSeconds` is 0 on a piece's first
 * presented frame (spawn OR recycled id), so the exposure clamps to that
 * frame and no streak is drawn into an emitter that did not exist.
 */
export function gibBlurSubjects(ctx: GameContext): GibBlurSubject[] {
  const out: GibBlurSubject[] = [];
  const nextKeys = new Set<string>();
  for (const p of ctx.vfx.spritePieces.live) {
    if (!p.mesh.visible) continue;
    const key = `sprite:${p.id}`;
    nextKeys.add(key);
    out.push({
      id: p.id, state: p.state, mesh: p.mesh,
      baseLayer: 0,
      ageSeconds: ctx.gibs.blurPrevKeys.has(key) ? Number.POSITIVE_INFINITY : 0,
    });
  }
  for (const c of ctx.bake.liveChunks) {
    if (!c.view.object.visible) continue;
    // FLESH BITS (flesh-bits.ts) render sharp: in the layer pass a 3-5 cm bit at 2-5 m/s smears into a faint
    // grey ghost (it shades grey there; cause not traced), and up to 24 of them would crowd the layer's
    // piece budget (look loop, docs/dev-notes/2026-09-28-head-damage/flesh/, 2026-09-29).
    // A sawn body's mesh anatomy writes depth in the main pass. Blurring only the skin
    // on the separate shutter layer would expose the entire skeleton through it.
    if (c.tag === 'flesh' || c.state.slice) continue;
    const key = `chunk:${c.id}`;
    nextKeys.add(key);
    out.push({
      id: c.id, state: c.state, mesh: c.view.object as unknown as THREE.Mesh,
      baseLayer: SDF_LAYER,
      ageSeconds: ctx.gibs.blurPrevKeys.has(key) ? Number.POSITIVE_INFINITY : 0,
    });
  }
  ctx.gibs.blurPrevKeys = nextKeys;
  return out;
}

export function median(ctx: GameContext, xs: number[]): number {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  const hi = s[m]!;
  return s.length % 2 ? hi : (s[m - 1]! + hi) / 2;
}

/** Copy every uniform VALUE from a stamped per-body view into a type's own
 *  nodes. The crowd material reads per-TYPE fields from these nodes and
 *  every per-INSTANCE field from the record, so an exact copy of the view's
 *  block is both correct and immune to a per-type stamp the wiring forgot to
 *  list. Textures are shared by reference (they are per-type anyway);
 *  vectors/colours/matrices copy through .copy(). */
export function copyUniformValues(ctx: GameContext, dst: MarchUniforms, src: MarchUniforms): void {
  const d = dst as unknown as Record<string, { value: unknown }>;
  const s = src as unknown as Record<string, { value: unknown }>;
  for (const k of Object.keys(s)) {
    const dn = d[k], sn = s[k];
    if (!dn || !sn) continue;
    const sv = sn.value;
    const dv = dn.value;
    if (sv !== null && typeof sv === 'object' && !(sv instanceof THREE.Texture)
        && dv !== null && typeof dv === 'object'
        && typeof (dv as { copy?: unknown }).copy === 'function') {
      (dv as { copy: (o: unknown) => void }).copy(sv);
    } else {
      dn.value = sv;
    }
  }
}

export function applyBoneCullMode(ctx: GameContext, mode: 'off' | 'cluster' | 'segment'): void {
  ctx.render.boneCullMode = mode;
  ctx.render.boneCull = mode !== 'off';
  for (const a of ctx.world.actors) a.view.setBoneCullMode(mode);
  for (const c of ctx.bake.liveChunks) c.view.setBoneCullMode(mode);
}

export function applyBoneMesh(ctx: GameContext, on: boolean): void {
  ctx.render.boneMesh = on;
  ctx.render.boneInstancer.object.visible = on || ctx.gibs.boneMesh;
  for (const a of ctx.world.actors) a.view.setPackBones(!on);
  for (const c of ctx.bake.liveChunks) c.view.setPackBones(!on);
}

/** Organs as mesh (2026-10-06): switch mesh-skeleton actors' organs between segment meshes and field rows. The
 *  sources always carry the organ segments; the mode decides whether they are drawn (game-main passes no reach in
 *  'sdf') and whether the body packs its organ rows. Outside the mesh skeleton the mode is 'sdf' and stays so. */
export function applyOrganMode(ctx: GameContext, mode: OrganMode): OrganMode {
  if (!ctx.render.segMeshRenderer) return ctx.render.organMode;
  ctx.render.organMode = mode;
  for (const a of ctx.world.actors) if (ctx.render.skeletonSources.has(a)) a.view.setPackOrgans(mode !== 'mesh');
  return mode;
}

export function updateUpscaleAbLabel(ctx: GameContext) {
  const c = ctx.render.upscaleAb.config;
  if (!c) {
    if (ctx.render.upscaleAbLabel) ctx.render.upscaleAbLabel.hidden = true;
    return;
  }
  if (!ctx.render.upscaleAbLabel) {
    ctx.render.upscaleAbLabel = document.createElement('div');
    ctx.render.upscaleAbLabel.id = 'upscale-ab';
    ctx.render.upscaleAbLabel.setAttribute('style',
      'position:fixed; left:8px; bottom:8px; z-index:40; pointer-events:none;'
      + ' font:12px/1.3 monospace; color:#ffd98a; background:rgba(0,0,0,0.6); padding:3px 6px; border-radius:3px;');
    document.body.appendChild(ctx.render.upscaleAbLabel);
  }
  const m = ctx.render.upscaleAb.model;
  const what = ctx.render.upscaleAb.mode === 'native' ? 'native (march 1.0, no upscale)'
    : ctx.render.upscaleAb.mode === 'nearest' ? 'nearest 2x (zero model)'
    : m ? `model ${ctx.render.upscaleAb.modelName ?? m.id} (${m.id} ${m.inputs}${m.step !== undefined ? `, step ${m.step}` : ''})`
    : `random ${c.model} ${c.inputs} (untrained weights)`;
  ctx.render.upscaleAbLabel.textContent = `upscale [U]: ${what} · ${c.layout}`;
  ctx.render.upscaleAbLabel.hidden = false;
}

export function sizeSdfLayer(ctx: GameContext) {
  const s = ctx.render.postAa.contentSize;
  ctx.render.sdfLayer.setSize(s.width, s.height);
  // The deferred layer tracks the same capped buffer (post-aa hands it the
  // same capture target as a sink).
  ctx.boot.deferredApi?.setSize(s.width, s.height);
  ctx.render.sdfLayer.setConeGeometry(ctx.boot.handle.camera.fov, ctx.render.sdfLayer.targetSize.height);
  // Density follows the SDF layer at GOO_TUNING.densityScale. Called from
  // here rather than a separate resize listener (lab-main's shape) because
  // ADAPTIVE RESOLUTION moves the SDF target at runtime through
  // applySdfScale -> sizeSdfLayer: a listener would never fire and the goo
  // would keep splatting into a stale-sized field.
  const t = ctx.render.sdfLayer.targetSize;
  ctx.goo.layer?.setSize(t.width, t.height);
}

/** Lay the sprite bench out in front of the player, sized like real gibs. */
export function laySpriteBench(ctx: GameContext): number {
  if (!ctx.gibs.atlas) return 0;
  if (!ctx.vfx.spriteBenchGroup) {
    ctx.vfx.spriteBenchGroup = new THREE.Group();
    ctx.vfx.spriteBenchGroup.name = 'gib-sprite-bench';
    ctx.boot.handle.scene.add(ctx.vfx.spriteBenchGroup);
    ctx.boot.deferredApi?.router.register(ctx.vfx.spriteBenchGroup, 'mesh', 'level-only');
  }
  for (const child of [...ctx.vfx.spriteBenchGroup.children]) {
    ctx.vfx.spriteBenchGroup.remove(child);
    const m = child as THREE.Mesh;
    m.geometry?.dispose();
    (m.material as THREE.Material)?.dispose();
  }
  ctx.vfx.spriteBenchSprites.length = 0;
  const fwd: Vec3 = [Math.sin(ctx.player.player.yaw), 0, -Math.cos(ctx.player.player.yaw)];
  const right: Vec3 = [Math.cos(ctx.player.player.yaw), 0, Math.sin(ctx.player.player.yaw)];
  // EVERY frame once, then the whole set again a size down: a gib has to read
  // at the size it will actually be thrown at, not just at bench scale.
  const sizes = [0.34, 0.2];
  let i = 0;
  for (const size of sizes) {
    for (const frame of ctx.gibs.atlas.frames) {
      const mesh = makeGibSprite(frame, size);
      const col = i % 9, line = Math.floor(i / 9);
      const along = 1.7 + line * 0.5;
      const across = (col - 4) * 0.38;
      mesh.position.set(
        ctx.player.player.pos[0] + fwd[0] * along + right[0] * across,
        0.45 + (line % 2) * 0.1,
        ctx.player.player.pos[2] + fwd[2] * along + right[2] * across,
      );
      // Face the camera AT SPAWN as well as per frame: `tick` early-returns
      // under the render lock, so a capture would otherwise photograph the
      // bench edge-on — a plane facing +Z photographed from a player looking
      // east is a line.
      billboardGib(mesh, ctx.boot.handle.camera);
      ctx.vfx.spriteBenchGroup.add(mesh);
      ctx.vfx.spriteBenchSprites.push(mesh);
      i++;
    }
  }
  return ctx.vfx.spriteBenchSprites.length;
}

export const CULL_DWELL_MS = 250;

/** The capture camera's own dwell (a draw-only twin of ctx.world.lastSeenMs, which the simulation reads). */
const drawnLastSeenMs = new Map<number, number>();
const simEye: [number, number, number] = [0, 0, 0];

/** THE MARCH CULL. With no capture camera: one pass from the camera, whose verdict (`visibleActors`) both the
 *  next tick reads and this draw marches, exactly as it always was. With a capture camera in force
 *  (ctx.render.simCamera set by game-seams-capture-views.ts for this draw only): TWO passes. The first is the
 *  player's own: from the camera as the tick left it, with the shared dwell (ctx.world.lastSeenMs) and the
 *  player's own portal flood, so everything the simulation reads from it (the next tick's alsoKeep, the update
 *  LOD's inView, the kit-pose skip) is what it would have been without the capture. The second is the capture
 *  camera's, for the draw only (`drawnActors`), with a dwell of its own; the refine twins and the coverage
 *  numbers, which only the draw reads, follow it. */
export function updateVisibleActors(ctx: GameContext): void {
  const cam = ctx.boot.handle.camera;
  const sim = ctx.render.simCamera;
  if (!sim) {
    ctx.render.visibleActors = marchCull(ctx, cam, ctx.world.lastSeenMs, 'draw', true);
    ctx.render.drawnActors = ctx.render.visibleActors;
    return;
  }
  ctx.render.visibleActors = marchCull(ctx, sim, ctx.world.lastSeenMs, 'player', false);
  ctx.render.drawnActors = marchCull(ctx, cam, drawnLastSeenMs, 'draw', true);
}

/** One march-cull pass from `view` (its pose; the projection is the live camera's, which a capture never
 *  changes). `drawn`: this pass is the one the draw marches, so it also writes the refine twins, the sight
 *  origin they read, the coverage and the counts. */
function marchCull(ctx: GameContext, view: THREE.PerspectiveCamera, lastSeen: Map<number, number>,
  flood: 'draw' | 'player', drawn: boolean): ZombieActor[] {
  const now = simTimeMs();
  const cam = ctx.boot.handle.camera;
  if (drawn) ctx.world.cullCounts.total = ctx.world.actors.length;
  // THE TEST ARENA holds a new character out of the draw while it compiles (arena-cycle.ts arenaPending).
  const actors = arenaPending.size === 0 ? ctx.world.actors : ctx.world.actors.filter(a => !arenaPending.has(a.id));
  if (!ctx.render.actorCullEnabled) {
    if (!drawn) return actors;
    ctx.world.cullCounts.visible = actors.length;
    // Cull off: the frustum/dwell work is skipped, but the refine gate is
    // NOT — the spec's first rule (a dead body never refines) has to hold in
    // both modes, so a body that collapses with the cull off still loses its
    // twin. Same band + hysteresis, every actor, no visibility work.
    ctx.world.sightA[0] = view.position.x; ctx.world.sightA[1] = view.position.y; ctx.world.sightA[2] = view.position.z;
    ctx.render.refinedBodies = 0;
    for (const a of ctx.world.actors) {
      const torso = a.posed().clusters.find(c => c.limb === 'torso');
      if (gateRefineTwin(ctx, a, torso ? torso.center as Vec3 : null, !arenaPending.has(a.id))) ctx.render.refinedBodies++;
    }
    ctx.world.coverage.screenFrac = 0; ctx.world.coverage.nearestM = 0; ctx.world.coverage.biggestFrac = 0;
    return actors;
  }
  ctx.world.projScreen.multiplyMatrices(cam.projectionMatrix, view.matrixWorldInverse);
  ctx.world.frustum.setFromProjectionMatrix(ctx.world.projScreen);
  const eye = drawn ? ctx.world.sightA : simEye;
  eye[0] = view.position.x; eye[1] = view.position.y; eye[2] = view.position.z;
  const out: ZombieActor[] = [];
  const tw = ctx.render.sdfLayer.marchTarget.width, th = ctx.render.sdfLayer.marchTarget.height;
  const px = Math.max(1, tw * th);
  const halfHpx = th / 2;
  const tanHalfFov = Math.tan((cam.fov * Math.PI / 180) / 2);
  let area = 0, nearest = 0, biggest = 0;
  if (drawn) ctx.render.refinedBodies = 0;
  for (const a of actors) {
    const torso = a.posed().clusters.find(c => c.limb === 'torso');
    // No torso cluster (mid-gib, exotic body): never cull what we cannot
    // measure — fall back to drawing it. No distance to band-test either, so
    // the refine twin stays off for it.
    if (!torso) {
      out.push(a); lastSeen.set(a.id, now);
      if (drawn) gateRefineTwin(ctx, a, null, true);
      continue;
    }
    const c = torso.center;
    ctx.world.bodySphere.center.set(c[0], c[1], c[2]);
    let seen = ctx.world.frustum.intersectsSphere(ctx.world.bodySphere);
    if (seen) {
      // ANY live limb cluster in sight keeps the body (actor-sight.ts). The
      // old two probes — torso centre and a point 0.6 m above it — were both
      // behind the wall while a body leaning out of cover already showed an
      // arm and its head: flesh culled, skeleton meshes not, so the owner saw
      // a bare skull and arm bones in the doorway (2026-09-20).
      // Sector levels add their walls, floors and ceilings (ctx.world.sightOccluder; null on
      // room levels, where this is the boxes-only test exactly).
      // The zone cull's camera flood first (game-zone-cull.ts): flesh in no flooded sector is out of sight, no rays.
      seen = bodyMaySee(ctx, c, flood)
        && bodyInSight(eye, a.posed().clusters, ctx.world.colliders, ctx.world.sightOccluder ?? undefined);
    }
    if (seen) lastSeen.set(a.id, now);
    const since = now - (lastSeen.get(a.id) ?? -Infinity);
    const kept = seen || since < CULL_DWELL_MS;
    if (kept) out.push(a);
    if (!drawn) continue;

    // Run 5b: the per-body refine gate (see gateRefineTwin).
    if (gateRefineTwin(ctx, a, c as Vec3, kept)) ctx.render.refinedBodies++;

    // Coverage estimate — only for bodies actually seen this frame, so a
    // body coasting on its dwell grace does not inflate the area.
    if (seen) {
      const dx = c[0] - eye[0], dy = c[1] - eye[1], dz = c[2] - eye[2];
      const dist = Math.hypot(dx, dy, dz);
      if (nearest === 0 || dist < nearest) nearest = dist;
      const r = ctx.world.bodySphere.radius;
      // Camera inside the bound: treat as full screen rather than dividing
      // by a distance that is about to go through zero.
      const frac = dist <= r ? 1 : Math.min(1, Math.PI * ((r / dist) * halfHpx / tanHalfFov) ** 2 / px);
      area += frac;
      if (frac > biggest) biggest = frac;
    }
  }
  if (!drawn) return out;
  ctx.world.coverage.screenFrac = Math.min(1, area);
  ctx.world.coverage.nearestM = nearest;
  ctx.world.coverage.biggestFrac = biggest;
  ctx.world.cullCounts.visible = out.length;
  return out;
}

/** THE POLYGON HALVES FOLLOW THE CULL (sector levels, 2026-10-25). Also settles the view upload a
 *  drawn body is owed (game-actor setViewSync). A body's kit (skinned armour and
 *  sculpted pieces) and its held prop are scene meshes three culls by frustum only, so a body the march
 *  cull dropped behind a wall still drew and skinned its kit and gun: at E1M1's start 111 skinned kit
 *  meshes and 48 gun meshes of 29 bodies sat in the scene, mostly behind walls. Shown when the body is
 *  in this frame's march set OR the tick's visual set (the padded cone, last frame's visible, the
 *  bodies within 3 m — all in sight), so the kit never leaves before the flesh does. A released prop
 *  lies on its own and stays shown. Sector levels only (ctx.world.sightOccluder set): room levels are
 *  unchanged for kits. Both paths settle any deferred poses before drawing. */
const kitDrawn = new Set<ZombieActor>();
export function syncKitVisibility(ctx: GameContext): void {
  const sector = !!ctx.world.sightOccluder;
  let hiddenWarm: THREE.Object3D | null = null;
  if (!sector && (ctx.world.level.def?.sectors || ctx.boot.deferredApi)) return;
  if (sector) {
    kitDrawn.clear();
    for (const a of ctx.render.drawnActors) kitDrawn.add(a);
  }
  let now = NaN;
  // Room kits keep their own visibility. Only visit the actual march set.
  for (const a of sector ? ctx.world.actors : ctx.render.drawnActors) {
    const visual = ctx.render.drawnVisual.has(a);
    if (!sector || kitDrawn.has(a)) {
      // The tick skipped the view upload of a body outside its visual set (game-tick VIEW SYNC): one the
      // march draws anyway is uploaded now, before the draw reads it. Back off again next tick if still out.
      a.setViewSync(true);
      // ...and its per-actor visual state, which the tick writes for the visual set only (view time, the
      // face's head shape): the same writes, so its first frame in sight is not a frame stale.
      if (!visual) {
        if (Number.isNaN(now)) now = ctx.demo.hold ? simTimeMs() / 1000 : performance.now() / 1000;
        a.view.setTime(now);
        const skull = headShape(a.drawnBody());
        if (skull) a.view.setHeadShape(skull.centre, skull.axes);
      }
    }
    if (!sector) continue;
    const ch = a.character;
    if (!ch) continue;
    const on = visual || kitDrawn.has(a);
    // The kit pre-warm's root of this step draws whatever the cull says (game-kit-prewarm.ts forcedRoot): out of
    // sight, behind a wall, it builds now rather than the frame it comes into view. Not in a CAPTURE draw
    // (game-seams-capture-views.ts): "out of the player's sight" can be in the capture camera's, where a forced kit
    // stood in the open without its body (E1M1 frame 15, a shifted view). Its build waits for a player-view frame.
    const warm = ctx.render.simCamera ? null : ctx.boot.kitPrewarm?.forcedRoot ?? null;
    if (!on && warm && (ch.kit?.object === warm || (ch.prop?.object === warm && !ch.prop.released))) hiddenWarm = warm;
    if (ch.kit) { ch.kit.object.visible = on || ch.kit.object === warm; guardHiddenMatrices(ctx, ch.kit.object); }
    if (ch.prop) guardHiddenMatrices(ctx, ch.prop.object);
    if (ch.prop && !ch.prop.released) ch.prop.object.visible = on || ch.prop.object === warm;
    else if (ch.prop) ch.prop.object.visible = true;
  }
  if (sector) ctx.boot.kitPrewarm?.limitHiddenRoot(hiddenWarm);
}

let warnedScaleDropsUpscale = false;

export function applySdfScale(ctx: GameContext, v: number) {
  // THE GUARD (2026-09-25, upscale-scale-guard.ts): the upscale stage only works at the
  // scale it was built around. Any other scale with it on showed the top-left quarter of
  // the march zoomed 2x (the 09-13..09-25 harness "skeleton, no flesh"), so drop it to
  // native first. Setting 0.5 again does NOT re-enable it — U key / setUpscale does.
  const layer = ctx.render.sdfLayer;
  const stageOn = layer.upscaleStage !== null;
  const stacked = stageOn && layer.temporalAccum.on && layer.checkerAccum && !layer.fullGridChecker;
  const r = resolveScaleWithUpscaler(v, stageOn, stacked);
  if (r.upscaler === 'native') {
    if (!warnedScaleDropsUpscale) {
      warnedScaleDropsUpscale = true;
      console.warn(`[sdf-scale] scale ${r.scale} with the upscale stage on (it needs ${upscaleMarchScale(stacked)}): `
        + 'switching the stage to NATIVE — a 2x stage at any other scale shows a quarter of the frame. '
        + 'Re-enable with U or __sdfGame.setUpscale.');
    }
    // The A/B native path when there is an A/B config (keeps upscaleAb.mode + label consistent);
    // it recurses here with the stage already off. A bare stage (debug probe) just goes.
    if (ctx.render.upscaleAb?.config) applyUpscaleAbMode(ctx, 'native');
    else layer.setUpscale(null);
  }
  ctx.render.sdfScale = r.scale;
  ctx.render.sdfLayer.setScale(ctx.render.sdfScale);
  ctx.boot.deferredApi?.setScale(ctx.render.sdfScale);
  sizeSdfLayer(ctx);
  // The AA footprint (aaCfg.x) is ONE PIXEL at the current SDF pass height;
  // a rung change moved that height, so refresh every live view (perf round
  // 2 task 6). Only called post-boot (tickAdaptive / the setSdfScale seam),
  // so `actors` below is always initialised here.
  const k = ctx.render.sdfLayer.pixelConeK;
  for (const a of ctx.world.actors) a.view.uniforms.aaCfg.value.x = k;
}

export const ADAPTIVE_WINDOW = 30;
export const PROBE_ABORT_FRAMES = 8;

export function tickAdaptive(ctx: GameContext, nowMs: number): void {
  if (!ctx.render.adaptiveEnabled) return;
  const failingProbe = ctx.render.adaptiveState.probing && ctx.render.adaptiveFrames.length >= PROBE_ABORT_FRAMES
    && (median(ctx, ctx.render.adaptiveFrames) > ctx.render.adaptiveBudgetMs * 1.1
      || ctx.render.adaptiveFrames.filter((f) => f > ctx.render.adaptiveBudgetMs * 1.8).length >= 2);
  if (ctx.render.adaptiveFrames.length < ADAPTIVE_WINDOW && !failingProbe) return;
  const recent = ctx.render.adaptiveFrames.slice(-ADAPTIVE_WINDOW);
  const sorted = [...recent].sort((a, b) => a - b);
  const next = stepAdaptive(ctx.render.adaptiveState, {
    nowMs,
    medianFrameMs: median(ctx, recent),
    p95FrameMs: sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))],
    budgetMs: ctx.render.adaptiveBudgetMs,
  });
  if (next.rung !== ctx.render.adaptiveState.rung) {
    applySdfScale(ctx, scaleForRung(next.rung));
    // Frames rendered at the OLD scale must not feed the next decision.
    ctx.render.adaptiveFrames.length = 0;
  }
  ctx.render.adaptiveState = next;
}

/** `booted` = false during main()'s boot, which sets the scale the way the ?accum block does. */
export function applyUpscaleAbMode(ctx: GameContext, mode: 'native' | 'nearest' | 'model', booted = true): UpscaleInfo {
  return applyUpscaleAbModeWarmed(ctx, mode, booted).info;
}

/** applyUpscaleAbMode, plus `warmed`: settles (never rejects) once a post-boot stage's pass
 *  precompile is done AND the loop's suspension is released; already settled when nothing compiled. */
function applyUpscaleAbModeWarmed(
  ctx: GameContext, mode: 'native' | 'nearest' | 'model', booted: boolean,
): { info: UpscaleInfo; warmed: Promise<void> } {
  const c = ctx.render.upscaleAb.config;
  if (!c) throw new Error('upscale A/B: no upscale config is active');
  const scaleTo = (v: number) => {
    if (booted) { applySdfScale(ctx, v); return; }
    ctx.render.sdfScale = v;
    ctx.render.sdfLayer.setScale(ctx.render.sdfScale);
    ctx.boot.deferredApi?.setScale(ctx.render.sdfScale);
  };
  let info: UpscaleInfo;
  if (mode === 'native') {
    info = ctx.render.sdfLayer.setUpscale(null);
    scaleTo(1);
    ctx.render.sdfLayer.setFieldStyle(ctx.render.upscaleAb.fieldStyle);
  } else {
    // STACK (ACCUM-UPSCALE-STACK-PLAN.md): with checker accumulation on, the stage's input is the
    // rebuilt 2x-march grid, so the march runs at HALF the stage's input scale.
    const acc = ctx.render.sdfLayer.temporalAccum;
    const stacked = acc.on && ctx.render.sdfLayer.checkerAccum && !ctx.render.sdfLayer.fullGridChecker;
    scaleTo(upscaleMarchScale(stacked));
    info = mode === 'nearest'
      ? ctx.render.sdfLayer.setUpscale({ model: 'zero', layout: c.layout, inputs: 'rgb', seed: 1 })
      : ctx.render.sdfLayer.setUpscale(c, ctx.render.upscaleAb.model ?? undefined);
  }
  ctx.render.upscaleAb.mode = mode;
  updateUpscaleAbLabel(ctx);
  // A stage built AFTER boot carries brand-new per-pass pipelines the boot
  // warm-up never saw; without this they compile on the first frame the new
  // stage runs, which is the same multi-second stall in miniature. Loop
  // SUSPENDED for the duration, exactly as warmPipelines does it: suspend()
  // leaves the loop's intent alone and release() re-applies the latest one.
  // This used setLoopRunning(false)/(true), which WRITE the intent, so a
  // bench() that paused the loop while this was in flight had it restarted
  // under its stepped frames and never returned (early-Z cost run, 2026-10-02).
  let warmed = Promise.resolve();
  if (booted && info.on) {
    ctx.boot.loopControl.suspend();
    warmed = ctx.render.sdfLayer.precompilePasses(ctx.boot.handle.scene, ctx.boot.handle.camera)
      .then((n) => console.log(`[warm] upscale stage passes compiled (${n})`))
      .catch((err) => console.warn('[warm] upscale stage precompile failed', err))
      .finally(() => { ctx.boot.loopControl.release(); });
  }
  return { info, warmed };
}

export async function enableTrainedUpscale(ctx: GameContext, name: string, layout?: string, booted = true, url?: string): Promise<UpscaleInfo> {
  const r = await fetch(url ?? `/__lab/upscale-model/${encodeURIComponent(name)}`, { cache: 'no-store' });
  if (!r.ok) throw new Error(`upscale model ${name}: HTTP ${r.status} (expected ${url ?? `.upscale-models/${name}/model.json`})`);
  const model = parseUpscaleModelJson(await r.json());
  const config = parseUpscaleConfig({ model: model.id, inputs: model.inputs, layout, seed: 1 });
  ctx.render.upscaleAb.config = config;
  ctx.render.upscaleAb.model = model;
  ctx.render.upscaleAb.modelName = name;
  // Resolve only once the stage's passes are compiled and the loop is back in its
  // intended state, so a caller that awaits this and then bench()es or step()s never
  // overlaps the precompile (which also moves the shared camera's layer mask).
  const { info, warmed } = applyUpscaleAbModeWarmed(ctx, 'model', booted);
  await warmed;
  return info;
}
