// src/lab/sdf-zombie/webgpu/goo/smooth.wgsl.ts
//
// Reconstruct continuous blood surfaces and coverage with depth-aware bilinear samples.

import { GOO_FIELD_DEPTH_REL, GOO_FIELD_DEPTH_MIN, GOO_NEIGHBOR_MIN_FRACTION } from './field';
import { GOO_TUNING } from './tuning';

/** One bilinear density-field fetch, as WGSL, declaring the variable `out`.
 *  Inlined (rather than a WGSL helper fn) because three's wgslFn parses
 *  exactly one top-level function per source string; templating it into both
 *  smooth entry points is what keeps their sampling from drifting. */
function gooBilinearFetchWgsl(out: string, coord: string): string {
  return `
  let ${out}Coord = (${coord}) * dims - vec2<f32>(0.5);
  let ${out}Base = floor(${out}Coord);
  let ${out}Fr = ${out}Coord - ${out}Base;
  let ${out}Max = vec2<i32>(dims) - vec2<i32>(1, 1);
  let ${out}I0 = clamp(vec2<i32>(${out}Base), vec2<i32>(0, 0), ${out}Max);
  let ${out}I1 = clamp(vec2<i32>(${out}Base) + vec2<i32>(1, 1), vec2<i32>(0, 0), ${out}Max);
  let ${out}W00 = (1.0 - ${out}Fr.x) * (1.0 - ${out}Fr.y);
  let ${out}W10 = ${out}Fr.x * (1.0 - ${out}Fr.y);
  let ${out}W01 = (1.0 - ${out}Fr.x) * ${out}Fr.y;
  let ${out}W11 = ${out}Fr.x * ${out}Fr.y;
  let ${out}T0 = textureLoad(densTex, ${out}I0, 0);
  let ${out}T1 = textureLoad(densTex, vec2<i32>(${out}I1.x, ${out}I0.y), 0);
  let ${out}T2 = textureLoad(densTex, vec2<i32>(${out}I0.x, ${out}I1.y), 0);
  let ${out}T3 = textureLoad(densTex, ${out}I1, 0);
  let ${out} = ${out}T0 * ${out}W00 + ${out}T1 * ${out}W10
    + ${out}T2 * ${out}W01 + ${out}T3 * ${out}W11;
  let ${out}D0 = ${out}T0.g / max(${out}T0.r, 1e-4);
  let ${out}D1 = ${out}T1.g / max(${out}T1.r, 1e-4);
  let ${out}D2 = ${out}T2.g / max(${out}T2.r, 1e-4);
  let ${out}D3 = ${out}T3.g / max(${out}T3.r, 1e-4);
  var ${out}Lo: f32 = 1e30;
  var ${out}Hi: f32 = -1e30;
  if (${out}T0.r > 1e-4 && ${out}W00 > 1e-6) { ${out}Lo = min(${out}Lo, ${out}D0); ${out}Hi = max(${out}Hi, ${out}D0); }
  if (${out}T1.r > 1e-4 && ${out}W10 > 1e-6) { ${out}Lo = min(${out}Lo, ${out}D1); ${out}Hi = max(${out}Hi, ${out}D1); }
  if (${out}T2.r > 1e-4 && ${out}W01 > 1e-6) { ${out}Lo = min(${out}Lo, ${out}D2); ${out}Hi = max(${out}Hi, ${out}D2); }
  if (${out}T3.r > 1e-4 && ${out}W11 > 1e-6) { ${out}Lo = min(${out}Lo, ${out}D3); ${out}Hi = max(${out}Hi, ${out}D3); }
  let ${out}DomA = select(${out}T1, ${out}T0, ${out}T0.r >= ${out}T1.r);
  let ${out}DomB = select(${out}T3, ${out}T2, ${out}T2.r >= ${out}T3.r);
  let ${out}Dom = select(${out}DomB, ${out}DomA, ${out}DomA.r >= ${out}DomB.r);`;
}

/** Shared prefix of both smooth entry points: dims, flip, threshold, one
 *  texel, the five bilinear fetches, the depth-discontinuity guard, the
 *  gradient and the coverage. The same `cov` expression appears in both, so
 *  the shading pass and the overlay alpha pass cannot disagree about where
 *  the silhouette is (the baseline's duplicated discard has the same
 *  invariant). */
