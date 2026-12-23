// src/lab/sdf-zombie/webgpu/game-seams-render-quality.ts
//
// The window.__sdfGame render-quality members: FOV, impact splash, shell, upscale, SDF scale, fisheye and viewmodel FOV controls.
//
// Members lifted verbatim out of game-main.ts's `window.__sdfGame` literal.
// Every one needed nothing but the GameContext, so this factory takes no deps.
//
// Plan: docs/superpowers/plans/2026-09-17-game-main-decomposition.md

import type { GameContext } from './game-context';
import * as THREE from 'three/webgpu';
import { clampFovDeg } from './fisheye';
import { applySdfScale, applyViewmodelFovScale, enableTrainedUpscale, fisheyeReport, sizeSdfLayer, updateUpscaleAbLabel } from './game-render-controls';
import { ensureImpactSplashLayer } from './game-wound-vfx';
import { bloodMixReport, setBloodMix, setBloodMixSheetSlide } from './game-blood-mix';
import type { BloodMixInput } from '../blood-mix';
import { shellAmpOf } from './game-hit-trace';
import { impactSplashPresets, impactSplashProfiles, resolveImpactSplashProfile, type ImpactSplashProfile, type ImpactSplashWeapon } from './impact-splash-profiles';
import { UPSCALE_SCALE, parseUpscaleConfig } from './upscale/upscale-model';
import { runUpscaleSelfCheck } from './upscale/upscale-selfcheck';
import { type UpscaleInfo } from './upscale/upscale-stage';

