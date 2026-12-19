// src/lab/sdf-zombie/webgpu/sdf-layer/checker.wgsl.ts
//
// Reconstruct checker samples and combine near and far depth ranges.

import { SELECTIVE } from '../selective-march';
import { LIVE_SAMPLING, TWO_PHASE_RESOLVE } from '../two-phase.wgsl';
import { CHECKER_REFRESH_WGSL } from '../adaptive-checker.wgsl';

/**
 * CHECKER RECONSTRUCTION (2026-09-23, docs/dev-notes/2026-09-22-cost-census/ACCUM-UPSCALE-STACK-PLAN.md
 * step 1). Rebuilds an EXACT half-scale-of-output frame (the grid t16 consumes) from a quarter-scale
 * march: the march is jittered through the four 2x2 sub-positions of that grid in a fixed order, so each
 * frame shoots the real ray for one pixel in four. Nothing is averaged.
 *
 * Per history pixel P (histDims = 2 x march dims): the march texel c = P / 2 carries this frame's sample.
 *   - P is the sub-pixel sampled THIS frame (phase.xy): take the sample outright (colour, depth, hit/miss).
 *   - otherwise REPROJECT: borrow a depth (c's, or the nearest hit in c's 3x3 when c missed), unproject P's
 *     own centre with it, add c's object motion, project with the previous camera, fetch the history.
 *     Keep it if it is flesh at the depth this surface had (the v2 validity test), clamped to the current
 *     3x3 colours. History that is BACKGROUND in a mixed (silhouette) neighbourhood is kept as background:
 *     that is what rebuilds a half-scale edge instead of inheriting the blocky quarter-scale one.
 *   - else FALL BACK to the current quarter-scale sample (bilinear colour over hit taps, c's coverage).
 * phase.z = 1: debug colours (green = sampled now, grey = history kept, red = fallback, blue = miss kept).
 * phase.w = 1: seed (take fallback everywhere; history is from another configuration).
 * No comments inside the parameter list, no backticks (the wgslFn parser rules, see TEMPORAL_ACCUM_WGSL).
 */
const checkerTap = (q: string) => SELECTIVE
  ? `textureLoad(curTex, (${q}) * tapStep + tapOffset, 0)`
  : `textureLoad(curTex, ${q}, 0)`;