const GOO_SMOOTH_FIELD_BLOCK = `
  let thresh = gooCfg.x;
  let texelUv = vec2<f32>(1.0, 1.0) / dims;${gooBilinearFetchWgsl('c', 'st')}${gooBilinearFetchWgsl('cL', 'st - vec2<f32>(texelUv.x, 0.0)')}${gooBilinearFetchWgsl('cR', 'st + vec2<f32>(texelUv.x, 0.0)')}${gooBilinearFetchWgsl('cD', 'st - vec2<f32>(0.0, texelUv.y)')}${gooBilinearFetchWgsl('cU', 'st + vec2<f32>(0.0, texelUv.y)')}
  let dens = c.r;
  // DEPTH-DISCONTINUITY GUARD. The four corner texels' occupied depths are
  // compared before their ratios are trusted: a foreground/background pair
  // would otherwise blend into a phantom depth between the two blood layers.
  // Out of tolerance, the depth and gut ratios come from the densest corner,
  // not the blend. Density itself still interpolates — it is additive and has
  // no layer ambiguity.
  let cDepthTol = ${GOO_FIELD_DEPTH_REL.toFixed(3)} * max(cLo, ${GOO_FIELD_DEPTH_MIN.toFixed(3)});
  let cDiscont = (cHi - cLo) > cDepthTol;
  let cDepth = select(c.g / max(c.r, 1e-4), cDom.g / max(cDom.r, 1e-4), cDiscont);
  let cGut = select(c.b / max(c.r, 1e-4), cDom.b / max(cDom.r, 1e-4), cDiscont);
  // Per-texel central differences. dR/dU stay in density units so the
  // gradient normal below keeps the baseline's bump strength.
  let dR = cR.r - cL.r;
  let dU = cU.r - cD.r;
  let gradMag = 0.5 * length(vec2<f32>(dR, dU));
  var cov = 0.0;
  if (gradMag > 1e-5) {
    // Convert the density-texel distance to OUTPUT pixels first, so the
    // feather is one output pixel wide at any density-resolution setting.
    cov = clamp((dens - thresh) / gradMag / max(coverageTexels, 1e-6) + 0.5, 0.0, 1.0);
  } else if (dens >= thresh) {
    cov = 1.0;
  }`;

/**
 * The SMOOTH surface pass: same signature and same shading family as
 * GOO_SURFACE_WGSL, over the continuously reconstructed field. Returns
 * vec4(lit colour, depth-buffer value); the coverage alpha the composite
 * blends with comes from GOO_COVERAGE_SMOOTH_WGSL.
 *
 * The shading body below is intentionally a copy of the baseline's, not a
 * refactor: the candidate must differ ONLY in reconstruction, so both
 * branches stay separately readable and the baseline stays bit-identical.
 */
