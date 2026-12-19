// src/lab/sdf-zombie/webgpu/game-render-sizing.ts
//
// Initialize effects and panel state before sizing the render layers and enabling resize handling.

import { initialAdaptiveState } from '../adaptive-scale';
import { sizeSdfLayer } from './game-render-controls';
import { withCtx } from './game-context';
import type { GameContext } from './game-context';

export function setupRenderSizing(ctx: GameContext, mark: (name: string) => void): void {
  /** SDF pass scale relative to the capped buffer. 1.0 = 1:1 (default).
   *  Runtime-adjustable for the cost table + adaptive ladder. */
  ctx.render.sdfScale = 1.0;
  // Texture round-trip probe rig (texRoundTrip below) — built lazily on the
  // first call, page-lifetime, never rendered by the frame loop. A diagnostic
  // of the 2026-09-04 close-up task; nothing outside texRoundTrip touches it.
  ctx.render.texProbe = null;
  // Declared AHEAD of sizeSdfLayer because that function reads it and runs
  // during init — a `let` further down is a temporal dead zone and the page
  // dies before __sdfGame exists (caught immediately: headless boot found no
  // __sdfGame at all). Assigned once the actors give it a light rig.
  ctx.goo.layer = null;
  ctx.panels.gooPanel = null;
  /** The wound panel (wound-panel.ts). Ships VISIBLE, like the goo panel, but
   *  COLLAPSED (panel-chrome.ts) — only its title bar shows, so it stays
   *  findable without covering the frame the way both panels did fully
   *  expanded (see c6bffc7). Every existing look-capture script
   *  (gallery-look, shadow-ab, the canary) keeps framing the room undisturbed
   *  as a result. __sdfGame.woundPanelCollapsed(false) expands it; that seam
   *  is guarded typeof-style in capture scripts like gooPanel. Not persisted
   *  across reloads — a remembered state would make a capture reproduce
   *  differently machine to machine. */
  ctx.panels.woundPanel = null;
  /** The DYNAMITE / GIB panel (dynamite-panel.ts). Fourth slot (right:782px),
   *  ships VISIBLE but COLLAPSED like the other three. */
  ctx.panels.dynamitePanel = null;
  /** The VHS panel (vhs-panel.ts). Same contract as the other two: ships
   *  VISIBLE but COLLAPSED, at the third slot (right:524px) so all three
   *  title bars sit side by side. The shipped 'blud' preset IS a sweep made
   *  in this panel — the club-mutant three are the far ends of the term space
   *  and none of them was the look; keeping the panel is how the next one
   *  gets found.
   *  __sdfGame.vhsPanel(false) / vhsPanelCollapsed(false) are the seams. */
  ctx.panels.vhsPanel = null;
  ctx.panels.hidden = false;
  // SHIPS ON (owner call, 2026-08-31: "set goo mode to default always to true
  // so i dont have to toggle it on each time"). setGoo(false) stays the kill
  // switch; mode 'depth' vs 'overlay' stays a separate toggle.
  ctx.goo.enabled = true;
  // Smooth reconstruction at the full SDF grid is the game default.
  // Boot flags are read where the goo defaults are applied:
  //   ?goorecon=original  comparison fallback to the old reconstruction
  //   ?gooconnections=1   tapered strands (sheets are a separate opt-in)
  //   ?goosheets=1        experimental stream-grid sheets
  //   ?impactsplash=1     SUPPLEMENTARY procedural impact crown on top of the
  //                       existing slug gout (does not replace it)
  //   ?bloodmix=0         turns OFF the blood mix (on by default: baked burst + mist +
  //                       droplets per hit, game-blood-mix.ts); ?bloodmix=<recipe> for one recipe
  //   ?surfaceblood=0     turns OFF the blood decals (on by default)
  //   ?bloodpaint=0       floor blood as the old geometry stains instead of baked paint (A/B; paint on by default)
  //   ?bloodpaintlayers=N blood paint's texture starts at N layers (test the growth path with 2)
  //   ?sheetslide=<m>     with ?bloodmix: the burst card's camera slide (0 = off,
  //                       default 0.25; __sdfGame.setSheetSlide)
  //   ?sheetres=256       the full-resolution burst atlases (default 128, multi-angle)
  // Live equivalents: __sdfGame.setGooCandidate, __sdfGame.setImpactSplash,
  // __sdfGame.setBloodMix.
  ctx.goo.reconstruction = 'smooth';
  ctx.goo.connectionsEnabled = false;
  ctx.goo.strandsEnabled = true;
  // SHEETS OFF BY DEFAULT: the stream-local grid removed the world-position
  // hole swimming, but whether a density patch reads as a sheet is still an
  // open visual question. Opt in with ?goosheets=1 / setGooCandidate.
  ctx.goo.sheetsEnabled = false;
  // SUPPLEMENTARY IMPACT SPLASH (reference-directed slug splash, 2026-09-13).
  // A separate procedural crown effect fired ON TOP of the existing slug gout;
  // it mutates no shared table and does not replace the Current slug. OFF by
  // default: opt in with ?impactsplash=1 or __sdfGame.setImpactSplash.
  ctx.panels.impactSplashEnabled = false;
  ctx.panels.impactSplashLayer = null;

  // SELECTIVE SHUTTER BLUR (2026-09-17). Owner accepted the lab look and asked
  // for it in the game at the equivalent of the screenshot's 320° @ 20 fps =
  // 44.44 ms fixed exposure. Created with the goo layer (it partitions it) and
  // registered as post-aa's pre-post capture stage. ON by default; ?bloodblur=0
  // or __sdfGame.setBloodBlur(false) restores the fused sharp goo exactly.
  ctx.panels.shutterGame = null;
  ctx.panels.shutterPanel = null;
  // FLYING-GIB SHUTTER BLUR (2026-09-17, shutter task 3). The gib twin of the
  // blood layer: selected moving gibs are lifted onto a dedicated layer, drawn
  // alone and exposure-resolved over the clean scene. Separate on/off switch,
  // shared exposure/max-trail controls. ON by default on this feature branch.
  ctx.gibs.shutter = null;
  /** MUTUAL OCCLUSION (task 4). When true (default) the blood resolve also
   *  tests against the blurred-gib layer's depth, so blood behind a blurred gib
   *  is dropped. `?giboccluder=0` / `setGibOccluder(false)` is the A/B seam
   *  that shows the ordered-vs-resolved difference on one frozen frame. */
  ctx.gibs.occluderEnabled = true;
  /** Presentation identity across frames, so a freshly spawned/reused piece
   *  gets no pre-birth streak on its first drawn frame. Keyed by the owning
   *  list AND id (the sprite and chunk id sequences are independent). */
  ctx.gibs.blurPrevKeys = new Set<string>();
  ctx.render.sdfLayer.setScale(ctx.render.sdfScale);
  sizeSdfLayer(ctx);
  window.addEventListener('resize', withCtx(ctx, sizeSdfLayer));

  mark('adaptive-start');
  // ADAPTIVE RESOLUTION — same pure controller the lab uses (X1.13), wired
  // into the render callback. DEFAULT OFF: the chosen rung is what ships;
  // this is the frame-rate safety net the owner can switch on.
  // -----------------------------------------------------------------------
  // ADAPTIVE ON by default (2026-08-31), and the baseline is why.
  //
  // It lands AFTER the baseline on purpose: adaptive moves the pixel count
  // under load, so measuring with it on would have measured the safety net
  // instead of the cost. __sdfGame.bench suspends it for the same reason.
  //
  // The baseline then made the case for it stronger than expected. Resolution
  // scale is the ONLY lever that moved the frame — 0.7 is -39%/-25% and 0.5 is
  // -58%/-54%, while the occluder, the cone and FXAA all measured inside
  // repeat spread. Adaptive works by walking exactly that ladder, so it is the
  // one safety net with a measured mechanism behind it.
  // (docs/dev-notes/2026-08-31-game-perf-baseline/notes.md)
  //
  // It is still a FLOOR, not an answer: it buys frames by making the flesh
  // coarser during exactly the moments that matter most.
  // OFF by default (owner, 2026-09-04/05): the resolution drop is visible and
  // unwelcome up close, and a renderer A/B under a moving rung compares two
  // resolutions, not two renderers. __sdfGame.setAdaptive(true) re-arms it.
  ctx.render.adaptiveEnabled = false;
  ctx.render.adaptiveBudgetMs = 1000 / 30;
  ctx.render.adaptiveState = initialAdaptiveState(performance.now());
  ctx.render.adaptiveFrames = [];
}
