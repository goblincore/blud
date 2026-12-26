// src/lab/sdf-zombie/webgpu/game-render-camera.ts
//
// Configure the camera, view model, SDF layer and screen-space shadows.

import { createSdfLayer } from './sdf-layer';
import { adoptLateFx } from './game-train';
import { adoptDiscoFx } from './game-disco';
import { adoptEggFx } from './game-egg';
import { adoptEmergenceFx } from './game-emergence';
import { adoptLightFx } from './game-dynamic-light';
import { makeLens, visibleFovDeg } from './fisheye';
import { initialLensFov, restingFov, type FovControls } from './game-fov';
import { applyViewmodelFovScale, VIEWMODEL_REFERENCE_FOV_DEG } from './game-render-controls';
import type { GameContext } from './game-context';

export function fovControls(ctx: GameContext): FovControls {
  const { camera } = ctx.boot.handle;
  const { postAa, sdfLayer } = ctx.render;
  const read = () => {
    const seq = ctx.world.sequence;
    const impact = ctx.weapon.impact;
    const renderFovDeg = seq?.start ? seq.fovBase : impact.fovApplied ? impact.fovBase : camera.fov;
    const { centerFovDeg, strafePct, turnPct, dynamicFov, viewmodelFovDeg } = ctx.player;
    const weaponFov = viewmodelFovDeg === VIEWMODEL_REFERENCE_FOV_DEG ? undefined : viewmodelFovDeg;
    return { focus: ctx.render.focusLens, focusPct: ctx.render.focusPct, renderFovDeg, centerFovDeg, strafePct, turnPct, dynamic: !!dynamicFov, weaponFov, motion: dynamicFov?.tuning };
  };
  return {
    read,
    focusUnavailable() {
      if (ctx.boot.deferredMode) return 'Requires forward rendering';
      if (import.meta.env.DEV && new URLSearchParams(location.search).get('dream') === '1') return 'Unavailable in Studio';
      if (!postAa.fxaa) return 'Requires FXAA';
      if (sdfLayer.halfRate) return 'Requires full-rate rendering';
      return undefined;
    },
    visible() {
      const { renderFovDeg, centerFovDeg } = read();
      return visibleFovDeg(makeLens(renderFovDeg, centerFovDeg, postAa.lens.aspect));
    },
    preview(active) {
      if (ctx.player.dynamicFov) ctx.player.dynamicFov.preview = active;
    },
    change({ focus, focusPct, renderFovDeg, centerFovDeg, strafePct, turnPct, dynamic, weaponFov, motion }) {
      ctx.render.focusLens = focus;
      ctx.render.focusPct = focusPct;
      ctx.player.strafePct = strafePct;
      ctx.player.turnPct = turnPct;
      const current = read();
      ctx.player.viewmodelFovDeg = weaponFov ?? VIEWMODEL_REFERENCE_FOV_DEG;
      if (current.renderFovDeg === renderFovDeg && current.centerFovDeg === centerFovDeg && current.dynamic === !!dynamic) {
        if (ctx.player.dynamicFov) ctx.player.dynamicFov.tuning = motion;
        applyViewmodelFovScale(ctx);
        return;
      }
      ctx.player.dynamicFov = dynamic ? restingFov(motion) : undefined;
      // A punch or scripted shot will restore its own base. Update it too.
      const seq = ctx.world.sequence;
      const impact = ctx.weapon.impact;
      const offset = seq?.start ? seq.fovApplied - seq.fovBase : impact.fovApplied;
      if (impact.fovApplied) impact.fovBase = renderFovDeg;
      if (seq?.start) {
        seq.fovBase = renderFovDeg;
        seq.fovApplied = renderFovDeg + offset;
      }
      ctx.player.centerFovDeg = centerFovDeg;
      camera.fov = renderFovDeg + offset;
      camera.updateProjectionMatrix();
      postAa.setLens(camera.fov, centerFovDeg + offset);
      applyViewmodelFovScale(ctx);
      sdfLayer.setConeGeometry(renderFovDeg, sdfLayer.targetSize.height);
      sdfLayer.resetTemporalAccum();
    },
  };
}

