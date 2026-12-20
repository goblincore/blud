// src/lab/sdf-zombie/webgpu/explosion/materials.ts
//
// Build the shared procedural fire, smoke, ember and shockwave shading graphs.

import * as THREE from 'three/webgpu';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import {
  attribute, clamp, float, length, linearDepth, min, mix, mx_fractal_noise_float,
  positionWorld, smoothstep, uniform, vec2, vec3, vec4,
} from 'three/tsl';
import { curlVector } from '../curl-volume-node';
import { softParticleFade } from '../soft-fade';
import { EXPLOSION_VFX_TUNING } from './tuning';
import { CURL_WARP_SAFE_RATIO } from './warp';

// The host composites these transparent layers after the SDF bodies. Keep
// depth tests on for occlusion and depth writes off for overlapping billboards.
// With non-premultiplied alpha, coverage scales the additive fire, spark and
// ring colors. Normal blending uses the same coverage to mix in the smoke.

export type ExplosionLayer = 'fire' | 'smoke' | 'ember' | 'ring';

/**
 * TSL's published typings model each node as a fixed swizzle view and reject
 * the chained arithmetic a shader is actually written from; the repo casts at
 * call sites instead (bone-instancer.ts:293-295). One alias here keeps the
 * node graph readable — the shapes are erased, the graph is not.
 */
interface Tsl {
  x: Tsl; y: Tsl; z: Tsl; w: Tsl; r: Tsl; g: Tsl; b: Tsl; a: Tsl;
  add(v: Tsl | number): Tsl; sub(v: Tsl | number): Tsl;
  mul(v: Tsl | number): Tsl; div(v: Tsl | number): Tsl;
  abs(): Tsl; pow(v: Tsl | number): Tsl; oneMinus(): Tsl;
  clamp(lo: Tsl | number, hi: Tsl | number): Tsl;
  smoothstep(e0: Tsl | number, e1: Tsl | number): Tsl;
}
/** An opaque TSL node value, for calls into the library functions. */
type N = never;

/** The look graph's uniforms. `time` drives noise advection and the fine
 *  flicker; `gain` is the tuning seam; `curlStrength`/`curlScale` are the
 *  shared curl-volume seam and `softFade` the soft-particle depth fade. The
 *  defaults come from EXPLOSION_VFX_TUNING, so the graph boots on the game's
 *  unchanged look. */
export function makeExplosionLookUniforms() {
  return {
    time: uniform(0),
    gain: uniform(1),
    curlStrength: uniform(EXPLOSION_VFX_TUNING.curlStrength),
    curlScale: uniform(EXPLOSION_VFX_TUNING.curlScale),
    softFade: uniform(EXPLOSION_VFX_TUNING.softFade),
  };
}
export type ExplosionLookUniforms = ReturnType<typeof makeExplosionLookUniforms>;

/**
 * The blackbody-ish ramp the brief asks for, walked the way a real fire is:
 * t = 1 is white-hot, t = 0 is transparent. Five stops, each a `mix` gated by
 * its own `smoothstep` band, so the ramp reads as a continuum rather than four
 * visible steps.
 */
function blackbody(t: Tsl): Tsl {
  const a = mix(vec3(0.42, 0.015, 0) as N, vec3(1.0, 0.11, 0.01) as N,
    smoothstep(0.0, 0.22, t as N) as N) as unknown as Tsl;
  const b = mix(a as N, vec3(1.0, 0.42, 0.04) as N,
    smoothstep(0.22, 0.5, t as N) as N) as unknown as Tsl;
  const c = mix(b as N, vec3(1.0, 0.8, 0.22) as N,
    smoothstep(0.5, 0.78, t as N) as N) as unknown as Tsl;
  return mix(c as N, vec3(1.0, 0.97, 0.88) as N,
    smoothstep(0.78, 1.0, t as N) as N) as unknown as Tsl;
}

/**
 * Build the colour node for one layer. THIS is the whole effect: a fractal
 * noise field advected upward by `time` and offset per billboard by
 * `aBurst.x` (so no two billboards ever carry the same pattern), shaped by a
 * radial falloff into a soft round billboard, and remapped through the
 * blackbody ramp. There is not one texel of image data anywhere.
 *
 * Attribute contract (written by the CPU every frame):
 *   aUv    vec2 — quad-local 0..1. For the ring, x = angle, y = thickness.
 *   aBurst vec4 — (seed, localAge01, heat, glow).
 *     heat  = envelope intensity × per-billboard jitter (the CPU half).
 *     glow  = smoke's internal fire-light / the ring's youth.
 *
 * The blackbody ramp is only used by fire and embers. Smoke and the ring are
 * not hot gas and are shaded directly — smoke from a lit near-black, the ring
 * from a young white-blue front to an old orange one.
 */
