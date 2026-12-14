// src/lab/sdf-zombie/webgpu/adaptive-checker.wgsl.ts
//
// Selects the experimental adaptive checker reconstruction for the forward SDF layer.
export function adaptiveCheckerMode(search: string): number {
  const params = new URLSearchParams(search);
  if (!params.has('accum') || params.get('accum') === '0' || params.get('accumchecker') !== '1') return 0;
  if (params.get('accumadaptive') === '2' && params.get('accummotion') === '0' &&
      params.get('accumsplit') === '0' && params.get('marchcompute') !== '0') return 2;
  return params.get('accumadaptive') === '1' ? 1 : 0;
}

export const ADAPTIVE_CHECKER = adaptiveCheckerMode(globalThis.location?.search ?? '');

// The opposite subpixel is halfway between the four neighbouring jittered samples.
// Test the same footprint in the compute gate and the resolve, including at image boundaries.
// One extra ray per selected cell. At close range, 1 - clip depth approximates near / distance.
export const CHECKER_REFRESH_WGSL = /* wgsl */ `fn refreshCell(
  primary: texture_2d<f32>,
  cell: vec2<i32>,
  offset: vec2<f32>
) -> f32 {
  if (offset.x == 0.0) { return 1.0; }
  let hi = vec2<i32>(textureDimensions(primary, 0)) - vec2<i32>(1);
  let q = clamp(cell + vec2<i32>(offset), vec2<i32>(0), hi);
  let a = textureLoad(primary, cell, 0).w;
  let b = textureLoad(primary, vec2<i32>(q.x, cell.y), 0).w;
  let c = textureLoad(primary, vec2<i32>(cell.x, q.y), 0).w;
  let d = textureLoad(primary, q, 0).w;
  let front = min(min(a, b), min(c, d));
  let back = max(max(a, b), max(c, d));
  return select(0.0, 1.0, front < 1.0 && (back >= 1.0 || back - front > 0.10 * (1.0 - front)));
}`;
