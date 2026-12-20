// src/lab/sdf-zombie/webgpu/explosion/envelopes.ts
//
// Sample the fireball, rising smoke, expanding ring, flame licks and light intensity over time.

export function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

/** GLSL-style smoothstep on scalars, so the envelopes below are plain
 *  arithmetic the tests can reason about. */
export function smoothstep01(e0: number, e1: number, x: number): number {
  if (e1 === e0) return x < e0 ? 0 : 1;
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
}

/** One fire billboard's state at local age `u` (0..1). */
export interface FireSample {
  /** 0..1 brightness — fast ignition, slower burn-out. */
  intensity: number;
  /** Radius multiplier applied to the billboard's base half-size. */
  radius: number;
  /** Upward travel, in units of the burst half-height. */
  rise: number;
  /** Vertical stretch — the "bloom then stretch upward" half of the brief. */
  stretchY: number;
  /**
   * Vertical squash of the billboard, 0..1. 1 for the NECK (a column, taller
   * than wide); the CAP role is the one that flattens, which is what makes the
   * silhouette a mushroom rather than a ball with a tail.
   */
  flatten: number;
  /**
   * HORIZONTAL SPREAD multiplier, 0..1 — the term that used to be the same
   * number as the vertical one and made a ball.
   *
   * The fire is the plume's NECK: it flares outward at ignition (the blast's
   * own ground burst) and then CONVERGES, so the column rising out of the
   * crater is narrower than the crater rather than a self-similar sphere
   * growing in every direction at once.
   */
  flare: number;
}

/**
 * The fire envelope. `u` is the billboard's own LOCAL age: the per-billboard
 * stagger (`delay`/`span`, drawn at spawn) is applied by the caller, which is
 * what stops fourteen billboards pulsing as one.
 *
 * Shape: a hard ignition over the first ~12% (a burst reads as a FLASH, not a
 * fade-in), then a burn-out complete by u = 1. The radius only ever grows,
 * and the stretch and the rise both ramp in later — so the same billboard
 * starts as a hot ball and ends as a lick of flame.
 *
 * THE RISE ENDS AT `plumeNeckH`. `radius` still grows, but this layer is a
 * COLUMN under the cap: if it kept climbing past the cap's own height the
 * silhouette would be a sphere again, which is the shape this replaced.
 */
export function fireEnvelope(u: number, plumeNeckH = 1.35): FireSample {
  const t = clamp01(u);
  return {
    intensity: smoothstep01(0, 0.06, t) * (1 - smoothstep01(0.3, 1, t)),
    radius: 0.35 + 0.62 * Math.sqrt(t),
    // The knob IS the height the neck tops out at (t = 1), so the silhouette
    // is stated in the tuning rather than deduced from a curve and a clamp.
    rise: plumeNeckH * Math.pow(t, 1.5),
    stretchY: 1 + 0.95 * t,
    // A column, not a cap: this role never flattens.
    flatten: 1,
    // 1.15 at ignition (the crater flare) collapsing to 0.3: the neck.
    flare: 1.15 - 0.85 * smoothstep01(0.05, 0.55, t),
  };
}

/**
 * The fire that rides the CAP — the hot top of a mushroom.
 *
 * WHY FIRE NEEDS A ROLE AT ALL. Measured against the `?explosionfx=atlas`
 * reference, a burst whose fire is ALL neck and whose smoke is all cap comes
 * out bottom-heavy: the fire converges into a bright column at the crater while
 * the only thing up top is smoke at `?fxsmoke`'s opacity, which is a DIM layer
 * on purpose (the owner cut it so the gibs stay visible). The reference's mass
 * sits high — its top quarter of changed pixels outweighs its bottom quarter by
 * an order of magnitude — and no amount of envelope tuning reaches that without
 * a bright layer up there. So a share of the fire billboards take this
 * envelope instead: they climb to the cap, roll outward, and flatten.
 */
