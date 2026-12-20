// src/lab/sdf-zombie/webgpu/explosion/tuning.ts
//
// Set explosion defaults, pool capacities and valid ranges for live tuning.

export interface ExplosionVfxTuning {
  /** Overall additive fire brightness multiplier. */ gain: number;
  /** Fireball half-height in metres for a 1.0-scale burst, times BurstVisual.heightM. */
  fireScale: number;
  /** Seconds the whole burst lasts. */ lifeSec: number;
  /** Number of fire billboards per burst. */ fireCount: number;
  /** Number of smoke billboards per burst. */ smokeCount: number;
  /** Number of ballistic embers per burst. */ emberCount: number;
  /** Shockwave ring speed (m/s) and its fade. */ ringSpeedMps: number;
  /** Peak dynamic-light intensity fed back to the caller (0 disables). */
  lightIntensity: number;
  /** Base seed for the per-burst LCG when spawn() gets no pinned seed. */
  seed: number;
  /** SMOKE opacity multiplier. 0 kills the normal-blended layer entirely
   *  (the smoke A/B); 1 is the authored density. */
  smokeOpacity: number;
  /** SHOCKWAVE ring alpha multiplier. 0 disables the ring. */
  ringOpacity: number;
  /**
   * THE PLUME'S TWO HEIGHTS, in half-heights above the burst's centre: where
   * the fire NECK tops out and where the smoke CAP does. These are what make a
   * mushroom instead of a ball — the neck's clamp is what stops the fire
   * growing into a sphere, and the gap between the two is the stem.
   *
   * They are the HEIGHT at the end of the layer's life, not a clamp on a
   * curve, so the silhouette is stated here rather than deduced from one.
   */
  plumeNeckH: number;
  plumeCapH: number;
  /**
   * How flat the smoke cap draws at the end of its life, as a fraction of the
   * cap's own horizontal size. 1 is a sphere; the owner's reference is a
   * mushroom, so the cap ends up WIDER THAN TALL — the one place this effect
   * is allowed to un-stretch, and the reason `stretchY` alone could never
   * produce the shape (it is >= 1 everywhere, i.e. everything is taller than
   * it is wide).
   */
  capFlatten: number;
  /**
   * EMBER speed in half-heights per second. Was absolute m/s (3.5-14.5, i.e.
   * sparks crossing ~4 m — about 11 half-heights — while the plume they came
   * out of is 2). Sparks that outrun their own explosion by 10x read as a
   * separate effect, so this now scales with the burst like everything else.
   */
  emberSpeedPerH: number;
  /**
   * How far the ground shockwave front may travel, in half-heights. The ring's
   * speed is a real m/s (9 by default) and its life is short, but nothing tied
   * its REACH to the burst: at the shipped size the front ran 4.2 m out of a
   * 0.84 m plume — twelve times the fireball it came from, a swept ring on the
   * far side of the room. Clamped so the front reads as the plume's own
   * pressure wave, still decelerating, still fading.
   */
  ringReachH: number;
  /**
   * THE PLUME A/B, 0..1. 1 is the mushroom; 0 is the round fireball this
   * effect used to be. It blends the three terms that ARE the shape — the
   * neck's convergence, the cap's outward roll, and the cap's flattening —
   * back to the constant 1.0 they were, and it blends the smoke's spawn
   * azimuth from the rim back to a uniform-in-the-ball draw.
   *
   * It exists because "is it a mushroom yet" is the owner's call and the only
   * honest way to make it is a switch between the two, in one boot, on the
   * same burst. The spawn DISTRIBUTION is deliberately included: shape here is
   * not only the envelopes — a uniform draw in the unit ball puts most
   * billboards near the centre whatever the envelopes do.
   */
  plumeMix: number;
  /**
   * Share of the FIRE billboards that take the CAP envelope instead of the
   * neck's, 0..1. 0 is fire-as-column-only (the bottom-heavy read the atlas
   * measurement rejects); 1 is every fire billboard riding the cap, which
   * leaves no column at all.
   */
  fireCapShare: number;
  /**
   * The CAP fire's flatness at the end of its life, 0..1 — the neck never
   * flattens; this is what stops the top of the plume being a sphere.
   */
  capFireFlatten: number;
  /**
   * CURL MOTION (explosion-curl task). How hard the SHARED divergence-free
   * curl volume (curl-volume-node.ts) domain-warps the fire and smoke noise
   * lookup, in noise-domain units. 0 is the game's default and contributes
   * EXACTLY zero — the pre-curl scrolling look, unchanged — so the new swirl
   * is opt-in; the spike page turns it on and the owner decides whether to
   * lift the game default. Bounds [0, 2]. The applied amplitude is budgeted by
   * `curlWarpGain` so that a tight `curlScale` cannot compress the lookup (the
   * straight-cross defect); at the shipped `curlScale` (18 m) the full value is
   * applied.
   */
  curlStrength: number;
  /**
   * World metres per curl-volume repeat: the shader samples the field at
   * `fragmentWorld / curlScale`. Smaller is more, tighter swirl cells (a
   * fireball is a few metres across, so ~2.5 reads as a rolling ball where the
   * flame cards' ~6 m body scale would be one cell). Only meaningful when
   * `curlStrength > 0`.
   *
   * IT ALSO SETS THE COMPRESSION BUDGET: the warp's spatial gradient grows as
   * `curlStrength / curlScale`, and once it compresses the noise lookup a
   * single fire billboard shows a straight cross. The measured clean bound is
   * `strength / curlScale <= CURL_WARP_SAFE_RATIO` (0.06), so the shipped 1.1
   * needs **18 m** — at 6 m the full strength still crossed (see the 2026-09-18
   * NOTES, second pass). Below that scale the applied amplitude is scaled down
   * with `curlScale` (`curlWarpGain`). Ship at 18.
   */
  curlScale: number;
  /**
   * SOFT-PARTICLE FADE distance in metres (soft-fade.ts): translucent fire and
   * smoke fade out as they approach the scene surface behind them, so the hard
   * straight cut where a quad meets the floor or a wall becomes a gradient.
   * 0 is the game's default and is fully inert (the identical frame). Bounds
   * [0, 2] metres.
   */
  softFade: number;
  /**
   * THE VISIBLE FRONT (`?blastfx=front`, blast-fx.ts): fire licks per burst that run out from the blast and reach
   * the gib radius as the body gibs, in the fire layer's spare slots, so fireCount + lickCount is capped at
   * maxFirePerBurst. 0 (the module's default) writes none and draws no rng, so a burst with them off is the old burst.
   */
  lickCount: number;
  /** Where a lick's head ends up, in half-heights. See lickEnvelope. */
  lickReachH: number;
  /** A lick's whole life in SECONDS, not a share of `lifeSec`: it is timed to the gib swap (about 100 ms), and `?fxlife`
   *  stretching the plume must not make it late. */
  lickLifeSec: number;
  /** `?blastfx=timing`: how many of the neck's billboards ignite with no stagger and carry coreIgnition. 0 = the old
   *  ignition; the rng sequence is the same either way, so the plume they join is the same plume. */
  coreIgnite: number;
}

