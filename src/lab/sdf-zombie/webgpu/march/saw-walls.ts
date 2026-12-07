// src/lab/sdf-zombie/webgpu/march/saw-walls.ts
//
// THE SAW'S WALLS (spec docs/superpowers/specs/2026-12-06-chainsaw-design.md section 4, "the sawn look"; milestone 2b).
// A chainsaw's cut (damage.ts Wound.sawn, flags bit 7) wears splayed lips: on each side of the kerf a thin wall of
// flesh rises from the lip line, leans out, curls and breaks into fingers along the cut. It is the crown spike's wall
// (crown-flag.ts) EXTRUDED along the slot instead of revolved round a crater: the same 2-D profile in (out from the
// kerf, up from the old skin), with the cut's along coordinate in place of the angle. Taller toward the +along end
// (the end the chain runs to: game-chainsaw.ts orders the segment), fluttering while the wound is live (flags bit 8).
//
//   (absent)     on: sawn cuts wear the walls;
//   ?saw=plain   off: every generator here returns '' and the shader text is byte-identical to the text before this
//                module existed (the march golden), the same contract as crown-flag.ts;
//   ?sawage=<s>  stills only: pin every wall's age to s seconds (a frozen page does not age its wounds).
//
// No CPU mirror of the field: traces and hits ignore the walls, as they ignore a crown. The shading (two-sided
// normal, the wound's deep colour, the stain) is the crown's, shared through WALL_SHADE_MODE.
import { CROWN_MODE, CROWN_STAIN, type CrownMode } from './crown-flag';

const search = (): string => {
  try {
    return (globalThis as { location?: { search?: string } }).location?.search ?? '';
  } catch {
    return '';
  }
};

export function sawWallsOn(q: string): boolean {
  return new URLSearchParams(q).get('saw') !== 'plain';
}

export function sawAgeOverride(q: string): number | null {
  const v = new URLSearchParams(q).get('sawage');
  const n = v === null ? NaN : Number(v);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

export const SAW_WALLS: boolean = sawWallsOn(search());
export const SAW_AGE: number | null = sawAgeOverride(search());

/** What the crown's shading hooks (crownMask, crownColour, the normal's fallback, the relief's flap rule) compile for:
 *  the crown's own mode, or, with only the saw's walls on, any non-off mode (their text depends only on off / not). */
export const WALL_SHADE_MODE: CrownMode = CROWN_MODE !== 'off' ? CROWN_MODE : SAW_WALLS ? 'splash' : 'off';

/** The wall's shape, in KERFS (the cut's half-width at the skin) unless said. */
export const SAW_WALL = {
  height: 1.2, petalLo: 0.35, lobeFreq: 0.9, fingerFreq: 2.4,
  flare: 0.55, curl: 0.45, root: 1.1,
  thickBase: 0.30, thickTip: 0.12, blend: 0.06,
  entrySide: 1.5, otherPart: 0.8,
  throwBias: 0.25, flutter: 0.10, flutterHz: 14,
  lipschitz: 0.7,
} as const;

/** The rise and settle on the wound's age (the crown's CROWN_MOTION, slower: a saw chews, it does not splash). */
export const SAW_WALL_MOTION = { rise: 0.12, peak: 1.3, settle: 0.25, wobble: 0.28 } as const;

/** The height multiplier at `age` seconds (mirrors the WGSL in sawWall). */
export function sawWallGrowth(age: number): number {
  const m = SAW_WALL_MOTION;
  const x = Math.min(Math.max(age / m.rise, 0), 1);
  const grow = x * x * (3 - 2 * x);
  const tau = Math.max(age - m.rise, 0);
  return grow * (1 + (m.peak - 1) * Math.exp(-tau / m.settle) * Math.cos(2 * Math.PI * tau / m.wobble));
}

/** The tallest a wall can stand above the old skin (m): rest height at its peak, the throw end, a flutter crest. */
export function sawWallPeakHeight(kerf: number): number {
  const w = SAW_WALL;
  return kerf * w.height * SAW_WALL_MOTION.peak * (1 + w.throwBias) * (1 + w.flutter);
}

/** How far from the cut's anchor (m) a wall can reach: along to the slot's end, out to the tip's lean and curl plus
 *  thickness and blend, up to the peak height plus thickness. The march's per-wound reach for a cut is 2 half-lengths
 *  (fields/wounds.wgsl.ts); a test pins the margin. */
export function sawWallReach(halfLen: number, kerf: number): number {
  const w = SAW_WALL, h = sawWallPeakHeight(kerf);
  const out = kerf * (w.root + w.thickBase + 4 * w.blend) + h * (w.flare + w.curl);
  const up = h + kerf * w.thickBase;
  return Math.hypot(halfLen, out, up);
}

/** Re-exported so the splice sites need one import. */
export { CROWN_STAIN as SAW_STAIN };
