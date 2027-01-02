// src/lab/sdf-zombie/webgpu/wall-debris.wgsl.ts
//
// Wall debris drawing: chunks, sparks and dust. Each piece's record (wall-debris.ts) holds its whole flight; the vertex
// shader finds where it is `now` (the world clock). chunkAt(), dustAt() and sparkAt() there are the same arithmetic: change both.
// Light is worked out at the vertices: chunks are flat-shaded and a puff is one soft ball. All shapes are original.
import { DUST_DRAG, DUST_START, GRAVITY, SPARK_DRAG, STREAK_SEC } from '../wall-debris';
import { wgslFloat as f } from './blood-sheet.wgsl';

/** One light on a point p facing n. `wrap` 0: a hard face; 1: light soaks right round (dust). The lanes are
 *  debris-lights.ts's, the falloff level-tier.ts levelIrradiance's. */
export const WD_LIGHT_WGSL = /* wgsl */ `fn wdLight(p: vec3<f32>, n: vec3<f32>, wrap: f32, a: vec4<f32>, b: vec4<f32>, c: vec4<f32>) -> vec3<f32> {
  let far = a.w > 0.0;
  let to = select(a.xyz, a.xyz - p, far);
  let d = max(length(to), 1e-3);
  let l = to / d;
  var k = max((dot(n, l) + wrap) / (1.0 + wrap), 0.0) / (1.0 + wrap);
  if (far) {
    k *= 1.0 / max(pow(d, a.w), 0.01);
    if (b.w > 0.0) { let q = d / b.w; let r = clamp(1.0 - q * q * q * q, 0.0, 1.0); k *= r * r; }
    let outer = floor(c.w);
    let inner = (c.w - outer) / 0.999;
    if (outer > -1500.0) { k *= smoothstep(outer * 0.001, max(inner, outer * 0.001 + 1e-4), -dot(l, c.xyz)); }
  }
  return b.xyz * k;
}`;

/** part 0: a chunk's own shape at this vertex. 1: its normal. A stone, or a slab's plate (style + SLAB), no two cut alike. */
export const WD_SHAPE_WGSL = /* wgsl */ `fn wdShape(stone: vec3<f32>, stoneN: vec3<f32>, plate: vec3<f32>, plateN: vec3<f32>, seed: f32, style: f32, part: i32) -> vec3<f32> {
  if (fract(style) < 0.1) { return select(stoneN, stone, part == 0); }
  if (part == 1) { return plateN; }
  let cut = vec2<f32>(sin(seed * 77.0), cos(seed * 131.0)) * 0.45;
  return vec3<f32>(plate.x * (1.0 + cut.x * plate.z), plate.y, plate.z * (1.0 + cut.y * plate.x));
}`;

/** part 0: a chunk vertex in the world. 1: its normal. p, n: the unit shape's. */
export const WD_CHUNK_WGSL = /* wgsl */ `fn wdChunk(p: vec3<f32>, n: vec3<f32>, a: vec4<f32>, b: vec4<f32>, c: vec4<f32>, d: vec4<f32>, e: vec4<f32>, now: f32, part: i32) -> vec3<f32> {
  let t = max(now - a.w, 0.0);
  let t1 = min(t, b.w);
  let s = clamp(t - b.w, 0.0, c.w);
  let all = max(c.w, 1e-4);
  let slide = s - s * s / (2.0 * all);
  var at = a.xyz + b.xyz * t1 + vec3<f32>(c.x * slide, c.y * s, c.z * slide);
  at.y -= ${f(GRAVITY / 2)} * (t1 * t1 + s * s);
  // Turned about its own axis by what is left of its spin: none once it rests, so it lies flat, yawed by its seed.
  let turn = d.w * (b.w - t1 + (all - s) * (all - s) / (2.0 * all));
  let yaw = e.w * 40.0;
  let cy = cos(yaw); let sy = sin(yaw);
  let size = max(e.xyz, vec3<f32>(1e-6));
  var v = select(n / size, p * e.xyz, part == 0);
  v = vec3<f32>(v.x * cy + v.z * sy, v.y, v.z * cy - v.x * sy);
  let ct = cos(turn); let st = sin(turn);
  v = v * ct + cross(d.xyz, v) * st + d.xyz * dot(d.xyz, v) * (1.0 - ct);
  return select(normalize(v), at + v, part == 0);
}`;

