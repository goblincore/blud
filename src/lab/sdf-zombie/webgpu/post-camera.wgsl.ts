// src/lab/sdf-zombie/webgpu/post-camera.wgsl.ts
//
// The old-camera filter's shaders. camera-look.ts owns the looks and the curves and says what each artefact is; drainPlate,
// overload, overloadStep, exposureGain and smearLevel are mirrored here.
//
// ORDER, as the sensor has it (post-processing/camera.ts draws it, after FXAA and before the tape):
//   fresh    the new frame through the lens, in linear light, leaned by a quick turn; kept a few frames for comb and ghost
//   light    what overloads the sensor, at a quarter of the size
//   column   that light added up down each column (one row)
//   iris     the overloaded share of the frame, held over time (one texel); drawn only for exposure
//   plate    the new frame on top of what has not drained yet; drawn only for lag and comet
//   develop  fresh + ghost + comb + tails + lines + bloom, times the iris
//
// All sums are in linear light. The source is display space after FXAA (isDisplay 1), but not clipped there, so a light
// past white still counts as one. Every pass samples (x, 1 - y), the chain's rule (post-aa.ts); row 0 is the top line.
// Main functions come first: three anchors its parse there.

import { FISHEYE_WGSL } from './fisheye';

const LUMA = /* wgsl */ `
fn postCamLuma(c: vec3<f32>) -> f32 { return dot(c, vec3<f32>(0.2126, 0.7152, 0.0722)); }
`;
const DECODE = /* wgsl */ `
fn postCamLinear(c: vec3<f32>, isDisplay: f32) -> vec3<f32> {
  let cc = max(c, vec3<f32>(0.0));
  if (isDisplay < 0.5) { return cc; }
  let hi = pow(cc * 0.9478672986 + vec3<f32>(0.0521327014), vec3<f32>(2.4));
  return select(hi, cc * 0.0773993808, cc <= vec3<f32>(0.04045));
}
`;

/** The mean of each column of the light. */
export const POST_CAMERA_COLUMN_WGSL = /* wgsl */ `fn postCamColumn(
  lightTex: texture_2d<f32>,
  texCoord: vec2<f32>
) -> vec4<f32> {
  let dims = vec2<i32>(textureDimensions(lightTex, 0));
  let x = clamp(i32(floor(texCoord.x * f32(dims.x))), 0, dims.x - 1);
  var sum = vec4<f32>(0.0);
  for (var y: i32 = 0; y < dims.y; y = y + 1) { sum = sum + textureLoad(lightTex, vec2<i32>(x, y), 0); }
  return sum / f32(dims.y);
}`;

/** cfg = (share kept while shutting, share kept while opening, history valid). x = the held overloaded share. */
export const POST_CAMERA_IRIS_WGSL = /* wgsl */ `fn postCamIris(
  columnTex: texture_2d<f32>,
  heldTex: texture_2d<f32>,
  cfg: vec3<f32>
) -> vec4<f32> {
  let n = i32(textureDimensions(columnTex, 0).x);
  var now = 0.0;
  for (var x: i32 = 0; x < n; x = x + 1) { now = now + textureLoad(columnTex, vec2<i32>(x, 0), 0).a; }
  now = now / f32(n);
  let held = textureLoad(heldTex, vec2<i32>(0, 0), 0).x * cfg.z;
  let kept = select(cfg.y, cfg.x, now > held);
  return vec4<f32>(now + (held - now) * kept, now, 0.0, 1.0);
}`;

/**
 * The new frame as it lands on the sensor: through the lens, so every line the sensor draws is straight on screen, leaned
 * from its top line to its bottom one, and in linear light. The blit must not apply the lens again.
 *   cfg    (isDisplay, lean x, lean y, how near the held weapon is, m)
 *   lens   fisheye.ts (k, rmax, aspect) for the colour, k 0 when it is already applied; depthLens always the real one
 *   curve  the projection's elements 10 and 14, depth to metres
 * a = 0 on the held weapon, 1 elsewhere. The torch whitens the gun, and a gun that streaks is always in the way.
 */
