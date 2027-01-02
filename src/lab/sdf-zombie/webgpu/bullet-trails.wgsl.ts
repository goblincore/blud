// src/lab/sdf-zombie/webgpu/bullet-trails.wgsl.ts
//
// Bullet trail drawing: a tube laid along each trail's nodes (vertex), and the bend it puts in what stands behind it
// (fragment). The table's layout is bullet-trails.ts pack(): one row a trail, 16 nodes of (xyz, age), then
// (node count, strength, seed, width), then (origin, 0).

export const BT_HASH_WGSL = /* wgsl */ `fn btHash(x: f32) -> f32 { return fract(sin(x * 91.3458 + 3.17) * 47453.5453); }`;

/** Smooth noise along a line, -1..1. */
export const BT_NOISE_WGSL = /* wgsl */ `fn btNoise(x: f32, seed: f32) -> f32 {
  let i = floor(x);
  let f = x - i;
  let k = seed * 57.0;
  return mix(btHash(i + k), btHash(i + 1.0 + k), f * f * (3.0 - 2.0 * f)) * 2.0 - 1.0;
}`;

/** One property of a tube vertex. turn, along: 0..1 round and along the tube. cfg: radius at the head, at the tail.
 *  part 0: world position, age. 1: outward normal, metres from the origin (shrunk by the trail's width, which spreads its ripples). 2: direction of flight, strength. */
export const BT_VERTEX_WGSL = /* wgsl */ `fn btVertex(table: texture_2d<f32>, row: i32, turn: f32, along: f32, cfg: vec2<f32>, part: i32) -> vec4<f32> {
  let info = textureLoad(table, vec2<i32>(16, row), 0);
  let n = i32(info.x + 0.5);
  // No trail in this row: every vertex in one place, so nothing is drawn.
  if (n < 2) { return vec4<f32>(0.0); }
  let at = clamp(along, 0.0, 1.0) * f32(n - 1);
  let k = min(i32(floor(at)), n - 2);
  let a = textureLoad(table, vec2<i32>(k, row), 0);
  let b = textureLoad(table, vec2<i32>(k + 1, row), 0);
  let p = mix(a, b, at - f32(k));
  // One direction for the whole tube (a round flies almost straight), so its sides never twist.
  let first = textureLoad(table, vec2<i32>(0, row), 0).xyz;
  let last = textureLoad(table, vec2<i32>(n - 1, row), 0).xyz;
  let t = normalize(last - first + vec3<f32>(0.0, 0.0, 1e-6));
  let origin = textureLoad(table, vec2<i32>(17, row), 0).xyz;
  if (part == 2) { return vec4<f32>(t, info.y); }
  let up = select(vec3<f32>(0.0, 1.0, 0.0), vec3<f32>(1.0, 0.0, 0.0), abs(t.y) > 0.9);
  let u = normalize(cross(up, t));
  let v = cross(t, u);
  let angle = turn * 6.2831853;
  let out = u * cos(angle) + v * sin(angle);
  if (part == 1) { return vec4<f32>(out, distance(p.xyz, origin) / max(info.w, 1.0) + max(info.w - 1.0, 0.0) * 0.5); }
  return vec4<f32>(p.xyz + out * mix(cfg.x, cfg.y, sqrt(clamp(p.w, 0.0, 1.0))) * info.w, p.w);
}`;

/** xy: how far (m, in view space) the air shifts what is behind this point. z: how much it lightens it. w: light it adds.
 *  cfg: bend (m), ripple spacing (m), shade, intensity. */