export function capFireEnvelope(u: number, capTopH = 2.0, capFlatten = 0.55): FireSample {
  const t = clamp01(u);
  return {
    // Slower to light than the neck — the cap forms after the column — and it
    // HOLDS: a cloud that has stopped burning reads as the top of the plume.
    intensity: smoothstep01(0.05, 0.35, t) * (1 - smoothstep01(0.55, 1, t)),
    radius: 0.5 + 0.85 * Math.sqrt(t),
    rise: capTopH * Math.pow(t, 0.65),
    // Stretched on the way up, then flattened as it rolls out.
    stretchY: 1 + 0.5 * t,
    flatten: 1 - (1 - capFlatten) * smoothstep01(0.35, 0.9, t),
    // The cap rolls OUTWARD rather than converging: this is the term that
    // separates the two roles.
    flare: 0.45 + 0.85 * smoothstep01(0.1, 0.6, t),
  };
}

/** One smoke billboard's state at local age `u` (0..1). */
export interface SmokeSample {
  /** 0..1 opacity — the density the material multiplies into coverage. */
  density: number;
  radius: number;
  rise: number;
  /** 0..1 self-illumination from the fireball the smoke was born in. */
  glow: number;
  /** Horizontal spread multiplier, 0..1 — the cap's outward roll. */
  flare: number;
  /** Vertical squash of the billboard, 0..1 — 1 is round, `capFlatten` is the
   *  end of life. THIS is the term the shape lives in: everything else in both
   *  envelopes is `stretchY >= 1`, i.e. taller than wide, which cannot be a
   *  mushroom however it is tuned. */
  flatten: number;
}

/**
 * The smoke envelope. Slower and further-travelling than fire by design: the
 * caller staggers smoke to spawn LATE (delay 0.2–0.55 of the burst), so the
 * column is still climbing when the fire is already out. `glow` decays four
 * times faster than the density — smoke is briefly lit from inside and is then
 * just dark.
 *
 * The smoke is the CAP, so its radius PLATEAUS rather than growing without
 * bound: `t^0.5` reaches 87% of its total in the first quarter and then barely
 * moves, which is a cloud that has finished rolling outward. Its rise ENDS at
 * `plumeCapH`, which must be above `plumeNeckH` — the gap between the two is
 * the stem, and it is the whole silhouette.
 */
export function smokeEnvelope(u: number, plumeCapH = 2.0, capFlatten = 0.55): SmokeSample {
  const t = clamp01(u);
  return {
    density: smoothstep01(0.02, 0.3, t) * (1 - smoothstep01(0.45, 1, t)),
    radius: 0.5 + 1.15 * Math.sqrt(t),
    // Same rule as the neck: the knob is the height at the end of life. The
    // EXPONENT is what differs — 0.7 climbs early and then crawls, which is a
    // cloud that has nearly finished rising while the fire under it is still
    // burning.
    rise: plumeCapH * Math.pow(t, 0.7),
    glow: 1 - smoothstep01(0, 0.45, t),
    // The cap rolls OUTWARD over its first half and then holds: 0.3 -> 1.
    flare: 0.3 + 0.7 * smoothstep01(0.1, 0.5, t),
    // Flattening follows the flare, so the widening and the squashing are one
    // read rather than two.
    flatten: 1 - (1 - capFlatten) * smoothstep01(0.3, 0.9, t),
  };
}

/** One shockwave ring's state at local age `u` (0..1). */
export interface RingSample {
  radiusM: number;
  alpha: number;
}

/**
 * The shockwave front. The front DECELERATES (`ease` is a fast-out curve, so
 * most of the radius is gained in the first third) and the fade is steeper
 * than the growth: a blast front that lingers reads as a smoke ring, which is
 * the wrong effect.
 */
export function ringEnvelope(
  u: number, startRadiusM: number, speedMps: number, lifeSec: number,
): RingSample {
  const t = clamp01(u);
  const ease = 1 - Math.pow(1 - t, 2.2);
  return {
    radiusM: startRadiusM + speedMps * lifeSec * ease,
    alpha: Math.pow(1 - t, 1.6),
  };
}

