// src/lab/sdf-zombie/webgpu/game-seams-render.ts
//
// The window.__sdfGame render-pass members: chunk pass, occluder, cone, FXAA, smear, blast distort, half rate, bone look and depth gates.

import { applySdfScale } from './game-render-controls';
// src/lab/sdf-zombie/webgpu/game-seams-render.ts
//
// Members lifted verbatim out of game-main.ts's `window.__sdfGame` literal.
// Every one needed nothing but the GameContext, so this factory takes no deps.
//
// Plan: docs/superpowers/plans/2026-09-17-game-main-decomposition.md

import type { GameContext } from './game-context';
import * as THREE from 'three/webgpu';
import { setKitOccluderInset } from './kit-occluder';
import { SCALE_LADDER, initialAdaptiveState, scaleForRung } from '../adaptive-scale';
import { type SscsTerms } from './post-sscs';
import { type VhsPreset, type VhsTerms } from './post-vhs';
import { formatCameraLook } from '../camera-look';
import { woundWorldPos } from '../damage';
import { applyBoneCullMode } from './game-render-controls';
import { applyBoneCull } from './game-bone-cull';
import { setZoneCullOn, zoneCullReport } from './game-zone-cull';
import { type RefineTail } from './zombie-gpu';

export function createRenderSeams(ctx: GameContext) {
  const { camera } = ctx.boot.handle;
  return {
    /** Pass-timing seam: march the gib chunks in their own labelled pass
     *  ('split'), skip them ('skip', wrong frame on purpose), or the shipped
     *  single pass ('merged'). See sdf-layer.ts setChunkPass. */
    setChunkPass: (mode: 'merged' | 'split' | 'skip') => ctx.render.sdfLayer.setChunkPass(mode),
    get chunkPass() { return ctx.render.sdfLayer.chunkPass; },
    /** Hull-holes A/B seams (2026-08-27). setOccluder turns the occluder
     *  pre-pass (and its tMax clamp) on/off; setHullExclusions passes an
     *  empty wound list to the hull builder instead of the live one. Both
     *  default to shipped behaviour. */
    setOccluder: (on: boolean) => {
      ctx.render.occluderDesired = on;
      ctx.render.sdfLayer.setOccluderEnabled(on);
    },
    get occluder() { return ctx.render.sdfLayer.occluderEnabled && ctx.render.occluderDesired; },
    /** Kit occlusion A/B (2026-10-26): opaque kit cloth bounds the march's tMax (kit-occluder.ts). Ships ON. */
    setKitOccluder: (on: boolean) => ctx.render.sdfLayer.setKitOccluderEnabled(on),
    get kitOccluder() { return ctx.render.sdfLayer.kitOccluderEnabled; },
    /** How far in front of the cloth the bound sits (metres; kit-occluder.ts KIT_OCCLUDER_INSET). */
    setKitOccluderInset: (m: number) => setKitOccluderInset(m),
    /** X-RAY: hide the real cloth the twins stand in for, leaving the twins drawing into occT. With the kit
     *  occluder on, the flesh under the cloth must then be MISSING (background shows) exactly in the cloth's
     *  shape — an alignment check of twin against kit. Returns how many meshes it toggled. */
    kitOccluderXray(on: boolean) {
      let n = 0;
      ctx.boot.handle.scene.traverse(o => {
        if (!o.userData['kitOccluderTwin'] || !o.parent) return;
        ((o.parent as THREE.Mesh).material as THREE.Material).visible = !on;
        n++;
      });
      return n;
    },
    /** Reads the occT target back after one drawn frame: how much of the SDF target the occluders cover, and
     *  (image: true) a grey PNG data URL of it (black = nothing, white = 0 m, fading to grey at 8 m). */
    async kitOccluderCoverage(image = false) {
      ctx.boot.handle.drawOnce();
      await ctx.boot.handle.resolveGpu();
      const t = ctx.render.sdfLayer.occluderTarget;
      const buf = new Float32Array(await ctx.boot.handle.renderer.readRenderTargetPixelsAsync(t, 0, 0, t.width, t.height));
      const stride = Math.ceil((t.width * 16) / 256) * 256 / 4; // WebGPU pads rows to 256 bytes
      let covered = 0;
      const px = image ? new Uint8ClampedArray(t.width * t.height * 4) : null;
      for (let y = 0; y < t.height; y++) for (let x = 0; x < t.width; x++) {
        const v = buf[y * stride + x * 4]!;
        if (v > 0) covered++;
        if (px) { const o = ((t.height - 1 - y) * t.width + x) * 4; const g = v > 0 ? 255 - Math.min(200, v * 25) : 0; px[o] = px[o + 1] = px[o + 2] = g; px[o + 3] = 255; }
      }
      let url: string | null = null;
      if (px) {
        const c = document.createElement('canvas'); c.width = t.width; c.height = t.height;
        c.getContext('2d')!.putImageData(new ImageData(px, t.width, t.height), 0, 0);
        url = c.toDataURL('image/png');
      }
      const m = ctx.render.sdfLayer.marchTarget;
      return { w: t.width, h: t.height, marchW: m.width, marchH: m.height, covered, fraction: covered / (t.width * t.height), image: url };
    },
    setHullExclusions: (on: boolean) => { ctx.render.hullExclusionsEnabled = on; },
    get hullExclusions() { return ctx.render.hullExclusionsEnabled; },
    // setAdaptive / setSdfScale already exist further down this object and
    // are better than the versions this block first added (they also clear
    // the adaptive sample window and report the whole ladder). Not
    // duplicated here — the driver calls those.
    setCone: (on: boolean) => ctx.render.sdfLayer.setConeEnabled(on),
    get cone() { return ctx.render.sdfLayer.coneEnabled; },
    setFxaa: (on: boolean) => ctx.render.postAa.setFxaa(on),
    get fxaa() { return ctx.render.postAa.fxaa; },
    setSmear: (v: number) => ctx.render.postAa.setSmear(v),
    /** BLAST REFRACTION experiment (default OFF). Live seam so the capture rig
     *  can A/B the SAME frame with it off and on — same seed, same pose, same
     *  sim time — which is the only honest comparison. */
    setBlastDistort: (on: boolean) => { ctx.render.postAa.setBlastDistort(on); return ctx.render.postAa.blastDistort; },
    get blastDistort() { return ctx.render.postAa.blastDistort; },
    get blastDistortStrength() { return ctx.render.postAa.blastDistortStrength; },
    get blastDistortCount() { return ctx.render.postAa.blastDistortCount; },
    /** `?blastfx=depth` as a live switch (uniforms only), so a rig can A/B one frozen frame. */
    setBlastDepth: (on: boolean) => { ctx.render.postAa.setBlastDepth(on); return ctx.render.postAa.blastDepth; },
    get blastDepth() { return ctx.render.postAa.blastDepth; },
    /** The blast warp's depth view: 0 off, 1 linear depth as grey (metres / 16), 2 its displacement in red. */
    setBlastDepthView: (mode: number) => { ctx.render.postAa.setBlastDepthView(mode); },
    /** The RESOLVED blast-refraction slots the last blit pushed — the seam a
     *  capture rig reads to prove the band is centred on the blast (task-2). */
    blastDistortInfo: () => ctx.render.postAa.blastDistortSlots,
    get smear() { return ctx.render.postAa.smear; },
    get vhs() { return ctx.render.postAa.vhs; },
    /** The live term values — the preset's, until a slider or setVhsTerm
     *  overrides one. Symmetric with `vhs`, so a capture script can read the
     *  whole look back without driving a setter. */
    get vhsTerms() { return ctx.render.postAa.vhsTerms; },
    get effectiveSmear() { return ctx.render.postAa.effectiveSmear; },
    // ---------------------------------------------------------------
    // C2 HALF-RATE — march every other frame, reproject the held march
    // in between (sdf-layer.ts header). Default OFF; the look verdict is
    // the owner's, from the capture reel.
    // ---------------------------------------------------------------
    setHalfRate: (on: boolean) => ctx.render.sdfLayer.setHalfRate(on),
    get halfRate() { return ctx.render.sdfLayer.halfRate; },
    /** 0 = hold only, 1 = per-pixel depth reproject (default). */
    setHalfRateMode: (n: number) => ctx.render.sdfLayer.setHalfRateMode(n),
    get halfRateMode() { return ctx.render.sdfLayer.halfRateMode; },
    /** Tube bone look: { stain 0..1 toward deepColor, wet 0..1 blood tint on highlights, spec gain, fres gain }. */
    setBoneLook: (o: { stain?: number; wet?: number; spec?: number; fres?: number }) => {
      const l = ctx.render.boneInstancer.uniforms.look.value;
      if (o.stain !== undefined) l.x = o.stain; if (o.wet !== undefined) l.y = o.wet;
      if (o.spec !== undefined) l.z = o.spec; if (o.fres !== undefined) l.w = o.fres;
      return { stain: l.x, wet: l.y, spec: l.z, fres: l.w };
    },
    get boneMesh() { return ctx.render.boneMesh; },
    /** Cast kit meshes not drawn yet by the kit pre-warm (game-kit-prewarm.ts), -1 before it exists. 0 = all warm. */
    kitPrewarmPending: () => ctx.boot.kitPrewarm?.pending ?? -1,
    /** Kits and held props that would draw while standing at the world origin, never posed: should always be empty.
     *  `kitBodyGap`: the worst distance (m, floor plane) from a posed kit's first bone to its body. */
    kitsShownUnposed: () => ctx.world.actors.flatMap(a => {
      const c = a.character, out: { id: number; part: string; name: string }[] = [];
      const drawn = (o: THREE.Object3D) => o.visible && o.children[0]?.visible === true;
      if (c?.kit && !c.kit.posed && drawn(c.kit.object)) out.push({ id: a.id, part: 'kit', name: a.characterName() });
      if (c?.prop && !c.prop.posed && drawn(c.prop.object)) out.push({ id: a.id, part: 'prop', name: a.characterName() });
      return out;
    }),
    kitBodyGap: () => {
      let worst = 0, name = '';
      const at = new THREE.Vector3();
      for (const a of ctx.world.actors) {
        const bone = a.character?.kit?.posed ? a.character.kit.bones.values().next().value : undefined;
        if (!bone) continue;
        bone.updateWorldMatrix(true, false);
        at.setFromMatrixPosition(bone.matrixWorld);
        const p = a.pose().pos, gap = Math.hypot(at.x - p[0], at.z - p[2]);
        if (gap > worst) { worst = gap; name = `${a.characterName()}#${a.id}`; }
      }
      return { worst, name };
    },
    /** ZONE CULL + UPDATE LOD (game-zone-cull.ts): this frame's visible zones / sectors, culled level meshes, flood
     *  cost, and per-actor LOD tiers (full / quarter / sleep). null on a room level. */
    zoneCull: () => zoneCullReport(ctx),
    /** A/B: false = every level mesh drawn and every actor stepped every frame (the ?cull=0 behaviour). */
    setZoneCull: (on: boolean) => setZoneCullOn(ctx, on),
    /** Level meshes not drawn yet by the level pre-warm (game-level-prewarm.ts), -1 before it exists. 0 = all warm. */
    levelPrewarmPending: () => ctx.boot.levelPrewarm?.pending ?? -1,
    /** Milliseconds from the level pre-warm's first step to the step that left nothing pending, null until then. */
    levelPrewarmDoneMs: () => ctx.boot.levelPrewarm?.doneMs ?? null,
    skeletonMesh: () => ctx.render.segMeshRenderer ? { mode: ctx.render.skeletonMode, ...ctx.render.segMeshRenderer.stats, prewarmPending: ctx.render.segMeshRenderer.prewarmPending, cacheEntries: ctx.render.segMeshCache!.size, cacheTotals: ctx.render.segMeshCache!.totals, cacheStats: ctx.render.segMeshCache!.stats() } : null,
    /** Perf round 2, task 5: the front-to-back per-body passes and their
     *  accumulated-depth gate. OFF restores the single-pass march. Refused under
     *  ?earlyz=1 (stage 1): its per-body pass list holds only each type's back batch. */
    setDepthGate(on: boolean) {
      if (on && ctx.crowd.earlyz.on) { console.warn('[earlyz] setDepthGate(true) refused: stage 1 has no front-batch depth gate'); return; }
      ctx.render.sdfLayer.setDepthGate(on);
    },
    get depthGate() { return ctx.render.sdfLayer.depthGate; },
    /** Close-up task 3: the quarter-res depth prepass and the march's
     *  consumption of it. OFF (ship default) is bit-identical to the
     *  pre-task-3 frame; the census and the bench decide the flip. Refused under
     *  ?earlyz=1 (stage 1): the prepass twin draws only each type's back batch. */
    setDepthPrepass(on: boolean) {
      if (on && ctx.crowd.earlyz.on) { console.warn('[earlyz] setDepthPrepass(true) refused: stage 1 prepass sees only the back batch'); return; }
      ctx.render.sdfLayer.setDepthPreEnabled(on);
    },
    /** MISS CULL (2026-09-22): the quarter-res prepass certifies empty 4x4 blocks and the
     *  march discards them. Turns the prepass on with it (off leaves the prepass as it was).
     *  Refused under ?earlyz=1 (stage 1), with the prepass. */
    setMissCull(on: boolean) {
      if (on && ctx.crowd.earlyz.on) { console.warn('[earlyz] setMissCull(true) refused: needs the stage-1-unsafe prepass'); return; }
      if (on) ctx.render.sdfLayer.setDepthPreEnabled(true);
      ctx.render.sdfLayer.setDepthPreMissCull(on);
    },
    get missCull() { return ctx.render.sdfLayer.depthPreMissCull; },
    /** Temporal reprojection start (plan 2026-09-10): rays start at last
     *  frame's reprojected hit minus `margin` m (0.25 ships) and `slope`.
     *  Off is bit-identical. */
    setTemporalStart: (on: boolean, margin?: number, slope?: number) => { ctx.render.sdfLayer.setTemporalStart(on, margin, slope); return ctx.render.sdfLayer.temporalStart; },
    /** Temporal accumulation of the marched flesh (?accum). OFF is the plain
     *  low-res march. Turning it on turns the field weave off and the history is
     *  re-seeded, so the first frame of the new epoch is independent of the old
     *  one — see the frame-hash decision note. */
    /** Run 5 refine pass (spec 2026-09-13 §4). setRefine throws unless the boot allocated it (?refine=1). */
    setRefine: (on: boolean) => { ctx.render.sdfLayer.setRefine(on); return ctx.render.sdfLayer.refine; },
    setRefineView: (on: boolean) => { ctx.render.sdfLayer.setRefineView(on); return ctx.render.sdfLayer.refineView; },
    setRefineCfg: (cfg: { reject?: number; normalEps?: number; steps?: number }) => { ctx.render.sdfLayer.setRefineCfg(cfg); return ctx.render.sdfLayer.refineCfg; },
    /** Run 5b: the per-body distance band. Clamped: near >= 0, far > near, hysteresis >= 0. */
    setRefineBand: (band: { near?: number; far?: number; hysteresis?: number }) => {
      const near = Math.max(0, band.near ?? ctx.render.refineBand.near);
      const far = Math.max(near + 1e-6, band.far ?? ctx.render.refineBand.far);
      const hysteresis = Math.max(0, band.hysteresis ?? ctx.render.refineBand.hysteresis);
      ctx.render.refineBand.near = near; ctx.render.refineBand.far = far; ctx.render.refineBand.hysteresis = hysteresis;
      return { ...ctx.render.refineBand };
    },
    refineBand: () => ({ ...ctx.render.refineBand }),
    setTemporalAccum: (on: boolean, alpha?: number) => ctx.render.sdfLayer.setTemporalAccum(on, alpha),
    resetTemporalAccum: () => ctx.render.sdfLayer.resetTemporalAccum(),
    setTemporalAccumCfg: (cfg: { motion?: boolean; depthTolM?: number; clamp?: boolean; checker?: boolean; checkerDebug?: boolean; freshBlend?: number; splitM?: number; edge?: boolean; edgeLines?: boolean; edgeStillPx?: number; edgeTemporal?: number; edgeClampPx?: number }) => {
      const r = ctx.render.sdfLayer.setTemporalAccumCfg(cfg);
      // The checker halves the one-pixel hit tolerance (sdf-layer pixelConeK): refresh aaCfg.x.
      applySdfScale(ctx, ctx.render.sdfScale);
      return r;
    },
    /** P3 A/B state: the mode U last selected, and the loaded model's store name. */
    upscaleAb: () => ({ active: ctx.render.upscaleAb.config !== null, mode: ctx.render.upscaleAb.mode, model: ctx.render.upscaleAb.modelName }),
    /** Stage state plus the camera's near/far (what rgbd depth linearization uses).
     *  near/far are reported even when the stage is off (the capture script needs them). */
    /** Whether the layer allocated the march normal attachment this boot (rgbn/rgbdn models). */
    upscaleNormalsAllocated: (): boolean => ctx.render.sdfLayer.marchNormalTexture !== null,
    /** Post-sharpen over the stage output, 0..1 (owner experiment 2026-09-12; `?upscalesharpen=`). */
    setUpscaleSharpen: (strength: number): number => {
      const st = ctx.render.sdfLayer.upscaleStage;
      if (!st) return 0;
      st.setSharpen(strength);
      return st.sharpen;
    },
    /** 'cas' | 'unsharp' (see UpscaleStage.setSharpenMode; `?upscalesharpenmode=`). */
    setUpscaleSharpenMode: (mode: 'cas' | 'unsharp'): string => {
      const st = ctx.render.sdfLayer.upscaleStage;
      if (!st) return 'off';
      st.setSharpenMode(mode);
      return st.sharpenMode;
    },
    setUpscaleEmptyTileCulling: (enabled: boolean): boolean => {
      ctx.render.sdfLayer.upscaleStage?.setEmptyTileCulling(enabled);
      return ctx.render.sdfLayer.upscaleStage?.emptyTileCulling ?? false;
    },
    upscaleInfo: () => ({
      ...ctx.render.sdfLayer.upscaleInfo,
      near: (camera as THREE.PerspectiveCamera).near,
      far: (camera as THREE.PerspectiveCamera).far,
    }),
    /** NEURAL UPSCALE P3 capture (spec 2026-09-11-neural-upscale-p3-training-design.md §1).
     *  A fixed sub-pixel march jitter in output px, or null. Returns false when refused. */
    setMarchJitter: (x: number | null, y = 0) => ctx.render.sdfLayer.setMarchJitter(x === null ? null : [x, y]),
    get temporalAccum() { return ctx.render.sdfLayer.temporalAccum; },
    get temporalStart() { return ctx.render.sdfLayer.temporalStart; },
    get depthPrepass() { return ctx.render.sdfLayer.depthPreEnabled; },
    get boneCull() { return ctx.render.boneCull; },
    get boneCullMode() { return ctx.render.boneCullMode; },
    /** A/B seam: rebuild the SHADOW hull with spanning off (the pre-fix
     *  bead-chain) or on. Pair it with refreshHull() — and use it INSTEAD of
     *  a two-build cross-load A/B, which the wander makes untrustworthy. */
    setShadowSpan: (on: boolean, inflate?: number) => ctx.render.occluderHull.setShadowSpan(on, inflate),
    /** A/B seam for the shadow hull's junction bridges (the shoulder-shadow
     *  pinch fix). Pair with refreshHull() — and use it INSTEAD of a
     *  cross-load A/B, which the wander makes untrustworthy. */
    setShadowBridges: (on: boolean) => ctx.render.occluderHull.setShadowBridges(on),
    /** SSCS live tuning: setSscsTerm('strength', 0.5) etc. Clamped to
     *  SSCS_TERM_RANGES. Pair with ?frozen=1 for single-variable captures. */
    setSscsTerm: (name: keyof SscsTerms, value: number) => {
      ctx.render.postAa.setSscsTerm(name, value);
      return ctx.render.postAa.sscsTerms;
    },
    get sscsTerms() { return ctx.render.postAa.sscsTerms; },
    get sdfScale() { return ctx.render.sdfScale; },
    get sdfTarget() { return ctx.render.sdfLayer.targetSize; },
    /** Adaptive resolution ladder — default OFF so the chosen rung ships. */
    /** A/B seam for the actor visibility cull (ships ON). The bench's
     *  `actor-cull-off` leg is the "before" column. */
    /** 'off' | 'sdf' (flesh only) | 'frame' (whole picture). */
    setFieldStyle: (style: 'off' | 'sdf' | 'bodies' | 'frame') => ctx.render.sdfLayer.setFieldStyle(style),
    get fieldStyle() { return ctx.render.sdfLayer.fieldStyle; },
    setFieldMode: (on: boolean) => ctx.render.sdfLayer.setFieldMode(on),
    get fieldMode() { return ctx.render.sdfLayer.fieldMode; },
    setFieldComb: (v: number) => ctx.render.sdfLayer.setFieldComb(v),
    /** THE INTERLACED FIELD DIVISOR (deeper interlace fields, 2026-09-10).
     *  2 = shipped; 3 and 4 are owner-approved on screen, which is where they
     *  must be judged — the arithmetic is not the decision. Returns what it
     *  ACTUALLY set, because `frame` refuses anything but 2 (its weave still
     *  hardcodes two fields) and a silent no-op would read as success. */
    setFieldCount: (n: number) => ctx.render.sdfLayer.setFieldCount(n),
    get fieldCount() { return ctx.render.sdfLayer.fieldCount; },
    get fieldComb() { return ctx.render.sdfLayer.fieldComb; },
    setAdaptive(on: boolean, budgetMs?: number) {
      ctx.render.adaptiveEnabled = on;
      if (budgetMs !== undefined) ctx.render.adaptiveBudgetMs = budgetMs;
      ctx.render.adaptiveState = initialAdaptiveState(performance.now(), ctx.render.adaptiveState.rung);
      ctx.render.adaptiveFrames.length = 0;
    },
    get adaptive() {
      return {
        enabled: ctx.render.adaptiveEnabled,
        budgetMs: ctx.render.adaptiveBudgetMs,
        rung: ctx.render.adaptiveState.rung,
        scale: scaleForRung(ctx.render.adaptiveState.rung),
        ladder: [...SCALE_LADDER],
      };
    },
    setBlastDistortStrength: (v: number) => {
      ctx.vfx.blastDistortStrength = Math.max(0, Math.min(4, Number(v) || 0));
      ctx.render.postAa.setBlastDistortStrength(ctx.vfx.blastDistortStrength);
      return ctx.vfx.blastDistortStrength;
    },

    // VHS is the fourth chain stage, default OFF. While on it replaces the
    // smear pass; `effectiveSmear` says which temporal filter is really
    // running (0 while VHS owns it). Both return the resulting state so a
    // console caller sees the clamp without a second read.
    setVhs: (preset: VhsPreset | null) => {
      ctx.render.postAa.setVhs(preset);
      // A console preset overwrites every term; without this the panel's
      // sliders would keep showing the OLD look while the screen shows the new.
      ctx.panels.vhsPanel?.refresh();
      return ctx.render.postAa.vhs;
    },
    /** The old camera (camera-look.ts), as `?camera=` spells it: 'tube', 'lag,comb:0.5', null for off. Returns what is on. */
    setCamera: (value: string | null) => {
      ctx.render.postAa.setCameraLook(value);
      ctx.panels.cameraPanel?.refresh();
      return formatCameraLook(ctx.render.postAa.cameraLook, ctx.render.postAa.cameraTerms);
    },
    /** Give the camera and the tape their clock by hand (s), so stepped frames age their trails by sim time; null lets go. */
    pinPostClock: (seconds: number | null) => { ctx.render.postAa.setTimeFrozen(seconds !== null, seconds ?? undefined); },
    get cameraLook() { return formatCameraLook(ctx.render.postAa.cameraLook, ctx.render.postAa.cameraTerms); },
    /** The final S-curve (post-contrast.wgsl.ts): strength 0 off .. 1, optional display-space pivot. */
    setContrast: (k: number, pivot?: number) => ctx.render.postAa.setContrast(k, pivot),
    setVhsTerm: (name: keyof VhsTerms, value: number) => {
      ctx.render.postAa.setVhsTerm(name, value);
      ctx.panels.vhsPanel?.refresh();
      return ctx.render.postAa.vhsTerms;
    },

    /** Run 5b: the refine twins' lighting tail — 'slim' (default) drops scatter, the wound
     *  soft shadow, the ambient bounce and the probe gather from the twin only; 'full' is
     *  run 5's behaviour. Applies to every live actor view (chunks have no refine twin). */
    setRefineTail: (tail: RefineTail) => {
      ctx.render.refineTailWanted = tail;
      for (const a of ctx.world.actors) a.view.setRefineTail(tail);
      return ctx.world.actors[0]?.view.refineTail ?? tail;
    },
    refineInfo: () => ({ allocated: ctx.render.sdfLayer.refineSource !== null, on: ctx.render.sdfLayer.refine, view: ctx.render.sdfLayer.refineView, cfg: ctx.render.sdfLayer.refineCfg, tail: ctx.world.actors[0]?.view.refineTail ?? 'slim', bodies: ctx.render.refinedBodies, band: { ...ctx.render.refineBand } }),

    /** Bone-cluster sphere cull (packBoneClusters). OFF ships — the old flat
     *  bone loop; the bench's bone-cull-on leg flips it for A/B. Takes effect
     *  on the next per-frame pack, so a live flip needs a frame to land. */
    setBoneCull(on: boolean) { applyBoneCull(ctx, on); },
    /** Three-way bone cull (bone-segment spheres): 'off' / 'cluster' (the
     *  parked per-flesh-cluster spheres) / 'segment' (per rigid segment).
     *  setBoneCull(on) is the boolean shorthand for off/cluster. */
    setBoneCullMode(mode: 'off' | 'cluster' | 'segment') { applyBoneCullMode(ctx, mode); },

    /** SSCS seam: flip the contact-shadow stage live (it re-binds the flesh
     *  mask, so enabling from the console in deferred mode is refused — the
     *  march target is not the flesh mask there). */
    setSscs: (on: boolean) => {
      if (on && ctx.boot.deferredMode) return 'refused: sscs is legacy-path-only';
      if (on) ctx.render.postAa.setSscsFleshTex(ctx.render.sdfLayer.marchTarget.texture);
      ctx.render.postAa.setSscs(on);
      return ctx.render.postAa.sscs;
    },

    /** Rebuild the hull NOW (the frame-loop update is gated on !wanderFrozen,
     *  so frozen captures would otherwise shoot through a stale hull). No
     *  simulation steps, so a stamped body stays exactly where it was put. */
    refreshHull: () => {
      ctx.render.occluderHull.update(
        ctx.world.actors.map(a => a.posed()),
        ctx.render.hullExclusionsEnabled
          ? ctx.world.actors.flatMap(a => {
            const prims = a.posed().prims;
            const yaw = a.pose().yaw;
            return a.visualWounds().map(w => ({ centre: woundWorldPos(prims, w, yaw), radius: w.radius }));
          })
          : [],
        // Same rule as the frame loop: only rebuild the occluder half when
        // the pre-pass is on to consume it.
        { occluder: ctx.render.sdfLayer.occluderEnabled },
      );
    },

    hullDebug: () => ({
      occluder: ctx.render.sdfLayer.occluderEnabled,
      exclusions: ctx.render.hullExclusionsEnabled,
      instances: ctx.render.occluderHull.instanceCount,
      woundsPerBody: ctx.world.actors.map(a => a.wounds().length),
    }),
    setActorCull(on: boolean) { ctx.render.actorCullEnabled = on; if (!on) ctx.world.lastSeenMs.clear(); },
    actorCull: () => ({ enabled: ctx.render.actorCullEnabled, ...ctx.world.cullCounts }),
    /** Visual-actor cull A/B seam (visual-actor-cull plan task 2, ships ON).
     *  setVisualCull(false) restores the pre-cull behaviour EXACTLY: the
     *  tick's visual set becomes every actor, so hulls, wound exclusions,
     *  view time and skeleton visibility all see the full cast again. Pair
     *  with visualCull() — and use it INSTEAD of an across-page-load A/B,
     *  which the wander makes untrustworthy. Takes effect next tick. */
    setVisualCull(on: boolean) { ctx.render.visualCullEnabled = on; },
    visualCull: () => ({ enabled: ctx.render.visualCullEnabled, visual: ctx.render.visualActors.size, total: ctx.world.actors.length }),
  };
}
