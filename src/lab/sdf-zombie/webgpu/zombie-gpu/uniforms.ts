// src/lab/sdf-zombie/webgpu/zombie-gpu/uniforms.ts
//
// Create the default march uniforms, blank maps and refine-tail bindings.

import { NEVER_SKIP } from '../march/cross-bound.wgsl';
import * as THREE from 'three/webgpu';
import { uniform, texture } from 'three/tsl';
import { SHIP_COUNTS2_Z } from './defaults';
import { TILE_SIZE_PX, type TileGroupInput } from '../tile-cull';
import { fallbackProbeTexture } from './fallbacks';

/** Where a body normal map lands (setBodyNormal): strength, the rest-space height band and axis the texture is
 *  projected round (scripts/bake-body-normal.ts writes them beside the PNG), and the prim index range of the
 *  torso cluster, the only prims whose hits take the map. */
export interface BodyNormalMap {
  strength: number;
  yMin: number;
  yMax: number;
  axisX: number;
  axisZ: number;
  primStart: number;
  primEnd: number;
  /** Where the body was PLACED (translate.ts translateBody's offset; the game's spawn point). The map's regions are
   *  baked round the origin, and the shader tests them against the rest point, which a placed body carries moved by
   *  this much: without it every enemy away from the world origin lost its map in the game (the lab never moves its
   *  body, so it always showed there). Absent: [0, 0, 0]. */
  origin?: readonly [number, number, number];
}

let blankBodyNorm: THREE.DataTexture | null = null;
/** The flat tangent-space normal (0, 0, 1): bound wherever no body map is, so the input always exists. */
export function blankBodyNormalTexture(): THREE.DataTexture {
  if (blankBodyNorm) return blankBodyNorm;
  blankBodyNorm = new THREE.DataTexture(new Uint8Array([128, 128, 255, 255]), 1, 1, THREE.RGBAFormat);
  blankBodyNorm.needsUpdate = true;
  return blankBodyNorm;
}

/**
 * Stand-in face sheet, so the texture binding exists before the real art
 * loads. A 1x1 opaque white texel is the identity for everything the face does
 * — the multiplier divides by its own mean, and the relief differences are all
 * zero — so a body whose face never loads simply renders untextured rather
 * than black or pink. Exported for the hands view (which has no face at all).
 */
export function blankFaceTexture(): THREE.DataTexture {
  const tex = new THREE.DataTexture(
    new Uint8Array([255, 255, 255, 255]), 1, 1, THREE.RGBAFormat,
  );
  tex.needsUpdate = true;
  return tex;
}

/**
 * Every uniform the march reads.
 *
 * Defaults mirror zombie.ts's uniform block exactly, so both renderer paths
 * start from the same look and a divergence on screen means a port bug rather
 * than a different starting value.
 *
 * Values are packed into vec4s rather than one uniform per scalar because the
 * entry function takes them as PARAMETERS, and twenty-odd loose floats would
 * make an already-long signature unreadable. Slot meanings are documented on
 * MARCH_BODY in march.wgsl.ts and repeated in the comments below.
 *
 *  Exported so the hands view can start from the
 *  same look defaults before copying the hero's live template. */
