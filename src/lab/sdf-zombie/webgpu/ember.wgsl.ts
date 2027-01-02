// src/lab/sdf-zombie/webgpu/ember.wgsl.ts
//
// The fireball's shading in WGSL: one function for every kind of sprite in ../ember-ball.ts (EMBER_KIND).
//
// p is the quad's own -1..1 (y along the sprite's axis, +1 its head); look is (kind, heat, alpha, seed); t is seconds.
// Returns PREMULTIPLIED colour and coverage, for a (One, OneMinusSrcAlpha) blend: coverage 0 only adds light (flame,
// sparks, halo), coverage 1 covers (the slag's dark crust, smoke, char), so one draw holds fire and soot in order.
// Output is linear HDR, as the muzzle flash's is.
// wgslFn rules: a string begins with `fn` and holds one function; helpers are passed as includes.

/** Value noise, trilinear, 0..1. */
export const EMBER_NOISE_WGSL = /* wgsl */ `fn emberNoise(x: vec3<f32>) -> f32 {
  let i = floor(x);
  let f0 = fract(x);
  let f = f0 * f0 * (3.0 - 2.0 * f0);
  var sum = 0.0;
  for (var k = 0u; k < 8u; k = k + 1u) {
    let o = vec3<f32>(f32(k & 1u), f32((k >> 1u) & 1u), f32((k >> 2u) & 1u));
    var q = fract((i + o) * vec3<f32>(0.1031, 0.11369, 0.13787));
    q = q + dot(q, q.yzx + 19.19);
    let h = fract((q.x + q.y) * q.z);
    let w = mix(1.0 - f, f, o);
    sum = sum + h * w.x * w.y * w.z;
  }
  return sum;
}`;

/** Black body by eye: 0 out, 0.35 dull red, 0.65 orange, 1 yellow-white. */
export const EMBER_HEAT_WGSL = /* wgsl */ `fn emberHeat(h: f32) -> vec3<f32> {
  let x = clamp(h, 0.0, 1.0);
  let red = vec3<f32>(0.85, 0.055, 0.006) * smoothstep(0.02, 0.40, x);
  let orange = vec3<f32>(2.1, 0.48, 0.025) * smoothstep(0.30, 0.72, x);
  let hot = vec3<f32>(1.8, 1.75, 0.60) * smoothstep(0.78, 1.0, x);
  return red + orange + hot;
}`;

