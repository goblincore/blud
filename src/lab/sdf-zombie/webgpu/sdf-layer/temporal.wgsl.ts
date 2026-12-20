// src/lab/sdf-zombie/webgpu/sdf-layer/temporal.wgsl.ts
//
// Reproject and blend the previous frame into the current SDF sample.

/**
 * TEMPORAL ACCUMULATION resolve (plan docs/superpowers/plans/2026-09-10-temporal-accumulation.md).
 *
 * WHY, in one paragraph. The march can run at `sdfScale` 0.5 for ~8 ms of a
 * 16.6 ms frame, but a half-scale march upsampled by a nearest tap is, in the
 * owner's words, "too pixelated and aliased". This pass reconstructs it: the
 * marching camera is JITTERED by a sub-pixel offset each frame, so every output
 * pixel reads a DIFFERENT low-res texel over time, and accumulating those at
 * OUTPUT resolution turns a quarter of the samples per frame into a supersampled
 * image. Accumulating into the LOW-RES grid instead would average the
 * sub-positions into the same texels — a box blur with no new detail — so the
 * history here is output-sized and the jitter is the feature, not a detail.
 *
 * FLESH ONLY, and before the composite. The polygonal level and the viewmodel
 * must stay crisp (that is what field style 'bodies' exists for), so nothing
 * here ever sees the composited image.
 *
 * v1 IS CAMERA-ONLY, ON PURPOSE. No object motion vectors, no validity test, no
 * neighbourhood clamping: the owner has pre-accepted ghosting ("some ghosting is
 * not a big deal since it adds to the degraded CRT look"), and each of those is a
 * measurable follow-up rather than a prerequisite. What it does NOT accept is
 * shimmer, which is what the still-camera convergence gate measures.
 *
 * ONE GUARD WORTH KEEPING: the history is only blended where the CURRENT frame
 * also has flesh (alpha < 1). Without it a body that moved would leave its
 * accumulated silhouette painted over the background — the one ghost that reads
 * as a bug rather than as CRT wear.
 *
 * No comments inside the PARAMETER LIST: three's wgslFn parser reads every
 * word-colon-word pair between the parens as an input, comments included, and a
 * phantom input silently breaks the pipeline (2026-09-10, pinned by
 * sdf-layer.test.ts). (And no backticks anywhere in here — one breaks the
 * enclosing TypeScript template literal. Both traps were hit writing this.)
 */