export function defaultUniforms(faceTex: THREE.Texture) {
  return {
    /** x primCount, y clusterCount, z carveCount, w maxBlendK */
    counts: uniform(new THREE.Vector4(0, 0, 0, 0)),
    /** x boneCount, yzw spare (wound pass r2). Bone rows pack at
     *  [counts.x, counts.x + boneCount) and applyBones walks exactly that
     *  range, gated on nearWound. A NEW vec4 rather than a spare channel:
     *  counts was already full and woundCfg2.w is the volume hitEps
     *  override — NOT spare (see the woundShadowCfg note below). */
    // counts2.z = owner re-fold mode; SHIP_REFOLD_MODE (2, the raiser gate) since
    // 2026-09-21 — melee bench: -2.7 ms wounded, -3.6 ms wounded+fire; march-hash equal.
    counts2: uniform(new THREE.Vector4(0, 0, SHIP_COUNTS2_Z, 0)),
    /** x melt progress 0..1 (zombie melt task 6), y motion-out switch, z skin detail k
     *  (skin-detail-proto.ts, setSkinDetail), w body grain (FleshMaterial.grain,
     *  written by applyMaterial; body-grain.ts). x drives the
     *  flesh-only wet-red albedo/gloss ramp in MARCH_BODY — the body goes red
     *  while still standing, before it visibly sags. 0 everywhere except a
     *  melting body (and the bone chunks it releases), so every other view
     *  shades bit-identical to before the slot existed. */
    meltCfg: uniform(new THREE.Vector4(0, 0, 0, 0)),
    /** x steps, y stepMul, z silhouetteNoiseAmp */
    marchCfg: uniform(new THREE.Vector3(96, 0.6, 0.016)),
    /** x count, y blendK, z rimSplay, w rimOffset */
    woundCfg: uniform(new THREE.Vector4(0, 0.015, 0.55, 1.15)),
    /**
     * x rimWidth, y relaxation factor, z shellAmp (silhouette shell noise).
     *
     * y: 1.4, from a measured sweep (10 bodies, occluder on, cooled, with an
     * interleaved control): 1.0 → 14.89 ms, 1.4 → 9.31, 1.6 → 9.81, 1.8 →
     * 10.17. Higher factors save steps but pay for them in overshoot
     * retractions — each one costs extra samples and drops the ray to plain
     * tracing — and the curve bottoms at 1.4. The textbook 1.6 was adopted
     * before it could be measured honestly. Purely a perf knob: the overshoot
     * test makes any factor exact on a conservative field. At or below 1.0
     * the relaxed path is off.
     *
     * z: shell-displacement silhouette amplitude (gobs-and-goo task 4). 0 is
     * off — normals still carry the fbm via calcNormal. 0.016, matching
     * marchCfg.z's silhouette value, turns the REAL field bumpy inside a thin
     * shell of the surface. Bench-gated OFF (task 4, 10 bodies, occluder on,
     * 0.70 scale, second of two runs quoted, all hiddenSteps 0): shell off
     * 12.03 ms, shell on 12.36 ms — over the 12 ms gate. A reverse-order
     * control (on first) gave on 10.79 / off 12.72, so the real shell cost is
     * inside the ±2 ms thermal noise; the gate is simply conservative. Drive
     * it live from the panel or __sdfLab.setShellDisplace.
     */
    // rimWidth 0.25, not 0.42 (cyclops 2026-08-23): at 0.42 a blast's lip was
    // an 11 cm wide, 3 cm tall torus — painted wet-red and glossed, it read as
    // a red BALL from the side (owner screenshots; with splay 0 the same wound
    // was a clean dish). 0.25 is a lip, not a donut.
    // y (relax) = 1.0, NOT the swept 1.4 optimum (owner isolation,
    // 2026-08-24 night): with wounds carved, the omega>1 paths — the
    // overshoot retraction and especially the deep-crossing retract guard —
    // fire at grazing wound angles, step rays BACKWARD, and do not reliably
    // reconverge: rays terminate at offset depths and whole screen-space
    // circles render the body from a displaced view (the 'distorted lens'
    // halo/clipping chased all day; killing relax live fixed it instantly,
    // occluder/adaptive/shading all exonerated by direct A/B). The ~1.6x
    // crowd speedup of 1.4 comes back when the retract guard learns to
    // reconverge (bound the back-step, then finish conservative) — do NOT
    // raise this default before that rework; the X1.10 sweep predates wounds
    // in the scene.
    woundCfg2: uniform(new THREE.Vector4(0.42, 1.0, 0, 0)),
    baseColor: uniform(new THREE.Color(0xc46a72)),
    deepColor: uniform(new THREE.Color(0x8c1420)),
    charColor: uniform(new THREE.Color(0x1a1214)),
    lightDir: uniform(new THREE.Vector3(0.45, 0.72, 0.53)),
    keyColor: uniform(new THREE.Color(1, 0.96, 0.92)),
    /** x keyIntensity, y fillIntensity */
    lightCfg: uniform(new THREE.Vector2(2.4, 0.06)),
    /** Flashlight world position. */
    spotPos: uniform(new THREE.Vector3(0, 0, 0)),
    /** Flashlight beam axis, normalised, pointing AWAY from the lamp. */
    spotAxis: uniform(new THREE.Vector3(0, 0, -1)),
    /** x intensity (0 disables), y cosInner, z cosOuter, w range. */
    spotCfg: uniform(new THREE.Vector4(0, 0.93, 0.80, 16)),
    spotColor: uniform(new THREE.Color(0.94, 0.96, 1.0)),
    /** x beamKeyGain (how hard the beam drives the key), y highlightShoulder
     *  (0 = hard clip, the pre-2026-09-01 behaviour; higher = more headroom
     *  above the knee so wounds keep contrast under direct light), z ambient
     *  key floor (what is left of the PRESET key when the beam is off — 1.0
     *  restores the old always-lit behaviour; 0, the shipped value, leaves an
     *  unlit body on ambientAt's fill term alone, which is what makes the
     *  carried lamp the reason anything is visible). */
    spotCfg2: uniform(new THREE.Vector4(4, 0.35, 0, 0)),
    /** x specIntensity, y specRoughness, z fresnelBoost, w translucency */
    surfCfg: uniform(new THREE.Vector4(0.95, 0.12, 0.85, 0.45)),
    /** x wetness, y surfaceNoiseAmp, z mottleAmp, w mottleScale */
    surfCfg2: uniform(new THREE.Vector4(1.0, 0.06, 0, 1.2)),
    /** x woundDepthAmp, y fatDepth, z muscleDepth, w visceraAmp — the
     *  wound tissue ramp (march.wgsl.ts TISSUE_RAMP). Defaults mirror
     *  henenlotter-latex; applyMaterial overwrites from the material. */
    surfCfg3: uniform(new THREE.Vector4(1.0, 0.004, 0.014, 1.0)),
    /** MEAT DETAIL (soldier wounds, 2026-09-12): x amp, y clot, z glint, w crevice — wound panel MEAT group. */
    meatCfg: uniform(new THREE.Vector4(1.0, 1.0, 1.0, 1.0)),
    /** The colour the albedo mottle mixes toward. Inert while surfCfg2.z is 0,
     *  which is every stock preset — see FleshMaterial.mottleAmp. */
    mottleColor: uniform(new THREE.Color(0.62, 0.24, 0.30)),
    /** Subcutaneous fat for the wound tissue ramp (linear RGB). */
    fatColor: uniform(new THREE.Color(0.83, 0.72, 0.42)),
    /** Exposed bone (wound pass r2), mixed toward deepColor at the flesh
     *  junction. Matches the FleshMaterial preset default. */
    boneColor: uniform(new THREE.Color(0.71, 0.53, 0.35)),
    /** Cavity organ prims (organs r3), pale salmon. Mixed over the shaded
     *  albedo by organAmp; at amp 0 organ prims shade as plain bone. Matches
     *  the FleshMaterial preset default. */
    organColor: uniform(new THREE.Color(0.72, 0.32, 0.30)),
    organAmp: uniform(1),
    /** Cavity interior for the viscera stop (entrails, linear RGB). Darker
     *  than deepColor so it separates by VALUE at combat range. Inert while
     *  surfCfg3.w (visceraAmp) is 0. Matches the FleshMaterial preset default. */
    visceraColor: uniform(new THREE.Color(0.28, 0.06, 0.10)),
    /** Depth beneath the original skin at which muscle gives way to cavity,
     *  metres (entrails). Matches the FleshMaterial preset default. */
    visceraDepth: uniform(0.045),
    /** x enabled (1 multiplier sheet, 2 decal sheet), y strength, z forward (+1/-1), w relief */
    faceCfg: uniform(new THREE.Vector4(0, 0.85, 1, 1.4)),
    /** x projMode (0 planar, 1 spherical), y mean, z glowThreshold, w glowStrength */
    // 0.88, not the 0.72 this used to be. Measured off the sheet: at 0.72 the
    // mask covers 314 texels spanning y 0-35 — most of the upper face — while
    // at 0.9 it is 30 texels in a tight band at y 20-25, which is the eyes and
    // nothing else. The loose value only ever worked because the glow was a
    // faint ADDITIVE tint that spilled unnoticeably; now that the eye replaces
    // the flesh under it, a loose threshold paints a solid red patch across
    // the brow. Re-measure this if the art changes.
    faceCfg2: uniform(new THREE.Vector4(0, 0.5, 0.88, 1.6)),
    faceGlowRedOnly: uniform(0),
    /** Per-eye glow switch (onL, onR, radiusUV, 0): melee head damage v2 (march/body/face.wgsl.ts). Not a
     *  march param — it rides the per-instance record (REC_GORE.yzw, writeViewRecord). */
    faceEyeMask: uniform(new THREE.Vector4(1, 1, 0.07, 0)),
    /** x glowFlicker, y timeSeconds, zw = noise root shift xz (setRootShift —
     *  the only spare vec2 in this uniform set; see march.wgsl.ts). Chunks
     *  overwrite zw per frame with their own position instead. */
    faceCfg3: uniform(new THREE.Vector4(0.45, 0, 0, 0)),
    faceProj: uniform(new THREE.Vector4(1.15, 1.15, 0.5, 0.52)),
    faceAtlas: uniform(new THREE.Vector4(1, 1, 0, 0)),
    headCentre: uniform(new THREE.Vector3(0, 1.6, 0)),
    /** Rigid head rotation (xyzw quat); identity for statues and chunks. */
    headQuat: uniform(new THREE.Vector4(0, 0, 0, 1)),
    headAxes: uniform(new THREE.Vector3(0.12, 0.13, 0.12)),
    // Bright red, and deliberately over 1.0 on the red channel: an emissive
    // that only reaches 1.0 cannot read as a LIGHT, and a value above it is
    // also what a bloom pass would key on if one is added later.
    //
    // Green and blue are much lower than the WebGL path's 0.18/0.10, and that
    // divergence is deliberate. These are LINEAR values that go through the
    // output sRGB encode on this path, which lifts the low channels far more
    // than the clamped red one — 0.18 linear encodes to 0.46, so the "red" eye
    // came out salmon. At 1.6 strength these land near RGB(255, 42, 28).
    // The WebGL path has no output encode (see the parity note), so its
    // numbers stay as authored; both converge at the preset retune, X1.3.
    faceGlowColor: uniform(new THREE.Color(1.9, 0.012, 0.005)),
    /** The face sheet itself. Swapped by the panel; see setFaceTexture(). */
    faceTex: texture(faceTex),
    /** VOLUME BRANCH (X1.26 task B3), disabled by default so every existing
     *  view marches the primitive fold bit-for-bit as before:
     *  volumePose0.xyz = the volume's world centre, .w = enable flag;
     *  volumePose1 = local-to-world quaternion (identity);
     *  volumeMin / volumeInvExtent = the manifest AABB in local metres and
     *    its per-axis uv normaliser;
     *  volumeWarp.xyz = distal warp offset in local metres (CPU clamps it to
     *    12 mm), zero = no warp. */
    volumePose0: uniform(new THREE.Vector4(0, 0, 0, 0)),
    volumePose1: uniform(new THREE.Vector4(0, 0, 0, 1)),
    volumeMin: uniform(new THREE.Vector3(0, 0, 0)),
    volumeInvExtent: uniform(new THREE.Vector3(0, 0, 0)),
    volumeWarp: uniform(new THREE.Vector4(0, 0, 0, 0)),
    /**  volumeClip (X1.27 task C3) — x/y = adjacent frame indices, z = mix
     *   alpha, w = frame depth. The default [0,0,0,1] is the FALLBACK
     *   semantics: a 1-deep slab, frame 0, alpha 0 — every non-clip view
     *   (bodies, chunks, primitive hands) stays exactly where it was. A
     *   static v1 view binds [0,0,0,nz] (slab 0 of the v1 texture, the
     *   bit-identical X1.26 sample); a v2 clip view binds frameDepth and
     *   drives x/y/z per frame. No 0-depth sentinel exists in WGSL. */
    volumeClip: uniform(new THREE.Vector4(0, 0, 0, 1)),
    /**
     * x = aoEnabled, w = goreStrength (0 body, 1 chunk views).
     *
     * The two levers that need their own uniform: every other one is
     * switched off by driving its existing amplitude to zero, and the shader
     * branches on that. "No ambient occlusion" and "no gore mask" have no
     * amplitude to turn down.
     */
    // y = legacyGamma, default ON: presets read as tuned (see march.wgsl.ts).
    lodCfg: uniform(new THREE.Vector4(1, 1, 0, 0)),
    /**
     * Wound soft shadow (iq rsmshadows, gated on the wound zone — see
     * WOUND_SHADOW in march.wgsl.ts). x strength 0..1 (0 = the shadow march
     * never fires), y softness k (~8 hard edge, ~16 very soft). A NEW vec2
     * rather than a packed spare: every channel of woundCfg/woundCfg2/
     * surfCfg/lodCfg is already consumed (woundCfg2.w overrides hitEps in
     * volume mode — NOT spare), so nothing here could be reused safely.
     * Widened to a vec4 for the SDF self-shadow (shared light list spec §6,
     * self-shadow.ts): z self-shadow strength (0 = off, the lab default; the
     * game writes it via applySelfShadow), w self-shadow reach in metres.
     */
    woundShadowCfg: uniform(new THREE.Vector4(0.0, 12.0, 0.0, 0.4)),
    /**
     * ENVIRONMENT BOUNCE (lighting P1). The enclosure's bounds and its six
     * wall colours, from which `ambientAt` derives an analytic chromatic
     * ambient — no field sampling, by design and by test.
     *
     * bounceCfg: x probeWeight (0 = flat fill exactly as before, the
     * shipped default), y ambientGain, z ceilingEnabled, w chromaGain.
     *
     * Defaults describe the lab's Cornell box but contribute NOTHING until
     * probeWeight moves, so this whole block is inert on arrival.
     */
    /**
     * WIND (shell cloth). The world-space offset in METRES that a warped
     * shell's fold lattice has drifted — the host accumulates wind velocity
     * times elapsed time and writes the result, so the shader needs no clock
     * and every pass reads one number.
     *
     * A NEW uniform rather than a packed spare, for the reason woundShadowCfg
     * gives above: nothing in woundCfg/woundCfg2/surfCfg/lodCfg is free, and
     * `woundCfg2.w` in particular is the volume hitEps override despite what
     * an older comment in march.wgsl.ts called it.
     *
     * ZERO by default, which is exactly the field as authored: sdShell skips
     * the drift entirely when the warp branch is off, and subtracting a zero
     * vector is a no-op when it is on.
     */
    windDrift: uniform(new THREE.Vector3(0, 0, 0)),
    /**
     * THE BODY'S NOISE FRAME as (rootShiftX, bodyYaw, rootShiftZ) — the same
     * triple `noiseLocal` takes, and written by the same `setRootShift` that
     * already feeds faceCfg3.zw and lodCfg.z.
     *
     * It exists as its own uniform because the CONE PRE-PASS needs it and
     * has neither faceCfg3 nor lodCfg. Rebuilding the triple independently in
     * each entry point is how the two would drift apart, and a cone anchored
     * to a different frame than the march certifies emptiness against a
     * surface the march does not have.
     *
     * Zero is world-anchored, which is the pre-2026-09-05 behaviour and what
     * a statue wants.
     */
    bodyAnchor: uniform(new THREE.Vector3(0, 0, 0)),
    bounceCfg: uniform(new THREE.Vector4(0, 1, 1, 1)),
    boxMin: uniform(new THREE.Vector3(-2, 0, -2)),
    boxMax: uniform(new THREE.Vector3(2, 3.2, 2)),
    wallNegX: uniform(new THREE.Color(0.63, 0.06, 0.05)),
    wallPosX: uniform(new THREE.Color(0.15, 0.48, 0.09)),
    wallNegY: uniform(new THREE.Color(0.73, 0.71, 0.68)),
    wallPosY: uniform(new THREE.Color(0.73, 0.72, 0.70)),
    wallNegZ: uniform(new THREE.Color(0.73, 0.71, 0.68)),
    wallPosZ: uniform(new THREE.Color(0.73, 0.71, 0.68)),
    /**
     * Debug instrumentation (perf-plan task 2): x = 0 off / 1 steps
     * heatmap / 2 prims heatmap. INERT until the march consumes it — the
     * bench page (bench-main.ts) sets it per body under ?debug=steps|prims,
     * and MARCH_BODY reads it only inside `if (debugCfg.x > 0.5)` guards so
     * the shipping path (x 0) pays nothing. y/w are spare.
     */
    /**
     * Antialiasing epsilon (2026-08-25). x = the ray's footprint RADIUS PER
     * UNIT DISTANCE for one pixel — tan(fovY/2) / sdfPassHeight, the same
     * quantity coneMarch uses at tile granularity. y = strength, 0 = OFF.
     *
     * Ships off: it prefilters geometry below Nyquist (real AA, and fewer
     * steps with it) but mapBody under-reports Euclid distance by the group
     * distortion factor, so a large epsilon can stop rays short in
     * high-distortion regions. See the hitEps block in march.wgsl.ts.
     */
    // x = one-pixel cone k, y = accept strength (far), z = NEAR strength (0 = off: y
    // everywhere), w = fade distance: strength goes z -> y over [w/2, w] metres
    // (distance-based accept, 2026-09-22 — owner: invisible up close, visible far).
    aaCfg: uniform(new THREE.Vector4(0.02, 0, 0, 0)),
    debugCfg: uniform(new THREE.Vector2(0, 0)),
    /** Perf round 2 seams (plan 2026-09-01): x hull-exit tMax bound, y wound
     *  early-out, z near-wound step multiplier override (2026-09-04; 0 = the
     *  compiled WOUND_STEP_MUL), w spare. All zero = the pre-plan shader,
     *  which is what the lab binds. */
    perfCfg: uniform(new THREE.Vector4(0, 0, 0, 0)),
    /** x legacy/hybrid, y beauty/normal/eligibility, zw reserved. */
    normalGradientCfg: uniform(new THREE.Vector4(0, 0, 0, 0)),
    /** Wound union-reach bound (close-up wound-cull task, 2026-09-05): xyz
     *  centre, w radius — one sphere covering every wound's reach, computed
     *  by setWounds from the live woundCfg/woundCfg2 (woundReachBound below).
     *  applyWounds tests it BEFORE the wound loop; outside it, every loop
     *  iteration would early-out anyway, so the skip is a value no-op.
     *  Default w = 1e9 is the NO-CULL identity: views whose wounds are
     *  written without a bound (chunk torn ends, the hands view) pay the
     *  loop exactly as before. __sdfGame.setWoundCull flips w between the
     *  computed radius and 1e9 for the A/B bench. */
    woundBound: uniform(new THREE.Vector4(0, 0, 0, 1e9)),
    /** How far the wounds stand proud of the fold, packed (march/cross-bound.wgsl.ts packProud); 3 = never skip.
     *  setWounds sets it and writeViewRecord copies it: no shader reads the uniform. */
    woundProud: uniform(NEVER_SKIP),
    /** Half extents of the view's proxy box, world space (perf round 2 task
     *  5): the accumulated-depth gate's conservative per-body ray entry —
     *  box ⊇ hull ⊇ flesh, so nothing of this body is nearer than the
     *  ray-box entry. The box CENTRE rides the mesh's model matrix, not a
     *  uniform. (0,0,0) is a safe identity: the degenerate point at the mesh
     *  origin only ever discards when even that point lies beyond prevT. */
    bodyHalf: uniform(new THREE.Vector3(0, 0, 0)),
    /**
 * PER-TILE PRIMITIVE LISTS (perf task 5, now compute-binned). x enabled,
 * y tiles-per-row, z tile px size, w tile rows. INERT at x=0: MARCH_BODY
 * reads it once per pixel and the cluster walk applies exactly as before.
 * A view opts in by passing a ComputeTileBinding as `tiles` to
 * createZombieGpuView and binning per frame; every other view keeps this at 0
 * and binds the shared one-element fallback buffers (never read while x stays
 * 0). THE GRID IS CARRIED HERE, never inferred from resource dimensions —
 * that inference is what broke under adaptive resolution on the old
 * DataTexture path.
 */
    tileCfg: uniform(new THREE.Vector4(0, 0, TILE_SIZE_PX, 0)),
    /** Level-only shadow (perf round 2 task 7). The matrix is copied from
     *  the twin light's `shadow.matrix` each frame by the owner; cfg =
     *  (enabled, normalBias m, depthBias, spare) with enabled 0 — the
     *  shader returns 1.0 before sampling, so every view (lab, hands, gibs)
     *  rides inert until the game page's seam turns it on. normalBias
     *  0.02 m keeps the body's own surface off the shadow plane; 0.05 is
     *  the ceiling — past it the shadow visibly slides off the body. */
    levelShadowMatrix: uniform(new THREE.Matrix4()),
    levelShadowCfg: uniform(new THREE.Vector4(0, 0.02, 0.0005, 0)),
    /** STATIC PROBE GRID (lighting P3 step 1, lab spike). probeTex is the
     *  packed L1-SH probe texture (3 RGBA32F texels per probe, see
     *  probe-grid.ts packProbeTexture); a TextureNode so the lab can swap
     *  `.value` after a rebuild without recompiling. probeCfg.x is the
     *  weight toward the probe irradiance (0 = bit-identical to the
     *  ambientAt result, which is what every non-lab view rides), .y the
     *  gain applied to the probe irradiance. The 1x1 fallback plus x = 0
     *  keeps the fetch out of every view that never opts in. */
    probeTex: texture(fallbackProbeTexture()),
    probeMin: uniform(new THREE.Vector3(0, 0, 0)),
    probeInvExtent: uniform(new THREE.Vector3(0, 0, 0)),
    probeDims: uniform(new THREE.Vector4(1, 1, 1, 0)),
    probeCfg: uniform(new THREE.Vector4(0, 0.25, 0, 0)),
    /** FLASHLIGHT BOUNCE SPOT (lighting P4 step 1). The beam's lit patch on
     *  the level as one analytic disc light: position, normal, radiance and
     *  cfg (x gain — 0 is bit-identical — y radius). Rewritten per frame by
     *  the game from computeBounceSpot; the lab leaves it at 0. */
    bounceSpotPos: uniform(new THREE.Vector3(0, 0, 0)),
    bounceSpotNormal: uniform(new THREE.Vector3(0, 1, 0)),
    bounceSpotRadiance: uniform(new THREE.Vector3(0, 0, 0)),
    bounceSpotCfg: uniform(new THREE.Vector4(0, 0.5, 0, 0)),
    /** GPU PROBE GATHER dynamic layer: x radiance gain, y visibility strength.
     *  Both 0 skips the storage read — bit-identical. The buffer itself is a
     *  storage node passed at material creation (probeDyn option), like the
     *  tile binding; the 4-vec4 fallback rides views without a gather. */
    probeDynCfg: uniform(new THREE.Vector4(0, 0, 0, 0)),
    /** DIRECT MUZZLE FLASH on this body: xyz the nearest burning muzzle in
     *  world space, w its intensity (0 = none, bit-identical). Stamped per
     *  frame by the game from the player's and the soldiers' flashes. */
    bodyFlash: uniform(new THREE.Vector4(0, 0, 0, 0)),
    /** SHARED LIGHT LIST: this body's four packed light picks (`index +
     *  weight`, -1 empty; slot 0 the dominant light). NOT bound to the march:
     *  it is a per-view holding slot that writeViewRecord copies into the
     *  body's record (REC_LIGHTS), like bodyFlash. */
    bodyLights: uniform(new THREE.Vector4(-1, -1, -1, -1)),
    /** BURNING BODY (flame lab): x = burn 0..1, y = seconds alight, z = char
     *  0..1, w spare. Per VIEW, so a single body burns through this; crowd
     *  instances burn through REC_BURN. */
    burnCfg: uniform(new THREE.Vector4(0, 0, 0, 0)),
    /** Rest-space frequency of the fire noise. */
    burnNoiseScale: uniform(7),
    /** Rest-space units per second the fire noise scrolls upward. */
    burnRiseSpeed: uniform(1.8),
    /** How much of a charred surface stays dark instead of burning, 0..1. */
    burnCharPatch: uniform(0.55),
    /** Emissive multiplier on the surface fire. */
    burnFireGain: uniform(2.8),
    /** Fraction of the surface carrying flame at once, 0..1 — slides the fire
     *  noise threshold, so one field decides flame vs soot. */
    burnFireCoverage: uniform(0.9),
    /** How far the flesh thins to show bone at full char, 0..1 — the skeleton
     *  show-through strength. Scaled by char in the shader, so a freshly lit
     *  body stays opaque. */
    burnSkeleton: uniform(0.5),
    /** Metres the bone probe reads through before its falloff hits zero
     *  (flame-polish task 4). The old shader constant was 0.08; exposed so the
     *  panel and capture can trade limb clutter for rib coverage. */
    burnSkeletonDepth: uniform(0.08),
    /** SHARED LIGHT LIST (plan 1 task 9): x > 0 lights this body by its four
     *  REC_LIGHTS picks from the list buffer (the march's `lightList` storage
     *  param); 0 (the default everywhere until task 10) takes the old key path,
     *  unchanged. yzw spare. */
    lightListCfg: uniform(new THREE.Vector4(0, 0, 0, 0)),
    /** BODY NORMAL MAP (body-normal.wgsl.ts): the baked torso relief, flat by default. */
    bodyNormTex: texture(blankBodyNormalTexture()),
    /** x strength (0 skips the block: every body without a map), y z the rest height band. w spare. */
    bodyNormCfg: uniform(new THREE.Vector4(0, 0, 0, 0)),
    /** x y the rest-space projection axis (x, z), z w the torso prim range [start, end). */
    bodyNormAxis: uniform(new THREE.Vector4(0, 0, 0, 0)),
  };
}

