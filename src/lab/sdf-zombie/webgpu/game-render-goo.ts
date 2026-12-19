// src/lab/sdf-zombie/webgpu/game-render-goo.ts
//
// Set up screen-space blood, motion blur capture stages and the goo tuning panel.

import * as THREE from 'three/webgpu';
import type { GameContext } from './game-context';
import { IMPACT_GOUT } from '../blood-sim';
import { createGooLayer } from './goo-layer';
import { createShutterGameLayer, readShutterGameSettings } from './shutter-game-layer';
import { createGibShutterLayer, readGibShutterSettings } from './gib-shutter-layer';
import { createShutterPanel, shutterPanelHost } from './shutter-panel';
import { createGooPanel } from './goo-panel';
import { ensureImpactSplashLayer } from './game-wound-vfx';
import { setBloodMix, setBloodMixSheetSlide } from './game-blood-mix';

export function setupGoo(ctx: GameContext): void {
  const { scene, camera } = ctx.boot.handle;
  // GOO — screen-space metaball blood (X1.bleed-look round 2). The owner's
  // brief was "viscous and gooey and shiny blobbys and no hard edges ...
  // kinda like the metablob for the goo system", which is goo-layer.ts's own
  // job description; round 1's ribbons were judged "too thin and
  // uninteresting" because lines cannot be volumes.
  //
  // It shares a body view's light uniform NODES — not copies — so the goo and
  // the flesh stay lit by one rig. That is why it is created HERE, after the
  // actors: those nodes do not exist until a view does.
  // -----------------------------------------------------------------------
  ctx.goo.rigView = ctx.world.actors[0]?.view;
  if (ctx.goo.rigView) {
    ctx.goo.layer = createGooLayer(ctx.boot.handle.renderer, {
      lightDir: ctx.goo.rigView.uniforms.lightDir,
      keyColor: ctx.goo.rigView.uniforms.keyColor,
      lightCfg: ctx.goo.rigView.uniforms.lightCfg,
    });
    ctx.render.postAa.addSink(ctx.goo.layer);
    const t = ctx.render.sdfLayer.targetSize;
    ctx.goo.layer.setSize(t.width, t.height);
    // Game defaults. The threshold trades two failure modes against each
    // other and BOTH were hit on the way here:
    //   too low  -> every isolated droplet clears it and draws its own oval
    //               (three rounds of "little oval drops"; the old 0.95 clamp
    //               made this unavoidable, since a lone blob peaks near 1.0)
    //   too high -> only dense overlap draws, so an ordinary pellet hit
    //               renders NOTHING (measured: 10 droplets, zero pixels)
    // 0.6 sits where dense stream sections fuse into connected ropes while a
    // thin hit still reads. Fat blobs and wide blur do the fusing; mist
    // carries the sparse case and the satellite grain the references show.
    // Tune live with __sdfGame.setGooTuning — 1.2+ for heavy ropes, 0.4 for
    // a wetter, beadier read.
    // GAME-PAGE GOO DEFAULTS — the owner's own tuning pass, 2026-08-31,
    // found on the live panel and pasted back verbatim. Set here rather than
    // in GOO_TUNING because that table is shared with the LAB, whose look was
    // tuned separately and must not move.
    //
    // Worth reading as a whole, because it is not where I expected to land:
    // small blobs (0.14), almost NO blur (0.5), stretch at maximum, gloss at
    // maximum, and a nearly stationary gout. That is a sharp, wet, elongated
    // read — the opposite of the round fused mass I kept steering toward.
    ctx.goo.layer.setSizeScale(0.14);
    ctx.goo.layer.setThreshold(0.65);
    // BLUR OFF (owner, 2026-08-31: "we can remove the blur"). 0 bypasses both
    // blur passes ENTIRELY — not a degenerate copy — so this is also two
    // fewer full-screen passes per frame. The code stays because goo-layer is
    // shared with the LAB, whose look is tuned around blurPx 2.5.
    ctx.goo.layer.setBlurPx(0);
    // DEPTH, not overlay. Overlay never depth-tests, so blood paints over the
    // crate it is behind and over the far side of the body it came out of,
    // which reads as a sticker regardless of scale. Overlay was added to
    // route around a depth blocker that turned out not to exist — the real
    // bug was the post-aa sink — so the reconstruction gets to do its job.
    ctx.goo.layer.setMode('depth');
    ctx.goo.layer.setStretch(4);
    ctx.goo.layer.setEdge(2.75);
    ctx.goo.layer.setAbsorb(1.6);
    ctx.goo.layer.setSpec(2.85);
    ctx.goo.layer.setGloss(220);
    ctx.goo.layer.setRim(0);
    // shadowRed RETUNED 0.12 -> 0.19 for the dungeon (owner, 2026-09-01).
    // Its whole job is that blood never reads black, and it was calibrated
    // against WHITE gallery walls that this relight deleted — against dark
    // wet stone the old floor was not enough to keep shadowed blood red.
    ctx.goo.layer.setShadowRed(0.19);

    // Smooth full-grid goo is the accepted default. Connections and sheets
    // remain opt-in; original reconstruction is available for comparison.
    const gooCandidateBoot = new URLSearchParams(location.search);
    ctx.goo.reconstruction = gooCandidateBoot.get('goorecon') === 'original' ? 'original' : 'smooth';
    ctx.goo.layer.setDensityScale(1);
    ctx.goo.connectionsEnabled = gooCandidateBoot.get('gooconnections') === '1';
    ctx.goo.sheetsEnabled = gooCandidateBoot.get('goosheets') === '1';
    ctx.goo.layer.setReconstruction(ctx.goo.reconstruction);

    // SELECTIVE SHUTTER BLUR (2026-09-17). Owner-accepted lab look, now a
    // shipped default: fixed 320°/360/20 s (44.44 ms) exposure on airborne
    // blood. The layer partitions THIS goo layer's density input (see
    // GooSelection) and composites as post-aa's pre-post capture stage, so the
    // blur runs in working-linear space before SSCS/FXAA/VHS and never touches
    // gameplay physics. Failure is surfaced through __sdfGame.bloodBlur.error,
    // never silently swallowed.
    ctx.panels.shutterGame = createShutterGameLayer({
      renderer: ctx.boot.handle.renderer,
      gooLayer: ctx.goo.layer,
      settings: readShutterGameSettings(location.search),
      onError: (message) => {
        // eslint-disable-next-line no-console
        console.error('[shutter-game] disabled after error:', message);
      },
    });
    // FLYING-GIB SHUTTER BLUR (2026-09-17, shutter task 3): the gib twin,
    // SHARING the blood exposure contract and adding its own on/off switch.
    // `?gibblur=0` disables only the gib layer.
    const gibSettings = readGibShutterSettings(location.search);
    gibSettings.exposureSeconds = ctx.panels.shutterGame.exposureSeconds;
    gibSettings.maxStreakPx = ctx.panels.shutterGame.maxStreakPx;
    gibSettings.seedScale = ctx.panels.shutterGame.seedScale;
    gibSettings.depthBiasM = ctx.panels.shutterGame.depthBiasM;
    // EXPLICIT ROUTE LIMIT (task 3). The gib layer isolates pieces by rendering
    // the LIVE scene through a dedicated layer; in the deferred route the gib
    // meshes are G-buffer producers with route-assigned materials, and that
    // isolated draw is neither validated nor safe (it re-triggers the deferred
    // march shader's pre-existing pipeline errors). Rather than silently leave
    // moving gibs excluded-but-undrawn, the gib blur is hard-off in deferred and
    // the gibs render sharp through their normal route. Reported, not hidden.
    const gibRouteSupported = !ctx.boot.deferredMode;
    if (!gibRouteSupported && gibSettings.enabled) {
      // eslint-disable-next-line no-console
      console.warn('[gib-shutter] deferred route: gib motion blur stays off '
        + '(only the legacy forward route is validated); gibs render sharp');
    }
    ctx.gibs.shutter = createGibShutterLayer({
      renderer: ctx.boot.handle.renderer,
      settings: gibSettings,
      supported: gibRouteSupported,
      onError: (message) => {
        // eslint-disable-next-line no-console
        console.error('[gib-shutter] disabled after error:', message);
      },
    });
    // `?giboccluder=0` disables the blood-against-blurred-gib depth test. It is
    // the A/B control for the mutual-occlusion evidence; ON is the shipped
    // behaviour. Parsed here (not in the layer) because it is a blood-pass
    // concern, not a gib-layer one.
    ctx.gibs.occluderEnabled = new URLSearchParams(location.search).get('giboccluder') !== '0';
    // ONE capture stage chains both layers: gibs first (they are opaque and
    // write their own depth in the layer), then blood over the gib-resolved
    // target. The blood resolve keeps occlusion against the capture's clean
    // static depth; the gib resolve occludes against that same depth.
    ctx.render.postAa.setCaptureStage((capture) => {
      let src: THREE.RenderTarget = capture;
      let gibDepth: THREE.DepthTexture | null = null;
      // GIBS DEGRADE (defer-compile task): the gib shutter draws the SAME
      // chunk material in its rgba16float context, so while the chunk program
      // is not ready its `capture` must not run — that draw would build the
      // second cold pipeline synchronously mid-frame. Nothing is selected, so
      // the blood pass sees the clean capture exactly as with gib blur off.
      if (ctx.gibs.shutter && ctx.boot.warmBackground.gibDraw() === 'draw') {
        const g = ctx.gibs.shutter.capture(capture, scene, camera);
        if (g) {
          src = g;
          gibDepth = ctx.gibs.shutter.occluderDepth;
        }
      }
      if (ctx.goo.enabled && ctx.panels.shutterGame) {
        // The blood resolve was built against the raw capture; point it at the
        // gib result so a blurred gib is not painted over by the blood pass.
        ctx.panels.shutterGame.setSceneTexture(src.texture);
        // MUTUAL OCCLUSION (task 4): the selected gibs were lifted out of the
        // clean capture, so their depth is NOT in `capture.depthTexture`. Hand
        // the blood resolve the gib layer's own depth so blood behind a
        // blurred gib is dropped instead of composited over it. `null` (gib
        // blur off / nothing selected) restores the single-depth behaviour.
        ctx.panels.shutterGame.setOccluderDepth(ctx.gibs.occluderEnabled ? gibDepth : null);
        const b = ctx.panels.shutterGame.capture(capture, ctx.vfx.bloodSim, camera);
        if (b) src = b;
      }
      return src === capture ? null : src;
    });
    // PREWARM against the real capture target: the layer/seed allocation and the
    // resolve/selected-layer pipeline compile happen here, at boot, instead of
    // stalling the first live blood/gib frame (measured ~0.26 s, 2026-09-17).
    ctx.panels.shutterGame.prewarm(ctx.render.postAa.captureTarget);
    ctx.gibs.shutter.prewarm(ctx.render.postAa.captureTarget);
    void ctx.panels.shutterGame.precompile();
    // Player-facing controls: separate blood/gib switches, SHARED exposure (ms)
    // and max-trail length. Ships visible like its sibling panels; debug seams
    // stay on the API.
    ctx.panels.shutterPanel = createShutterPanel(shutterPanelHost(ctx.panels.shutterGame, ctx.gibs.shutter));
    ctx.panels.shutterPanel.setVisible(true);
    const disposeShutter = (): void => {
      ctx.render.postAa.setCaptureStage(null);
      ctx.panels.shutterGame?.dispose();
      ctx.gibs.shutter?.dispose();
    };
    window.addEventListener('pagehide', disposeShutter);
    import.meta.hot?.dispose(() => {
      disposeShutter();
      window.removeEventListener('pagehide', disposeShutter);
    });

    // SUPPLEMENTARY IMPACT SPLASH boot flag. Read AFTER the shipping defaults
    // so it can only ever add the new crown, never move a shipped value. It
    // is independent of the goo candidates above.
    ctx.panels.impactSplashEnabled = gooCandidateBoot.get('impactsplash') === '1';
    if (ctx.panels.impactSplashEnabled) ensureImpactSplashLayer(ctx);
    // BLOOD MIX boot flag (game-blood-mix.ts): ON by default since 2026-12-08 (a recipe per hit kind);
    // ?bloodmix=<recipe name> plays that one recipe for every hit, ?bloodmix=0 (or off) is the shipped blood.
    const bloodMixBoot = gooCandidateBoot.get('bloodmix') ?? '1';
    if (bloodMixBoot !== '0' && bloodMixBoot !== 'off') {
      try { setBloodMix(ctx, bloodMixBoot); } catch (err) { console.warn('[sdf-game] ?bloodmix ignored:', err); }
      // ?sheetslide=<metres>: the baked burst's camera slide (0 = off; default BLOOD_SHEET_TUNING.camSlide).
      const sheetSlideBoot = gooCandidateBoot.get('sheetslide');
      if (sheetSlideBoot !== null) setBloodMixSheetSlide(ctx, Number(sheetSlideBoot));
    }

    // Live tuning panel (owner ask, 2026-08-31: "add a ui i can tune the goo
    // manually"). The look is a five-knob family found by sweeping two at a
    // time and watching; retyping setGooTuning after every reload is not a
    // sweep. Goo ships ON, so the panel ships VISIBLE with it — this is a
    // debug page and the panel is the reason to turn the layer on at all.
    // Dismissable with __sdfGame.gooPanel(false), which is also what the
    // headless look-capture calls so screenshots frame the room, not the UI.
    const L = ctx.goo.layer;
    ctx.panels.gooPanel = createGooPanel([
      { key: 'sizeScale', group: 'goo', min: 0.05, max: 1.5, step: 0.01,
        hint: 'World-size multiplier per blob. The scale knob: too high and the mass swallows the room.',
        get: () => L.sizeScale, set: v => L.setSizeScale(v) },
      { key: 'threshold', group: 'goo', min: 0.05, max: 4, step: 0.05,
        hint: 'Density needed to be goo. A LONE blob peaks near 1.0, so below 1 every isolated droplet draws its own shape.',
        get: () => L.threshold, set: v => L.setThreshold(v) },
      { key: 'blurPx', group: 'goo', min: 0, max: 16, step: 0.5,
        hint: 'Gaussian sigma. Wider blur fuses neighbouring peaks BEFORE the threshold sees them — the grapes-to-sheets knob.',
        get: () => L.blurPx, set: v => L.setBlurPx(v) },
      { key: 'stretch', group: 'goo', min: 0, max: 4, step: 0.05,
        hint: 'Velocity elongation cap. 0 = round blobs. High values turn a fast gout into a starburst of needles.',
        get: () => L.stretch, set: v => L.setStretch(v) },
      { key: 'edge', group: 'goo', min: 1.05, max: 4, step: 0.05,
        hint: 'Soft-edge band width, as a multiple of threshold.',
        get: () => L.edge, set: v => L.setEdge(v) },
      { key: 'absorb', group: 'goo', min: 0, max: 3, step: 0.05,
        hint: 'Beer-Lambert thickness. Higher = darker crimson core against a brighter thin fringe.',
        get: () => L.absorb, set: v => L.setAbsorb(v) },
      { key: 'spec', group: 'goo', min: 0, max: 4, step: 0.05,
        hint: 'Specular strength — the wet glint.',
        get: () => L.spec, set: v => L.setSpec(v) },
      { key: 'gloss', group: 'goo', min: 8, max: 220, step: 2,
        hint: 'Specular exponent. Low = broad sheen, high = pinpoint.',
        get: () => L.gloss, set: v => L.setGloss(v) },
      { key: 'rim', group: 'goo', min: 0, max: 1, step: 0.02,
        hint: 'Fresnel rim strength.',
        get: () => L.rim, set: v => L.setRim(v) },
      { key: 'shadowRed', group: 'goo', min: 0, max: 0.6, step: 0.01,
        hint: 'Deep-red floor. Stops heavy absorption or a grazing light from driving blood to black. 0 = off.',
        get: () => L.shadowRed, set: v => L.setShadowRed(v) },
      { key: 'count', group: 'gout', min: 10, max: 300, step: 5,
        hint: 'Slug gout droplets per impact. More = denser mass, but MAX_DROPLETS is 600 across the whole sim.',
        get: () => IMPACT_GOUT.slug.count, set: v => { IMPACT_GOUT.slug.count = Math.round(v); } },
      { key: 'speedMax', group: 'gout', min: 0.5, max: 12, step: 0.25,
        hint: 'Head speed. High values scatter the pulse before it can fuse.',
        get: () => IMPACT_GOUT.slug.speedMax, set: v => { IMPACT_GOUT.slug.speedMax = v; } },
      { key: 'speedMin', group: 'gout', min: 0.2, max: 8, step: 0.1,
        hint: 'Tail speed. The head/tail gap is what stretches the pulse into a rope.',
        get: () => IMPACT_GOUT.slug.speedMin, set: v => { IMPACT_GOUT.slug.speedMin = v; } },
      { key: 'beamGain', group: 'beam', min: 0, max: 8, step: 0.05,
        hint: 'How hard the flashlight drives the key on CHARACTERS. Was a fixed 2.2, which blew bodies past white. Raise for punch, lower if faces flatten out.',
        get: () => ctx.vfx.beamTuning.gain, set: v => { ctx.vfx.beamTuning.gain = v; } },
      { key: 'beamShoulder', group: 'beam', min: 0, max: 0.9, step: 0.05,
        hint: 'Highlight rolloff. 0 = hard clip, and a lit body loses its WOUNDS (crater, lip and skin all saturate to the same white). Higher keeps them readable under the beam.',
        get: () => ctx.vfx.beamTuning.shoulder, set: v => { ctx.vfx.beamTuning.shoulder = v; } },
      { key: 'beamKeyFloor', group: 'beam', min: 0, max: 1, step: 0.05,
        hint: 'How much of the PRESET key survives when the beam is off. 1.0 = the old bug (characters brightly lit in pitch darkness from a fixed direction). 0 = an unlit body vanishes entirely, because bounce carries hue, not level.',
        get: () => ctx.vfx.beamTuning.keyFloor, set: v => { ctx.vfx.beamTuning.keyFloor = v; } },
    ], {
      toggles: [
        {
          // The depth cue, and the reason the goo can read as "pasted on".
          // OVERLAY never depth-tests, so blood paints over the crate it is
          // behind and over the far side of the body it came out of — which
          // the eye reads as a sticker, no matter what the scale is. DEPTH
          // writes a reconstructed depth and interleaves with flesh and floor.
          label: () => `mode: ${L.mode}`,
          hint: 'overlay = always on top (no occlusion). depth = interleaves with the scene.',
          onClick: () => L.setMode(L.mode === 'overlay' ? 'depth' : 'overlay'),
        },
        {
          // The other half of "reads pasted on": the gradient normal tilts a
          // flat CAMERA-FACING base, so every blob is lit as though facing
          // you. The surface normal is reconstructed from the field's own
          // view depth and responds to where the blood actually points.
          label: () => `normals: ${L.surfaceNormals ? 'surface' : 'gradient'}`,
          hint: 'surface = world-oriented, reconstructed from depth. gradient = original screen-space tilt.',
          onClick: () => L.setSurfaceNormals(!L.surfaceNormals),
        },
      ],
      presets: [
        { label: 'blobby',
          values: { sizeScale: 0.35, threshold: 1.2, blurPx: 9, stretch: 0, edge: 1.6,
            absorb: 1, spec: 2, gloss: 55, rim: 0.3, shadowRed: 0.12, count: 140, speedMax: 3.5, speedMin: 1 } },
        { label: 'strands',
          values: { sizeScale: 0.22, threshold: 0.8, blurPx: 5, stretch: 0.8, edge: 1.6,
            absorb: 0.55, spec: 1.4, gloss: 80, rim: 0.3, shadowRed: 0.12, count: 90, speedMax: 8, speedMin: 1.5 } },
        { label: 'shipped',
          values: { sizeScale: 0.14, threshold: 0.65, blurPx: 0, stretch: 4, edge: 2.75,
            absorb: 1.6, spec: 2.85, gloss: 220, rim: 0, shadowRed: 0.12,
            count: 85, speedMax: 0.5, speedMin: 0.2 } },
      ],
    });
  }
}

export function applyInitialGooVisibility(ctx: GameContext): void {
  // Goo ships ON, so apply the view state setGoo(true) would have set. Placed
  // here rather than beside the goo tuning above because bloodView does not
  // exist yet at that point in main().
  //
  // Beads off: the goo surface replaces them, and drawing both renders the
  // same particles twice. MIST STAYS — it is the sparse-case floor. The goo
  // only draws where droplets OVERLAP, so an ordinary pellet hit crosses no
  // threshold and draws nothing; with mist hidden too the result is a wound
  // with no blood at all (reproduced headless, 2026-08-31).
  if (ctx.goo.enabled) {
    ctx.vfx.bloodView.setBeadsVisible(false);
    ctx.vfx.bloodView.setMistVisible(true);
    // ...AND show the panel. It used to appear only via setGoo(true), which
    // this boot path deliberately does not call — so the panel that exists to
    // make the goo tunable was invisible on the page where goo ships ON, and
    // the owner had to toggle the layer off and on to get at it (owner ask,
    // 2026-09-01: "it should be default on tbh").
    ctx.panels.gooPanel?.setVisible(true);
  }
}