export const CHECKER_ACCUM_WGSL = /* wgsl */ `fn checkerAccum(
  curTex: texture_2d<f32>,
  motionTex: texture_2d<f32>,
  histTex: texture_2d<f32>,
  sdHist: texture_2d<f32>,
  texCoord: vec2<f32>,
  flipY: f32,
  curInvVp: mat4x4<f32>,
  prevVp: mat4x4<f32>,
  nearFar: vec2<f32>,
  phase: vec4<f32>,
  cfg: vec4<f32>,
  edge: vec4<f32>,
  edgeT: vec4<f32>${SELECTIVE ? ',\n  detailTiles: texture_2d<f32>' : ''}
) -> vec4<f32> {
  let curDims = vec2<i32>(textureDimensions(curTex, 0));
  let histDims = vec2<i32>(textureDimensions(histTex, 0));
  ${SELECTIVE ? `let fullGrid = edgeT.z > 3.5;
  let tapStep = select(1, 2, fullGrid);
  let tapOffset = select(vec2<i32>(0), vec2<i32>(phase.xy), fullGrid);
  let maxC = (curDims - vec2<i32>(1, 1) - tapOffset) / tapStep;` : 'let maxC = curDims - vec2<i32>(1, 1);'}
  var st = texCoord;
  if (flipY > 0.5) { st.y = 1.0 - st.y; }
  let P = clamp(vec2<i32>(floor(st * vec2<f32>(histDims))), vec2<i32>(0, 0), histDims - vec2<i32>(1, 1));
  ${SELECTIVE ? `let tier = textureLoad(detailTiles, P / 8, 0).r;
  if (fullGrid && tier > 0.75) {
    let raw = textureLoad(curTex, P, 0);
    gCkEdgeSd = vec4<f32>(select(0.5, -0.5, raw.w < 1.0), 1.0, 0.0, 1.0);
    return select(vec4<f32>(0.0, 0.0, 0.0, 1.0), raw, raw.w < 1.0);
  }` : ''}
  ${SELECTIVE ? `if (edgeT.z > 5.5 && tier > 0.25) {
    let diagonal = vec4<f32>(abs(phase.x - phase.y), phase.yzw);
    let ray = resolveHalf(curTex, histTex, P, diagonal, curInvVp, prevVp, nearFar);
    gCkEdgeSd = vec4<f32>(select(0.5, -0.5, ray.w < 1.0), 1.0, 0.0, 1.0);
    return ray;
  }` : ''}
  ${LIVE_SAMPLING ? `if ((edgeT.z > 2.5 && edgeT.z < 3.5) || (edgeT.z > 4.5 && edgeT.z < 5.5)) {
    return resolveHalf(curTex, histTex, P, phase, curInvVp, prevVp, nearFar);
  }` : ''}
  let c = clamp(P / 2, vec2<i32>(0, 0), maxC);
  let sub = P - c * 2;
  let cur = ${checkerTap('c')};
  let dbg = phase.z > 0.5;

  // Sampled this frame? v2 (owner 2026-09-23: 'shimmering ... flips back and forth' in motion): the
  // fresh pixel no longer bypasses history. When a block's history is rejected, an exact pixel beside
  // three soft fallback pixels — with WHICH pixel is exact rotating every frame — was a 4-frame
  // flicker that t16 sharpened. Now every pixel of a block takes the same path: reprojected history
  // (the fresh sample BLENDS into it, cfg.w) or, when rejected, the same soft quarter-scale fill.
  let adaptive = edgeT.z > 0.5;
  // The refresh path requires the motion attachment to be off, so its binding is available.
  if (edgeT.w > 0.5 && all(sub == vec2<i32>(1) - vec2<i32>(phase.xy)) &&
      refreshCell(curTex, c, vec2<f32>(1.0) - phase.xy * 2.0) > 0.5) {
    let other = textureLoad(motionTex, c, 0);
    let hit = other.w < 1.0;
    gCkEdgeSd = vec4<f32>(select(0.5, -0.5, hit), 1.0, 0.0, 1.0);
    if (dbg) { return vec4<f32>(0.0, 1.0, 1.0, other.w); }
    return select(vec4<f32>(0.0, 0.0, 0.0, 1.0), other, hit);
  }
  let direct = phase.w < 0.5 && sub.x == i32(phase.x) && sub.y == i32(phase.y);
  let freshA = select(0.5, cfg.w, cfg.w > 0.0);

  // The current 3x3 coarse neighbourhood: colour range for the clamp, whether it mixes hit and miss,
  // and the nearest hit (depth + motion donor) when c itself missed.
  var lo = vec3<f32>(1e9);
  var hi = vec3<f32>(-1e9);
  var anyHit = false;
  var anyMiss = false;
  var donor = c;
  var donorD = 1e9;
  for (var dy = -1; dy <= 1; dy++) {
    for (var dx = -1; dx <= 1; dx++) {
      let q = clamp(c + vec2<i32>(dx, dy), vec2<i32>(0, 0), maxC);
      let nb = ${checkerTap('q')};
      if (nb.w < 1.0) {
        anyHit = true;
        lo = min(lo, nb.xyz);
        hi = max(hi, nb.xyz);
        let dd = f32(dx * dx + dy * dy);
        if (dd < donorD) { donorD = dd; donor = q; }
      } else { anyMiss = true; }
    }
  }

  // Fallback: this frame's quarter-scale sample, bilinear over hit taps at P's centre.
  var fb = cur;
  if (cur.w < 1.0) {
    // The current coarse samples sit on this frame's jittered lattice.
    let f = (vec2<f32>(P) - select(vec2<f32>(0.5), phase.xy, adaptive)) * 0.5;
    let i0 = vec2<i32>(floor(f));
    let fr = f - vec2<f32>(i0);
    let a00 = ${checkerTap('clamp(i0, vec2<i32>(0, 0), maxC)')};
    let a10 = ${checkerTap('clamp(i0 + vec2<i32>(1, 0), vec2<i32>(0, 0), maxC)')};
    let a01 = ${checkerTap('clamp(i0 + vec2<i32>(0, 1), vec2<i32>(0, 0), maxC)')};
    let a11 = ${checkerTap('clamp(i0 + vec2<i32>(1, 1), vec2<i32>(0, 0), maxC)')};
    let w00 = (1.0 - fr.x) * (1.0 - fr.y) * select(0.0, 1.0, a00.w < 1.0);
    let w10 = fr.x * (1.0 - fr.y) * select(0.0, 1.0, a10.w < 1.0);
    let w01 = (1.0 - fr.x) * fr.y * select(0.0, 1.0, a01.w < 1.0);
    let w11 = fr.x * fr.y * select(0.0, 1.0, a11.w < 1.0);
    let ws = w00 + w10 + w01 + w11;
    if (ws > 1e-5) { fb = vec4<f32>((a00.xyz * w00 + a10.xyz * w10 + a01.xyz * w01 + a11.xyz * w11) / ws, cur.w); }
  }
  // A near-miss texel (edge sentinel y = -7) carries a distance, not a colour: never pass it on.
  if (fb.w >= 1.0 && fb.y < -6.5) { fb = vec4<f32>(0.0, 0.0, 0.0, 1.0); }
  if (phase.w > 0.5 || !anyHit) {
    gCkEdgeSd = vec4<f32>(select(edge.y, -edge.y, fb.w < 1.0), 0.0, 0.0, 1.0);
    if (dbg && anyHit) { return vec4<f32>(0.9, 0.1, 0.1, fb.w); }
    return fb;
  }

  // Reproject P's own centre with the donor's depth and object motion.
  let dsrc = ${checkerTap('donor')};
  let stP = (vec2<f32>(P) + vec2<f32>(0.5, 0.5)) / vec2<f32>(histDims);
  let ndc = vec2<f32>(stP.x * 2.0 - 1.0, 1.0 - stP.y * 2.0);
  let world = curInvVp * vec4<f32>(ndc, dsrc.w, 1.0);
  var worldPrev = world.xyz / world.w;
  if (cfg.x > 0.5) {
    let mv = textureLoad(motionTex, donor, 0);
    if (mv.w > 0.5) { worldPrev = worldPrev + mv.xyz; }
  }
  let clipPrev = prevVp * vec4<f32>(worldPrev, 1.0);
  var histOk = false;
  var hist = vec4<f32>(0.0, 0.0, 0.0, 1.0);
  var motionPx = 1e9;
  var histSd = 0.0;
  var histSdOk = false;
  if (clipPrev.w > 0.0) {
    let ndcPrev = clipPrev.xy / clipPrev.w;
    let stPrev = vec2<f32>((ndcPrev.x + 1.0) * 0.5, (1.0 - ndcPrev.y) * 0.5);
    motionPx = length((stPrev - stP) * vec2<f32>(histDims));
    if (stPrev.x >= 0.0 && stPrev.x <= 1.0 && stPrev.y >= 0.0 && stPrev.y <= 1.0) {
      // FILTERED HISTORY (owner 2026-09-23: stable in motion 'but still looks really low res'). A
      // NEAREST history fetch under continuous sub-pixel motion duplicates some pixels and drops
      // others every frame, and the error compounds — the image stair-steps even though each frame's
      // fresh samples are exact. Catmull-Rom over the 4x4 around the reprojected point (flesh taps
      // only, renormalised) resamples at the true sub-pixel position without the bilinear blur;
      // its overshoot is caught by the neighbourhood clamp below. Depth/coverage stay NEAREST: a
      // filtered depth describes no surface.
      let hMax = histDims - vec2<i32>(1, 1);
      let hp = stPrev * vec2<f32>(histDims) - vec2<f32>(0.5, 0.5);
      let hb = vec2<i32>(floor(hp));
      let ht = hp - vec2<f32>(hb);
      let hIdx = clamp(vec2<i32>(floor(stPrev * vec2<f32>(histDims))), vec2<i32>(0, 0), hMax);
      hist = textureLoad(histTex, hIdx, 0);
      histOk = true;
      // Edge distance history (TEMPORAL EDGE, below): a continuous field, so plain bilinear is right.
      let s00 = textureLoad(sdHist, clamp(hb, vec2<i32>(0, 0), hMax), 0).x;
      let s10 = textureLoad(sdHist, clamp(hb + vec2<i32>(1, 0), vec2<i32>(0, 0), hMax), 0).x;
      let s01 = textureLoad(sdHist, clamp(hb + vec2<i32>(0, 1), vec2<i32>(0, 0), hMax), 0).x;
      let s11 = textureLoad(sdHist, clamp(hb + vec2<i32>(1, 1), vec2<i32>(0, 0), hMax), 0).x;
      histSd = mix(mix(s00, s10, ht.x), mix(s01, s11, ht.x), ht.y);
      histSdOk = true;
      if (hist.w < 1.0) {
        var acc = vec3<f32>(0.0);
        var wsum = 0.0;
        for (var j = -1; j <= 2; j++) {
          let ty = abs(f32(j) - ht.y);
          let wy = select(select(0.0, ((-0.5 * ty + 2.5) * ty - 4.0) * ty + 2.0, ty < 2.0), (1.5 * ty - 2.5) * ty * ty + 1.0, ty < 1.0);
          for (var i = -1; i <= 2; i++) {
            let tx = abs(f32(i) - ht.x);
            let wx = select(select(0.0, ((-0.5 * tx + 2.5) * tx - 4.0) * tx + 2.0, tx < 2.0), (1.5 * tx - 2.5) * tx * tx + 1.0, tx < 1.0);
            let tap = textureLoad(histTex, clamp(hb + vec2<i32>(i, j), vec2<i32>(0, 0), hMax), 0);
            // Exclude history from the opposite side of an occlusion, including negative filter lobes.
            if (tap.w < 1.0 && (!adaptive || abs(tap.w - hist.w) < 0.05 * (1.0 - hist.w) + 0.0001)) {
              acc = acc + tap.xyz * (wx * wy); wsum = wsum + wx * wy;
            }
          }
        }
        if (wsum > 0.05) { hist = vec4<f32>(max(acc / wsum, vec3<f32>(0.0)), hist.w); }
      }
    }
  }
  // COLOUR validity (the v2 depth test): is the history the surface that was here?
  var colOk = false;
  if (histOk && hist.w < 1.0) {
    let lin = nearFar.x * nearFar.y;
    let span = nearFar.y - nearFar.x;
    let expected = lin / (nearFar.y - (clipPrev.z / clipPrev.w) * span);
    let stored = lin / (nearFar.y - hist.w * span);
    colOk = cfg.y <= 0.0 || abs(stored - expected) <= cfg.y + 0.02 * expected;
  }

  // COVERAGE and COLOUR are decided separately (owner 2026-09-23: close edges 'always this really low
  // res stairstep'). Tying coverage to colour validity threw the silhouette back to quarter-scale
  // steps exactly where colour history fails most — the background behind an edge. Coverage instead:
  //   - the pixel shot this frame: its own ray, exact (a real ray cannot flicker the way colour does);
  //   - other pixels in a silhouette band (the coarse 3x3 mixes hit and miss): the REPROJECTED history's
  //     coverage, moved with the body's motion but NOT depth-gated — an edge moves continuously, so its
  //     coverage stays valid when its colour does not; outside the band the neighbourhood decides.
  var covered = cur.w < 1.0;
  if (direct) { covered = cur.w < 1.0; }
  else if (anyHit && anyMiss) { covered = select(cur.w < 1.0, hist.w < 1.0, histOk); }
  else { covered = anyHit; }

  // EDGE-DISTANCE COVERAGE (edge.x = 1, checker edge experiment 2026-09-23). A missed ray now reports
  // how close it passed to a surface (the near-miss write, MARCH_TRACE_POST), so the silhouette's
  // position INSIDE a quarter-scale texel is known this frame, no history needed. Build a screen-space
  // signed distance at the four samples around P, in quarter-scale pixels: a miss is +its near-miss
  // distance (edge.y when it carries none); a hit is minus the distance to the nearest edge its
  // neighbouring misses describe, min over them of |hit - miss| - missDist. Interpolate at P's centre
  // and cover where it is negative: an edge placed at sub-texel precision, rebuilt every frame.
  // Sample positions are the JITTERED ones: this frame's texel c was shot at half-grid pixel 2c+phase,
  // so P sits (P - phase) / 2 texels from the grid origin and the pixel shot this frame lands exactly
  // on its own sample. edge.z converts the stored footprint units to quarter-scale pixels.
  var edgeSd = 0.0;
  // Debug (phase.z): which rule decided this band pixel's coverage. 1 = edge lines, 2 = the v1 field
  // (no line nearby), 3 = still, history kept.
  var edgeDbg = 0;
  var sdOut = 0.0;
  var sdSet = false;
  if (edge.x > 0.5 && anyHit && anyMiss && phase.w < 0.5) {
    let fe = (vec2<f32>(P) - phase.xy) * 0.5;
    let e0 = vec2<i32>(floor(fe));
    let efr = fe - vec2<f32>(e0);
    var bv: array<f32, 16>;
    for (var j = 0; j < 4; j++) {
      for (var i = 0; i < 4; i++) {
        let s = ${checkerTap('clamp(e0 + vec2<i32>(i - 1, j - 1), vec2<i32>(0, 0), maxC)')};
        var v = -1.0;
        if (s.w >= 1.0) { v = select(edge.y, min(s.x * edge.z, edge.y), s.y < -6.5); }
        // A missing near-miss report is a coverage bit, not proof the edge lies four
        // texels away. Put the unknown boundary halfway between covered and empty taps.
        if (adaptive && s.w >= 1.0) {
          v = select(0.5, clamp(v, 0.1, 0.8), s.y < -6.5);
        }
        bv[j * 4 + i] = v;
      }
    }
    for (var j = 1; j <= 2; j++) {
      for (var i = 1; i <= 2; i++) {
        var v = bv[j * 4 + i];
        if (v < 0.0) {
          var best = edge.y;
          for (var dj = -1; dj <= 1; dj++) {
            for (var di = -1; di <= 1; di++) {
              let m = bv[(j + dj) * 4 + i + di];
              if (m >= 0.0) { best = min(best, max(sqrt(f32(di * di + dj * dj)) - m, 0.05)); }
            }
          }
          v = -best;
        }
        let wx = select(1.0 - efr.x, efr.x, i == 2);
        let wy = select(1.0 - efr.y, efr.y, j == 2);
        edgeSd = edgeSd + v * wx * wy;
      }
    }
    // EDGE LINES (v2, owner 2026-09-23: v1 'marching ants'). v1 guessed a hit texel's distance from
    // |hit - miss| - missDist, a crude bound whose error changes with the jitter phase. The miss
    // distances form a real screen-space distance field, so their SLOPE across neighbouring misses
    // gives the edge direction: each miss texel then describes an edge LINE, extrapolated to P as
    // dist + dot(P - sample, unit gradient). Lines near P are blended (weight falls to 0 at 2 texels).
    // Texels with no report (edge.y) carry no slope. Falls back to the v1 field where no line is found.
    var lineSd = 0.0;
    var lineW = 0.0;
    // Adaptive distances include estimated midpoints. Their slopes cannot define edge lines.
    for (var j = 0; j < 4 && !adaptive; j++) {
      for (var i = 0; i < 4; i++) {
        let v = bv[j * 4 + i];
        if (v < 0.0 || v >= edge.y) { continue; }
        var g = vec2<f32>(0.0);
        var gn = vec2<f32>(0.0);
        if (i > 0) { let a = bv[j * 4 + i - 1]; if (a >= 0.0 && a < edge.y) { g.x = g.x + v - a; gn.x = gn.x + 1.0; } }
        if (i < 3) { let a = bv[j * 4 + i + 1]; if (a >= 0.0 && a < edge.y) { g.x = g.x + a - v; gn.x = gn.x + 1.0; } }
        if (j > 0) { let a = bv[(j - 1) * 4 + i]; if (a >= 0.0 && a < edge.y) { g.y = g.y + v - a; gn.y = gn.y + 1.0; } }
        if (j < 3) { let a = bv[(j + 1) * 4 + i]; if (a >= 0.0 && a < edge.y) { g.y = g.y + a - v; gn.y = gn.y + 1.0; } }
        if (gn.x < 0.5 || gn.y < 0.5) { continue; }
        g = g / gn;
        let gl = length(g);
        if (gl < 0.3) { continue; }
        let rel = fe - vec2<f32>(e0 + vec2<i32>(i - 1, j - 1));
        let wq = max(0.0, 1.0 - length(rel) * 0.5);
        let w2 = wq * wq;
        lineSd = lineSd + w2 * (v + dot(rel, g / gl));
        lineW = lineW + w2;
      }
    }
    // edge.x == 2: lines off (the v1 field alone), for A/B.
    if (edge.x > 1.5) { lineW = 0.0; }
    if (lineW > 1e-3) { edgeSd = lineSd / lineW; }
    // STILL vs MOVING (owner 2026-09-23: edge-off is cleaner when still, edge-on holds in motion).
    // Where this pixel's reprojection moved less than edge.w half-grid pixels since last frame and
    // its history is there, the converged history coverage (exact half-scale rays) keeps the edge;
    // only moving edges are rebuilt from this frame's lines.
    // TEMPORAL EDGE (owner 2026-09-23: lines hold still, but in motion 'the edge changes a lot'). Each
    // frame's estimate carries an error that changes with the jitter phase; snapping to it every frame
    // IS the crawl. The distance itself is kept on the history grid, moved with the reprojection like
    // colour, and each frame's estimate blends in (edgeT.x; 1 = off). The history is clamped to within
    // edgeT.y quarter-scale px of this frame's estimate, so a real edge move is followed, not ghosted.
    // The pixel shot this frame knows its side exactly: its stored distance keeps that sign.
    var sdT = edgeSd;
    if (histSdOk && edgeT.x < 1.0) {
      sdT = mix(clamp(histSd, edgeSd - edgeT.y, edgeSd + edgeT.y), edgeSd, edgeT.x);
    }
    // Object vectors are unavailable on compute. A stale foreground/background label
    // well across today's boundary is evidence of motion even with a stationary camera.
    let stale = adaptive && histOk && ((hist.w < 1.0) != (edgeSd < 0.0)) && abs(edgeSd) > 0.32;
    if (stale) { sdT = edgeSd; }
    if (direct) { sdT = select(max(sdT, 0.05), min(sdT, -0.05), cur.w < 1.0); }
    sdOut = sdT;
    sdSet = true;
    let still = histOk && motionPx < edge.w && !stale;
    if (!direct && !still) { covered = sdT < 0.0; edgeDbg = select(2, 1, lineW > 1e-3); }
    else if (!direct) { edgeDbg = 3; }
  }
  gCkEdgeSd = vec4<f32>(select(select(edge.y, -edge.y, covered), sdOut, sdSet), 0.0, 0.0, 1.0);
  if (!covered) {
    if (dbg) { return vec4<f32>(0.1, 0.1, 0.9, 1.0); }
    return vec4<f32>(0.0, 0.0, 0.0, 1.0);
  }

  // Colour for a covered pixel: kept history (clamped; the fresh sample blends in), else the fresh
  // sample itself (direct), else the quarter-scale fill — never a hard switch between neighbours.
  var col = fb.xyz;
  if (fb.w >= 1.0) { col = dsrc.xyz; }
  var src = 0;
  if (colOk) {
    col = hist.xyz;
    if (cfg.z > 0.5) { col = clamp(col, lo, hi); }
    if (adaptive) {
      // An unchanged surface keeps detail from earlier phases. When reprojected radiance
      // disagrees with today's neighbourhood, shorten its lifetime even without object vectors.
      let now = select(fb.xyz, cur.xyz, direct);
      let change = abs(col - now) / (0.08 + abs(col) + abs(now));
      let risk = smoothstep(0.12, 0.55, max(max(change.x, change.y), change.z));
      let moving = smoothstep(0.25, 2.0, motionPx);
      let weight = select(0.75 * risk, mix(freshA, 1.0, max(moving, risk)), direct);
      if (fb.w < 1.0) { col = mix(col, now, weight); }
    } else if (direct && cur.w < 1.0) { col = mix(col, cur.xyz, freshA); }
    src = 1;
  } else if (direct && cur.w < 1.0) {
    col = cur.xyz;
    src = 2;
  }
  // Depth: the pixel's own ray when it has one, else the donor's CURRENT depth (never a blend).
  let depth = select(dsrc.w, cur.w, direct && cur.w < 1.0);
  if (dbg && edgeDbg == 1) { return vec4<f32>(1.0, 0.85, 0.1, depth); }
  if (dbg && edgeDbg == 2) { return vec4<f32>(0.9, 0.1, 0.9, depth); }
  if (dbg && edgeDbg == 3) { return vec4<f32>(0.1, 0.8, 0.9, depth); }
  if (dbg) {
    if (src == 2 || (direct && src == 1)) { return vec4<f32>(0.1, 0.9, 0.1, depth); }
    if (src == 1) { let g = dot(col / (col + vec3<f32>(1.0)), vec3<f32>(0.3, 0.5, 0.2)); return vec4<f32>(g, g, g, depth); }
    return vec4<f32>(0.9, 0.1, 0.1, depth);
  }
  return vec4<f32>(col, depth);
}
var<private> gCkEdgeSd: vec4<f32> = vec4<f32>(4.0, 0.0, 0.0, 1.0);
${CHECKER_REFRESH_WGSL}${LIVE_SAMPLING ? TWO_PHASE_RESOLVE : ''}`;
/** TEMPORAL EDGE: the resolve's edge distance (quarter-scale px, negative = covered) for the checker
 *  history's second attachment. Reads checkerAccum's private; dep orders it after the resolve. */