export const EMBER_SHADE_WGSL = /* wgsl */ `fn emberShade(p: vec2<f32>, look: vec4<f32>, t: f32) -> vec4<f32> {
  let kind = i32(look.x + 0.5);
  let heat = look.y;
  let alpha = look.z;
  let s = look.w * 61.0;
  let r = length(p);
  // A lump of slag: a ball turning on a tilted axis, its crust cracked in cells, fire in the cracks.
  if (kind == 0) {
    let lumpy = 0.86 + 0.14 * emberNoise(vec3<f32>(p * 2.3, t * 3.0 + s));
    let rr = r / lumpy;
    if (rr >= 1.0) { return vec4<f32>(0.0); }
    let n = vec3<f32>(p / lumpy, sqrt(1.0 - rr * rr));
    let a = t * 9.0 + s;
    let c = cos(a); let d = sin(a);
    let m = vec3<f32>(n.x, n.y * c - n.z * d, n.y * d + n.z * c);
    let q = vec3<f32>(m.x * 0.8 - m.y * 0.6, m.x * 0.6 + m.y * 0.8, m.z) * 2.6 + vec3<f32>(s);
    let big = emberNoise(q);
    let fine = emberNoise(q * 2.7 + vec3<f32>(7.0));
    // The cracks run where the noise crosses its middle.
    let crack = 1.0 - smoothstep(0.00, 0.115, abs(big - 0.5) - 0.03 * fine);
    let crust = vec3<f32>(0.060, 0.012, 0.005) * (0.4 + 0.9 * n.z) * (0.5 + fine);
    let rim = pow(1.0 - n.z, 2.0);
    let glow = clamp(max(crack * (0.50 + 0.36 * n.z), rim * 0.62) * heat + 0.14 * heat, 0.0, 1.0);
    let edge = 1.0 - smoothstep(0.90, 1.0, rr);
    return vec4<f32>((crust + emberHeat(glow) * (0.30 + 0.95 * crack)) * edge * alpha, edge * alpha);
  }
  // A puff of flame: a ball eaten from outside by rising noise.
  if (kind == 1) {
    let n = emberNoise(vec3<f32>(p.x * 1.9, p.y * 1.9 - t * 2.6, s + t * 1.3));
    let body = clamp(1.0 - r - 0.55 * n * (1.25 - heat), 0.0, 1.0);
    let d = smoothstep(0.0, 0.45, body);
    return vec4<f32>(emberHeat(heat * (0.50 + 0.62 * body + 0.15 * n)) * d * alpha * 0.55, 0.0);
  }
  // A spark: a thin streak, hottest at its head.
  if (kind == 2) {
    let x = exp(-5.0 * p.x * p.x) * (1.0 - smoothstep(0.55, 1.0, abs(p.y)));
    return vec4<f32>(emberHeat(heat * (0.70 + 0.30 * p.y)) * x * alpha * 1.5, 0.0);
  }
  // Smoke: soot, lit from inside while it is young.
  if (kind == 3) {
    let n = emberNoise(vec3<f32>(p * 1.7, s + t * 0.5)) * 0.65 + emberNoise(vec3<f32>(p * 3.9, s - t * 0.7)) * 0.35;
    let d = smoothstep(0.05, 0.75, 1.0 - r - 0.5 * n + 0.18) * alpha;
    return vec4<f32>((vec3<f32>(0.016, 0.013, 0.012) + emberHeat(heat * 0.55) * 0.16) * d, d);
  }
  // The air glowing round it.
  if (kind == 4) {
    let g = clamp(1.0 - r, 0.0, 1.0);
    return vec4<f32>(vec3<f32>(1.0, 0.24, 0.025) * g * g * g * alpha * heat, 0.0);
  }
  // The shell of flame: round over the head, torn into tongues toward the tail.
  if (kind == 5) {
    let u = 0.5 - 0.5 * p.y;
    let n = emberNoise(vec3<f32>(p.x * 2.4, u * 5.5 - t * 15.0, s + t * 2.0)) * 0.62
      + emberNoise(vec3<f32>(p.x * 5.2, u * 11.0 - t * 22.0, s + 9.0)) * 0.38;
    let head = sqrt(clamp(u / 0.13, 0.0, 1.0));
    let wide = head * (0.90 - 0.62 * u) * (1.0 - 0.15 * n);
    let body = 1.0 - abs(p.x + (n - 0.5) * 0.9 * u) / max(wide, 0.001);
    let eaten = body - (0.22 + 1.40 * u) * n;
    let d = smoothstep(0.0, 0.35, eaten) * (1.0 - smoothstep(0.80, 1.0, u));
    return vec4<f32>(emberHeat(heat * clamp(0.74 - 0.50 * u + 0.30 * eaten, 0.0, 1.0)) * d * alpha * 0.62, 0.0);
  }
  // A splat on a surface: a pool with fingers flung out of it, white to red to black.
  if (kind == 6) {
    let a = atan2(p.y, p.x + 0.00001);
    let fingers = emberNoise(vec3<f32>(cos(a) * 2.2 + s, sin(a) * 2.2, s)) * 0.55 + emberNoise(vec3<f32>(cos(a) * 5.0, sin(a) * 5.0 + s, r * 3.0)) * 0.45;
    // Never past the card's edge, which would cut a finger off straight.
    let reach = 0.34 + 0.58 * smoothstep(0.34, 0.74, fingers);
    let n = emberNoise(vec3<f32>(p * 7.0, s));
    let body = smoothstep(0.0, 0.16, reach - r);
    let soot = (1.0 - smoothstep(0.35, 1.0, r + 0.25 * n)) * 0.78;
    let thick = clamp((reach - r) * 2.2, 0.0, 1.0);
    // Thick slag stays hot longest, in its cracks.
    let hot = clamp(heat * (0.20 + 0.85 * thick) + (heat * 0.45) * (1.0 - smoothstep(0.0, 0.16, abs(n - 0.5))), 0.0, 1.0);
    let cover = max(body * 0.94, soot) * alpha;
    let char0 = vec3<f32>(0.010, 0.007, 0.006) + vec3<f32>(0.02, 0.016, 0.014) * n * body;
    return vec4<f32>(char0 * cover + emberHeat(hot) * body * alpha * smoothstep(0.0, 0.12, heat), cover);
  }
  // The strike itself: a ragged star, two frames of it.
  let b = atan2(p.y, p.x + 0.00001);
  let rays = emberNoise(vec3<f32>(cos(b) * 4.0 + s, sin(b) * 4.0, s));
  let star = clamp(1.0 - r / (0.30 + 0.75 * rays * rays), 0.0, 1.0);
  return vec4<f32>(emberHeat(0.45 + 0.60 * star) * star * alpha * 1.5, 0.0);
}`;
