// src/lab/sdf-zombie/webgpu/dream-lit.ts
//
// Contrast curve controls for the Solo studio lighting preview.

export const litControls = [
  ['exposure', 'Beam EV', -2, 1.5, 0],
  ['shadows', 'Shadows', .25, 1.10, .88],
  ['pivot', 'Midpoint', .30, .75, .545],
  ['highlights', 'Highlights', 1.10, 1.80, 1.33],
  ['edge', 'Beam edge', 0, 1.75, 1],
  ['gloss', 'Wet shine', 0, 2, 1],
  ['ambient', 'Room fill', 0, 2, 1],
] as const;

export type LitCurve = Record<typeof litControls[number][0], number>;

export function litCurve(saved?: unknown): LitCurve {
  const curve = {} as LitCurve;
  for (const [key, , min, max, initial] of litControls) {
    const value = saved && typeof saved === 'object' ? (saved as Partial<LitCurve>)[key] : undefined;
    curve[key] = typeof value === 'number' && Number.isFinite(value)
      ? Math.max(min, Math.min(max, value)) : initial;
  }
  return curve;
}

// Matches the two vec4s at the end of Frame. Apply EV only to direct light.
export function packLitCurve(out: Float32Array, offset: number, curve: LitCurve) {
  out[offset] = curve.shadows;
  out[offset + 1] = curve.pivot;
  out[offset + 2] = curve.highlights;
  out[offset + 3] = curve.edge;
  out[offset + 4] = 2 ** curve.exposure;
  out[offset + 5] = curve.ambient;
  out[offset + 6] = curve.gloss;
  out[offset + 7] = 0;
}
