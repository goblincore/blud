// src/lab/sdf-zombie/webgpu/skull-fire.wgsl.ts
//
// The burning skull's fire in WGSL: skullFireShade, for the quads skull-fire.ts places.
//
// quadUv is the quad's 0..1 UV (v = 0 at a lick's root, 1 at its tip). `look` is kind (0 lick, 1 halo, 2 burst), glow
// (0..1), seed and how much of it is drawn. Returns colour and coverage for an additive blend (colour times coverage is added).
// wgslFn rules: each string begins with `fn` and holds one function; the noise is passed as an include.

export const SKULL_FIRE_NOISE_WGSL = /* wgsl */ `fn skullFireNoise(p: vec3<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  var s = 0.0;
  for (var c = 0; c < 8; c = c + 1) {
    let o = vec3<f32>(f32(c & 1), f32((c >> 1) & 1), f32((c >> 2) & 1));
    var h = fract((i + o) * vec3<f32>(0.1031, 0.1030, 0.0973));
    h = h + dot(h, h.yxz + 33.33);
    let w = mix(1.0 - u, u, o);
    s = s + fract((h.x + h.y) * h.z) * w.x * w.y * w.z;
  }
  return s;
}`;

export const SKULL_FIRE_SHADE_WGSL = /* wgsl */ `fn skullFireShade(quadUv: vec2<f32>, look: vec4<f32>, time: f32) -> vec4<f32> {
  let kind = look.x;
  let glow = look.y;
  let seed = look.z * 37.0;
  let p = quadUv * 2.0 - vec2<f32>(1.0, 1.0);
  var heat = 0.0;
  var cover = 1.0;
  if (kind < 0.5) {
    // A LICK: a tapering body, pulled about more the further it is from the skull, torn open by the finer noise.
    let v = quadUv.y;
    let slow = skullFireNoise(vec3<f32>(p.x * 1.3 + seed, v * 2.0 - time * 3.4, time * 0.9 + seed));
    let fast = skullFireNoise(vec3<f32>(p.x * 4.2 - seed, v * 5.0 - time * 6.8, time * 1.7 + seed));
    let x = p.x + (slow - 0.5) * 1.5 * v;
    let width = mix(0.55, 0.78, smoothstep(0.0, 0.3, v)) * pow(max(1.0 - v, 0.0), 0.7) + 0.02;
    let body = 1.0 - abs(x) / width;
    heat = body + (fast - 0.55) * (0.5 + 1.5 * v) - 0.25 * v;
    cover = smoothstep(0.0, 0.14, v) * (1.0 - smoothstep(0.86, 1.0, v)) * (1.0 - smoothstep(0.8, 1.0, abs(p.x)));
    heat = heat * (0.45 + 0.75 * glow);
  } else if (kind < 1.5) {
    // THE HALO: the air lit round it. Soft, so it never shows an edge.
    let r = length(p);
    let f = max(0.0, 1.0 - r);
    let n = skullFireNoise(vec3<f32>(p * 1.6 + seed, time * 2.3));
    return vec4<f32>(vec3<f32>(1.0, 0.24, 0.035), f * f * f * (0.12 + 0.55 * glow) * (0.75 + 0.5 * n) * look.w);
  } else {
    // THE BURST: a ragged ball that opens from the middle as it dies.
    let r = length(p);
    let n = skullFireNoise(vec3<f32>(p * 2.6 + seed, time * 2.0));
    let m = skullFireNoise(vec3<f32>(p * 6.5 - seed, time * 3.1));
    let hollow = smoothstep(0.0, 0.75, (1.0 - glow) * 1.1 - r + 0.3 * (n - 0.5));
    heat = (1.0 - r * 1.12 + (n - 0.5) * 0.9 + (m - 0.5) * 0.5) * (0.35 + glow) * (1.0 - hollow);
    cover = 1.0 - smoothstep(0.82, 1.0, r);
  }
  let h = clamp(heat, 0.0, 1.0);
  let red = vec3<f32>(0.85, 0.09, 0.012);
  let orange = vec3<f32>(1.25, 0.42, 0.05);
  let yellow = vec3<f32>(1.5, 1.0, 0.38);
  let rgb = mix(mix(red, orange, smoothstep(0.08, 0.42, h)), yellow, smoothstep(0.45, 0.95, h));
  return vec4<f32>(rgb, smoothstep(0.03, 0.4, h) * cover * 0.9 * look.w);
}`;