/** A tiled view's binning surface: delegates to the owner's GPU binding and
 *  flips this view's tileCfg gate. */
export interface ViewTileBinding {
  /** Bin this frame's posed groups (see ComputeTileBinding.bin). Returns
   *  false when the group count exceeded the binding's capacity — the caller
   *  treats that as "fall back this frame". */
  bin(
    groups: TileGroupInput[], camera: THREE.PerspectiveCamera, maxBlendK: number,
    grid: { widthPx: number; heightPx: number },
  ): boolean;
  setEnabled(on: boolean): void;
  /** Per-ray sphere compaction of the tile list (prototype): with tiles
   *  enabled, tileCfg.x becomes 2 and the march drops entries whose inflated
   *  sphere the pixel's ray never enters. Off by default. */
  setRayCull(on: boolean): void;
  dispose(): void;
}

/**
 * The live uniform set — the WebGPU stand-in for `ShaderMaterial.uniforms`.
 *
 * Derived from the factory rather than declared by hand so the node types stay
 * exact: `wgslFn` takes Nodes, and a hand-written `{ value: Vector4 }` shape
 * would not satisfy it.
 */
export type MarchUniforms = ReturnType<typeof defaultUniforms>;

/** Run 5b: which lighting tail the refine twin runs. */
export type RefineTail = 'full' | 'slim';