export const EXPLOSION_VFX_TUNING: ExplosionVfxTuning = {
  gain: 1.35,
  fireScale: 1.0,
  lifeSec: 1.5,
  fireCount: 14,
  smokeCount: 8,
  emberCount: 12,
  ringSpeedMps: 9,
  lightIntensity: 5,
  seed: 0x5eed1234,
  smokeOpacity: 1,
  ringOpacity: 1,
  // 2.0 and 2.6 half-heights: at the shipped size (halfH 0.84 m) that is a
  // 1.7 m neck under a cap topping out at 2.2 m, against the atlas reference's
  // 1.65 m quad. The numbers are in HALF-HEIGHTS, so ?fxsize zooms the whole
  // silhouette without changing its proportions.
  plumeNeckH: 1.35,
  plumeCapH: 2.0,
  capFlatten: 0.55,
  emberSpeedPerH: 4.5,
  // 1.4, not 2.4: measured on the differential capture, a 2.4-half-height
  // ground ring put 75k of the burst's 93k changed pixels in a flat band across
  // the bottom of the frame — the ring WAS the explosion as far as the frame
  // was concerned, and it is what made the burst read wide and low whatever the
  // plume above it did. The reference's ground burst has a small base.
  ringReachH: 1.4,
  plumeMix: 1,
  fireCapShare: 0.5,
  capFireFlatten: 0.5,
  // BOTH NEW SWITCHES SHIP OFF: the game's explosions are the pre-curl look
  // until the owner flips these (one line each). See the interface above.
  // curlScale already carries the ship value (18, the compression-safe scale
  // for curlStrength 1.1) so a one-line strength flip cannot reintroduce the
  // cross; at curlStrength 0 it multiplies nothing.
  curlStrength: 0,
  curlScale: 18,
  softFade: 0,
  // OFF here: the page's `?blastfx=` turns them on (game-main.ts), so the lab and the spike keep their burst.
  lickCount: 0,
  // 2.5 half-heights, the head of a lick at the shipped size (halfH 0.84 m): 2.1 m, the distance from the blast within
  // which a body gibs (measured from the body's SURFACE, 2026-10-29). NOT the ring, which owner measurement keeps at
  // 1.4 half-heights (see ringReachH): a lick is a thin tongue gone in a quarter of a second, not an annulus.
  lickReachH: 2.5,
  lickLifeSec: 0.24,
  coreIgnite: 0,
};