export const TEMPORAL_ACCUM_WGSL = /* wgsl */ `fn temporalAccum(
  curTex: texture_2d<f32>,
  histTex: texture_2d<f32>,
  texCoord: vec2<f32>,
  flipY: f32,
  curInvVp: mat4x4<f32>,
  prevVp: mat4x4<f32>,
  alpha: f32,
  motionTex: texture_2d<f32>,
  nearFar: vec2<f32>,
  cfg: vec4<f32>
) -> vec4<f32> {
  let curDims = vec2<f32>(textureDimensions(curTex, 0));
  let outDims = vec2<f32>(textureDimensions(histTex, 0));
  // THE SAME CONVENTION AS THE COMPOSITE, and this is not optional. A quad
  // sampling uv() writes with the OPPOSITE Y origin to the texture's texel rows
  // (uv.y = 1 is the TOP fragment, texel row 0 is the top row, and
  // textureLoad(uv * dims) therefore reads the BOTTOM row from the top fragment).
  // The repo already paid for this once: the field ring's retention had to become
  // a TRUE TEXTURE COPY because a quad blit produced a vertically MIRRORED
  // retained field. A blend cannot be a copy, so it takes the shared flipY
  // uniform instead of hard-coding a mirrored index — which is the other thing the
  // ring's note forbids, because it bakes in one platform's convention.
  //
  // SYMPTOM THIS FIXES (owner, 2026-09-10): "when i turn accumulation on in the
  // console it causes the sdf bodies to mirror across the x axis so it looks like
  // the sdf bodies are walking on the ceiling and the mesh parts are walking
  // upright" — the flesh goes through this pass and the mesh does not, so ONLY the
  // flesh flipped. My gate could not see it because the staged body was vertically
  // CENTRED, where a mirror is invisible to a difference metric.
  var st = texCoord;
  if (flipY > 0.5) { st.y = 1.0 - st.y; }

  // THIS FRAME'S SAMPLE — BILINEAR, and that is the whole ballgame.
  //
  // A NEAREST fetch was the first version and it CANNOT work, measured: a
  // sub-pixel jitter on a nearest reconstruction does not move the sample by a
  // sub-pixel, it flips WHICH low-res texel the output pixel reads — a two-pixel
  // jump at sdfScale 0.5. Accumulating those gives a two-pixel edge smear, not
  // finer detail: gate 1 read 5-7 mean 8-bit levels from the full-scale render
  // while the raw low-res march was 0.9, with sharpness UNCHANGED (so it was not
  // a blur — it was quantised displacement).
  //
  // Bilinear places each sample at its true sub-pixel position with the right
  // weight, which is what lets differently-jittered frames carry DIFFERENT
  // information into the same output pixel. The target is NearestFilter, so the
  // four taps are gathered by hand: filtering depth would be wrong anyway (a
  // blended depth describes no surface), so only the COLOUR is interpolated and
  // the coverage/depth comes from the nearest tap.
  let f = st * curDims - vec2<f32>(0.5, 0.5);
  let i0 = vec2<i32>(floor(f));
  let fr = f - vec2<f32>(i0);
  let maxI = vec2<i32>(curDims) - vec2<i32>(1, 1);
  let a00 = textureLoad(curTex, clamp(i0, vec2<i32>(0, 0), maxI), 0);
  let a10 = textureLoad(curTex, clamp(i0 + vec2<i32>(1, 0), vec2<i32>(0, 0), maxI), 0);
  let a01 = textureLoad(curTex, clamp(i0 + vec2<i32>(0, 1), vec2<i32>(0, 0), maxI), 0);
  let a11 = textureLoad(curTex, clamp(i0 + vec2<i32>(1, 1), vec2<i32>(0, 0), maxI), 0);
  // Coverage first: a tap that has no surface contributes no colour, and the
  // weights are renormalised over the taps that do. Without this a body's edge
  // would drag the far sentinel's colour (a cleared texel) into the flesh.
  let w00 = (1.0 - fr.x) * (1.0 - fr.y) * select(0.0, 1.0, a00.w < 1.0);
  let w10 = fr.x * (1.0 - fr.y) * select(0.0, 1.0, a10.w < 1.0);
  let w01 = (1.0 - fr.x) * fr.y * select(0.0, 1.0, a01.w < 1.0);
  let w11 = fr.x * fr.y * select(0.0, 1.0, a11.w < 1.0);
  let wSum = w00 + w10 + w01 + w11;
  let nearIdx = clamp(vec2<i32>(floor(st * curDims)), vec2<i32>(0, 0), maxI);
  var cur = textureLoad(curTex, nearIdx, 0);
  if (wSum > 1e-5) {
    let rgb = (a00.xyz * w00 + a10.xyz * w10 + a01.xyz * w01 + a11.xyz * w11) / wSum;
    // DEPTH/COVERAGE FROM A SINGLE TAP, never a blend (the repo pins this rule for
    // the weave): the reprojection below unprojects it, and a mixed depth
    // describes a surface that exists nowhere.
    cur = vec4<f32>(rgb, cur.w);
  }

  // Nothing marched here: carry the sentinel through so the composite discards
  // and the polygonal scene shows. Deliberately NOT "keep the history" — see the
  // silhouette-ghost note above.
  if (cur.w >= 1.0) { return cur; }

  // BACKWARD REPROJECTION: where was the surface NOW at this pixel, last frame?
  // Unproject this pixel's OWN current depth with the current camera, project it
  // with the previous frame's camera, read the history there. (The half-rate C2
  // path reprojected forward instead, unprojecting with the HELD camera and
  // projecting with the current one; that works when the source and destination
  // are the same buffer, which a ping-pong history is not.)
  //
  // v2 (2026-09-22, MOTION-VECTORS-PLAN.md step 2): cfg.x > 0.5 ADDS the surface's OBJECT motion
  // (the march's marchMotion attachment: prevPosed - p, world metres, w = valid) before projecting
  // with the previous camera. v1 moved only with the camera, so a limb that moved under a still
  // camera fetched history from the spot it USED to occupy — the body's old pose, stacked inside
  // the current silhouette ("its trapped within the body", PASSOFF-3). Nearest tap, like depth: a
  // blended motion describes no surface.
  let ndc = vec2<f32>(st.x * 2.0 - 1.0, 1.0 - st.y * 2.0);
  let world = curInvVp * vec4<f32>(ndc, cur.w, 1.0);
  var worldPrev = world.xyz / world.w;
  if (cfg.x > 0.5) {
    let mv = textureLoad(motionTex, nearIdx, 0);
    if (mv.w > 0.5) { worldPrev = worldPrev + mv.xyz; }
  }
  let clipPrev = prevVp * vec4<f32>(worldPrev, 1.0);
  if (clipPrev.w <= 0.0) { return cur; }
  let ndcPrev = clipPrev.xy / clipPrev.w;
  let stPrev = vec2<f32>((ndcPrev.x + 1.0) * 0.5, (1.0 - ndcPrev.y) * 0.5);
  if (stPrev.x < 0.0 || stPrev.x > 1.0 || stPrev.y < 0.0 || stPrev.y > 1.0) { return cur; }
  let histIdx = clamp(vec2<i32>(floor(stPrev * outDims)), vec2<i32>(0, 0), vec2<i32>(outDims) - vec2<i32>(1, 1));
  var hist = textureLoad(histTex, histIdx, 0);
  if (hist.w >= 1.0) { return cur; }

  // v2 DEPTH VALIDITY (cfg.y = tolerance, metres, > 0 = on): the history stores the clip depth of
  // the surface it accumulated; where that is NOT where this surface was last frame, something else
  // covered the spot (disocclusion: a limb that swung away, a body that walked past) and its colour
  // is not this surface's past. Linear view depth, tolerance grown 2 % with distance.
  if (cfg.y > 0.0) {
    let lin = nearFar.x * nearFar.y;
    let span = nearFar.y - nearFar.x;
    let expected = lin / (nearFar.y - (clipPrev.z / clipPrev.w) * span);
    let stored = lin / (nearFar.y - hist.w * span);
    if (abs(stored - expected) > cfg.y + 0.02 * expected) { return cur; }
  }

  // v2 NEIGHBOURHOOD CLAMP (cfg.z > 0.5): the history colour may not leave the range of this
  // frame's flesh colours in the 3x3 texels around the sample. Whatever the reprojection still gets
  // wrong (fast shading changes, a motion vector off by a texel at a joint) is pulled back to what
  // the surface looks like NOW — the standard TAA ghost guard, deferred in v1.
  if (cfg.z > 0.5) {
    var lo = vec3<f32>(1e9);
    var hi = vec3<f32>(-1e9);
    for (var dy = -1; dy <= 1; dy++) {
      for (var dx = -1; dx <= 1; dx++) {
        let nb = textureLoad(curTex, clamp(nearIdx + vec2<i32>(dx, dy), vec2<i32>(0, 0), maxI), 0);
        if (nb.w < 1.0) { lo = min(lo, nb.xyz); hi = max(hi, nb.xyz); }
      }
    }
    hist = vec4<f32>(clamp(hist.xyz, lo, hi), hist.w);
  }

  // DEPTH IS NOT BLENDED (the rule the weave already pins): the alpha this pass
  // republishes is the CURRENT frame's depth, because a mix of two depths
  // describes a surface that exists nowhere and the composite depth-tests the
  // flesh against the polygonal pass with it.
  return vec4<f32>(mix(hist.xyz, cur.xyz, alpha), cur.w);
}`;
