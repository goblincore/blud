// src/lab/sdf-zombie/webgpu/two-phase.wgsl.ts
//
// Packs alternate checker squares into one compute dispatch and reconstructs the other half for T16.
import { GAME_GRAPHICS } from './game-graphics';
import { renderComparison } from './reprojection';

export const LIVE_SAMPLING = GAME_GRAPHICS || renderComparison(globalThis.location?.search ?? '');
export type CharacterSampling = 'original' | 'adaptive' | 'two' | 'selective' | 'hybrid' | 'tiered';

// The dispatch origin is block aligned (even). A negative phase keeps the original dense mapping.
export const TWO_PHASE_PIXEL = /* wgsl */ `fn phasePixel(
  origin: vec2<f32>, cell: vec2<f32>, phase: f32
) -> vec2<f32> {
  let row = origin.y + cell.y;
  let odd = f32((i32(row) + i32(phase)) & 1);
  return origin + vec2<f32>(select(cell.x, cell.x * 2.0 + odd, phase >= 0.0), cell.y);
}`;

export const TWO_PHASE_SKIP = /* wgsl */ `fn phaseSkip(p: vec2<f32>, phase: f32) -> bool {
  return phase >= 0.0 && ((i32(p.x) + i32(p.y)) & 1) != i32(phase);
}`;

// No jitter. The previous frame shot every missing square. Use its colour only
// where projecting the current surface back agrees with the stored depth.
export const TWO_PHASE_RESOLVE = /* wgsl */ `fn resolveHalf(
  cur: texture_2d<f32>, hist: texture_2d<f32>, p: vec2<i32>, phase: vec4<f32>,
  invVP: mat4x4<f32>, oldVP: mat4x4<f32>, nearFar: vec2<f32>
) -> vec4<f32> {
  let empty = vec4<f32>(0.0, 0.0, 0.0, 1.0);
  if (((p.x + p.y) & 1) == i32(phase.x)) {
    let ray = textureLoad(cur, p, 0);
    return select(empty, ray, ray.w < 1.0);
  }

  // Only the four cardinal neighbours have current rays. Do not clamp an
  // out-of-bounds tap onto the missing square, including along a cropped rect.
  let size = vec2<i32>(textureDimensions(cur, 0));
  var directions = array<vec2<i32>, 4>(vec2<i32>(-1,0),vec2<i32>(1,0),vec2<i32>(0,-1),vec2<i32>(0,1));
  var taps: array<vec4<f32>, 4>;
  var nearest = 1.0;
  var count = 0;
  var valid = 0;
  for (var i = 0; i < 4; i++) {
    let q = p + directions[i];
    taps[i] = empty;
    if (any(q < vec2<i32>(0)) || any(q >= size)) { continue; }
    valid++;
    let tap = textureLoad(cur, q, 0);
    taps[i] = tap;
    if (tap.w < 1.0) { count++; nearest = min(nearest, tap.w); }
  }
  if (count == 0) { return empty; }
  var lo = vec3<f32>(1e9);
  var hi = vec3<f32>(-1e9);
  var sum = vec3<f32>(0.0);
  var n = 0.0;
  var depth = 0.0;
  for (var i = 0; i < 4; i++) {
    let tap = taps[i];
    if (tap.w >= 1.0 || tap.w - nearest > 0.055 * (1.0 - nearest) + 0.0001) { continue; }
    lo = min(lo, tap.xyz);
    hi = max(hi, tap.xyz);
    sum += tap.xyz;
    depth += tap.w;
    n += 1.0;
  }
  let z = depth / n;
  let spatial = sum / n;
  if (phase.w < 0.5) {
    let uv = (vec2<f32>(p) + 0.5) / vec2<f32>(size);
    let ndc = vec2<f32>(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0);
    let clip = oldVP * (invVP * vec4<f32>(ndc, z, 1.0));
    if (clip.w > 0.0) {
      let prev = clip.xyz / clip.w;
      let pos = (prev.xy * vec2<f32>(0.5, -0.5) + 0.5) * vec2<f32>(size);
      if (all(pos >= vec2<f32>(0.0)) && all(pos < vec2<f32>(size))) {
        let old = textureLoad(hist, vec2<i32>(pos), 0);
        let motion = length(pos - vec2<f32>(p) - 0.5);
        if (old.w >= 1.0 && count * 2 <= valid && motion < 0.5) { return empty; }
        let span = nearFar.y - nearFar.x;
        let metres = nearFar.x * nearFar.y;
        let expected = metres / (nearFar.y - prev.z * span);
        let stored = metres / (nearFar.y - old.w * span);
        if (old.w < 1.0 && abs(stored - expected) < 0.025 + 0.03 * expected) {
          // Keep fine stationary detail. Reduce history at colour changes and in motion.
          let change = abs(old.xyz - spatial) / (0.08 + abs(old.xyz) + abs(spatial));
          let risk = smoothstep(0.2, 0.7, max(change.x, max(change.y, change.z)));
          let weight = max(risk, smoothstep(0.2, 2.0, motion));
          let memory = mix(old.xyz, clamp(old.xyz, lo, hi), weight);
          return vec4<f32>(mix(memory, spatial, 0.8 * weight), z);
        }
      }
    }
  }
  return select(empty, vec4<f32>(spatial, z), count * 2 >= valid);
}`;