export const WD_HASH_WGSL = /* wgsl */ `fn wdHash(p: vec2<f32>) -> f32 {
  var q = fract(vec3<f32>(p.x, p.y, p.x) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}`;
export const WD_NOISE_WGSL = /* wgsl */ `fn wdNoise(p: vec2<f32>) -> f32 {
  let i = floor(p);
  let g = p - i;
  let s = g * g * (vec2<f32>(3.0) - 2.0 * g);
  return mix(mix(wdHash(i), wdHash(i + vec2<f32>(1.0, 0.0)), s.x), mix(wdHash(i + vec2<f32>(0.0, 1.0)), wdHash(i + vec2<f32>(1.0, 1.0)), s.x), s.y);
}`;

/** A chunk's colour. \`local\`: the point on the unit stone. tint: its colour, style (wall-debris.ts WALL_BREAKS). Broken
 *  stone is pale, with a face or two of the wall's old skin; metal is smooth with bright torn faces; wood has grain. */
export const WD_STONE_WGSL = /* wgsl */ `fn wdStone(local: vec3<f32>, face: f32, seed: f32, light: vec3<f32>, tint: vec4<f32>, fog: vec4<f32>) -> vec3<f32> {
  let tone = wdHash(vec2<f32>(face * 7.3, seed * 311.0));
  let q = local * 9.0 + vec3<f32>(seed * 50.0);
  let grain = wdNoise(q.xy + q.zz * 0.7) * 0.6 + wdNoise(q.yz * 2.7 + q.xx) * 0.4;
  var look = (select(0.95, 0.55, tone > 0.72) + 0.25 * tone) * (0.72 + 0.5 * grain);
  let slab = fract(tint.w) > 0.1;
  // A slab: the wall's old face on one side, the rest pale, rough and pitted where it tore.
  if (slab && tint.w < 0.5) {
    let pits = smoothstep(0.25, 0.5, wdNoise(q.xz * 1.9 + q.yy * 3.0));
    let torn = (0.5 + 0.7 * pits) * (0.9 + 0.9 * grain);
    // The old face has flaked off round the rim and in patches, with a dark lip where it ends.
    let flake = length(local.xz) * 1.5 + wdNoise(local.xz * 7.0 + seed * 70.0) * 0.75 + wdNoise(local.xz * 21.0 + seed * 30.0) * 0.25;
    let old = (0.42 + 0.3 * grain) * (1.0 - 0.5 * smoothstep(0.82, 0.95, flake));
    look = select(torn, mix(old, torn * 0.72, smoothstep(0.93, 1.02, flake)), face < 3.5);
  }
  if (tint.w > 2.5) { look = 0.75 + 0.5 * tone; }
  else if (tint.w > 1.5) { look = (0.55 + 0.9 * wdNoise(vec2<f32>(local.x * 2.5 + seed * 40.0, (local.y + local.z) * 26.0 + seed * 90.0))) * (0.8 + 0.5 * tone); }
  else if (tint.w > 0.5) { look = select(0.55, 2.4, tone > 0.6) * (0.9 + 0.2 * grain); }
  let albedo = tint.xyz * look;
  return mix(albedo * light / 3.14159265, fog.xyz, clamp(fog.w, 0.0, 1.0));
}`;

/** A puff at \`now\`: its middle and radius. Nothing (radius 0) outside its life. */
export const WD_PUFF_WGSL = /* wgsl */ `fn wdPuff(a: vec4<f32>, b: vec4<f32>, now: f32, life: f32) -> vec4<f32> {
  let t = now - a.w;
  let u = t / life;
  if (b.w <= 0.0 || u < 0.0 || u >= 1.0) { return vec4<f32>(a.xyz, 0.0); }
  let back = 1.0 - u;
  return vec4<f32>(a.xyz + b.xyz * (1.0 - exp(-${f(DUST_DRAG)} * t)) / ${f(DUST_DRAG)}, b.w * mix(${f(DUST_START)}, 1.0, 1.0 - back * back * back));
}`;

