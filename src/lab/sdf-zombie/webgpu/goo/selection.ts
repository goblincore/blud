// src/lab/sdf-zombie/webgpu/goo/selection.ts
//
// Rank projected particles, fade old splats and assign independent blood streams to packed channels.

// -------------------------------------------------------------------------
// PERF LEVERS (close-up task 4, 2026-09-04). Three sync-side seams plus one
// composite-side seam, every one DEFAULT-OFF: the shipped path must be
// pixel-identical, and the bench (scripts/goo-*.mjs) flips them per leg.
// The decision code is exported PURE so the off-state equivalence and the
// selection logic are testable without a GPU.
// -------------------------------------------------------------------------

/**
 * Projected radius of a world-space half-extent, in texels of a target
 * `targetH` texels tall, at view distance `viewDist`.
 *
 * This is the PROJECTED size test the sim's own size cannot make:
 * `mistMaxSize` routes small droplets to the billboard view, but a quad's
 * on-screen size also shrinks with DISTANCE — a trail droplet at 9 m is
 * sub-texel in the half-res density buffer no matter what its sim size is.
 * Below ~1 density texel a quad cannot fuse into a surface (the whole point
 * of the density field is overlap), so under the minTexel lever it is
 * skipped: fragment cost for nothing.
 */
export function projectedTexelRadius(
  worldHalfExtent: number, viewDist: number, tanHalfFovY: number, targetH: number,
): number {
  if (!(viewDist > 1e-6) || targetH < 1) return Infinity;
  const pxPerWorld = targetH / (2 * viewDist * tanHalfFovY);
  return worldHalfExtent * pxPerWorld;
}

/**
 * Splat fade weight for the DENSITY field (close-up task 4 item 3). Splats
 * are persistent BY DESIGN (256 ring, `push`+`shift`), so their density
 * contribution accumulates across a firefight forever. This fades the OLDEST
 * `fadeTail` ranks, and ONLY once the ring has actually accumulated past
 * them: while the ring holds no more than `fadeTail` splats nothing fades at
 * all (a young pool must not thin — the pools are a feature; it is the
 * ring-saturated ACCUMULATION that costs). The billboard splat itself is
 * untouched — the floor still reads bloody; only the goo density thins.
 * `fadeTail <= 0` = off, weight 1 everywhere (the shipped state).
 *
 * Ring POSITION stands in for age because `Splat` carries no timestamp and
 * blood-sim.ts is not ours to change: `shift()` makes index 0 the oldest,
 * so recency rank is derivable in the consumer for free.
 */
export function splatDensityWeight(
  rankFromNewest: number, total: number, fadeTail: number,
): number {
  if (fadeTail <= 0 || total <= fadeTail) return 1;
  const full = total - fadeTail; // newest ranks that stay full weight (> 0)
  if (rankFromNewest <= full) return 1;
  const t = (rankFromNewest - full) / fadeTail;
  return 1 - t * t * (3 - 2 * t); // 1 - smoothstep(0,1,t)
}

/**
 * Fill `out[0..count)` with candidate indices ordered by projected area,
 * largest first (ties broken by index ascending, so a deterministic scene
 * gives a deterministic frame). Returns `out`. This is the area-priority
 * lever's core: at the `maxParticles` cap the current fill order is droplet
 * insertion order, so a far-away trail can displace the burst in the
 * player's face — ranking by projected area keeps what actually covers
 * screen. Splats compete in the same pool, which also fixes their silent
 * starvation at the cap (they were filled AFTER droplets, so a full droplet
 * roster erased every pool from the density field).
 */
export function orderIndicesByAreaDesc(
  areas: ArrayLike<number>, count: number, out: number[],
): number[] {
  out.length = count;
  for (let i = 0; i < count; i++) out[i] = i;
  // Array#sort is stable, so equal areas keep collection order (index asc).
  return out.sort((a, b) => (areas[b]! - areas[a]!) || (a - b));
}

// -------------------------------------------------------------------------
// PER-STREAM FUSION (blood-per-stream spike, 2026-09-18)
//
// The stream-blind density field is one additive buffer: two independent
// wounds near each other SUM, cross one global threshold, and invent a shape
// neither spray produced (the crossing fixture's butterfly). The fix is to
// keep the accumulation per SOURCE and only let a pixel's own dominant stream
// decide whether it is goo. Droplets already carry a stable `stream` id
// (blood-sim.ts), so the layer can partition them.
//
// Channels are packed into the RGB of ONE extra density target — a small,
// FIXED number, because screen-space density passes are fill-bound: the
// per-stream field costs exactly one more density pass and one more blur
// chain, not one per wound. Two streams get a dedicated channel each; every
// further stream shares the third. `max(channels)` then means "does the
// pixel's strongest single stream clear the threshold", which is per-channel
// thresholding without a per-channel pass.
// -------------------------------------------------------------------------

/** Packed density channels: `GOO_STREAM_DEDICATED` dedicated + one shared. */
export const GOO_STREAM_CHANNELS = 3;
/** Streams with their own channel; the rest fall back to the shared one. */
export const GOO_STREAM_DEDICATED = 2;
/** Overflow / untagged / pool channel (the colour target's BLUE). */
export const GOO_STREAM_SHARED_CHANNEL = GOO_STREAM_CHANNELS - 1;

/**
 * The channel a droplet's stream splats into, assigning dedicated channels on
 * first sight and falling back to the shared one once they are taken. PURE
 * given `assignment`; callers clear the map once per sync so the assignment is
 * rebuilt for the frame's actual droplet order (channels are scratch storage,
 * recomputed every frame — a reassignment between frames is invisible because
 * the whole field is, too).
 *
 * `undefined` (untagged lab bursts / old fixtures) is deliberately the shared
 * channel: guessing a source from proximity is exactly the bug this exists to
 * avoid.
 */
export function streamChannelFor(
  stream: number | undefined, assignment: Map<number, number>,
): number {
  if (stream === undefined) return GOO_STREAM_SHARED_CHANNEL;
  const existing = assignment.get(stream);
  if (existing !== undefined) return existing;
  if (assignment.size < GOO_STREAM_DEDICATED) {
    const ch = assignment.size;
    assignment.set(stream, ch);
    return ch;
  }
  return GOO_STREAM_SHARED_CHANNEL;
}

/**
 * Optional launch fuse ramp: a stream's density is scaled from `minFactor` at
 * age 0 up to 1 at `rampSec`, so a packed launch pulse ramps in over its first
 * few frames instead of fusing the whole cluster at once (the saturated
 * ring/torus). `rampSec <= 0` (the default) is off and returns exactly 1.
 */
export function streamFusionRamp(age: number, rampSec: number, minFactor = 0.35): number {
  if (!(rampSec > 0)) return 1;
  if (!(age > 0)) return minFactor;
  if (age >= rampSec) return 1;
  const t = age / rampSec;
  const s = t * t * (3 - 2 * t); // smoothstep
  return minFactor + (1 - minFactor) * s;
}
