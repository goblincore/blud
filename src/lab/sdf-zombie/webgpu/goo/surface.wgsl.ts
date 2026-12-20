// src/lab/sdf-zombie/webgpu/goo/surface.wgsl.ts
//
// Shade the original nearest-texel surface and calculate its overlay alpha.

import { GOO_TUNING } from './tuning';

/**
 * The surface pass. Returns vec4(lit colour, depth-buffer value).
 *
 * No matrices are bound from the quad's own camera (that camera is an
 * orthographic trick at z=1): the SCENE camera's world matrix, position and
 * lens (tan half-fov, aspect, near, far) come in as uniforms, and the pixel
 * ray is rebuilt from NDC by hand. That keeps the pass a single wgslFn with
 * plain parameters — the same shape every other pass here takes — and it
 * sidesteps the alpha trap that forced the march into outputNode: colour
 * goes out through colorNode (so three applies the output sRGB encode),
 * depth through depthNode.
 */
export const GOO_SURFACE_WGSL = /* wgsl */ `fn gooSurface(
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
  normalMode: f32
) -> vec4<f32> {
  let dims = vec2<f32>(textureDimensions(densTex, 0));
  var st = texCoord;
  if (flipY > 0.5) { st.y = 1.0 - st.y; }
  let maxP = vec2<i32>(dims) - vec2<i32>(1, 1);
  let px = clamp(vec2<i32>(floor(st * dims)), vec2<i32>(0, 0), maxP);
  let c = textureLoad(densTex, px, 0);
  let dens = c.r;
  let thresh = gooCfg.x;
  let specStr = gooCfg2.y;
  let glossPow = gooCfg2.z;
  let rimStr = gooCfg2.w;
  if (dens < thresh) { discard; }

  // The scene-camera ray through this pixel, rebuilt from NDC: the camera
  // looks down -z and the view plane spans tan(halfFov) in y (times aspect
  // in x), so no inverse projection is needed. Computed HERE because the
  // surface-normal reconstruction below needs the same NDC.
  let ndc = st * 2.0 - 1.0;
  let rayCam = normalize(vec3<f32>(ndc.x * camCfg.x * camCfg.y, ndc.y * camCfg.x, -1.0));
  let ray = normalize((camWorld * vec4<f32>(rayCam, 0.0)).xyz);

  // Four neighbours, loaded WHOLE: .r is density (the gradient normal) and
  // g/b is the density-weighted view depth (the surface normal). One set of
  // taps feeds both paths, so the new normal costs no extra samples.
  let cl = textureLoad(densTex, clamp(px - vec2<i32>(1, 0), vec2<i32>(0, 0), maxP), 0);
  let cr = textureLoad(densTex, clamp(px + vec2<i32>(1, 0), vec2<i32>(0, 0), maxP), 0);
  let cd = textureLoad(densTex, clamp(px - vec2<i32>(0, 1), vec2<i32>(0, 0), maxP), 0);
  let cu = textureLoad(densTex, clamp(px + vec2<i32>(0, 1), vec2<i32>(0, 0), maxP), 0);

  // GRADIENT NORMAL (normalMode 0, the original). The gradient lies in the
  // image plane, so the camera-space normal tilts against it over a flat
  // CAMERA-FACING base. Scaled gently: the density target is low-res, so a
  // blob is only a few texels wide and a steep multiplier turns every texel
  // into a silhouette edge — which fires the fresnel rim across the whole
  // surface and washes the deep red out (measured: fringe G/R 0.68,
  // pink-gray, where the base is 0.25).
  //
  // Its limitation is STRUCTURAL, not tuning: the base is always +z in view
  // space, so every blob is lit as though facing the camera and the lighting
  // cannot respond to where the surface actually points in the world. That is
  // what made the goo read as pasted on even once it occluded correctly.
  let grad = vec2<f32>(cr.r - cl.r, cu.r - cd.r) * ${GOO_TUNING.bump.toFixed(1)};
  let nGrad = normalize(vec3<f32>(-grad.x, -grad.y, 1.0));

  // SURFACE NORMAL (normalMode 1). The standard screen-space fluid
  // reconstruction: turn each texel's view depth back into a view-space
  // POSITION, then cross the screen-space derivatives of that position. The
  // result is a real surface normal that responds to the shape of the blood
  // in 3D. The unnormalised ray with z = -1, scaled by view depth, IS the
  // view position — so this needs no inverse projection either.
  let texel = vec2<f32>(2.0, 2.0) / dims;
  let dC = c.g / max(c.r, 1e-4);
  let pC = vec3<f32>(ndc.x * camCfg.x * camCfg.y, ndc.y * camCfg.x, -1.0) * dC;
  let pL = vec3<f32>((ndc.x - texel.x) * camCfg.x * camCfg.y, ndc.y * camCfg.x, -1.0)
    * (cl.g / max(cl.r, 1e-4));
  let pR = vec3<f32>((ndc.x + texel.x) * camCfg.x * camCfg.y, ndc.y * camCfg.x, -1.0)
    * (cr.g / max(cr.r, 1e-4));
  let pD = vec3<f32>(ndc.x * camCfg.x * camCfg.y, (ndc.y - texel.y) * camCfg.x, -1.0)
    * (cd.g / max(cd.r, 1e-4));
  let pU = vec3<f32>(ndc.x * camCfg.x * camCfg.y, (ndc.y + texel.y) * camCfg.x, -1.0)
    * (cu.g / max(cu.r, 1e-4));

  // MIN-DIFFERENCE against silhouettes: at the edge of a blob one neighbour
  // sits on empty field, where g/b is a ratio of two near-zeros and the
  // reconstructed depth is meaningless. Using it would bend the normal hard
  // along every silhouette and ring each mass with a bright rim. Take
  // whichever of the forward/backward difference has the smaller depth jump,
  // and reject a neighbour outright when it carries no density at all.
  var ddx = pR - pC;
  let ddxB = pC - pL;
  if (cr.r < 1e-4 || abs(ddxB.z) < abs(ddx.z)) { ddx = ddxB; }
  var ddy = pU - pC;
  let ddyB = pC - pD;
  if (cu.r < 1e-4 || abs(ddyB.z) < abs(ddy.z)) { ddy = ddyB; }
  var nSurf = cross(ddx, ddy);
  let nSurfLen = length(nSurf);
  // Degenerate on an isolated texel (both differences empty): fall back to
  // the gradient normal rather than emitting a NaN that would blacken the px.
  if (nSurfLen < 1e-8) {
    nSurf = nGrad;
  } else {
    nSurf = nSurf / nSurfLen;
    // The camera looks down -z, so a surface facing it has a +z normal; the
    // cross product's winding depends on which differences survived above.
    if (nSurf.z < 0.0) { nSurf = -nSurf; }
  }

  let nCam = select(nGrad, nSurf, normalMode > 0.5);
  let n = normalize((camWorld * vec4<f32>(nCam, 0.0)).xyz);

  // Fake depth: the density-weighted average view depth accumulated in G/B.
  // Converted to the [0,1] depth-buffer value with the same mapping three's
  // WebGPU perspective matrix produces (Matrix4.makePerspective for the
  // WebGPU coordinate system): far * (d - near) / ((far - near) * d).
  let viewDepth = c.g / max(c.r, 1e-4);
  let near = camCfg.z;
  let far = camCfg.w;
  let depthBuf = clamp(far * (viewDepth - near) / (max(viewDepth, 1e-4) * (far - near)), 0.0, 1.0);

  // Shade with the march's rig, over a BEER-LAMBERT body (blood-viscosity
  // spec §d). The old flat base made every mass the same red whatever its
  // depth, which is exactly why the layer read as stickers rather than
  // fluid. Absorption over the field ABOVE the threshold does NOT make
  // brightness rise monotonically toward the edge: the softEdge mix below
  // dims the outermost sliver of the silhouette (strands taper into
  // darkness there — preserved from the pre-Beer-Lambert version), so the
  // profile is dark right at the edge, brightest orange-red just inside the
  // soft-edge band, then darkens again toward a near-black crimson core as
  // thickness accumulates. That non-monotonic profile IS the volume read,
  // and it is what the reference frames have that the shipped effect did
  // not. Red is absorbed lightly and green and blue hard, which is why
  // blood is red rather than grey at depth.
  let L = normalize(lightDir);
  let Vv = -ray;
  let H = normalize(L + Vv);
  let diff = max(dot(n, L), 0.0);
  let softEdge = smoothstep(thresh, thresh * gooCfg.y, dens);

  let thick = max(dens - thresh, 0.0) * gooCfg2.x;
  let trans = exp(-thick * vec3<f32>(0.30, 2.40, 2.00));
  let lambert = lightCfg.y + diff * lightCfg.x;

  // Guts take the organ colour; blood stays blood. Per-pixel by ratio rather
  // than a global switch, because a disembowelled body bleeds heavily in
  // exactly the pixels the rope occupies. .a accumulated gut-weighted density
  // (see the density pass's colorNode), so a/r IS the gut share of this
  // pixel's field — and it survives the blur, which filters all four
  // channels with the same normalised weights.
  var gutFrac = c.b / max(c.r, 1e-4);
  gutFrac = clamp(gutFrac, 0.0, 1.0);
  let baseCol = mix(vec3<f32>(0.62, 0.11, 0.10), organColor, gutFrac);
  var lit = baseCol * trans * lambert * keyColor
    * mix(0.55, 1.0, softEdge);

  // SHADOW FLOOR (owner, 2026-08-31: "get rid of black for the shadow areas
  // of the blood, i always want it to read red"). Two independent terms drive
  // this surface to zero: absorption at high thickness (trans -> 0 in the
  // core) and the diffuse term at grazing light (lambert -> ambient). Both
  // are correct as transport, and together they make the darkest blood
  // colourless — which reads as a hole in the frame rather than as blood.
  //
  // Rather than weaken either term, add an unlit floor that nothing can
  // subtract from: a deep saturated red standing in for the light that
  // scatters back out of a thick medium instead of being absorbed by it.
  // The result is that the darkest possible blood is DARK RED, never black.
  // Added, not maxed, so it lifts the shadows without flattening the
  // gradient the thickness term produces. Scaled by softEdge so the very
  // outer sliver still tapers out rather than ending on a lit fringe.
  lit = lit + vec3<f32>(1.0, 0.055, 0.07) * shadowRed * softEdge;

  // Highlights ride ON TOP of the absorbed body and are NOT absorbed — a
  // surface reflection never travelled through the blood, so neither term
  // below carries the trans factor. The glint is tight but NOT white: it
  // takes the key light's own colour (keyColor), same as the diffuse term.
  // The rim also rides keyColor (GooLightRig's own doc: one re-tune moves
  // both) but keeps its own warm tint on top, so a fringe cannot wash the
  // mass pink — a neutral rim did that at high bump values.
  let glint = pow(max(dot(n, H), 0.0), glossPow);
  lit = lit + keyColor * glint * specStr * softEdge;
  // Fresnel exponent 3.0 (was 4.0 pre-viscosity) — a slightly wider rim band.
  let fres = pow(1.0 - max(dot(n, Vv), 0.0), 3.0);
  lit = lit + keyColor * vec3<f32>(0.85, 0.14, 0.12) * fres * rimStr * softEdge;

  // Legacy display look (gooCfg.z) — the SAME decode marchBody applies (see
  // march.wgsl.ts): without it the flesh renders through the legacy chain
  // while the blood renders through the honest one, and the pools read
  // washed gray-pink next to the saturated flesh.
  if (gooCfg.z > 0.5) {
    let c = max(lit, vec3<f32>(0.0));
    let lo = c / 12.92;
    let hi = pow((c + vec3<f32>(0.055)) / 1.055, vec3<f32>(2.4));
    lit = select(hi, lo, c <= vec3<f32>(0.04045));
  }

  return vec4<f32>(lit, depthBuf);
}`;