export const POST_CAMERA_FRESH_WGSL = /* wgsl */ `fn postCamFresh(
  srcTex: texture_2d<f32>,
  depthTex: texture_depth_2d,
  texCoord: vec2<f32>,
  cfg: vec4<f32>,
  lens: vec3<f32>,
  depthLens: vec3<f32>,
  curve: vec2<f32>
) -> vec4<f32> {
  let dims = vec2<f32>(textureDimensions(srcTex, 0));
  let maxP = vec2<i32>(dims) - vec2<i32>(1);
  var tc = vec2<f32>(texCoord.x, 1.0 - texCoord.y);
  tc = clamp(tc - cfg.yz * (tc.y - 0.5), vec2<f32>(0.0), vec2<f32>(1.0));
  let dp = clamp(vec2<i32>(fisheyeWarp(tc, depthLens) * vec2<f32>(textureDimensions(depthTex, 0))), vec2<i32>(0), maxP);
  // Two pixels wider than the weapon: anti-aliasing has spread its edge that far past its depth.
  var near = textureLoad(depthTex, dp, 0);
  near = min(near, textureLoad(depthTex, clamp(dp + vec2<i32>(2, 0), vec2<i32>(0), maxP), 0));
  near = min(near, textureLoad(depthTex, clamp(dp - vec2<i32>(2, 0), vec2<i32>(0), maxP), 0));
  near = min(near, textureLoad(depthTex, clamp(dp + vec2<i32>(0, 2), vec2<i32>(0), maxP), 0));
  near = min(near, textureLoad(depthTex, clamp(dp - vec2<i32>(0, 2), vec2<i32>(0), maxP), 0));
  let metres = curve.y / (near + curve.x);
  let world = select(0.0, 1.0, metres > cfg.w);
  if (lens.x <= 0.0 && abs(cfg.y) + abs(cfg.z) < 0.0001) {
    return vec4<f32>(postCamLinear(textureLoad(srcTex, clamp(vec2<i32>(tc * dims), vec2<i32>(0), maxP), 0).rgb, cfg.x), world);
  }
  // The blit's own four taps (blit.wgsl.ts says why these): the lens shrinks the edges of the picture.
  var offs = array<vec2<f32>, 4>(
    vec2<f32>( 0.125,  0.375), vec2<f32>( 0.375, -0.125),
    vec2<f32>(-0.125, -0.375), vec2<f32>(-0.375,  0.125));
  var acc = vec3<f32>(0.0);
  for (var i: i32 = 0; i < 4; i = i + 1) {
    let p = clamp(vec2<i32>(floor(fisheyeWarp(tc + offs[i] / dims, lens) * dims)), vec2<i32>(0), maxP);
    acc = acc + textureLoad(srcTex, p, 0).rgb;
  }
  return vec4<f32>(postCamLinear(acc * 0.25, cfg.x), world);
}
` + FISHEYE_WGSL + DECODE;

/** knee = (knee, kneeTop, well). rgb = the overloading light, a = how overloaded (0..1). The held weapon never counts. */
export const POST_CAMERA_LIGHT_WGSL = /* wgsl */ `fn postCamLight(
  freshTex: texture_2d<f32>,
  texCoord: vec2<f32>,
  knee: vec3<f32>
) -> vec4<f32> {
  let dims = vec2<i32>(textureDimensions(freshTex, 0));
  let at = vec2<i32>(floor(vec2<f32>(texCoord.x, 1.0 - texCoord.y) * vec2<f32>(dims))) - vec2<i32>(2, 2);
  var sum = vec4<f32>(0.0);
  for (var y: i32 = 0; y < 4; y = y + 1) {
    for (var x: i32 = 0; x < 4; x = x + 1) {
      let t = textureLoad(freshTex, clamp(at + vec2<i32>(x, y), vec2<i32>(0), dims - vec2<i32>(1)), 0);
      let c = min(t.rgb, vec3<f32>(knee.z));
      let over = t.a * smoothstep(knee.x, knee.y, postCamLuma(c));
      sum = sum + vec4<f32>(c * over, over);
    }
  }
  return sum / 16.0;
}
` + LUMA;

/** drainPlate per channel. cfg = (history valid, share the soft trail keeps, comet on, well), drain = the most each channel
 *  drains this frame, knee = (knee, kneeTop), turn = how far the picture moved this frame (share of its size). A light is laid
 *  down all along that way, or a quick turn would leave a row of stamps instead of a trail. */
export const POST_CAMERA_PLATE_WGSL = /* wgsl */ `fn postCamPlate(
  freshTex: texture_2d<f32>,
  plateTex: texture_2d<f32>,
  texCoord: vec2<f32>,
  cfg: vec4<f32>,
  drain: vec3<f32>,
  knee: vec2<f32>,
  turn: vec2<f32>
) -> vec4<f32> {
  let dims = vec2<i32>(textureDimensions(freshTex, 0));
  let px = clamp(vec2<i32>(floor(vec2<f32>(texCoord.x, 1.0 - texCoord.y) * vec2<f32>(dims))), vec2<i32>(0), dims - vec2<i32>(1));
  let now = textureLoad(freshTex, px, 0);
  // The held weapon may trail, but it never overloads.
  let light = min(now.rgb, vec3<f32>(select(knee.x * 0.7, cfg.w, now.a > 0.5)));
  if (cfg.x < 0.5) { return vec4<f32>(light, 1.0); }
  var stored = textureLoad(plateTex, px, 0).rgb;
  // What is left of a trail spreads along its line, so its steps melt together. Only trails: still edges stay sharp.
  let left = textureLoad(plateTex, vec2<i32>(max(px.x - 4, 0), px.y), 0).rgb;
  let right = textureLoad(plateTex, vec2<i32>(min(px.x + 4, dims.x - 1), px.y), 0).rgb;
  stored = mix(stored, (stored * 2.0 + left + right) * 0.25, smoothstep(0.005, 0.03, postCamLuma(stored - light)));
  let excess = max(stored - light, vec3<f32>(0.0));
  let soft = excess * (1.0 - cfg.y);
  let bright = cfg.z * smoothstep(knee.x, knee.y, postCamLuma(stored));
  var kept = light + excess - mix(soft, min(soft, drain), bright);
  let way = turn * vec2<f32>(dims);
  if (dot(way, way) > 4.0) {
    for (var i: i32 = 1; i < 8; i = i + 1) {
      let q = px + vec2<i32>(round(way * (f32(i) / 8.0)));
      if (any(q < vec2<i32>(0)) || any(q >= dims)) { break; }
      let t = textureLoad(freshTex, q, 0);
      if (t.a > 0.5) { kept = max(kept, min(t.rgb, vec3<f32>(cfg.w)) * mix(1.0, cfg.y, f32(i) / 8.0)); }
    }
  }
  return vec4<f32>(kept, 1.0);
}
` + LUMA;

