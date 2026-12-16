// src/lab/sdf-zombie/webgpu/reprojection.ts
//
// Chooses the live presentation rate and rejects stale camera history for the opt-in rotation pass.
export function renderComparison(search: string): boolean {
  return import.meta.env?.DEV === true && new URLSearchParams(search).get('rendercompare') === '1';
}

export function displayRate(search: string): 0 | 30 | 60 {
  const rate = new URLSearchParams(search).get('reproject');
  return rate === '60' ? 60 : rate === '30' ? 30 : 0;
}

/** Never reuse a generated frame. Large look changes, stalls and teleports need new shading. */
export function canReproject(
  rate: number, elapsedMs: number, rotationRad: number, translation: number, projectionChanged: boolean,
): boolean {
  return !projectionChanged && elapsedMs > 0 && elapsedMs < 1.8 * (1000 / rate) &&
    rotationRad < 0.15 && translation < 0.5;
}