export const GOO_SURFACE_SMOOTH_WGSL = /* wgsl */ `fn gooSurfaceSmooth(
  densTex: texture_2d<f32>,
  texCoord: vec2<f32>,
  flipY: f32,
  lightDir: vec3<f32>,
  keyColor: vec3<f32>,
  lightCfg: vec2<f32>,
  camWorld: mat4x4<f32>,
  camCfg: vec4<f32>,
  gooCfg: vec3<f32>,
  gooCfg2: vec4<f32>,
  organColor: vec3<f32>,
  shadowRed: f32,
  normalMode: f32,
  coverageTexels: f32
) -> vec4<f32> {
  let dims = vec2<f32>(textureDimensions(densTex, 0));
  var st = texCoord;
  if (flipY > 0.5) { st.y = 1.0 - st.y; }
  let specStr = gooCfg2.y;
  let glossPow = gooCfg2.z;
  let rimStr = gooCfg2.w;${GOO_SMOOTH_FIELD_BLOCK}
  if (cov <= 0.0) { discard; }

  // The scene-camera ray through this pixel, rebuilt from NDC (baseline).
  let ndc = st * 2.0 - 1.0;
  let rayCam = normalize(vec3<f32>(ndc.x * camCfg.x * camCfg.y, ndc.y * camCfg.x, -1.0));
  let ray = normalize((camWorld * vec4<f32>(rayCam, 0.0)).xyz);

  // Gradient normal over the SMOOTH field: the interpolated differences are
  // continuous, so a texel no longer flips the normal's direction.
  let grad = vec2<f32>(dR, dU) * ${GOO_TUNING.bump.toFixed(1)};
  let nGrad = normalize(vec3<f32>(-grad.x, -grad.y, 1.0));

  // Surface normal from the reconstructed view positions. One uv-texel and
  // one NDC-texel are different units: uv advances 1/dims per texel, NDC 2/dims.
  let texelNdc = vec2<f32>(2.0, 2.0) / dims;
  let minR = max(thresh * ${GOO_NEIGHBOR_MIN_FRACTION}, 1e-4);
  // The centre ratios come from the discontinuity guard (cDistance/cGut): a
  // foreground/background blend never reaches the normal reconstruction.
  let dC = cDepth;
  let dL = cL.g / max(cL.r, 1e-4);
  let dR2 = cR.g / max(cR.r, 1e-4);
  let dD = cD.g / max(cD.r, 1e-4);
  let dU2 = cU.g / max(cU.r, 1e-4);
  // A neighbour is unusable when it is under the density floor OR its depth
  // is on the far side of the layer tolerance — the same rule the centre
  // sample uses, so an interpolated neighbour can never drag a phantom depth
  // into the reconstructed surface.
  let depthTol = ${GOO_FIELD_DEPTH_REL.toFixed(3)} * max(dC, ${GOO_FIELD_DEPTH_MIN.toFixed(3)});
  let lBad = cL.r < minR || abs(dL - dC) > depthTol;
  let rBad = cR.r < minR || abs(dR2 - dC) > depthTol;
  let dBad = cD.r < minR || abs(dD - dC) > depthTol;
  let uBad = cU.r < minR || abs(dU2 - dC) > depthTol;
  let pC = vec3<f32>(ndc.x * camCfg.x * camCfg.y, ndc.y * camCfg.x, -1.0) * dC;
  let pL = vec3<f32>((ndc.x - texelNdc.x) * camCfg.x * camCfg.y, ndc.y * camCfg.x, -1.0)
    * dL;
  let pR = vec3<f32>((ndc.x + texelNdc.x) * camCfg.x * camCfg.y, ndc.y * camCfg.x, -1.0)
    * dR2;
  let pD = vec3<f32>(ndc.x * camCfg.x * camCfg.y, (ndc.y - texelNdc.y) * camCfg.x, -1.0)
    * dD;
  let pU = vec3<f32>(ndc.x * camCfg.x * camCfg.y, (ndc.y + texelNdc.y) * camCfg.x, -1.0)
    * dU2;

  // Min-difference with a DENSITY+depth floor, not the baseline's 1e-4. If
  // BOTH neighbours of an axis are rejected the difference is zeroed, so the
  // cross product degenerates and the gradient normal takes over rather than
  // a phantom surface.
  var ddx = pR - pC;
  let ddxB = pC - pL;
  var ddxOk = !rBad;
  if (rBad || abs(ddxB.z) < abs(ddx.z)) { ddx = ddxB; ddxOk = !lBad; }
  if (!ddxOk) { ddx = vec3<f32>(0.0); }
  var ddy = pU - pC;
  let ddyB = pC - pD;
  var ddyOk = !uBad;
  if (uBad || abs(ddyB.z) < abs(ddy.z)) { ddy = ddyB; ddyOk = !dBad; }
  if (!ddyOk) { ddy = vec3<f32>(0.0); }
  var nSurf = cross(ddx, ddy);
  let nSurfLen = length(nSurf);
  if (nSurfLen < 1e-8) {
    nSurf = nGrad;
  } else {
    nSurf = nSurf / nSurfLen;
    if (nSurf.z < 0.0) { nSurf = -nSurf; }
  }

  let nCam = select(nGrad, nSurf, normalMode > 0.5);
  let n = normalize((camWorld * vec4<f32>(nCam, 0.0)).xyz);

  let viewDepth = cDepth;
  let near = camCfg.z;
  let far = camCfg.w;
  let depthBuf = clamp(far * (viewDepth - near) / (max(viewDepth, 1e-4) * (far - near)), 0.0, 1.0);

  let L = normalize(lightDir);
  let Vv = -ray;
  let H = normalize(L + Vv);
  let diff = max(dot(n, L), 0.0);
  let softEdge = smoothstep(thresh, thresh * gooCfg.y, dens);

  let thick = max(dens - thresh, 0.0) * gooCfg2.x;
  let trans = exp(-thick * vec3<f32>(0.30, 2.40, 2.00));
  let lambert = lightCfg.y + diff * lightCfg.x;

  var gutFrac = cGut;
  gutFrac = clamp(gutFrac, 0.0, 1.0);
  let baseCol = mix(vec3<f32>(0.62, 0.11, 0.10), organColor, gutFrac);
  var lit = baseCol * trans * lambert * keyColor
    * mix(0.55, 1.0, softEdge);

  lit = lit + vec3<f32>(1.0, 0.055, 0.07) * shadowRed * softEdge;

  let glint = pow(max(dot(n, H), 0.0), glossPow);
  lit = lit + keyColor * glint * specStr * softEdge;
  let fres = pow(1.0 - max(dot(n, Vv), 0.0), 3.0);
  lit = lit + keyColor * vec3<f32>(0.85, 0.14, 0.12) * fres * rimStr * softEdge;

  if (gooCfg.z > 0.5) {
    let c2 = max(lit, vec3<f32>(0.0));
    let lo = c2 / 12.92;
    let hi = pow((c2 + vec3<f32>(0.055)) / 1.055, vec3<f32>(2.4));
    lit = select(hi, lo, c2 <= vec3<f32>(0.04045));
  }

  return vec4<f32>(lit, depthBuf);
}`;

/**
 * The SMOOTH silhouette coverage, consumed as the composite's alpha in BOTH
 * modes. Shares GOO_SMOOTH_FIELD_BLOCK with the surface pass, so the two
 * cannot disagree about where the silhouette is — the same invariant
 * GOO_ALPHA_WGSL duplicates for the baseline.
 */
export const GOO_COVERAGE_SMOOTH_WGSL = /* wgsl */ `fn gooCoverageSmooth(
  densTex: texture_2d<f32>,
  texCoord: vec2<f32>,
  flipY: f32,
  gooCfg: vec3<f32>,
  coverageTexels: f32
) -> vec4<f32> {
  let dims = vec2<f32>(textureDimensions(densTex, 0));
  var st = texCoord;
  if (flipY > 0.5) { st.y = 1.0 - st.y; }${GOO_SMOOTH_FIELD_BLOCK}
  if (cov <= 0.0) { discard; }
  return vec4<f32>(0.0, 0.0, 0.0, cov);
}`;
