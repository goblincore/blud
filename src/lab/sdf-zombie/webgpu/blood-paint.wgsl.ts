// Blood paint shading (spec part 3). `paint` is the sampled RG8 tile: r thickness 0..1, g wet time
// (g x 255: 0 = dry, else seconds after `base` in 0.25 s steps). Filtering blends g between texels; a filtered g
// below 1 is an edge toward a dry texel and counts as dry in proportion. Fresh paint fades in over up to 0.25 s;
// repainted texels do not fade (blood-paint.ts encodes them with age >= 0).
export const BP_SHADE_WGSL = /* wgsl */ `fn bpShade(paint: vec4<f32>, base: f32, clock: f32, drySeconds: f32) -> vec4<f32> {
  let thick = paint.r;
  let g = paint.g * 255.0;
  let age = clock - (base + g * 0.25);
  let wetNow = (1.0 - smoothstep(0.0, drySeconds, age)) * clamp(g, 0.0, 1.0);
  let fadeIn = select(1.0, smoothstep(-0.25, 0.0, age), g >= 1.0);
  let body = smoothstep(0.2, 0.9, thick);
  let colour = mix(vec3<f32>(0.10, 0.012, 0.010), vec3<f32>(0.30, 0.010, 0.020), body) * mix(0.72, 1.12, wetNow);
  return vec4<f32>(colour, smoothstep(0.02, 0.25, thick) * fadeIn);
}`;

export const BP_ROUGHNESS_WGSL = /* wgsl */ `fn bpRoughness(paint: vec4<f32>, base: f32, clock: f32, drySeconds: f32) -> f32 {
  let g = paint.g * 255.0;
  let age = clock - (base + g * 0.25);
  let wetNow = (1.0 - smoothstep(0.0, drySeconds, age)) * clamp(g, 0.0, 1.0);
  return mix(0.88, 0.16, wetNow * smoothstep(0.1, 0.5, paint.r));
}`;

// A slight bump from the thickness gradient (dx, dy: thickness differences two texels apart along the tile's
// u and v), so wet blood catches the light at its rim.
export const BP_NORMAL_WGSL = /* wgsl */ `fn bpNormal(n: vec3<f32>, tangent: vec3<f32>, dx: f32, dy: f32) -> vec3<f32> {
  let bitangent = cross(tangent, n);
  return normalize(n - tangent * dx * 0.9 - bitangent * dy * 0.9);
}`;
