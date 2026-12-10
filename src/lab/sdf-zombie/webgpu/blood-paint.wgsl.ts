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
  return vec4<f32>(colour, smoothstep(0.03, 0.12, paint.r) * fadeIn);
}`;

/** The old wet stain's roughness (sbRoughness at wet = 1). */
export const BP_ROUGHNESS = 0.19;

// sbNormal's relief, rebuilt for a baked tile: the slope from R differences two texels apart along the tile's u and
// v (dx, dy; the old shader took the mask's), plus its gentle waves keyed on world position (`w`, the floor's x and
// z) in place of the stamp's frame, at the frequency they had on a ~0.25 m stain.
export const BP_NORMAL_WGSL = /* wgsl */ `fn bpNormal(n: vec3<f32>, tangent: vec3<f32>, dx: f32, dy: f32, w: vec2<f32>) -> vec3<f32> {
  let bitangent = cross(tangent, n);
  let waveX = sin(w.x * 52.0 + sin(w.y * 32.0)) * 0.055;
  let waveY = sin(w.y * 44.0 + sin(w.x * 36.0)) * 0.055;
  return normalize(n - tangent * (dx * 0.3 + waveX) - bitangent * (dy * 0.3 + waveY));
}`;
