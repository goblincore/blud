// src/lab/sdf-zombie/blood-sheet-shade.ts
//
// Blood sheet shading: the constants of the baked-sheet look and the CPU twin of webgpu/blood-sheet.wgsl.ts, renderer-free.
//
// THE LOOK (owner's reference, 2026-12-07): opaque saturated red, darker where the liquid is thick, one small
// tight highlight, and shadowed blood that is still red (a standing owner requirement). Keep this function and
// BLOOD_SHEET_SHADE_WGSL in step: every number both use is in BLOOD_SHEET_SHADE.
import type { Vec3 } from './types';

export const BLOOD_SHEET_SHADE = {
  /** Thin and thick blood colours, linear RGB. */
  thin: [0.62, 0.012, 0.02] as const,
  deep: [0.16, 0.003, 0.006] as const,
  /** Thickness (atlas B, 0..1) over which thin turns to deep. */
  thick0: 0.15,
  thick1: 0.9,
  /** Light that reaches every face, and the least the base colour is ever multiplied by. */
  ambient: 0.38,
  floor: 0.3,
  /** Highlight exponent and strength. */
  gloss: 90,
  spec: 0.55,
  /** Coverage (atlas A) cut: 0 below edge0, 1 above edge1. */
  edge0: 0.35,
  edge1: 0.6,
  /** Epsilon of the safe normalize (v / max(length(v), eps)) and the offset that keeps the half vector defined. */
  normalizeEps: 1e-5,
  halfEps: 1e-5,
  /** A falling sheet over a floor: metres above the floor over which its liquid fades out, so it ends at the
   *  floor in a gradient (where its marks appear) instead of a card sinking through a hard line. */
  floorBand: 0.07,
};

export interface BloodSheetShadeIn {
  /** The raw atlas texel, each channel 0..1: RG the card-space normal (0.5 = 0), B thickness, A coverage. */
  r: number;
  g: number;
  b: number;
  a: number;
  /** -1 for a mirrored card (flips the decoded normal's x), else 1. */
  mirrorSign: number;
  /** The card's unmirrored world axes. */
  right: Vec3;
  up: Vec3;
  /** Unit vectors toward the light and toward the eye, world space. */
  lightDir: Vec3;
  viewDir: Vec3;
  keyColor: Vec3;
  keyStrength: number;
}

const smooth = (a: number, b: number, x: number): number => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a: Vec3): Vec3 => { const l = Math.max(Math.hypot(a[0], a[1], a[2]), BLOOD_SHEET_SHADE.normalizeEps); return [a[0] / l, a[1] / l, a[2] / l]; };

export function bloodSheetShadeCpu(i: BloodSheetShadeIn): { rgb: [number, number, number]; alpha: number } {
  const S = BLOOD_SHEET_SHADE;
  const r = i.right, u = i.up;
  const nx = (i.r * 2 - 1) * i.mirrorSign;
  const ny = i.g * 2 - 1;
  const f: Vec3 = [r[1] * u[2] - r[2] * u[1], r[2] * u[0] - r[0] * u[2], r[0] * u[1] - r[1] * u[0]];
  const nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny));
  const n = unit([r[0] * nx + u[0] * ny + f[0] * nz, r[1] * nx + u[1] * ny + f[1] * nz, r[2] * nx + u[2] * ny + f[2] * nz]);
  const l = unit(i.lightDir), v = unit(i.viewDir);
  // The tiny offset keeps the half vector defined when the light is exactly behind the eye line; the WGSL adds the same.
  const h = unit([l[0] + v[0], l[1] + v[1] + S.halfEps, l[2] + v[2]]);
  const ndl = Math.max(0, dot(n, l));
  const k = smooth(S.thick0, S.thick1, i.b);
  const spec = Math.pow(Math.max(0, dot(n, h)), S.gloss) * S.spec;
  const rgb: [number, number, number] = [0, 0, 0];
  for (let c = 0; c < 3; c++) {
    const base = S.thin[c]! + (S.deep[c]! - S.thin[c]!) * k;
    const lit = base * (S.ambient + i.keyStrength * ndl) * i.keyColor[c]!;
    rgb[c] = Math.max(lit, base * S.floor) + i.keyColor[c]! * spec;
  }
  return { rgb, alpha: smooth(S.edge0, S.edge1, i.a) };
}

/** No floor: a height so far down that the fade is 1 everywhere (a finite f32, so the shader's subtraction is safe). */
export const BLOOD_SHEET_NO_FLOOR = -1e9;

/** The coverage multiplier of a fragment at world height `worldY` on a sheet whose floor is at `floorY`:
 *  0 at and under the floor, 1 from floorBand above it. The CPU twin of bloodSheetFloorFade. */
export function bloodSheetFloorFadeCpu(worldY: number, floorY: number): number {
  return smooth(0, BLOOD_SHEET_SHADE.floorBand, worldY - floorY);
}
