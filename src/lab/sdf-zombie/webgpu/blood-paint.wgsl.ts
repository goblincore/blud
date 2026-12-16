// Blood paint shading: the old wet stain, read back from a baked tile. Spec part 3 and "Revision 2026-12-10: bake the
// old look": surface-blood.wgsl.ts sbSurface / sbRoughness / sbNormal at wet = 1. `paint` is the sampled RG8 tile: r = coverage x (0.55 + 0.45 x thickness) (blood-paint-mask.ts), g the time it landed
// (g x 255: 0 = long ago, else seconds after `base` in 0.25 s steps). Paint never dries: g only fades fresh paint in
// over up to 0.25 s; repainted texels do not fade (blood-paint.ts encodes them with age >= 0).
export const BP_SHADE_WGSL = /* wgsl */ `fn bpShade(paint: vec4<f32>, base: f32, clock: f32) -> vec4<f32> {
  let g = paint.g * 255.0;
  let age = clock - (base + g * 0.25);
  let fadeIn = select(1.0, smoothstep(-0.25, 0.0, age), g >= 1.0);
  let thickness = clamp((paint.r - 0.55) / 0.45, 0.0, 1.0);
  let colour = vec3<f32>(0.32, 0.012, 0.023) * (0.7 + 0.3 * thickness);
  // coverage is the mask, recovered: R = mask x (0.55 + 0.45 x thickness) and thickness is ~0 wherever the mask is
  // partial (the rim, the smear's 0.35 halo, the fingers' 0.9), so R / 0.55 gives it back there and is 1 inside
  return vec4<f32>(colour, clamp(paint.r / 0.55, 0.0, 1.0) * fadeIn);
}`;

/** The old wet stain's roughness (sbRoughness at wet = 1). */
export const BP_ROUGHNESS = 0.19;

// sbNormal's relief, rebuilt for a baked tile: the slope from R differences two texels apart along the tile's u and
// v (dx, dy; the old shader took the mask's). sbNormal's gentle waves are left out: they ran per stain, and keyed on
// world position in a baked tile they read as one aligned ripple tiled over every pool (revision 1 capture).
export const BP_NORMAL_WGSL = /* wgsl */ `fn bpNormal(n: vec3<f32>, tangent: vec3<f32>, dx: f32, dy: f32) -> vec3<f32> {
  let bitangent = cross(tangent, n);
  return normalize(n - tangent * dx * 0.35 - bitangent * dy * 0.35);
}`;
