// src/lab/sdf-zombie/webgpu/fire-sky.wgsl.ts
//
// THE BURNING SKY over an open sector (LevelDef.dome 'hellfire'), hand-written WGSL: a wall of flame standing all round the
// horizon and tearing off into the dark overhead, after the PSX game's fire skies. Noise is taken in 3D on the cylinder
// round the viewer, so nothing seams. `dir` is the unit view ray, `t` seconds. Linear HDR: the roots feed the bloom.

export const FIRE_SKY_HASH = /* wgsl */ `fn fsHash(p: vec3<f32>) -> f32 {
  let q = fract(p * vec3<f32>(0.1031, 0.1030, 0.0973));
  let r = q + dot(q, q.yxz + 33.33);
  return fract((r.x + r.y) * r.z);
}`;

export const FIRE_SKY_NOISE = /* wgsl */ `fn fsNoise(p: vec3<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  let a = mix(mix(fsHash(i), fsHash(i + vec3<f32>(1.0, 0.0, 0.0)), u.x), mix(fsHash(i + vec3<f32>(0.0, 1.0, 0.0)), fsHash(i + vec3<f32>(1.0, 1.0, 0.0)), u.x), u.y);
  let b = mix(mix(fsHash(i + vec3<f32>(0.0, 0.0, 1.0)), fsHash(i + vec3<f32>(1.0, 0.0, 1.0)), u.x), mix(fsHash(i + vec3<f32>(0.0, 1.0, 1.0)), fsHash(i + vec3<f32>(1.0, 1.0, 1.0)), u.x), u.y);
  return mix(a, b, u.z);
}`;

export const FIRE_SKY = /* wgsl */ `fn fireSky(dir: vec3<f32>, t: f32) -> vec3<f32> {
  let flat2 = normalize(dir.xz + vec2<f32>(1e-5, 0.0));
  let up = atan2(max(dir.y, 0.0), length(dir.xz)) / 1.5707963;
  // Tongues narrow and quicken as they rise; the ring closes toward the zenith, so its noise coarsens there.
  let ring = flat2 * (7.0 - 4.5 * up);
  let sway = fsNoise(vec3<f32>(ring.x * 0.6, up * 3.0 - t * 0.35, ring.y * 0.6)) - 0.5;
  let q = vec3<f32>(ring.x + sway * 1.6, up * 5.5 - t * 0.9, ring.y - sway * 1.6);
  let n = fsNoise(q) * 0.5 + fsNoise(q * vec3<f32>(2.1, 1.7, 2.1) - vec3<f32>(0.0, t * 0.8, 0.0)) * 0.3
    + fsNoise(q * vec3<f32>(4.3, 3.1, 4.3) - vec3<f32>(0.0, t * 1.7, 0.0)) * 0.2;
  let reach = 0.55 + 0.35 * fsNoise(vec3<f32>(flat2.x * 2.2, t * 0.12, flat2.y * 2.2));
  let heat = clamp((n - 0.5) * 2.6 + 0.62 - up / reach, 0.0, 1.0);
  let smoke = fsNoise(vec3<f32>(dir.x * 3.0, dir.y * 3.0 - t * 0.12, dir.z * 3.0));
  var col = vec3<f32>(0.010, 0.002, 0.002) + vec3<f32>(0.07, 0.006, 0.003) * smoke * smoke;
  col = mix(col, vec3<f32>(0.20, 0.010, 0.003), smoothstep(0.02, 0.30, heat));
  col = mix(col, vec3<f32>(0.62, 0.075, 0.006), smoothstep(0.26, 0.60, heat));
  col = mix(col, vec3<f32>(0.95, 0.28, 0.030), smoothstep(0.58, 0.88, heat));
  return mix(col, vec3<f32>(1.25, 0.62, 0.14), smoothstep(0.86, 1.0, heat));
}`;