/**
 * The picture, back in display space.
 *   tail   (lag, comet, knee, kneeTop)
 *   field  (comb strength, which lines are old (0/1), rows per line, ghost share)
 *   leak   (smear peak, smear gain, bloom gain, iris strength)
 *   iris   (1 - darkest, half share)
 */
export const POST_CAMERA_DEVELOP_WGSL = /* wgsl */ `fn postCamDevelop(
  freshTex: texture_2d<f32>,
  plateTex: texture_2d<f32>,
  combTex: texture_2d<f32>,
  ghostTex: texture_2d<f32>,
  lightTex: texture_2d<f32>,
  lightSamp: sampler,
  columnTex: texture_2d<f32>,
  irisTex: texture_2d<f32>,
  texCoord: vec2<f32>,
  tail: vec4<f32>,
  field: vec4<f32>,
  leak: vec4<f32>,
  iris: vec2<f32>
) -> vec4<f32> {
  let dims = vec2<i32>(textureDimensions(freshTex, 0));
  let tc = vec2<f32>(texCoord.x, 1.0 - texCoord.y);
  let px = clamp(vec2<i32>(floor(tc * vec2<f32>(dims))), vec2<i32>(0), dims - vec2<i32>(1));
  let fresh = textureLoad(freshTex, px, 0).rgb;
  var c = fresh;
  if (field.w > 0.0) { c = mix(c, textureLoad(ghostTex, px, 0).rgb, field.w); }
  if (field.x > 0.0) {
    let line = floor(f32(px.y) / field.z);
    if (abs(line - 2.0 * floor(line * 0.5) - field.y) < 0.5) { c = mix(c, textureLoad(combTex, px, 0).rgb, field.x); }
  }
  if (tail.x + tail.y > 0.0) {
    let plate = textureLoad(plateTex, px, 0).rgb;
    let held = max(plate - min(fresh, plate), vec3<f32>(0.0));
    c = c + held * mix(tail.x, max(tail.x, tail.y), smoothstep(tail.z * 0.35, tail.w, postCamLuma(plate)));
  }
  if (leak.x > 0.0) {
    // One row, so the two columns either side are blended by hand.
    let n = i32(textureDimensions(columnTex, 0).x);
    let gx = tc.x * f32(n) - 0.5;
    let a = textureLoad(columnTex, vec2<i32>(clamp(i32(floor(gx)), 0, n - 1), 0), 0).rgb;
    let b = textureLoad(columnTex, vec2<i32>(clamp(i32(floor(gx)) + 1, 0, n - 1), 0), 0).rgb;
    let col = mix(a, b, gx - floor(gx));
    let l = postCamLuma(col);
    let tint = mix(vec3<f32>(1.0), col / max(l, 1e-5), 0.5) * vec3<f32>(1.0, 0.93, 1.08);
    c = c + tint * (leak.x * (1.0 - exp(-leak.y * l)));
  }
  if (leak.z > 0.0) {
    // Charge spills along the column first, then sideways.
    let t = 1.0 / vec2<f32>(textureDimensions(lightTex, 0));
    var sum = vec3<f32>(0.0);
    for (var i: i32 = -4; i <= 4; i = i + 1) {
      let w = 1.0 - abs(f32(i)) / 5.0;
      sum = sum + textureSampleLevel(lightTex, lightSamp, tc + vec2<f32>(0.0, f32(i) * 2.2) * t, 0.0).rgb * w;
      sum = sum + textureSampleLevel(lightTex, lightSamp, tc + vec2<f32>(f32(i) * 1.3, 0.0) * t, 0.0).rgb * (w * 0.7);
    }
    c = c + sum * (leak.z / 8.5);
  }
  if (leak.w > 0.0) {
    let o = textureLoad(irisTex, vec2<i32>(0, 0), 0).x;
    c = c * (1.0 - leak.w * iris.x * o / (o + iris.y));
  }
  return vec4<f32>(postCamDisplay(c), 1.0);
}
fn postCamDisplay(c: vec3<f32>) -> vec3<f32> {
  let cc = max(c, vec3<f32>(0.0));
  let hi = pow(cc, vec3<f32>(0.41666)) * 1.055 - vec3<f32>(0.055);
  return select(hi, cc * 12.92, cc <= vec3<f32>(0.0031308));
}
` + LUMA;