export const BT_BEND_WGSL = /* wgsl */ `fn btBend(world: vec3<f32>, nIn: vec3<f32>, tIn: vec3<f32>, eye: vec3<f32>, view: mat4x4<f32>,
  age: f32, dist: f32, strength: f32, seed: f32, cfg: vec4<f32>, sheen: f32) -> vec4<f32> {
  let n = normalize(nIn);
  let t = normalize(tIn);
  let toEye = eye - world;
  let depth = length(toEye);
  // How squarely the eye looks at this side of the tube, seen across the flight: 0 at its outline, so the bend has no
  // edge, and still 1 inside it when the eye looks along it.
  let across = toEye - t * dot(toEye, t);
  let face = abs(dot(n, across)) / max(length(across), 1e-4);
  let soft = face * face * (3.0 - 2.0 * face);
  // Ripples: fixed rings in the air, unevenly spaced, drifting apart a little as they age. Each size goes when it is
  // finer than the pixels can hold.
  // They lean, and lean differently along the trail: even, upright rings looked like a hose.
  let lean = 0.45 * btNoise(dist * 1.3, seed + 0.2) * n.y + 0.35 * btNoise(dist * 2.3, seed + 0.6) * dot(n, cross(t, vec3<f32>(0.0, 1.0, 0.0)));
  let wander = 1.5 * btNoise(dist * 1.9, seed) + 0.6 * btNoise(dist * 5.3, seed + 0.4) + lean;
  let x = dist / max(cfg.y, 0.01) + wander;
  let w = fwidth(dist) / max(cfg.y, 0.01);
  let fine = (1.0 - smoothstep(0.25, 0.6, w)) * (0.5 + 0.5 * btNoise(dist * 1.6, seed + 0.8));
  let broad = 1.0 - smoothstep(0.25, 0.6, w * 0.22);
  let wave = sin(6.2831853 * x) * fine + 0.6 * sin(6.2831853 * x * 0.22 + seed * 40.0) * broad;
  let slope = cos(6.2831853 * x) * fine;
  // It builds up over the first metre, so the tube has no visible end.
  let fade = pow(clamp(1.0 - age, 0.0, 1.0), 1.4) * smoothstep(0.6, 1.4, depth) * smoothstep(0.0, 1.2, dist) * strength * cfg.w;
  let nv = (view * vec4<f32>(n, 0.0)).xy;
  let tv = (view * vec4<f32>(t, 0.0)).xy;
  let push = nv * (0.45 + 0.55 * wave) + tv * slope * 0.6;
  // Crests catch light on the tube's upper side; a little all along its edge keeps the line of flight readable.
  let crest = max(slope * 0.6 + wave * 0.4, 0.0);
  let edge = face * (1.0 - face) * 4.0;
  let lit = (crest * crest * soft * (0.7 + 0.3 * n.y) + 0.25 * edge) * fade * sheen;
  return vec4<f32>(push * soft * fade * cfg.x, (slope * 0.7 + wave * 0.3) * soft * fade * cfg.z, lit);
}`;

/** That shift on screen: metres at this depth, through the projection. Screen v runs down. */
export const BT_UV_WGSL = /* wgsl */ `fn btUv(uv: vec2<f32>, bend: vec4<f32>, viewZ: f32, proj: mat4x4<f32>) -> vec2<f32> {
  let s = 0.5 / max(-viewZ, 0.1);
  return clamp(uv + vec2<f32>(bend.x * proj[0][0], -bend.y * proj[1][1]) * s, vec2<f32>(0.001), vec2<f32>(0.999));
}`;

/** The shifted place on screen, unless something nearer than the trail stands there: then the pixel itself, so an
 *  edge in front never smears. Depths are linear, 0..1. */
export const BT_KEEP_WGSL = /* wgsl */ `fn btKeep(uv: vec2<f32>, shifted: vec2<f32>, there: f32, here: f32) -> vec2<f32> {
  return select(shifted, uv, there < here);
}`;

/** x: how much vapour there is here, 0..1, a dense core thinning to nothing at the trail's outline and with age. y: how much of the
 *  bent picture covers what is drawn already. Both fall to 0 at the outline, so crossing trails melt together like smoke. */
export const BT_HAZE_WGSL = /* wgsl */ `fn btHaze(world: vec3<f32>, nIn: vec3<f32>, tIn: vec3<f32>, eye: vec3<f32>, age: f32, dist: f32, strength: f32, seed: f32, haze: f32) -> vec2<f32> {
  let t = normalize(tIn);
  let toEye = eye - world;
  let across = toEye - t * dot(toEye, t);
  let face = abs(dot(normalize(nIn), across)) / max(length(across), 1e-4);
  let wisps = 0.8 + 0.2 * btNoise(dist * 2.1, seed + 0.3);
  let fade = pow(clamp(1.0 - age, 0.0, 1.0), 1.1) * smoothstep(0.6, 1.4, length(toEye)) * smoothstep(0.0, 1.2, dist);
  return clamp(vec2<f32>(haze * face * face * face * wisps * smoothstep(0.0, 0.2, strength), 1.3 * face * face * strength) * fade, vec2<f32>(0.0), vec2<f32>(0.95, 0.8));
}`;

/** The vapour is lit by guess: paler than what it hides, and never quite black. Where it is thick the ripples calm down. */
export const BT_SHADE_WGSL = /* wgsl */ `fn btShade(behind: vec3<f32>, bend: vec4<f32>, haze: vec2<f32>) -> vec4<f32> {
  let pale = vec3<f32>(0.9, 0.96, 1.0) * (dot(behind, vec3<f32>(0.3, 0.5, 0.2)) * 2.1 + 0.2);
  let ripple = max(0.0, 1.0 + bend.z * (1.0 - 0.6 * haze.x));
  let air = behind * ripple + vec3<f32>(0.86, 0.94, 1.0) * bend.w;
  let cover = 1.0 - (1.0 - haze.x) * (1.0 - haze.y);
  return vec4<f32>(mix(air, pale * ripple, haze.x / max(cover, 1e-4)), cover);
}`;