/**
 * Overlay mode's alpha (blood-viscosity spec §c). `gooSurface` spends its w
 * on the reconstructed depth value, so the soft-edge band that overlay mode
 * blends with comes from here — one texel load, no gradient taps.
 *
 * The discard condition is duplicated deliberately and must stay identical
 * to the surface pass's: if the two disagreed on the cutoff, overlay would
 * blend a colour the surface never shaded.
 *
 * Returns a vec4 rather than a bare f32 so it swizzles through the same
 * `Swizzled` cast every other pass here uses.
 */
export const GOO_ALPHA_WGSL = /* wgsl */ `fn gooAlpha(
  densTex: texture_2d<f32>,
  texCoord: vec2<f32>,
  flipY: f32,
  gooCfg: vec3<f32>
) -> vec4<f32> {
  let dims = vec2<f32>(textureDimensions(densTex, 0));
  var st = texCoord;
  if (flipY > 0.5) { st.y = 1.0 - st.y; }
  let maxP = vec2<i32>(dims) - vec2<i32>(1, 1);
  let px = clamp(vec2<i32>(floor(st * dims)), vec2<i32>(0, 0), maxP);
  let dens = textureLoad(densTex, px, 0).r;
  let thresh = gooCfg.x;
  if (dens < thresh) { discard; }
  let a = smoothstep(thresh, thresh * gooCfg.y, dens);
  return vec4<f32>(0.0, 0.0, 0.0, a);
}`;