export const EXPLOSION_VFX_LIMITS = {
  /** Live bursts. A seventh detonation recycles the oldest slot. */
  maxBursts: 6,
  maxFirePerBurst: 20,
  maxSmokePerBurst: 12,
  maxEmberPerBurst: 18,
  /** Billboards one default burst draws: 14 fire + 8 smoke + 12 embers + 1 ring. */
  billboardsPerDefaultBurst: 35,
} as const;

function clampNum(x: number, lo: number, hi: number): number {
  if (!Number.isFinite(x)) return lo;
  return x < lo ? lo : x > hi ? hi : x;
}

export function clampCount(x: number, cap: number): number {
  if (!Number.isFinite(x)) return 0;
  const n = Math.floor(x);
  return n < 0 ? 0 : n > cap ? cap : n;
}

/** Clamp an arbitrary tuning patch into the pool's real limits. Fractional
 *  counts (WebGPU cannot draw 3.5 billboards) and a life of 0 are the two ways
 *  a panel can hand this module something it cannot honour. */
export function clampTuning(t: ExplosionVfxTuning): ExplosionVfxTuning {
  const L = EXPLOSION_VFX_LIMITS;
  return {
    gain: clampNum(t.gain, 0, 64),
    fireScale: clampNum(t.fireScale, 0.05, 8),
    lifeSec: clampNum(t.lifeSec, 0.05, 10),
    fireCount: clampCount(t.fireCount, L.maxFirePerBurst),
    smokeCount: clampCount(t.smokeCount, L.maxSmokePerBurst),
    emberCount: clampCount(t.emberCount, L.maxEmberPerBurst),
    ringSpeedMps: clampNum(t.ringSpeedMps, 0, 400),
    lightIntensity: clampNum(t.lightIntensity, 0, 1000),
    seed: Math.floor(t.seed) >>> 0,
    smokeOpacity: clampNum(t.smokeOpacity, 0, 1),
    ringOpacity: clampNum(t.ringOpacity, 0, 1),
    // 0 collapses the plume into a flat disc at the burst centre, which is a
    // legitimate look and the honest floor for a slider; 8 half-heights leaves
    // the old unclamped ball.
    plumeNeckH: clampNum(t.plumeNeckH, 0, 8),
    plumeCapH: clampNum(t.plumeCapH, 0, 8),
    capFlatten: clampNum(t.capFlatten, 0, 1),
    emberSpeedPerH: clampNum(t.emberSpeedPerH, 0, 40),
    ringReachH: clampNum(t.ringReachH, 0, 40),
    plumeMix: clampNum(t.plumeMix, 0, 1),
    fireCapShare: clampNum(t.fireCapShare, 0, 1),
    capFireFlatten: clampNum(t.capFireFlatten, 0, 1),
    curlStrength: clampNum(t.curlStrength, 0, 2),
    // The fireball is a few metres across; 0.25 m cells is the tightest that
    // still reads as flow rather than noise, and 64 m is the flame cards' own
    // body scale and beyond.
    curlScale: clampNum(t.curlScale, 0.25, 64),
    softFade: clampNum(t.softFade, 0, 2),
    // Spare fire slots only: the licks share the fire layer's per-burst budget.
    lickCount: clampCount(t.lickCount, Math.max(0, L.maxFirePerBurst - clampCount(t.fireCount, L.maxFirePerBurst))),
    lickReachH: clampNum(t.lickReachH, 0, 8),
    lickLifeSec: clampNum(t.lickLifeSec, 0.05, 1),
    coreIgnite: clampCount(t.coreIgnite, L.maxFirePerBurst),
  };
}