/** A puff's pixel: colour, coverage. at: -1..1 across it. */
export const WD_DUST_WGSL = /* wgsl */ `fn wdDust(at: vec2<f32>, seed: f32, share: f32, u: f32, light: vec3<f32>, dust: vec3<f32>, opacity: f32, eyeM: f32, fog: vec4<f32>) -> vec4<f32> {
  let r = length(at);
  // The quad's corners, a fifth of it, and dust at the eye: nothing to work out.
  if (r >= 1.0 || eyeM <= 0.4) { return vec4<f32>(0.0); }
  // Lumps that roll outwards as it swells, and eat it away from the rim as it thins.
  let q = at * mix(2.6, 1.9, u) + vec2<f32>(seed * 91.0, seed * 37.0);
  let roll = vec2<f32>(wdNoise(q * 1.1 + vec2<f32>(0.0, u * 1.2)), wdNoise(q * 1.1 + vec2<f32>(17.0, -u * 1.2)));
  let lump = wdNoise(q + roll * 1.6) * 0.55 + wdNoise(q * 2.3 + roll * 2.2) * 0.3 + wdNoise(q * 5.1 + roll * 3.0) * 0.15;
  let body = 1.0 - smoothstep(0.15, 1.0, r + (lump - 0.5) * 0.75);
  let eaten = smoothstep(0.0, 0.5, body - u * (0.75 - lump * 0.6));
  let age = min(1.0, u / 0.04) * pow(1.0 - u, 1.4);
  let alpha = opacity * share * age * eaten * (1.0 - smoothstep(0.8, 1.0, r)) * smoothstep(0.4, 2.0, eyeM);
  let rgb = dust * light / 3.14159265 * (0.3 + 1.6 * lump);
  return vec4<f32>(mix(rgb, fog.xyz, clamp(fog.w, 0.0, 1.0)), alpha);
}`;

/** One vertex of a spark's streak: world position, then (part 1) how hot it is, how far it is from the eye.
 *  corner: -1..1 across it, 0..1 from its head to its tail. */
export const WD_SPARK_WGSL = /* wgsl */ `fn wdSpark(corner: vec2<f32>, a: vec4<f32>, b: vec4<f32>, now: f32, eye: vec3<f32>, part: i32) -> vec4<f32> {
  let t = now - a.w;
  if (b.w <= 0.0 || t < 0.0 || t >= b.w) { return vec4<f32>(a.xyz, 0.0); }
  let t0 = max(t - ${f(STREAK_SEC)}, 0.0);
  let head = a.xyz + b.xyz * (1.0 - exp(-${f(SPARK_DRAG)} * t)) / ${f(SPARK_DRAG)} - vec3<f32>(0.0, ${f(GRAVITY / 2)} * t * t, 0.0);
  let tail = a.xyz + b.xyz * (1.0 - exp(-${f(SPARK_DRAG)} * t0)) / ${f(SPARK_DRAG)} - vec3<f32>(0.0, ${f(GRAVITY / 2)} * t0 * t0, 0.0);
  let p = mix(head, tail, corner.y);
  let away = distance(p, eye);
  if (part == 1) { let u = t / b.w; return vec4<f32>(1.0 - u, away, 0.0, 0.0); }
  // Never thinner than about a pixel, or far sparks would flicker.
  let wide = max(0.0035, away * 0.0015);
  let along = head - tail + vec3<f32>(0.0, 1e-5, 0.0);
  let side = normalize(cross(along, eye - p) + vec3<f32>(1e-7, 0.0, 0.0));
  // The head is rounded out by its own width, so a spark seen end on is still a point.
  let out = normalize(along) * wide * (1.0 - 2.0 * corner.y);
  return vec4<f32>(p + side * corner.x * wide * mix(1.0, 0.35, corner.y) + out, 1.0);
}`;

/** Yellow-white when it leaves, orange, then a dull red. Light to add. */
export const WD_GLOW_WGSL = /* wgsl */ `fn wdGlow(corner: vec2<f32>, heat: f32, away: f32) -> vec3<f32> {
  let core = 1.0 - smoothstep(0.35, 1.0, abs(corner.x));
  let hot = mix(vec3<f32>(0.9, 0.12, 0.02), vec3<f32>(2.6, 1.35, 0.45), smoothstep(0.0, 0.6, heat));
  return (hot + vec3<f32>(1.6, 1.5, 1.2) * smoothstep(0.65, 1.0, heat)) * core * (1.0 - 0.85 * corner.y) * smoothstep(0.0, 0.12, heat) * smoothstep(0.15, 0.5, away);
}`;