/** One fire lick's state at local age `u` (0..1). Distances are in half-heights from the burst's centre line. */
export interface LickSample {
  /** How far out the lick's head is. */
  head: number;
  /** How far out its tail is: the distance between them is its length. */
  tail: number;
  /** Half its width, across the lick. */
  width: number;
  /** Height above where it set off, so it lifts off the floor as it dies. */
  rise: number;
  /** 0..1 heat. */
  intensity: number;
}

/**
 * THE FRONT THAT REACHES THE BODY. Measured (.lab-tmp/blast-gib, 2026-10-29): a body gibs within about 2.1 m of its
 * surface and the swap lands at about 100 ms, while the fireball stays within about 1.3 m through that window. So at
 * 1.5-2.3 m nothing visibly crosses from the blast to the body that comes apart. Refraction cannot be that link either:
 * it is invisible against a dark or flat wall.
 *
 * The head is a fast-out curve that spends 42% of the life reaching `reachH`: about 100 ms at the shipped 0.24 s. The
 * tail sits at the core while the head runs, then catches up, so a lick starts as a tongue attached to the fireball and
 * ends as a thinning streak out at the body, and is gone by about 0.22 s. It never adds to the plume's silhouette: nothing of
 * it outlives the flash the plume comes out of.
 */
export function lickEnvelope(u: number, reachH = 2.5): LickSample {
  const t = clamp01(u);
  const run = clamp01(t / 0.42);
  return {
    head: reachH * (1 - (1 - run) * (1 - run) * (1 - run)),
    // 0.5, not more: at 0.74 the tails tore loose and six separate little fireballs hung in the air for 50 ms (the
    // 2.0 m strip, 2026-11-01). A tongue that dies still reaching back toward the burst reads as the same explosion.
    tail: reachH * 0.5 * smoothstep01(0.15, 0.9, t),
    // Thin. At 0.2-0.33 half-heights the six merged into a low wide slab of fire, the look ringReachH records the owner
    // rejecting; at this width they stay six tongues with the dark room between them.
    width: 0.12 + 0.07 * smoothstep01(0, 0.4, t),
    rise: 0.3 * t * t,
    intensity: smoothstep01(0, 0.05, t) * (1 - smoothstep01(0.36, 0.92, t)),
  };
}

/** What `coreIgnition` adds to one core billboard at this burst age. */
export interface CoreIgnition {
  /** The envelope's intensity may not fall below this. */
  intensityFloor: number;
  /** Nor its radius below this. */
  radiusFloor: number;
  /** Heat multiplier on top. */
  heatGain: number;
}

/**
 * THE FIRE ON THE HIT FRAME. In SECONDS of burst age, not of a billboard's local age, because it is timed against the
 * gib swap rather than the plume. The shipped fire takes `delay` (up to 78 ms at fxlife 1.55) plus `smoothstep(0,
 * .06, t)` (another 84 ms) to light and is still small when it does, so its bright mass peaks after the swap. A core
 * billboard is lit in two frames at most of its later size and holds until the gib has landed, then hands back: from
 * 0.32 s every term below is neutral, so the plume that follows is the plume: same quads, same end of life, within
 * about 2 cm of where they were (a billboard's local age is ahead by up to its old delay).
 */
export function coreIgnition(ageSec: number): CoreIgnition {
  const on = smoothstep01(0, 0.033, ageSec);
  const hold = 1 - smoothstep01(0.1, 0.32, ageSec);
  return { intensityFloor: on * hold, radiusFloor: 0.72 * hold, heatGain: 1 + 0.3 * hold };
}

/** The dynamic-light envelope: a near-instant spike, then a fall. */
export function lightEnvelope(u: number): number {
  const t = clamp01(u);
  return smoothstep01(0, 0.05, t) * Math.pow(1 - t, 2.2);
}
