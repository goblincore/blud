// src/lab/sdf-zombie/webgpu/dream-lit.ts
//
// Contrast curve controls for the Solo studio lighting preview.

export const litControls = [
  ['darkening', 'Darkening', 0, 4, 2.1],
  ['brightening', 'Brightening', 0, 4, 4],
  ['exposure', 'Beam EV', -2, 1.5, -.38],
  ['shadows', 'Shadows', .25, 1.10, .58],
  ['pivot', 'Midpoint', .30, .75, .400],
  ['highlights', 'Highlights', 1.10, 1.80, 1.33],
  ['edge', 'Beam edge', 0, 1.75, .46],
  ['gloss', 'Wet shine', 0, 2, .69],
  ['redEV', 'Blood EV', -2, 3, .85],
  ['blood', 'Wet blood', 0, 2, .70],
  ['ambient', 'Room fill', 0, 2, 2],
] as const;

export type LitCurve = Record<typeof litControls[number][0], number>;

export function litCurve(saved?: unknown): LitCurve {
  const curve = {} as LitCurve;
  const stored = saved && typeof saved === 'object' ? saved as Record<string, unknown> : {};
  // Older profiles had one strength for both directions.
  const legacy = stored.strength;
  for (const [key, , min, max, initial] of litControls) {
    const value = stored[key] ?? (key === 'darkening' || key === 'brightening' ? legacy : undefined);
    curve[key] = typeof value === 'number' && Number.isFinite(value)
      ? Math.max(min, Math.min(max, value)) : initial;
  }
  return curve;
}

// Reuse the padding beside the two vec3s in the flashlight block.
export function packNeuralStrengths(out: Float32Array, offset: number, curve: LitCurve) {
  out[offset + 3] = curve.darkening;
  out[offset + 7] = curve.brightening;
}

// Matches Frame.curve, trim and bloodGain. Both EV controls affect direct light.
export function packLitCurve(out: Float32Array, offset: number, curve: LitCurve, hybrid = false) {
  out[offset] = curve.shadows;
  out[offset + 1] = curve.pivot;
  out[offset + 2] = curve.highlights;
  out[offset + 3] = curve.edge;
  out[offset + 4] = 2 ** curve.exposure;
  out[offset + 5] = curve.ambient;
  out[offset + 6] = curve.gloss;
  out[offset + 7] = curve.blood;
  out[offset + 8] = 2 ** curve.redEV;
  out[offset + 9] = Number(hybrid);
}