export function explosionLookColor(
  layer: ExplosionLayer,
  u: ExplosionLookUniforms,
): Tsl {
  const aUv = attribute('aUv', 'vec2') as unknown as Tsl;
  const aBurst = attribute('aBurst', 'vec4') as unknown as Tsl;
  const seed = aBurst.x;
  const age = aBurst.y;
  const heat = aBurst.z;
  const glow = aBurst.w;

  const isSmoke = layer === 'smoke';
  const isRing = layer === 'ring';
  const isEmber = layer === 'ember';

  // — Quad-local coordinates, −1..1 with (0,0) at the centre. ——————————
  const p = aUv.sub(vec2(0.5) as N).mul(vec2(2.0) as N) as unknown as Tsl;

  // — Noise advection. Fire licks ~5× faster than smoke drifts; the third
  //   axis is a slow "sheet" march so the field is not one flat 2D pattern
  //   stamped onto every billboard in the burst.
  const riseRate = isSmoke ? 0.35 : isEmber ? 2.4 : 1.7;
  const scale = isSmoke ? 2.6 : 3.4;
  // — CURL DOMAIN WARP (fire and smoke only) ——————————————————————————
  // The SHARED divergence-free curl volume (curl-volume-node.ts), sampled at
  // the fragment's WORLD position and time, displaces the fractal-noise lookup
  // so the fireball and the smoke billow and swirl instead of scrolling in one
  // direction. Divergence-free is the point: it reads as flow, not drift, and
  // neighbouring fragments sample neighbouring cells, so the plume moves as one
  // mass. `curlStrength = 0` (the game default) contributes EXACTLY zero — the
  // pre-curl look is unchanged. Ring and embers are not a gas plume, so they
  // keep their own motion and never sample the volume.
  //
  // THE GRADIENT CAP (the cross fix — see curlWarpGain). A domain warp
  // compresses the noise lookup as its spatial gradient rises toward the
  // lookup's own; the extreme case photographed as a straight horizontal streak
  // + a vertical seam through a SINGLE fire quad (NOTES 2026-09-18, both
  // passes). The compression is governed by the warp's gradient, i.e.
  // amplitude / curlScale, so the applied amplitude is capped at
  // `CURL_WARP_SAFE_RATIO * curlScale`. The shipped 18 m scale therefore allows
  // the full strength; a tighter swirl gets a proportionally smaller amplitude
  // instead of compressing. TSL twin of curlWarpGain() — keep in step.
  const curlGain = min(
    u.curlStrength as never,
    (u.curlScale as unknown as Tsl).mul(CURL_WARP_SAFE_RATIO) as never,
  ) as unknown as Tsl;
  const curlWarp = (isSmoke || (!isRing && !isEmber))
    ? (curlVector(
        positionWorld as never,
        u.time as never,
        u.curlScale as never,
      ) as unknown as Tsl).mul(curlGain as never)
    : (vec3(0) as unknown as Tsl);
  const noisePos = vec3(
    aUv.x.mul(scale).add(seed.mul(17.31) as N).add(curlWarp.x as N) as N,
    aUv.y.mul(scale).sub((u.time as N as Tsl).mul(riseRate) as N).add(seed.mul(9.13) as N)
      .add(curlWarp.y as N) as N,
    (u.time as N as Tsl).mul(isSmoke ? 0.1 : 0.5) as N,
  ) as unknown as Tsl;
  const fractal = mx_fractal_noise_float(noisePos as N, isSmoke ? 3 : 2, 2.0, 0.5) as unknown as Tsl;
  const n01 = clamp(fractal.mul(0.5).add(0.5) as N, 0.0, 1.0) as unknown as Tsl;

  if (isRing) {
    // The annulus is thin (uv.y 0..1 across the band) and the noise breaks it
    // into a ragged front rather than a clean hoop.
    const across = float(aUv.y as N).sub(float(0.5)).abs().mul(float(2.0)) as unknown as Tsl;
    const band = float(1).sub(smoothstep(0.0, 1.0, across as N) as N) as unknown as Tsl;
    const hot = mix(vec3(0.9, 0.35, 0.08) as N, vec3(1.0, 0.95, 0.85) as N, glow as N) as unknown as Tsl;
    const coverage = clamp(
      band.mul(n01.mul(0.6).add(0.45) as N).mul(heat as N) as N, 0.0, 1.0,
    ) as unknown as Tsl;
    return vec4(hot.mul(u.gain as N) as N, coverage as N) as unknown as Tsl;
  }

  if (isEmber) {
    // A STREAK, not a dot: uv.x runs along the spark, uv.y across it, so the
    // core is a thin lens and both ends taper.
    const across = p.y;
    const along = p.x;
    const core = float(1).sub(across.abs() as N) as unknown as Tsl;
    const taper = float(1).sub(smoothstep(0.3, 1.0, along.abs() as N) as N) as unknown as Tsl;
    const flicker = n01.mul(0.65).add(0.35) as unknown as Tsl;
    const coverage = clamp(
      core.mul(taper as N).mul(flicker as N).mul(heat as N) as N, 0.0, 1.0,
    ) as unknown as Tsl;
    // Sparks cool white -> yellow -> red across their life; `age` carries the
    // streak's own progress and `flicker` the per-spark noise.
    const rgb = mix(vec3(1.0, 0.28, 0.04) as N, vec3(1.0, 0.86, 0.5) as N,
      flicker.mul(float(1).sub(age as N) as N) as N) as unknown as Tsl;
    return vec4(rgb.mul(u.gain as N) as N, coverage as N) as unknown as Tsl;
  }

  // — Fire and smoke share the SHAPE. Only the shading differs. ————————
  const r = length(p as N) as unknown as Tsl;
  // Soft round coverage. The hard-edged square this whole file exists to
  // avoid would be `coverage = 1` inside the quad and 0 outside; this is the
  // opposite by construction.
  const edge = float(1).sub(smoothstep(0.22, 1.0, r as N) as N) as unknown as Tsl;
  const breakUp = n01.mul(isSmoke ? 0.8 : 1.15).add(isSmoke ? 0.2 : 0.02) as unknown as Tsl;
  const coverage = clamp(edge.mul(breakUp as N) as N, 0.0, 1.0) as unknown as Tsl;

  // — SOFT-PARTICLE DEPTH FADE (soft-fade.ts) —————————————————————————
  // Fire and smoke fade out as they approach the scene surface BEHIND them, so
  // the straight depth-test cut where a quad meets the floor (or a wall) turns
  // into a gradient — the classic explosion-on-a-floor artifact. The helper
  // reads the scene side itself, from `viewportLinearDepth`; only the CURRENT
  // fragment's `linearDepth()` is passed, so the wildfire teardown's
  // `(d - d) / fade = 0` transparent-black trap is unreachable here.
  // `softFade = 0` (the game default) is fully inert.
  const depthFade = softParticleFade(
    linearDepth() as never, u.softFade as never,
  ) as unknown as Tsl;

  if (isSmoke) {
    // Dark, warm, and briefly lit from inside by the fireball it came out of.
    const shade = mix(vec3(0.04, 0.034, 0.032) as N, vec3(0.2, 0.17, 0.16) as N,
      n01 as N) as unknown as Tsl;
    const emberLight = vec3(1.0, 0.3, 0.05).mul(glow.mul(0.7) as N) as unknown as Tsl;
    return vec4(
      shade.add(emberLight as N) as N,
      coverage.mul(heat as N).mul(depthFade as N) as N,
    ) as unknown as Tsl;
  }

  // Fire: hottest in the core, cooled by the noise filaments and by the
  // billboard's own age — so an old lick is deep red before it vanishes.
  const t = clamp(
    float(1).sub(r as N).mul(float(0.85))
      .add(n01.mul(0.5) as N)
      .sub(age.mul(0.4) as N) as N,
    0.0, 1.0,
  ) as unknown as Tsl;
  // Ramp, then the "transparent" end of it: below t ≈ 0.05 the fire is not
  // merely dark, it is GONE — which is what gives the wisps their soft edges.
  const extinction = smoothstep(0.02, 0.22, t as N) as unknown as Tsl;
  const rgb = blackbody(t).mul(extinction as N) as unknown as Tsl;
  return vec4(
    rgb.mul(u.gain as N) as N,
    coverage.mul(heat as N).mul(depthFade as N) as N,
  ) as unknown as Tsl;
}