export function createRenderQualitySeams(ctx: GameContext) {
  const { scene, camera } = ctx.boot.handle;
  return {
    setRenderFov: (deg: number) => {
      if (Number.isFinite(deg)) {
        if (ctx.player.dynamicFov) {
          ctx.player.dynamicFov = undefined;
          applyViewmodelFovScale(ctx);
        }
        camera.fov = clampFovDeg(deg);
        camera.updateProjectionMatrix();
        ctx.render.postAa.setLens(camera.fov, ctx.player.centerFovDeg);
        sizeSdfLayer(ctx);
      }
      return fisheyeReport(ctx);
    },
    /**
     * SUPPLEMENTARY IMPACT SPLASH (2026-09-13). A procedural crown fired ON
     * TOP of the existing slug gout — it replaces nothing and mutates no
     * shared constant, so the Current slug stays exactly as tuned. OFF unless
     * this is called or ?impactsplash=1 is present; enabling it creates the
     * layer on first use (sharing the flesh light rig) and adds it to the
     * scene. Disabling keeps the layer but hides it, so toggling costs no
     * rebuild.
     */
    setImpactSplash(o: { enabled?: boolean; weapon?: ImpactSplashWeapon; preset?: keyof typeof impactSplashPresets; profile?: Partial<ImpactSplashProfile> } = {}) {
      const weapon = o.weapon ?? 'slug';
      if ((o.profile || o.preset) && Object.hasOwn(impactSplashProfiles, weapon)) {
        const base = o.preset && Object.hasOwn(impactSplashPresets, o.preset) ? impactSplashPresets[o.preset] : impactSplashProfiles[weapon];
        impactSplashProfiles[weapon] = resolveImpactSplashProfile({ ...base, ...o.profile });
      }
      if (o.enabled !== undefined) ctx.panels.impactSplashEnabled = o.enabled;
      if (ctx.panels.impactSplashEnabled) ensureImpactSplashLayer(ctx);
      ctx.panels.impactSplashLayer?.setVisible(ctx.panels.impactSplashEnabled || ctx.panels.bloodMix.enabled);
      return {
        enabled: ctx.panels.impactSplashEnabled,
        available: ctx.panels.impactSplashLayer !== null,
        profiles: structuredClone(impactSplashProfiles),
        events: ctx.panels.impactSplashLayer?.eventCount ?? 0,
      };
    },
    /**
     * BLOOD MIX (2026-12-07; game-blood-mix.ts, ../blood-mix.ts). ON at boot since 2026-12-08 unless ?bloodmix=0 is
     * present. `true`: every blood hit plays the recipe for its situation (a pellet, a solid hit, a stump) through
     * the splash layer's baked sheets, with its mist and small droplets, and the recipe's spray replaces that
     * hit's usual gout. A recipe's name ('pellet', 'slug', 'stump', 'sheets-only'), a partial recipe object or
     * either as JSON: that one recipe for every hit. `false` / 'off': back to the shipped blood. The baked
     * burst's landings become surface stains when `?surfaceblood=1` / setSurfaceBlood(true) is on, floor splats
     * otherwise. Returns the state; throws on a recipe it cannot read.
     */
    setBloodMix: (value: boolean | string | BloodMixInput | null = true) => setBloodMix(ctx, value),
    bloodMixState: () => bloodMixReport(ctx),
    /** The baked burst's CAMERA SLIDE in metres (2026-12-08; ../blood-sheet-cards.ts camSlide, default 0.25):
     *  the card draws the same on screen but that much nearer, so a sideways burst is not hidden by the near
     *  half of the body. 0 = off (the plane through the wound, as before). Also `?sheetslide=<metres>`. */
    setSheetSlide: (metres: number) => setBloodMixSheetSlide(ctx, metres),
    /** The outer-hull shell march (shell-hull-outer.ts). Ships ON —
     *  owner-passed 2026-08-31 after the stale-hull mask fix; -40%/-54%
     *  frame time at real-render parity. This is the kill switch. */
    setShell(on: boolean) {
      ctx.render.sdfLayer.setShellEnabled(on);
      if (on) ctx.world.outerHull.update(ctx.world.actors.map(a => a.posed()), { shellAmp: shellAmpOf(ctx) });
    },
    /** NEURAL UPSCALE (spec 2026-09-11). Enabling also sets the march scale to 0.5
     *  through applySdfScale (the game's own state). `null` turns the stage off and
     *  leaves the scale alone — callers restore it. `{ model }` = random weights (cost/parity
     *  only) and returns the info. `{ trained: '<name>' }` loads a trained export from the dev
     *  model store and returns a PROMISE of the info (P3); it rejects if the model is missing or invalid.
     *  It resolves only after the new stage's passes are precompiled and the rAF loop is back in its
     *  intended state, so `await setUpscale(...)` then `bench()` is safe. */
    setUpscale: (
      raw: { model?: string; layout?: string; inputs?: string; seed?: number; trained?: string } | null,
    ): UpscaleInfo | Promise<UpscaleInfo> => {
      if (raw === null) {
        ctx.render.upscaleAb.config = null;
        ctx.render.upscaleAb.model = null;
        ctx.render.upscaleAb.modelName = null;
        updateUpscaleAbLabel(ctx);
        return ctx.render.sdfLayer.setUpscale(null);
      }
      if (raw.trained !== undefined) return enableTrainedUpscale(ctx, raw.trained, raw.layout);
      const cfg = parseUpscaleConfig(raw);
      applySdfScale(ctx, UPSCALE_SCALE);
      const info = ctx.render.sdfLayer.setUpscale(cfg);
      ctx.render.upscaleAb.config = cfg;
      ctx.render.upscaleAb.model = null;
      ctx.render.upscaleAb.modelName = null;
      ctx.render.upscaleAb.mode = 'model';
      updateUpscaleAbLabel(ctx);
      return info;
    },
    get shell() {
      return {
        enabled: ctx.render.sdfLayer.shellEnabled,
        instances: ctx.world.outerHull.instanceCount,
        // An overflowed hull leaves flesh uncovered, which under a bounded
        // march is a HOLE, not a slightly worse bound. Never ignore this.
        overflowed: ctx.world.outerHull.overflowed,
        shellAmp: shellAmpOf(ctx),
      };
    },
    /** SDF-pass scale relative to the capped buffer (1.0 = 1:1). With the upscale stage on
     *  (the shipped default), anything but its scale (0.5) drops the stage to NATIVE with a
     *  one-time warning — see upscale/upscale-scale-guard.ts. Setting 0.5 again does not
     *  re-enable it; the shipped state is setSdfScale(0.5) on a fresh boot. */
    setSdfScale: (v: number) => applySdfScale(ctx, v),
    // ---------------------------------------------------------------
    // THE FISHEYE. setFisheye(deg) sets the apparent vertical FOV at
    // screen CENTRE; setRenderFov(deg) sets what the camera actually
    // draws. The bend is the ratio between them, so raising the render
    // FOV at a fixed centre FOV bends harder AND shows more world —
    // at the cost of more of it being marched. setFisheye(camera.fov)
    // (or anything wider) turns the lens off exactly.
    //
    // Both setters clamp with clampFovDeg — the same clamp makeLens applies
    // internally — so camera.fov and the lens can never disagree about the
    // render FOV (a stray setRenderFov(500) would otherwise squeeze the
    // frame with a lens clamped to 179 while the frustum drew at 500). Both
    // reject non-finite input as a no-op rather than feeding a NaN into
    // camera.updateProjectionMatrix() (a dead frame) or into makeLens (whose
    // clamp does not catch NaN either — see fisheye.ts). Both return the
    // report that .fisheye also returns, so the console shows what actually
    // landed, not what was typed.
    // ---------------------------------------------------------------
    setFisheye: (deg: number) => {
      if (Number.isFinite(deg)) {
        ctx.player.dynamicFov = undefined;
        ctx.player.centerFovDeg = clampFovDeg(deg);
        ctx.render.postAa.setLens(camera.fov, ctx.player.centerFovDeg);
        // The world FOV moved, so the view model's compensation has to move
        // with it or the weapons drift off-frame again. Same clamp, same
        // breath — the pairing this whole block's CO-INVARIANT note is about.
        applyViewmodelFovScale(ctx);
      }
      return fisheyeReport(ctx);
    },
    /**
     * The centre FOV the FIRST-PERSON WEAPONS are framed at, independent of
     * the world's. Defaults to VIEWMODEL_REFERENCE_FOV_DEG — the FOV every
     * weapon pose was authored against — so the weapons are unmoved by world
     * FOV tuning. Pass `__sdfGame.fisheye.centerFovDeg` to put them back
     * under the world FOV (bigger and closer as it narrows); pass a WIDER
     * number than the reference to shrink the weapon further into the corner.
     *
     * Rejects non-finite input as a no-op and shares makeLens's clamp, for
     * the same reasons setFisheye does.
     */
    setViewmodelFov: (deg: number) => {
      if (Number.isFinite(deg)) {
        ctx.player.viewmodelFovDeg = clampFovDeg(deg);
        if (ctx.player.dynamicFov?.tuning) {
          ctx.player.dynamicFov.tuning = { ...ctx.player.dynamicFov.tuning, weaponMovingFov: undefined };
        }
        applyViewmodelFovScale(ctx);
      }
      return fisheyeReport(ctx);
    },
    /** renderFovDeg is what is drawn, visibleFovDeg what reaches the
     *  screen (the warp crops the mid-edges), centerFovDeg what the
     *  middle reads as. Tune against `visible`, not `render`. */
    get fisheye() {
      return fisheyeReport(ctx);
    },

    /** P3: the trained models in the dev store (GET /__lab/upscale-models). */
    upscaleModels: async () => {
      const r = await fetch('/__lab/upscale-models', { cache: 'no-store' });
      if (!r.ok) throw new Error(`upscaleModels: HTTP ${r.status}`);
      return r.json();
    },
    /** G1-parity (spec 2026-09-11): GPU output vs the CPU twin, in-page. Requires
     *  freeze(true) + setRenderLock(true) first. Returns statistics only. */
    upscaleSelfCheck: (opts?: { compareLayouts?: boolean }) => runUpscaleSelfCheck({
      renderer: ctx.boot.handle.renderer,
      layer: ctx.render.sdfLayer,
      camera: camera as THREE.PerspectiveCamera,
      renderFrames: (n: number) => { ctx.boot.handle.setLoopRunning(false); for (let k = 0; k < n; k++) ctx.boot.handle.step(1 / 60); },
      resolveGpu: () => ctx.boot.handle.resolveGpu(),
    }, opts ?? {}),
  };
}
