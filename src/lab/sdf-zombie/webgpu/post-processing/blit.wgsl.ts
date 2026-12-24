// src/lab/sdf-zombie/webgpu/post-processing/blit.wgsl.ts
//
// Sample the final frame with lens warping, heat, refraction, sharp upscaling and display encoding.

import { FISHEYE_WGSL } from '../fisheye';
import { ADRENALINE_EDGE_WGSL } from '../post-adrenaline-edge.wgsl';

/**
 * The canvas blit. cfg: x = flipY (canvas-boundary inversion, verified on
 * screen, uniform rather than assumed — the sdf-layer discipline), y = src
 * is display-space already, z = sharp-upscale mode. sizes.zw = the canvas
 * (destination) size in device pixels. lens = (k, rmax, aspect), the radial
 * fisheye map — see fisheye.ts for the definition; k = 0 is the off switch.
 *
 * Sharp mode maps each destination pixel centre into source pixel-centre
 * coordinates and re-ramps the fractional part by the magnification ratio,
 * so bilinear interpolation only happens inside a one-destination-pixel
 * band at source texel borders: fat pixels, antialiased borders, no blur.
 *
 * Fisheye mode (lens.x > 0) supersedes sharp mode rather than stacking with
 * it — see the branch's own comment below for why.
 *
 * The output is DECODED back to working space (postAaEotf) because three
 * applies its OETF to everything bound for the canvas — the two cancel and
 * the canvas receives the display-space blend exactly (the colour-chain
 * rule in the file header).
 */