/**
 * One layer's material. EXPORTED for the spike page's transparency A/B: the
 * `alphaControl` switch builds the exact same node graph through the two
 * material flags this repo has already been burned by, so the failure mode can
 * be photographed next to the working path instead of asserted from memory.
 *
 * depthTest stays ON and depthWrite OFF for every variant: the burst must be
 * occluded by the completed SDF depth buffer and must never occlude itself.
 * Draw order is the caller's business (see createExplosionVfx).
 */
export function createExplosionLookMaterial(
  layer: ExplosionLayer,
  u: ExplosionLookUniforms,
  opts: { alphaControl?: 'none' | 'hash' | 'test' } = {},
): MeshBasicNodeMaterial {
  const material = new MeshBasicNodeMaterial();
  material.colorNode = explosionLookColor(layer, u) as never;
  material.depthTest = true;
  material.depthWrite = false;
  // The burst is added over an already tone-mapped composite; running it
  // through the tone map again would just clip the white-hot core to grey.
  material.toneMapped = false;
  material.side = THREE.DoubleSide;
  material.fog = false;

  const control = opts.alphaControl ?? 'none';
  if (control === 'hash') {
    // THE KNOWN-BAD PATH (blood-view-gpu.ts:154). Reachable only so the spike
    // can prove the difference on this backend.
    material.transparent = false;
    material.alphaHash = true;
  } else if (control === 'test') {
    // The other known-bad-for-glow path: a hard cutout destroys exactly the
    // softness a fireball is made of.
    material.transparent = false;
    material.alphaTest = 0.5;
  } else {
    material.transparent = true;
    // Additive for the three emissive layers, normal for smoke. The spike alone probes hash/test.
    material.blending = layer === 'smoke' ? THREE.NormalBlending : THREE.AdditiveBlending;
  }
  return material;
}
