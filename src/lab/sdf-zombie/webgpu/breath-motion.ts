// src/lab/sdf-zombie/webgpu/breath-motion.ts
//
// BREATHING: how far a living piece of level art is swollen, as a pure function of sim time.
// Asleep it breathes slowly. Woken (its cell is opened) it stops dead, takes one long breath in,
// and from then on breathes faster and deeper. Pure: no three.js, no DOM.

export const BREATH = {
  /** One breath asleep and awake, s. */
  asleepS: 6.2, awakeS: 3.1,
  /** How full an ordinary breath is, 0..1 of the piece's own reach. */
  asleepFull: 0.6, awakeFull: 0.85,
  /** Woken: no breath at all for this long, then the long one in. */
  heldS: 2.6, gaspS: 1.1,
} as const;

const smooth = (k: number) => { const x = Math.min(1, Math.max(0, k)); return x * x * (3 - 2 * x); };

/** One breath, k 0..1: in over the first 40 %, a slow sigh out, then a rest. Starts and ends empty. */
export function breathWave(k: number): number {
  const x = ((k % 1) + 1) % 1;
  return x < 0.4 ? smooth(x / 0.4) : 1 - smooth((x - 0.4) / 0.45);
}

/** How full it is, 0..1, at sim time `t`; `wokenAt` is when it was woken (null: asleep). */
export function breathAt(t: number, wokenAt: number | null): number {
  const asleep = (at: number) => breathWave(at / BREATH.asleepS) * BREATH.asleepFull;
  if (wokenAt === null || t < wokenAt) return asleep(t);
  const since = t - wokenAt, held = asleep(wokenAt);
  if (since < BREATH.heldS) return held;
  const gasp = (since - BREATH.heldS) / BREATH.gaspS;
  if (gasp < 1) return held + (1 - held) * smooth(gasp);
  // Out from the full gasp (the wave's top is at 0.4), and on at the waking pace.
  const k = 0.4 + (since - BREATH.heldS - BREATH.gaspS) / BREATH.awakeS;
  return breathWave(k) * (k < 1 ? 1 : BREATH.awakeFull);
}