/**
 * Run 5b: the refine twin's lighting tail. 'slim' (the default) is a SHALLOW COPY of the
 * body's uniforms in which the terms the refine head does not need are twin-owned zeros —
 * the shader already skips each one at 0 (pinned in zombie-gpu.test.ts): scatter
 * (surfCfg.w), the wound soft shadow (woundShadowCfg.x) and self-shadow (.z), the ambient bounce
 * (bounceCfg.x = 0 is the flat fill "exactly as before"), and the probe gather
 * (probeCfg.x, probeDynCfg.x/.y). Key light, flashlight beam, level shadow and bodyFlash
 * stay. 'full' binds the body's own uniforms (run 5's behaviour), kept for the A/B bench.
 *
 * The twin's surfCfg.xyz are LIVE look knobs (spec/roughness/fresnel) that the twin must
 * FOLLOW, so only `.w` is zeroed and `sync()` re-copies xyz each frame; the other four
 * overrides are constant, so their sync is nothing.
 */
export function refineTailUniforms(u: MarchUniforms, tail: RefineTail):
  { uniforms: MarchUniforms; sync: () => void } {
  if (tail === 'full') return { uniforms: u, sync: () => {} };
  const s = u.surfCfg.value;
  const surfCfg = uniform(new THREE.Vector4(s.x, s.y, s.z, 0));
  const woundShadowCfg = uniform(new THREE.Vector4(0, u.woundShadowCfg.value.y, 0, 0));
  const bounceCfg = uniform(new THREE.Vector4(0, 1, 1, 1));
  const probeCfg = uniform(new THREE.Vector4(0, 0, 0, 0));
  const probeDynCfg = uniform(new THREE.Vector4(0, 0, 0, 0));
  return {
    uniforms: { ...u, surfCfg, woundShadowCfg, bounceCfg, probeCfg, probeDynCfg },
    sync: () => {
      surfCfg.value.set(u.surfCfg.value.x, u.surfCfg.value.y, u.surfCfg.value.z, 0);
    },
  };
}
