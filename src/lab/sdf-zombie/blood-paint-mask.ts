// The old stain mask as a blood paint brush: a pure port of sbMask and a bank of its sprites, renderer-free.
// Spec docs/superpowers/specs/2026-12-09-blood-paint-design.md, "Revision 2026-12-10: bake the old look". A TypeScript
// port of `sbMask` and the old thickness profile in webgpu/surface-blood.wgsl.ts, same hash and constants, plus a bank
// of pre-rasterised sprites (one per seed bucket and look) that stamping samples instead of evaluating twelve
// satellites per texel. Same formula as sbMask, but this runs in f64 where the shader ran f32 (the hash's
// sin(x) x 43758 amplifies the difference), so a splat is not identical to the old stain of the same seed.
//
// Frame: p in [-1, 1]^2 is the old decal's uv, x along the stamp's dir over `width`, y across over `height`.
import type { StampLook } from './blood-spatter';

/** sbHash: fract(sin(x * 78.233 + 11.7) * 43758.5453). */
export function sbHash(x: number): number {
  const n = Math.sin(x * 78.233 + 11.7) * 43758.5453;
  return n - Math.floor(n);
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

/** sbMask: coverage 0..1 of the old stain at p (ragged rim at 0.47, twelve seeded satellites and fingers, and with
 *  `smear` 1 the smear body). */
export function sbMask(px: number, py: number, seed: number, smear: number): number {
  const angle = Math.atan2(py, px);
  const rim = 0.47 + 0.06 * Math.sin(angle * 5 + seed * 30) + 0.05 * Math.sin(angle * 9 - seed * 17) + 0.025 * Math.sin(angle * 17);
  let coverage = 1 - smoothstep(rim - 0.015, rim + 0.015, Math.hypot(px, py));
  for (let i = 0; i < 12; i++) {
    const h = sbHash(seed * 117 + i * 3.7);
    const a = h * 6.283185;
    const r = 0.54 + sbHash(h * 101) * 0.31;
    const cx = Math.cos(a) * r, cy = Math.sin(a) * r;
    const radius = 0.022 + sbHash(h * 91) * 0.047;
    coverage = Math.max(coverage, 1 - smoothstep(radius * 0.75, radius, Math.hypot(px - cx, py - cy)));
    const cl = Math.hypot(cx, cy);
    const along = (px * cx + py * cy) / cl;
    const across = Math.abs(px * -Math.sin(a) + py * Math.cos(a));
    const finger = (1 - smoothstep(0.01, 0.035, across)) * smoothstep(0.30, 0.4, along) * (1 - smoothstep(0.48, 0.60, along));
    coverage = Math.max(coverage, finger * 0.9);
  }
  const streak = 0.7 + 0.3 * Math.sin(py * 109 + seed * 20 + Math.sin(px * 7));
  const smearBody = (1 - smoothstep(0.50, 0.85, Math.abs(px)))
    * (1 - smoothstep(0.20 * streak, 0.29 * streak, Math.abs(py + 0.025 * Math.sin(px * 9))));
  return coverage + (Math.max(smearBody, coverage * 0.35) - coverage) * smear;
}

/** The old thickness profile (sbSurface): 1 - |p * (1, mix(1, 2, smear))| * 1.7, clamped to 0..1. */
export function sbThickness(px: number, py: number, smear: number): number {
  return Math.min(1, Math.max(0, 1 - Math.hypot(px, py * (1 + smear)) * 1.7));
}

/** What a stamp bakes into R (0..1): coverage x (0.55 + 0.45 x thickness). The paint shader reads coverage back as
 *  clamp(R / 0.55, 0, 1) and thickness as (R - 0.55) / 0.45, clamped. */
export function maskValue(px: number, py: number, seed: number, look: StampLook): number {
  const smear = look === 'smear' ? 1 : 0;
  return sbMask(px, py, seed, smear) * (0.55 + 0.45 * sbThickness(px, py, smear));
}

/** |p| past which the mask is empty: satellites reach 0.85 + 0.069, the smear body (0.85, 0.315); the sprites'
 *  bilinear filter adds up to a texel more. Stamping scans only inside this ellipse. */
export const MASK_REACH = 0.94;

/** Seed buckets per look, and each sprite's N x N texels over p in [-1, 1]^2. */
export const MASK_BANK = { buckets: 16, size: 128 } as const;

export interface MaskSprite { seed: number; look: StampLook; size: number; data: Float32Array }
const bank = new Map<number, MaskSprite>();

/** The seed a bucket's sprite is drawn with (its centre). */
export function bucketSeed(seed: number): number {
  const b = Math.min(MASK_BANK.buckets - 1, Math.max(0, Math.floor(seed * MASK_BANK.buckets)));
  return (b + 0.5) / MASK_BANK.buckets;
}

/** maskValue over a sprite's texel centres, with the seed's twelve satellites worked out once and each skipped where
 *  it cannot reach (the same arithmetic as sbMask where it does; a test holds them equal). */
export function rasteriseMask(seed: number, look: StampLook, N: number): Float32Array {
  const job = maskRows(seed, look, N);
  job.rows(0, N);
  return job.data;
}

/** rasteriseMask a band of rows at a time (the frame-sliced warm-up): rows(y0, y1) fills rows y0 <= y < y1. */
export function maskRows(seed: number, look: StampLook, N: number): { data: Float32Array; rows(y0: number, y1: number): void } {
  const smear = look === 'smear' ? 1 : 0, data = new Float32Array(N * N);
  const cx: number[] = [], cy: number[] = [], cl: number[] = [], rad: number[] = [], sn: number[] = [], cs: number[] = [];
  for (let i = 0; i < 12; i++) {
    const h = sbHash(seed * 117 + i * 3.7), a = h * 6.283185, r = 0.54 + sbHash(h * 101) * 0.31;
    cx.push(Math.cos(a) * r); cy.push(Math.sin(a) * r); cl.push(Math.hypot(Math.cos(a) * r, Math.sin(a) * r));
    rad.push(0.022 + sbHash(h * 91) * 0.047); sn.push(Math.sin(a)); cs.push(Math.cos(a));
  }
  const reach2 = 0.92 * 0.92; // the mask is exactly 0 past 0.919 (MASK_REACH's comment)
  const rows = (y0: number, y1: number) => { for (let y = y0; y < Math.min(N, y1); y++) {
    const py = -1 + ((y + 0.5) * 2) / N;
    for (let x = 0; x < N; x++) {
      const px = -1 + ((x + 0.5) * 2) / N, d2 = px * px + py * py;
      if (d2 > reach2) continue;
      const angle = Math.atan2(py, px), d = Math.sqrt(d2);
      const rim = 0.47 + 0.06 * Math.sin(angle * 5 + seed * 30) + 0.05 * Math.sin(angle * 9 - seed * 17) + 0.025 * Math.sin(angle * 17);
      let coverage = 1 - smoothstep(rim - 0.015, rim + 0.015, d);
      for (let i = 0; i < 12; i++) {
        const dx = px - cx[i]!, dy = py - cy[i]!;
        if (dx * dx + dy * dy < rad[i]! * rad[i]!) coverage = Math.max(coverage, 1 - smoothstep(rad[i]! * 0.75, rad[i]!, Math.hypot(dx, dy)));
        const along = (px * cx[i]! + py * cy[i]!) / cl[i]!;
        if (along <= 0.30 || along >= 0.60) continue;
        const across = Math.abs(px * -sn[i]! + py * cs[i]!);
        if (across >= 0.035) continue;
        coverage = Math.max(coverage, (1 - smoothstep(0.01, 0.035, across)) * smoothstep(0.30, 0.4, along) * (1 - smoothstep(0.48, 0.60, along)) * 0.9);
      }
      let m = coverage;
      if (smear) {
        const streak = 0.7 + 0.3 * Math.sin(py * 109 + seed * 20 + Math.sin(px * 7));
        const smearBody = (1 - smoothstep(0.50, 0.85, Math.abs(px)))
          * (1 - smoothstep(0.20 * streak, 0.29 * streak, Math.abs(py + 0.025 * Math.sin(px * 9))));
        m = coverage + (Math.max(smearBody, coverage * 0.35) - coverage);
      }
      data[y * N + x] = m * (0.55 + 0.45 * sbThickness(px, py, smear));
    }
  } };
  return { data, rows };
}

/** The sprite for a stamp's seed and look, rasterised at first use. */
export function maskSprite(seed: number, look: StampLook): MaskSprite {
  const s = bucketSeed(seed), key = Math.round(s * MASK_BANK.buckets * 2) + (look === 'smear' ? 1 : 0);
  let sprite = bank.get(key);
  if (!sprite) {
    sprite = { seed: s, look, size: MASK_BANK.size, data: rasteriseMask(s, look, MASK_BANK.size) };
    bank.set(key, sprite);
  }
  return sprite;
}


/** The sprite for (seed, look) built a row at a time within `budgetMs` (at least one row a call), registered in the
 *  bank when whole; null if the bank already has it. step() returns true when it is done. */
export function maskSpriteJob(seed: number, look: StampLook): { step(budgetMs: number, now: () => number): boolean } | null {
  const s = bucketSeed(seed), key = Math.round(s * MASK_BANK.buckets * 2) + (look === 'smear' ? 1 : 0);
  if (bank.has(key)) return null;
  const N = MASK_BANK.size, job = maskRows(s, look, N);
  let y = 0;
  return {
    step(budgetMs, now) {
      const t0 = now();
      do { job.rows(y, y + 1); y++; } while (y < N && now() - t0 < budgetMs);
      if (y < N) return false;
      // a stamp may have built it meanwhile (maskSprite): keep that one
      if (!bank.has(key)) bank.set(key, { seed: s, look, size: N, data: job.data });
      return true;
    },
  };
}

/** How many sprites have been rasterised (the bank fills at first use). */
export const maskBankSize = (): number => bank.size;

/** Bilinear sample of a sprite at p (0 outside [-1, 1]^2; edge texels clamp inside it). */
export function sampleSprite(sprite: MaskSprite, px: number, py: number): number {
  if (px < -1 || px > 1 || py < -1 || py > 1) return 0;
  const N = sprite.size, d = sprite.data;
  const fx = Math.min(N - 1, Math.max(0, (px + 1) * 0.5 * N - 0.5)), fy = Math.min(N - 1, Math.max(0, (py + 1) * 0.5 * N - 0.5));
  const x0 = Math.floor(fx), y0 = Math.floor(fy), x1 = Math.min(N - 1, x0 + 1), y1 = Math.min(N - 1, y0 + 1);
  const tx = fx - x0, ty = fy - y0, r0 = y0 * N, r1 = y1 * N;
  const top = d[r0 + x0]! + (d[r0 + x1]! - d[r0 + x0]!) * tx;
  const bot = d[r1 + x0]! + (d[r1 + x1]! - d[r1 + x0]!) * tx;
  return top + (bot - top) * ty;
}
