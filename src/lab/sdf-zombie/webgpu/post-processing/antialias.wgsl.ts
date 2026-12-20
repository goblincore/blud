// src/lab/sdf-zombie/webgpu/post-processing/antialias.wgsl.ts
//
// Detect edges with FXAA, blend display-space history and copy raw inputs without color conversion.

/**
 * The FXAA pass. Lottes' reduced kernel: a 3x3 luma cross gives the edge
 * direction, then rgbA (two taps at 1/6 along the edge either way) and rgbB
 * (wider, at ±1/2) blend along it; if rgbB's luma leaves the neighbourhood
 * range it was a false edge and rgbA stands. Every tap goes through
 * postAaOetf first — luma weights and the blend both assume display space.
 *
 * Helper fns follow the main fn: three anchors its wgslFn declaration parse
 * at ^ (the source must START with the main fn), and everything after the
 * header — body plus these helpers — is emitted verbatim at module scope,
 * where WGSL resolves forward references.
 */
export const POST_AA_FXAA_WGSL = /* wgsl */ `fn postAaFxaa(
  srcTex: texture_2d<f32>,
  texCoord: vec2<f32>
) -> vec4<f32> {
  let dimsF = vec2<f32>(textureDimensions(srcTex, 0));
  let maxP = vec2<i32>(dimsF) - vec2<i32>(1, 1);
  // Entry flip: this pass's target-bound write inverts Y, so flipping the
  // sampling keeps the output in the source's orientation (the module
  // invariant — see the file header).
  let tc = vec2<f32>(texCoord.x, 1.0 - texCoord.y);
  let px = clamp(vec2<i32>(floor(tc * dimsF)), vec2<i32>(0, 0), maxP);

  let cM = postAaFetch(srcTex, px, maxP);
  let lumaNW = dot(postAaFetch(srcTex, px + vec2<i32>(-1, -1), maxP), vec3<f32>(0.299, 0.587, 0.114));
  let lumaNE = dot(postAaFetch(srcTex, px + vec2<i32>(1, -1), maxP), vec3<f32>(0.299, 0.587, 0.114));
  let lumaSW = dot(postAaFetch(srcTex, px + vec2<i32>(-1, 1), maxP), vec3<f32>(0.299, 0.587, 0.114));
  let lumaSE = dot(postAaFetch(srcTex, px + vec2<i32>(1, 1), maxP), vec3<f32>(0.299, 0.587, 0.114));
  let lumaM = dot(cM, vec3<f32>(0.299, 0.587, 0.114));

  let lumaMin = min(lumaM, min(min(lumaNW, lumaNE), min(lumaSW, lumaSE)));
  let lumaMax = max(lumaM, max(max(lumaNW, lumaNE), max(lumaSW, lumaSE)));

  var dir = vec2<f32>(
    -((lumaNW + lumaNE) - (lumaSW + lumaSE)),
    ((lumaNW + lumaSW) - (lumaNE + lumaSE))
  );
  // 1/32 of the cross sum, floored at 1/128 — the classic dirReduce.
  let dirReduce = max((lumaNW + lumaNE + lumaSW + lumaSE) * 0.03125, 0.0078125);
  let rcpDirMin = 1.0 / (min(abs(dir.x), abs(dir.y)) + dirReduce);
  dir = clamp(dir * rcpDirMin, vec2<f32>(-8.0, -8.0), vec2<f32>(8.0, 8.0));

  let centre = vec2<f32>(px) + vec2<f32>(0.5, 0.5);
  let rgbA = 0.5 * (
    postAaBilinear(srcTex, centre + dir * (1.0 / 3.0 - 0.5), maxP) +
    postAaBilinear(srcTex, centre + dir * (2.0 / 3.0 - 0.5), maxP)
  );
  let rgbB = rgbA * 0.5 + 0.25 * (
    postAaBilinear(srcTex, centre - dir * 0.5, maxP) +
    postAaBilinear(srcTex, centre + dir * 0.5, maxP)
  );
  let lumaB = dot(rgbB, vec3<f32>(0.299, 0.587, 0.114));
  if (lumaB < lumaMin || lumaB > lumaMax) {
    return vec4<f32>(rgbA, 1.0);
  }
  return vec4<f32>(rgbB, 1.0);
}

// three's sRGBTransferOETF, mirrored exactly (ColorSpaceFunctions.js).
fn postAaOetf(c: vec3<f32>) -> vec3<f32> {
  let cc = max(c, vec3<f32>(0.0, 0.0, 0.0));
  let hi = pow(cc, vec3<f32>(0.41666, 0.41666, 0.41666)) * 1.055 - vec3<f32>(0.055, 0.055, 0.055);
  let lo = cc * 12.92;
  return select(hi, lo, cc <= vec3<f32>(0.0031308, 0.0031308, 0.0031308));
}

// A display-space texel fetch, edge-clamped.
fn postAaFetch(srcTex: texture_2d<f32>, idx: vec2<i32>, maxP: vec2<i32>) -> vec3<f32> {
  return postAaOetf(textureLoad(srcTex, clamp(idx, vec2<i32>(0, 0), maxP), 0).rgb);
}

// Bilinear fetch at a pixel-centre coordinate g (texel i covers [i, i+1)).
fn postAaBilinear(srcTex: texture_2d<f32>, g: vec2<f32>, maxP: vec2<i32>) -> vec3<f32> {
  let g2 = g - vec2<f32>(0.5, 0.5);
  let ib = vec2<i32>(floor(g2));
  let f = g2 - floor(g2);
  let i00 = clamp(ib, vec2<i32>(0, 0), maxP);
  let i11 = clamp(ib + vec2<i32>(1, 1), vec2<i32>(0, 0), maxP);
  let c00 = postAaFetch(srcTex, i00, maxP);
  let c10 = postAaFetch(srcTex, vec2<i32>(i11.x, i00.y), maxP);
  let c01 = postAaFetch(srcTex, vec2<i32>(i00.x, i11.y), maxP);
  let c11 = postAaFetch(srcTex, i11, maxP);
  return mix(mix(c00, c10, vec3<f32>(f.x)), mix(c01, c11, vec3<f32>(f.x)), vec3<f32>(f.y));
}`;

