// src/lab/sdf-zombie/webgpu/game-deferred-setup.ts
//
// Wire the deferred coordinator and its scene producers when deferred rendering is selected.

import { DUNGEON_RIG, GALLERY_RIG } from './dungeon-lighting';
import { createGameDeferredRenderer, deferredEnvironmentFromRig } from './game-deferred-renderer';
import { legacyFlashKnee, type GameLightCandidate } from './game-deferred-lights';
import type { GameContext } from './game-context';

export function setupDeferred(ctx: GameContext): void {
  const { scene } = ctx.boot.handle;
  // THE DEFERRED COORDINATOR (?renderer=deferred only — M2 task 5). Owns the
  // deferred frame composition: shadow maps -> shared light list ->
  // environment -> G-buffer (mesh + SDF producer passes through the task-3
  // router) -> lit present -> forward content. It does NOT own simulation:
  // the light candidates and the environment are LIVE callbacks re-read
  // every frame, so boot never reads a not-yet-initialised game variable
  // (the muzzle light in particular is created inside the async gun load —
  // the closure reads `muzzleLight`, assigned when it resolves).
  //
  // Both the sdf layer and this coordinator are post-aa SINKS: whichever one
  // the frame actually draws presents into postAa's capture target (or the
  // canvas when every post effect is off). The legacy sdfLayer is still
  // created and sized in deferred mode — it is the sizing oracle the goo and
  // the resolution ladder already agree on — but its render is never called,
  // so its targets stay uninitialised and cost nothing.
  // -----------------------------------------------------------------------
  /** The muzzle PointLight, assigned when the gun GLB resolves (it is
   *  allocated once at intensity 0 and modulated per shot). Read live by the
   *  coordinator's lights() callback. */
  ctx.weapon.muzzleLight = null;
  ctx.boot.spotShadowParam = new URLSearchParams(location.search).get('spotshadow');
  ctx.boot.deferredApi = ctx.boot.deferredMode
    ? createGameDeferredRenderer({
      renderer: ctx.boot.handle.renderer,
      scene,
      lights: () => {
        const candidates: GameLightCandidate[] = [
          { id: 'flashlight', role: 'flashlight', light: ctx.lighting.flashlight.spot },
        ];
        if (ctx.weapon.muzzleLight) candidates.push({ id: 'muzzle', role: 'muzzle', light: ctx.weapon.muzzleLight });
        ctx.lighting.flickerLights.forEach((f, i) => {
          if (!f.light.userData.listOnly) candidates.push({ id: `fire-${String(i).padStart(2, '0')}`, role: 'practical', light: f.light });
        });
        return candidates;
      },
      environment: () => deferredEnvironmentFromRig(ctx.lighting.dungeonOn ? DUNGEON_RIG : GALLERY_RIG),
      // M2 task 5: the flashlight slot's march-key response for deferred
      // flesh, read LIVE from beamTuning — the same gain/shoulder the legacy
      // march replays per frame, so setBeamTuning moves BOTH paths together
      // and the constants cannot drift apart. knee = legacyFlashKnee(
      // shoulder): the march shader's own two-step conversion — shoulder 0
      // is compression OFF (knee 0), otherwise clamp(1 - shoulder, .05, .99)
      // — so every legal panel position packs (the raw `1 - shoulder` map
      // threw on shoulder 0 and .05 every frame). gain 0 is a PRESENT zero
      // (the beam leaves flesh) once packed, never an absent override.
      flashKey: () => ({ gain: ctx.vfx.beamTuning.gain, knee: legacyFlashKnee(ctx.vfx.beamTuning.shoulder) }),
      // M2 task 7 material-parity repair: the game's march materials keep
      // lodCfg.y at its 1 default (the legacy display decode is part of the
      // authored look — only lab-main ever flips it), so the deferred flesh
      // response gates ON here. With it the light pass shades packed flesh
      // with the authored spec/Fresnel/wet/AO response and applies the same
      // display decode; without it, deferred flesh keeps the flat M1
      // bounded approximation the owner rejected.
      fleshDisplay: () => true,
      renderEffects: (camera) => ctx.vfx.characterEffects.render(camera),
      flashlight: ctx.lighting.flashlight.spot,
      width: ctx.render.postAa.contentSize.width,
      height: ctx.render.postAa.contentSize.height,
    })
    : null;
  if (ctx.boot.deferredApi) {
    // Boot ablation (?spotshadow=0): the shadow maps never render. The
    // sampling-only diagnostic toggle lives on __sdfGame below.
    ctx.boot.deferredApi.setShadowGeneration(ctx.boot.spotShadowParam !== '0');
    ctx.render.postAa.addSink(ctx.boot.deferredApi);
    // Static scene routes. Everything ASYNC (kit/prop groups, chunks, baked
    // meshes, bone tubes) registers at its own creation site below.
    ctx.boot.deferredApi.router.register(ctx.world.levelGroup, 'mesh', 'full');
    ctx.boot.deferredApi.router.register(ctx.world.accentGroup, 'mesh', 'full');
    // Both are unlit MeshBasicNodeMaterial under levelGroup (created before
    // deferredApi exists, so they cannot self-register at their own creation
    // site): the level-wide 'mesh' registration above claims them first, and
    // materialEligibility rejects an unlit material for the opaque MRT pass,
    // hiding them in both the mesh and forward passes. Route them forward
    // explicitly — the nearest (most specific) registration wins. The disco
    // star mesh is added straight to the scene, outside levelGroup, so it
    // stays unregistered and the router already leaves unregistered
    // renderables alone in the forward pass.
    if (ctx.world.disco) ctx.boot.deferredApi.router.register(ctx.world.disco.ball, 'forward');
    if (ctx.world.train) for (const w of ctx.world.train.windows) ctx.boot.deferredApi.router.register(w, 'forward');
  }
}