export function setupCameraAndMarch(ctx: GameContext, accumulating: boolean): void {
  const { camera } = ctx.boot.handle;
  // THE FISHEYE. The camera renders WIDER than the player sees and the blit
  // squeezes it back, which is what buys the bulge without losing the frame
  // to a warp that reaches off the buffer. `centerFovDeg` is the look knob;
  // camera.fov is what pays for it. Both live on __sdfGame.
  // CO-INVARIANT: camera.fov and postAa's lens must never disagree about the
  // render FOV. Right now the only writers are the two seams below, which
  // keep that promise by construction. If anything else ever moves
  // camera.fov directly (aimFrustum's own comment already anticipates a
  // future ADS/recoil tween), it must re-call
  // `postAa.setLens(camera.fov, centerFovDeg)` in the same breath, or the
  // blit's squeeze silently stops matching the frustum that drew the frame
  // — see post-aa.ts's own setRenderCap note for the same class of hazard.
  const lens = initialLensFov(new URLSearchParams(location.search), import.meta.env.DEV);
  ctx.player.strafePct = lens.strafePct;
  ctx.player.turnPct = lens.turnPct;
  ctx.player.centerFovDeg = lens.centerFovDeg;
  ctx.render.focusLens = lens.focus;
  ctx.render.focusPct = lens.focusPct;
  ctx.player.dynamicFov = lens.dynamic ? restingFov(lens.motion) : undefined;
  camera.fov = lens.renderFovDeg;
  camera.updateProjectionMatrix();
  ctx.render.postAa.setLens(camera.fov, ctx.player.centerFovDeg);
  // THE VIEW MODEL'S OWN FOV. Narrowing the world FOV to 46 magnifies
  // everything drawn through it, the first-person weapons included, and at
  // 46 the shorty is mostly off the bottom of the frame. Rather than retune
  // every weapon's offsets against a number the owner is still tuning by
  // eye, the weapons keep the FOV they were framed at and the rig pays the
  // difference — see viewmodelFovScale(). The rig itself is created with the
  // view model, below; this only records the FOV. Set equal to
  // `centerFovDeg` to put the weapons back under the world FOV.
  ctx.player.viewmodelFovDeg = lens.weaponFov ?? VIEWMODEL_REFERENCE_FOV_DEG;
  // Runtime march normals (a second march attachment + renderer MRT) are allocated ONLY when the
  // boot asks for a model that reads them: `?upscaleinputs=rgbn|rgbdn`, a trained model whose name
  // contains 'rgbn'/'rgbdn', or an explicit `?upscalenormals=1`. Every other boot — including
  // `?upscale=trained&upscalemodel=s32-rgbd-best` — keeps the single-attachment march exactly as
  // shipped (owner 2026-09-12: "performance worse post this change" was the unconditional MRT).
  // Run 5: the refine twins + output-res refine targets (sdf-layer REFINE_LAYER) exist only when the
  // boot asks: `?refine=1`, or a trained model whose name contains 'headr' (run-5 exports). `?refine=0`
  // forces off. Refine implies the normal attachments.
  //
  // GRAPHICS LEVEL (owner 2026-09-13). `?graphics=high` swaps the shipped default upscaler for the
  // run-5b refine head, which READS the normal attachments and REQUIRES the refine pass — both are
  // boot allocations, which is why this is a URL parameter and not a live toggle. `?upscale=0` (the
  // native march) still allocates nothing extra even at 'high': there is no stage to feed.
  ctx.boot.graphics =
    new URLSearchParams(location.search).get('graphics') === 'high' ? 'high' : 'default';
  ctx.boot.graphicsHighUpscale = ctx.boot.graphics === 'high'
    && new URLSearchParams(location.search).get('upscale') !== '0';
  ctx.render.refineWanted = (() => {
    const q = new URLSearchParams(location.search);
    if (q.get('refine') === '1') return true;
    if (q.get('refine') === '0') return false;
    if (ctx.boot.graphicsHighUpscale) return true;
    return /headr(-|$)/.test(q.get('upscalemodel') ?? '');
  })();
  ctx.boot.marchNormalsWanted = ctx.render.refineWanted || (() => {
    const q = new URLSearchParams(location.search);
    if (q.get('upscalenormals') === '1') return true;
    if (q.get('upscalenormals') === '0') return false;
    const inputs = q.get('upscaleinputs') ?? '';
    const name = q.get('upscalemodel') ?? '';
    return /rgbd?n\b/.test(inputs) || /rgbd?n(-|$)/.test(name) || q.get('upscalehead') === '1';
  })();
  // `?refineband=near,far` — the bench and the smoke widen or narrow the band.
  {
    const raw = new URLSearchParams(location.search).get('refineband');
    if (raw) {
      const parts = raw.split(',').map(Number);
      const n = parts[0] ?? NaN, f = parts[1] ?? NaN;
      if (Number.isFinite(n) && Number.isFinite(f) && f > n && n >= 0) { ctx.render.refineBand.near = n; ctx.render.refineBand.far = f; }
    }
  }
  // Motion vectors step 2: `?accum=1` also allocates the object-motion attachment accumulation v2
  // reprojects with (boot-time: the attachment count is fixed with the march target).
  ctx.render.sdfLayer = createSdfLayer(ctx.boot.handle.renderer, { marchNormals: ctx.boot.marchNormalsWanted, refine: ctx.render.refineWanted, marchMotion: accumulating && new URLSearchParams(location.search).get('accummotion') !== '0' });
  adoptLateFx(ctx);
  adoptLightFx(ctx);
  adoptDiscoFx(ctx);
  adoptEggFx(ctx);
  adoptEmergenceFx(ctx);
  if (ctx.render.refineWanted) ctx.render.sdfLayer.setRefine(true);
  ctx.render.postAa.addSink(ctx.render.sdfLayer);

  // SSCS — screen-space contact shadows (post-sscs.ts, 2026-09-09 shadow
  // continuity). Default ON here (the post-aa factory stays neutral);
  // ?sscs=off is the escape hatch, and the parity/bench drivers should pass
  // it — with the stage on, the all-off parity path is not what runs.
  // LEGACY PATH ONLY: the flesh mask is the march target's depth-in-alpha,
  // which field modes repurpose at half height and deferred mode replaces
  // with its own G-buffer (?skeleton=volume players: add &sscs=off).
  // SHIPS OFF (owner decision, 2026-09-10): the FPV weapon is always inside
  // SSCS's 0.8 m march volume (the flashlight is mounted at the weapon), so
  // melee-range receivers painted a weapon-silhouette contact-shadow smear —
  // the gray rectangle that moves with the gun. Excluding the viewmodel from
  // the occluder depth is the proper fix; until then ?sscs=on opts in.
  ctx.boot.sscsParam = new URLSearchParams(location.search).get('sscs');
  ctx.boot.sscsEnabled = ctx.boot.sscsParam === 'on' && !ctx.boot.deferredMode;
  if (ctx.boot.sscsEnabled) {
    ctx.render.postAa.setSscsFleshTex(ctx.render.sdfLayer.marchTarget.texture);
    ctx.render.postAa.setSscs(true);
  }
}
