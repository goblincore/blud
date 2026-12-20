// src/lab/sdf-zombie/webgpu/goo/filters.wgsl.ts
//
// Blur density, combine independent streams and upsample low-resolution goo.

/**
 * One axis of the separable blur (the pass runs twice: dir = (1,0) then
 * (0,1)). Integer-coordinate textureLoad with edge clamping, the same fetch
 * shape the surface pass and coneFetch use — and NO flipY: target-to-target
 * fullscreen sampling is orientation-preserving on this backend (the cone
 * pre-pass proves it), the inversion only appears at the canvas boundary.
 *
 * The 9 weights are derived from sigma at runtime (the slider owns sigma)
 * and normalised, so the kernel preserves the field's total density and the
 * surface threshold stays calibrated at any setting. rgb all take the same
 * weights — g/b stays density*depth over density.
 */
export const GOO_BLUR_WGSL = /* wgsl */ `fn gooBlur(
  srcTex: texture_2d<f32>,
  texCoord: vec2<f32>,
  dir: vec2<f32>,
  sigma: f32
) -> vec4<f32> {
  let dims = vec2<f32>(textureDimensions(srcTex, 0));
  let maxP = vec2<i32>(dims) - vec2<i32>(1, 1);
  let base = vec2<i32>(floor(texCoord * dims));
  var sum = vec4<f32>(0.0);
  var wsum = 0.0;
  for (var i = -4; i <= 4; i = i + 1) {
    let w = exp(-f32(i * i) / (2.0 * sigma * sigma));
    let c = clamp(base + vec2<i32>(dir * f32(i)), vec2<i32>(0, 0), maxP);
    sum = sum + textureLoad(srcTex, c, 0) * w;
    wsum = wsum + w;
  }
  return sum / wsum;
}`;

/**
 * PER-STREAM COMBINE (blood-per-stream spike). Reads the stream-blind field
 * (canonical layout, for the reconstructed depth and gut ratios) and the
 * per-stream density channels, and writes ONE field in the canonical layout
 * whose density is the dominant stream's.
 *
 * `max(channels)` is per-channel thresholding in disguise: `max >= thresh`
 * holds iff SOME single stream clears the threshold, so two sprays that only
 * overlap additively can never cross it together. The density MAGNITUDE is the
 * strongest stream's own, so thickness and the soft edge shade the dominant
 * mass rather than their invented sum. Depth and gut are the density-weighted
 * means the canonical field already carries (both streams are the same red
 * fluid, so the mean is an acceptable approximation on the overlap pixels).
 */
export const GOO_STREAM_COMBINE_WGSL = /* wgsl */ `fn gooStreamCombine(
  canonTex: texture_2d<f32>,
  streamTex: texture_2d<f32>,
  texCoord: vec2<f32>,
  flipY: f32,
  debug: f32
) -> vec4<f32> {
  // ONE target-to-target pass, unlike the canonical two-pass blur chain (whose
  // two flips cancel). Read the sources pre-flipped so the combine's own single
  // flip lands the output in the SAME orientation the surface pass expects of
  // the blurred field — otherwise the whole goo mass renders upside down.
  var st = texCoord;
  if (flipY > 0.5) { st.y = 1.0 - st.y; }
  let dims = vec2<f32>(textureDimensions(canonTex, 0));
  let maxP = vec2<i32>(dims) - vec2<i32>(1, 1);
  let px = clamp(vec2<i32>(floor(st * dims)), vec2<i32>(0, 0), maxP);
  let c = textureLoad(canonTex, px, 0);
  let s = textureLoad(streamTex, px, 0);
  // LAB DIAGNOSTIC ONLY (setStreamDebug): show the raw per-stream channels as
  // colour — R = stream 0, G = stream 1, B = shared — so a capture can prove
  // the partition is real rather than assuming it.
  if (debug > 0.5) { return vec4<f32>(s.r, s.g, s.b, 1.0); }
  // Per-source density: the strongest single stream, never the sum.
  let dens = max(max(s.r, s.g), s.b);
  // Depth/gut stay the canonical field's density-weighted means; the same
  // droplets fed both passes, so c.r > 0 wherever dens > 0.
  let depth = c.g / max(c.r, 1e-4);
  let gutFrac = clamp(c.b / max(c.r, 1e-4), 0.0, 1.0);
  return vec4<f32>(dens, dens * depth, dens * gutFrac, 0.0);
}`;

/**
 * ITEM 1's upsample (close-up task 4): the final composite that runs when
 * setSurfaceAtDensityRes(true) — reads the density-resolution shaded target
 * and writes it out at output resolution.
 *
 * NO flipY, unlike gooSurface/gooAlpha: this is a target-to-target/canvas
 * blit and the inversion the uFlipY uniform compensates only appears at the
 * canvas boundary — the shading pass ALREADY paid it when it read the density
 * field (the blur passes carry the same no-flip rule; see their note).
 *
 * NEAREST on purpose (textureLoad, no sampler): the shipped full-resolution
 * pass also reads the density field nearest-texel, so the upsampled frame
 * carries the SAME field data — only the sub-texel ray variation (spec/rim
 * gradients inside a 2×2 texel block) is gone with the shading now at texel
 * centres. If a capture shows the silhouette or the glint paying for that,
 * the LinearFilter variant is the fallback, not the default.
 *
 * The discard is the empty-texel sentinel: the low target clears to black
 * with ALPHA 0 (its own explicit clear in render() — the same two reasons the
 * density target clears this way: a non-zero red channel is density, a
 * cleared alpha of 1 is a full-frame gut mask/depth of 1). A live texel's
 * .a is the depth-mode depth value in [0,1] or the overlay soft edge in
 * [0,1] — the only legitimately-zero value is goo exactly ON the near plane
 * (depth 0), one half-res texel at a range the camera cannot reach.
 */
export const GOO_UPSAMPLE_WGSL = /* wgsl */ `fn gooUpsample(
  lowTex: texture_2d<f32>,
  texCoord: vec2<f32>
) -> vec4<f32> {
  let dims = vec2<f32>(textureDimensions(lowTex, 0));
  let maxP = vec2<i32>(dims) - vec2<i32>(1, 1);
  let px = clamp(vec2<i32>(floor(texCoord * dims)), vec2<i32>(0, 0), maxP);
  let c = textureLoad(lowTex, px, 0);
  if (c.a < 9.99e-5) { discard; }
  return vec4<f32>(c.rgb, c.a);
}`;