export const CHECKER_EDGE_READ_WGSL = /* wgsl */ `fn readCkEdge(dep: vec4<f32>) -> vec4<f32> {
  return gCkEdgeSd;
}`;
/** DISTANCE SPLIT merge (owner idea 2026-09-23): the near pass (quarter-scale checker) ends its rays at
 *  D, the far pass marches REAL half-scale rays from D on, into a target on the checker's own grid. A
 *  pixel the near result leaves empty takes the far ray; where both hit, near wins (it is nearer than
 *  D by construction). split.x = on, split.y = debug tint (far pixels blue). */
export const CHECKER_MERGE_WGSL = /* wgsl */ `fn checkerMerge(
  inner: vec4<f32>,
  farTex: texture_2d<f32>,
  texCoord: vec2<f32>,
  flipY: f32,
  split: vec4<f32>
) -> vec4<f32> {
  if (split.x < 0.5 || inner.w < 1.0) { return inner; }
  let dims = vec2<i32>(textureDimensions(farTex, 0));
  var st = texCoord;
  if (flipY > 0.5) { st.y = 1.0 - st.y; }
  let P = clamp(vec2<i32>(floor(st * vec2<f32>(dims))), vec2<i32>(0, 0), dims - vec2<i32>(1, 1));
  let far = textureLoad(farTex, P, 0);
  if (far.w >= 1.0) { return inner; }
  if (split.y > 0.5) { return vec4<f32>(0.1, 0.3, 0.9, far.w); }
  return far;
}`;
