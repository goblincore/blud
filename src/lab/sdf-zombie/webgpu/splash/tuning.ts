// src/lab/sdf-zombie/webgpu/splash/tuning.ts
//
// Set the splash shape, droplet timing, buffer strides and hard event budgets.

/** Hard structural caps. Exported so callers can size their own buffers and
 *  tests can pin the budget without re-deriving the grid. */
export const IMPACT_SPLASH_MAX_STRANDS = 48;
export const IMPACT_SPLASH_MAX_SHEETS = 6;
/** Core displaced sphere grid (latitude rings x azimuth sectors), fixed. */
export const IMPACT_SPLASH_CORE_RINGS = 12;
export const IMPACT_SPLASH_CORE_SECTORS = 16;
export const IMPACT_SPLASH_MAX_DROPLETS = 160;
/** Hard cap on simultaneously live events the shared layer will pose. Extra
 *  emissions past this are dropped rather than queued (a wound burst is a
 *  sub-second event; a queue would outlive it). */
export const IMPACT_SPLASH_MAX_EVENTS = 8;
/** Floats per detached droplet: x, y, z, size, vx, vy, vz. The velocity lets
 *  the layer stretch each instance along its flight so late droplets read as
 *  fine fragments rather than beads. */
export const IMPACT_SPLASH_DROPLET_STRIDE = 7;

export interface ImpactSplashTuning {
  /** Bounded lifetime, seconds. The frame is null at/after this. */
  lifetimeSec: number;
  /** Rapid-expansion window: the core and strand growth reach their cap
   *  roughly here. */
  expandSec: number;
  /** Tear window bookends (the strand stagger + dissolve ramp live between
   *  them; the page labels its phase readout from these). */
  tearStartSec: number;
  tearEndSec: number;
  /** Strand length cap, metres (the burst radius before sag). */
  radiusMax: number;
  /** World-space -Y sag begins after this many seconds. */
  droopStartSec: number;
  /** Sag gain: m of drop per (second past droopStart)^2, applied to tips. */
  gravityGain: number;
  /** Curl-back toward the axis: metres of local -w per (second past droop)^2. */
  curlGain: number;
  /** Strand bundle size (bounded by IMPACT_SPLASH_MAX_STRANDS). */
  strands: number;
  /** Tube resolution: rings along the strand, sides around it. */
  strandSegments: number;
  strandSides: number;
  /** Strand base radius range, metres. */
  strandRadiusMin: number;
  strandRadiusMax: number;
  /** Cone angle band (radians off the wound axis): inner jet cone to outer
   *  spray cone. */
  strandConeInner: number;
  strandConeOuter: number;
  /** Fraction of strands kept in the tight inner cone (the reference burst is
   *  dense near the axis with fewer wide outliers). */
  strandCoreFrac: number;
  /** Strand length range as a fraction of radiusMax. */
  strandLengthMin: number;
  strandLengthMax: number;
  /** Per-strand growth: tip reaches u=1 after growSec + its own delay. */
  strandGrowSec: number;
  strandDelaySec: number;
  /** Per-strand dissolve stagger (0 = all fragment together). */
  strandDissolveSpread: number;
  /** Sheet flakes (bounded by IMPACT_SPLASH_MAX_SHEETS). */
  sheets: number;
  /** Sheet flake band grid: band segments (inner->outer) x span segments
   *  (across the azimuth span). Shared names kept for the page/test contract. */
  radialSegments: number;
  angularSegments: number;
  /** Azimuth span range of a flake, radians (always < 2pi: partial, never a
   *  full revolution — that topology was the rejected petal fan). */
  sheetSpanMin: number;
  sheetSpanMax: number;
  /** Cone-angle placement band of a flake, radians off the axis. */
  sheetConeMin: number;
  sheetConeMax: number;
  /** Radial thickness of the band in cone-angle terms, radians. */
  sheetConeBand: number;
  /** Outer edge radius as a fraction of radiusMax. */
  sheetRadiusFrac: number;
  /** Flakes dissolve this much faster than the event dissolve. */
  sheetDissolveBoost: number;
  /** Core mouth radius, metres. */
  coreRadius: number;
  /** Detached droplets rolled per event (bounded by MAX_DROPLETS). */
  dropletsMin: number;
  dropletsMax: number;
  dropletBirthStartSec: number;
  dropletBirthEndSec: number;
  dropletSpeedMin: number;
  dropletSpeedMax: number;
  dropletUpMin: number;
  dropletUpMax: number;
  dropletGravity: number;
  dropletSizeMin: number;
  dropletSizeMax: number;
  /** Long-axis stretch of a droplet instance along its velocity. Kept close
   *  to 1: the old 2.4 stretch read as glossy pills, not spray. */
  dropletStretch: number;
}

/** The shipped artistic timings and small-scale budgets. */
export const IMPACT_SPLASH_TUNING: ImpactSplashTuning = {
  lifetimeSec: 1.15,
  expandSec: 0.24,
  tearStartSec: 0.14,
  tearEndSec: 0.90,
  radiusMax: 0.50,
  droopStartSec: 0.32,
  gravityGain: 0.42,
  curlGain: 0.35,
  strands: 12,
  strandSegments: 22,
  strandSides: 7,
  strandRadiusMin: 0.003,
  strandRadiusMax: 0.010,
  strandConeInner: 0.10,
  strandConeOuter: 1.30,
  strandCoreFrac: 0.25,
  strandLengthMin: 0.45,
  strandLengthMax: 1.0,
  strandGrowSec: 0.14,
  strandDelaySec: 0.06,
  // (extension is driven by expandSec; strandGrowSec scales the delay fraction)
  strandDissolveSpread: 0.32,
  sheets: 6,
  radialSegments: 20,
  angularSegments: 36,
  sheetSpanMin: 0.55,
  sheetSpanMax: 1.20,
  sheetConeMin: 0.25,
  sheetConeMax: 0.65,
  sheetConeBand: 0.75,
  sheetRadiusFrac: 0.92,
  sheetDissolveBoost: 0.85,
  coreRadius: 0.040,
  dropletsMin: 100,
  dropletsMax: 150,
  dropletBirthStartSec: 0.10,
  dropletBirthEndSec: 0.85,
  dropletSpeedMin: 0.6,
  dropletSpeedMax: 1.8,
  dropletUpMin: 0.2,
  dropletUpMax: 0.9,
  /** Stylized: the reference fine spray LINGERS around the burst (it does not
   *  rain away at 9.8 m/s^2). Drag + this value keep the cloud bounded. */
  dropletGravity: 3.0,
  dropletSizeMin: 0.004,
  dropletSizeMax: 0.010,
  dropletStretch: 1.25,
};