/**
 * The smear pass: out = mix(current, history, smear), both display-space.
 * cfg.x = effective smear (0 on the frame that seeds the history, so a
 * stale or freshly-allocated buffer can never ghost in), cfg.y = whether
 * the current frame arrives already display-encoded (1 after FXAA, 0 when
 * the blend is the entry pass and must encode the capture itself).
 */
export const POST_AA_BLEND_WGSL = /* wgsl */ `fn postAaBlend(
  curTex: texture_2d<f32>,
  histTex: texture_2d<f32>,
  texCoord: vec2<f32>,
  cfg: vec2<f32>
) -> vec4<f32> {
  let dimsF = vec2<f32>(textureDimensions(curTex, 0));
  let maxP = vec2<i32>(dimsF) - vec2<i32>(1, 1);
  // Entry flip, same invariant as the FXAA pass: cur and hist always share
  // the capture's orientation, and this pass's write inverts once.
  let tc = vec2<f32>(texCoord.x, 1.0 - texCoord.y);
  let px = clamp(vec2<i32>(floor(tc * dimsF)), vec2<i32>(0, 0), maxP);
  var cur = textureLoad(curTex, px, 0).rgb;
  if (cfg.y < 0.5) { cur = postAaOetf(cur); }
  let hist = textureLoad(histTex, px, 0).rgb;
  return vec4<f32>(mix(cur, hist, cfg.x), 1.0);
}

fn postAaOetf(c: vec3<f32>) -> vec3<f32> {
  let cc = max(c, vec3<f32>(0.0, 0.0, 0.0));
  let hi = pow(cc, vec3<f32>(0.41666, 0.41666, 0.41666)) * 1.055 - vec3<f32>(0.055, 0.055, 0.055);
  let lo = cc * 12.92;
  return select(hi, lo, cc <= vec3<f32>(0.0031308, 0.0031308, 0.0031308));
}`;

/**
 * The VHS input-history copy: a RAW texel copy of the current chain source
 * (the FXAA output, or the capture when FXAA is off) into the VHS input
 * ping-pong. Raw — no OETF — because POST_VHS_WGSL's own `isDisplay` flag
 * decides whether a tap needs encoding; the pair must hold exactly what the
 * source held. textureLoad like its siblings (integer fetches, no sampler),
 * entry-flipped so the pair keeps the capture orientation every target does.
 */
export const POST_AA_COPY_WGSL = /* wgsl */ `fn postAaCopy(
  srcTex: texture_2d<f32>,
  texCoord: vec2<f32>
) -> vec4<f32> {
  let dimsF = vec2<f32>(textureDimensions(srcTex, 0));
  let maxP = vec2<i32>(dimsF) - vec2<i32>(1, 1);
  // Entry flip, the module invariant (see the file header).
  let tc = vec2<f32>(texCoord.x, 1.0 - texCoord.y);
  let px = clamp(vec2<i32>(floor(tc * dimsF)), vec2<i32>(0, 0), maxP);
  return vec4<f32>(textureLoad(srcTex, px, 0).rgb, 1.0);
}`;