export const POST_AA_BLIT_WGSL = /* wgsl */ `fn postAaBlit(
  srcTex: texture_2d<f32>,
  texCoord: vec2<f32>,
  cfg: vec4<f32>,
  dstSize: vec2<f32>,
  lens: vec3<f32>,
  d0: vec4<f32>,
  d1: vec4<f32>,
  d2: vec4<f32>,
  d3: vec4<f32>,
  dist: vec4<f32>,
  heatTex: texture_2d<f32>,
  heatSamp: sampler,
  heat: vec4<f32>,
  adr: vec4<f32>,
  depthTex: texture_depth_2d,
  shellR: vec4<f32>,
  shellW: vec4<f32>,
  shellZ: vec4<f32>
) -> vec4<f32> {
  // BLAST REFRACTION (bounded, see postAaBlastWarp): applied to the OUTPUT
  // texCoord BEFORE the entry flip, so the ring is centred on the blast's
  // projected screen position rather than its mirror image. It composes with
  // whichever final filter is active and costs one extra loop of uniforms.
  // Inert unless the host pushes a blast and the strength gate is on, so the
  // all-off parity path is untouched. With no live blast it returns before the
  // first depth tap (the depth step costs nothing until something explodes).
  var st = postAaBlastWarp(texCoord, d0, d1, d2, d3, dist, lens, cfg.x, depthTex, shellR, shellW, shellZ);
  let blastSt = st;
  // HEAT SHIMMER (heat.w on, heat.x = amplitude in UV, heat.y = time, heat.z = rise
  // band in UV): animated noise warp where the flame buffer is opaque, and in a band
  // ABOVE it (the mask samples below the pixel — hot air rises). The flame buffer is
  // indexed in the capture orientation, (x, 1 - y) of this texCoord.
  if (heat.w > 0.5 && heat.x > 0.0) {
    var ft = vec2<f32>(texCoord.x, 1.0 - texCoord.y);
    if (cfg.z < 0.0) { ft = fisheyeWarp(ft, lens); }
    var m = 0.0;
    for (var k: i32 = 0; k < 4; k = k + 1) {
      let a = textureSampleLevel(heatTex, heatSamp, ft + vec2<f32>(0.0, f32(k) * heat.z / 3.0), 0.0).a;
      m = max(m, (1.0 - a) * (1.0 - 0.2 * f32(k)));
    }
    m = clamp(m * 1.5, 0.0, 1.0);
    let tt = heat.y;
    let nz = vec2<f32>(
      sin(ft.y * 90.0 - tt * 11.0 + sin(ft.x * 37.0 + tt * 3.0) * 2.0),
      cos(ft.x * 70.0 + tt * 8.0 + sin(ft.y * 53.0 - tt * 5.0) * 2.0));
    st = st + nz * (heat.x * m);
  }
  // ADRENALINE EDGE (post-adrenaline-edge.wgsl.ts): the border warp. Inert at adr.x 0.
  let adrAspect = dstSize.x / max(1.0, dstSize.y);
  st = adrenalineEdgeWarp(st, adr, adrAspect);
  if (cfg.x > 0.5) { st.y = 1.0 - st.y; }
  let srcDims = vec2<f32>(textureDimensions(srcTex, 0));
  let maxP = vec2<i32>(srcDims) - vec2<i32>(1, 1);
  var c: vec3<f32>;
  if (cfg.z < 0.0) {
    // The color has already been warped before VHS. Depth is still wide.
    c = postAaFetch(srcTex, clamp(vec2<i32>(floor(st * srcDims)), vec2<i32>(0), maxP), cfg.y, maxP);
  } else if (lens.x > 0.0) {
    // FISHEYE. Pinning the corner (see fisheye.ts) minifies the periphery
    // ~2x, and a single point fetch out there shimmers — so this branch
    // prefilters with four rotated-grid taps a quarter of a DESTINATION
    // pixel apart, each warped INDEPENDENTLY (offset applied before the
    // warp, not after): where the lens minifies, the warp itself spreads
    // the taps further apart in the source, so the average is a prefilter
    // that costs no Jacobian maths. 0.125/0.375 is the standard rotated-grid
    // set — its four samples land on four distinct positions on BOTH axes,
    // which a tidier 0.25-spaced box would collapse to two. Supersedes
    // sharp mode (cfg.z), whose fractional ramp assumes an axis-aligned
    // uniform magnification the warp does not provide.
    //
    // offs is a var, not a let: WGSL only allows a dynamic (loop-variable)
    // index on a reference.
    var offs: array<vec2<f32>, 4> = array<vec2<f32>, 4>(
      vec2<f32>( 0.125,  0.375), vec2<f32>( 0.375, -0.125),
      vec2<f32>(-0.125, -0.375), vec2<f32>(-0.375,  0.125));
    let dstPxUv = vec2<f32>(1.0, 1.0) / dstSize;
    var acc = vec3<f32>(0.0, 0.0, 0.0);
    for (var i: i32 = 0; i < 4; i = i + 1) {
      let warped = fisheyeWarp(st + offs[i] * dstPxUv, lens);
      let wp = clamp(vec2<i32>(floor(warped * srcDims)), vec2<i32>(0, 0), maxP);
      acc = acc + postAaFetch(srcTex, wp, cfg.y, maxP);
    }
    c = acc * 0.25;
  } else if (cfg.z > 0.5) {
    let dstPx = floor(st * dstSize);
    let g = (dstPx + vec2<f32>(0.5, 0.5)) * (srcDims / dstSize);
    let ratio = dstSize / srcDims;
    let g2 = g - vec2<f32>(0.5, 0.5);
    let ib = floor(g2);
    let fr = g2 - ib;
    let fs = clamp(
      (fr - vec2<f32>(0.5, 0.5)) * ratio + vec2<f32>(0.5, 0.5),
      vec2<f32>(0.0, 0.0),
      vec2<f32>(1.0, 1.0)
    );
    let i00 = clamp(vec2<i32>(ib), vec2<i32>(0, 0), maxP);
    let i11 = clamp(vec2<i32>(ib) + vec2<i32>(1, 1), vec2<i32>(0, 0), maxP);
    let c00 = postAaFetch(srcTex, i00, cfg.y, maxP);
    let c10 = postAaFetch(srcTex, vec2<i32>(i11.x, i00.y), cfg.y, maxP);
    let c01 = postAaFetch(srcTex, vec2<i32>(i00.x, i11.y), cfg.y, maxP);
    let c11 = postAaFetch(srcTex, i11, cfg.y, maxP);
    c = mix(mix(c00, c10, vec3<f32>(fs.x)), mix(c01, c11, vec3<f32>(fs.x)), vec3<f32>(fs.y));
  } else {
    let px = clamp(vec2<i32>(floor(st * srcDims)), vec2<i32>(0, 0), maxP);
    c = postAaFetch(srcTex, px, cfg.y, maxP);
  }
  // ADRENALINE EDGE: the chromatic split (red out, blue in, along the radius; point taps, through the lens when it
  // is on) and the warm dark border grade. Both inert at adr.x 0 and over the middle of the screen.
  if (adr.x > 0.0) {
    let co = adrenalineEdgeChroma(st, adr, adrAspect);
    if (dot(co, co) > 0.0) {
      var sr = st + co;
      var sb = st - co;
      if (lens.x > 0.0 && cfg.z >= 0.0) { sr = fisheyeWarp(sr, lens); sb = fisheyeWarp(sb, lens); }
      c.r = postAaFetch(srcTex, clamp(vec2<i32>(floor(sr * srcDims)), vec2<i32>(0, 0), maxP), cfg.y, maxP).r;
      c.b = postAaFetch(srcTex, clamp(vec2<i32>(floor(sb * srcDims)), vec2<i32>(0, 0), maxP), cfg.y, maxP).b;
    }
    c = adrenalineEdgeGrade(c, st, adr, adrAspect);
  }
  // THE DEPTH VIEW (__sdfGame.setBlastDepthView, capture only; cfg.w 0 is off): what the blast warp reads and what it
  // did. 1 = the same linear view depth postAaBlastWarp gates on, as grey (metres / 16). 2 = that grey, dimmed, with
  // the displacement it applied in red (1 = the clamp). The one straight proof of what the depth buffer holds.
  if (cfg.w > 0.5) {
    let dv = clamp(postAaBlastSurface(depthTex, fisheyeWarp(texCoord, lens), cfg.x, shellZ) / 16.0, 0.0, 1.0);
    if (cfg.w < 1.5) {
      c = vec3<f32>(dv, dv, dv);
    } else {
      let moved = clamp(length(blastSt - texCoord) / max(1e-5, dist.y), 0.0, 1.0);
      c = vec3<f32>(moved, dv * 0.35, dv * 0.35);
    }
  }
  return vec4<f32>(postAaEotf(c), 1.0);
}

/**
 * THE BOUNDED BLAST REFRACTION. A brief, localized, expanding screen-space
 * displacement centred on a blast's projected position: at radius r inside the
 * blast's screen radius the sampled coordinate is pushed radially so the image
 * REFRACTS through the shell instead of the explosion just adding a static
 * bloom ring.
 *
 * WHERE THE WAVE COMES FROM. blast-refraction.ts owns the world radius, its
 * growth over the life, the decay and the projection; the host reprojects every
 * frame and fills b.xy/b.z/b.w with the CURRENT centre, radius and
 * strength. This function therefore only draws the radial waveform, and the
 * waveform is deliberately BROAD: sin^2 has its half-maximum spanning a
 * quarter of the band on either side, where the old sin^4 shell dropped to a
 * quarter of its peak an eighth of the way in and bent almost nothing.
 *
 * BOUNDS, all enforced here as well as at the feed:
 *   * at most FOUR simultaneous blasts, unrolled (d0..d3) — no array indexing
 *     and no per-blast pipeline, so a burst of blasts cannot grow the shader or
 *     the render list;
 *   * the summed offset is clamped to dist.y UV (a few percent of the screen),
 *     so a near-camera blast cannot smear the frame or invert it;
 *   * the profile is a ring, zero at the blast centre and at the outer front,
 *     with an outward visual bulge across the moving band;
 *   * the whole pass is inert (dist.w < 0.5 or no blasts) and only touches
 *     uniforms — toggling it never rebuilds this pipeline or moves a node key.
 *
 * THE SPHERE (?blastfx=depth, owner 2026-10-29: "distorts everything, like if
 * you took the final screen buffer and distorted an area"). A slot with shellR > 0
 * is a sphere of that world radius at view depth shellW, and the band is gated on
 * the scene's own depth (blast-refraction.ts blastShellFrontDepth / blastDepthGate
 * mirror it): a surface in front of the shell's near side does not bend, a floor or
 * a wall that cuts through the sphere gets a curved front along the cut, and what
 * stands behind bends as it always did. Why this was once "a renderer change" (the
 * 2026-09-16 report): the warp was thought to need its own target; it does not, the
 * blit renders to the canvas, so sceneTarget's depth can simply be bound here.
 *
 * LENS. The depth lookup follows the same map as the colour one: the blit's texCoord
 * is the DISPLAY, the frame and its depth are the FRUSTUM, and fisheyeWarp is the map
 * between them. b.xy and b.z come from the camera's matrices, so they are frustum
 * coordinates too, which means a shell slot measures its radius in frustum space: its
 * ring lands on the sphere. A slot with shellR 0 (a burn band, or ?blastfx= without
 * depth) keeps the old display-space ring, whose centre the 58/46 lens pulls inward
 * (a blast at half height off-axis by about 0.11 half-heights) and whose radius it
 * shrinks by 1/1.31. Either way the offset itself is applied in display space.
 *
 * SILHOUETTES. The depth around the WARPED lookup is checked too: a lookup that lands
 * on or beside something nearer than the shell's front (the gun beside the background
 * it would drag in, a body's edge) falls back to the unwarped pixel, so the foreground
 * never smears across its own outline.
 *
 * shellZ = (P10, P14, soft width in metres, near floor in metres). The near floor is
 * the view model's guarantee when the camera is inside the sphere (see
 * blastShellFrontDepth).
 *
 * LIMITS (honest): fire, smoke and blood are not in the depth buffer (they write no
 * depth), so they bend with whatever stands behind them. The front is the small-angle
 * form of the ray/sphere hit, a little off at the frame's edge, which the soft width
 * hides.
 */
fn postAaBlastWarp(
  uvIn: vec2<f32>,
  d0: vec4<f32>,
  d1: vec4<f32>,
  d2: vec4<f32>,
  d3: vec4<f32>,
  dist: vec4<f32>,
  lens: vec3<f32>,
  flipY: f32,
  depthTex: texture_depth_2d,
  shellR: vec4<f32>,
  shellW: vec4<f32>,
  shellZ: vec4<f32>
) -> vec2<f32> {
  if (dist.w < 0.5 || dist.x < 0.5) { return uvIn; }
  let aspect = max(0.0001, dist.z);
  var off = vec2<f32>(0.0, 0.0);
  // This pixel in the frustum (where the depth buffer and the shells are), and its
  // surface: read once, on the first shell the pixel is inside, so a burn band or a
  // pixel outside every band never taps depth at all.
  var bp = uvIn;
  if (shellR.x + shellR.y + shellR.z + shellR.w > 0.0) { bp = fisheyeWarp(uvIn, lens); }
  var surface = -1.0;
  var frontMax = -1.0;
  for (var i: i32 = 0; i < 4; i = i + 1) {
    if (f32(i) + 0.5 > dist.x) { break; }
    var b = d3;
    if (i == 0) { b = d0; } else if (i == 1) { b = d1; } else if (i == 2) { b = d2; }
    if (b.w <= 0.0 || b.z <= 0.0) { continue; }
    let sr = shellR[i];
    var d = uvIn - b.xy;
    if (sr > 0.0) { d = bp - b.xy; }
    d.x = d.x * aspect;
    let r = length(d);
    if (r < 1e-5 || r >= b.z) { continue; }
    let t = 1.0 - r / b.z;
    // A BROAD SHELL: the displacement is zero at the centre and at the front
    // and peaks across the middle of the band. sin^2 (mirrored by
    // blastRefractionBand in blast-refraction.ts — keep them in step) is the
    // wide profile; the previous sin^4 fell off far faster.
    let s = sin(3.14159265 * t);
    let ring = s * s;
    var dir = d / r;
    dir.x = dir.x / aspect;
    // THE DEPTH GATE, mirrored by blastShellFrontDepth + blastDepthGate. Keep in step.
    var gate = 1.0;
    if (sr > 0.0) {
      if (surface < 0.0) { surface = postAaBlastSurface(depthTex, bp, flipY, shellZ); }
      let rn = r / b.z;
      let front = max(shellZ.w, shellW[i] - sr * sqrt(max(0.0, 1.0 - rn * rn)));
      gate = smoothstep(front, front + shellZ.z, surface);
      if (gate > 0.0) { frontMax = max(frontMax, front); }
    }
    off = off + dir * (ring * b.w * gate);
  }
  let l = length(off);
  if (l > dist.y) { off = off * (dist.y / l); }
  // The warped lookup must not land on something in front of the shell. The farthest
  // live front is the conservative one when two shells overlap.
  if (frontMax > 0.0 && l > 0.0) {
    let landed = postAaBlastLanded(depthTex, fisheyeWarp(uvIn - off, lens), flipY, shellZ);
    off = off * smoothstep(frontMax, frontMax + shellZ.z, landed);
  }
  // This is an inverse texture lookup: sampling inward moves the visible
  // image outward. Adding off instead made the blast look like suction.
  return uvIn - off;
}

// The scene's depth under a FRUSTUM uv, in view metres (blastLinearDepth mirrors the last
// line). The same texel the colour fetch takes for that uv, flip included, on the depth's
// own dimensions: the capture's size, whatever the canvas is.
fn postAaBlastSurface(depthTex: texture_depth_2d, uvF: vec2<f32>, flipY: f32, shellZ: vec4<f32>) -> f32 {
  var q = uvF;
  if (flipY > 0.5) { q.y = 1.0 - q.y; }
  let dims = vec2<i32>(textureDimensions(depthTex, 0));
  let px = clamp(vec2<i32>(floor(q * vec2<f32>(dims))), vec2<i32>(0, 0), dims - vec2<i32>(1, 1));
  return shellZ.y / (textureLoad(depthTex, px, 0) + shellZ.x);
}

// The nearest surface around where a warped lookup lands. A ring of four taps two texels out
// as well as the centre: FXAA and the smear have spread a silhouette's colour past its depth
// by a texel or two, so a lookup that passes the centre tap alone still lifts the body's edge
// colour and draws it as a thin ghost outline, one offset away from the body (measured,
// 2026-11-01, the arena soldier).
fn postAaBlastLanded(depthTex: texture_depth_2d, uvF: vec2<f32>, flipY: f32, shellZ: vec4<f32>) -> f32 {
  let t = 2.0 / vec2<f32>(textureDimensions(depthTex, 0));
  var n = postAaBlastSurface(depthTex, uvF, flipY, shellZ);
  n = min(n, postAaBlastSurface(depthTex, uvF + vec2<f32>(t.x, t.y), flipY, shellZ));
  n = min(n, postAaBlastSurface(depthTex, uvF + vec2<f32>(-t.x, t.y), flipY, shellZ));
  n = min(n, postAaBlastSurface(depthTex, uvF + vec2<f32>(t.x, -t.y), flipY, shellZ));
  return min(n, postAaBlastSurface(depthTex, uvF + vec2<f32>(-t.x, -t.y), flipY, shellZ));
}

fn postAaOetf(c: vec3<f32>) -> vec3<f32> {
  let cc = max(c, vec3<f32>(0.0, 0.0, 0.0));
  let hi = pow(cc, vec3<f32>(0.41666, 0.41666, 0.41666)) * 1.055 - vec3<f32>(0.055, 0.055, 0.055);
  let lo = cc * 12.92;
  return select(hi, lo, cc <= vec3<f32>(0.0031308, 0.0031308, 0.0031308));
}

// three's sRGBTransferEOTF, mirrored exactly — the inverse the canvas OETF
// cancels against.
fn postAaEotf(c: vec3<f32>) -> vec3<f32> {
  let cc = max(c, vec3<f32>(0.0, 0.0, 0.0));
  let hi = pow(cc * 0.9478672986 + vec3<f32>(0.0521327014, 0.0521327014, 0.0521327014), vec3<f32>(2.4, 2.4, 2.4));
  let lo = cc * 0.0773993808;
  return select(hi, lo, cc <= vec3<f32>(0.04045, 0.04045, 0.04045));
}

// A texel fetch that yields display space either way: raw when the source
// is already encoded (isDisplay > 0.5), OETF'd when it is the working-space
// capture.
fn postAaFetch(srcTex: texture_2d<f32>, idx: vec2<i32>, isDisplay: f32, maxP: vec2<i32>) -> vec3<f32> {
  let c = textureLoad(srcTex, clamp(idx, vec2<i32>(0, 0), maxP), 0).rgb;
  if (isDisplay > 0.5) { return c; }
  return postAaOetf(c);
}

` + FISHEYE_WGSL + ADRENALINE_EDGE_WGSL;
