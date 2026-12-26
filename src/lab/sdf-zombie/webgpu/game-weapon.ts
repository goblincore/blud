// src/lab/sdf-zombie/webgpu/game-weapon.ts
//
// Pure grapeshot logic for sdf-game.html — everything about the gun that can
// be unit-tested without a renderer or a DOM. The DOM/scene wiring lives in
// game-main.ts; the per-actor wound application lives in game-actor.ts.
//
// Fire model per docs/superpowers/specs/2026-08-16-sdf-lab-grapeshot-design.md
// §2 (Blood sawed-off homage), as trimmed by the dispatch brief: ~8 LARGE
// travelling pellets per barrel, fire-rate limit + camera kick are in. Since
// 2026-10-25 (owner) the player's click fires BOTH barrels and alt-fire one,
// and the player's pellets are denser, faster and flatter (PLAYER_GRAPESHOT). Break-open reload animation and muzzle
// smoke are deliberately not here.

import type { ProjectileSpeed } from './game-weapon-settings';
import type { Vec3 } from '../types';
import { clothifyWound, worldHitToWound, type ShotAim, type Wound } from '../damage';

export const GRAPESHOT = {
  /** Pellets per barrel. The brief says ~8 and "err chunky". */
  pelletsPerBarrel: 8,
  /** Muzzle speed, m/s — the spec's 35 m/s dodgeable band. */
  speed: 35,
  /** Cone HALF-angle, radians (~3.2°). Tight enough to group at room range,
   *  wide enough that a double-barrel at 2 m strays across a torso. */
  spreadRad: 0.055,
  /** Pellet drop, m/s² — a nod to gravity, not a mortar. */
  gravity: -6,
  /** Pellet visual/collision radius, metres. A 10 cm ball reads as an object
   *  crossing the room at game scale; smaller read as a hitscan flash. */
  radius: 0.05,
  /** Wound (crater) radius stamped per impact, metres — the VISUAL carve.
   *  The stock pellet profile's 0.055: a crater that reads as a crater on a
   *  limb whose radius is 0.055–0.082. It was swept UP to 0.10 by the
   *  grapeshot dispatch because the carve sphere was ALSO the sever test's
   *  sphere, and one-directional volleys never cover a joint's section disc
   *  with anything smaller — but a 0.10 sphere is wider than a forearm, so
   *  the thickness cap (depth-only) still let it remove the whole
   *  cross-section laterally: the owner's see-through-hole report
   *  (2026-08-26). Severing now reads `severRadius` instead — the crater is
   *  tuned by eye, not by whether it severs. */
  woundRadius: 0.055,
  /** The radius connectivity's carve-union test (cutLimbs/cutChains) uses
   *  for grapeshot pellet wounds, via Wound.severRadius. MEASURED, not a
   *  guess: pellets arriving from ONE direction only ever carve the near
   *  side of a joint's cross-section disc, so at the visual 0.055 (also
   *  0.07/0.085) no number of point-blank pellets ever severs; 0.10 severs
   *  a shoulder in ~8, 0.13 in 1. Keeping the proven 0.10 preserves the
   *  sever feel exactly while the crater shrinks back to the stock pellet
   *  calibre. */
  severRadius: 0.10,
  /** Pellets despawn after this long (or on any impact). */
  lifeSec: 2.0,
  /** Minimum time between trigger pulls, seconds — two barrels is a
   *  hand-laid zip gun, not a semi-auto. */
  fireCooldownSec: 0.45,
  /** Instant camera pitch kick per barrel, radians. Decays in game-main. Up from
   *  0.035 with the heavy gun recoil (2026-10-02): the camera follows the gun a little. */
  kickRadPerBarrel: 0.05,
  /** Hit epsilon for the pellet trace, metres (surface within this = hit). */
  hitEps: 0.01,
  /** Max travel per trace sample, metres — under half a limb girth so a
   *  35 m/s pellet cannot step over an arm between frames. */
  substepLen: 0.05,
} as const;

/**
 * THE PLAYER'S VOLLEY (owner, 2026-10-25): "the arc of the shot is too arcy
 * ... at these ranges it's pretty straight", and more pellets. Only the
 * player's gun reads these — GRAPESHOT's 35 m/s / -6 stays the ENEMY band
 * (soldier/cultist volleys), which the spec keeps dodgeable and the doom
 * gate's dodge checks measure.
 *
 * Drop below the launch line (½·g·(d/v)²), the old player pellet vs this:
 *   10 m: 35 m/s, -6 → 24.5 cm      80 m/s, -1.5 → 1.2 cm
 *   20 m:            → 98 cm                     → 4.7 cm
 * 80 m/s still crosses 20 m in a quarter second (15 frames at 60 Hz), so the
 * streak visibly travels rather than reading as hitscan.
 */
export const PLAYER_GRAPESHOT = {
  /** Pellets per barrel: 10, up from 8. Both barrels is now the default
   *  click, so a trigger pull already went 8 → 20; 12 (24 a pull) would put
   *  one point-blank volley at three quarters of an actor's 32 wound slots
   *  (damage.ts MAX_WOUNDS) and push the soldier's per-volley sever/stagger
   *  counts harder than the owner asked for. */
  pelletsPerBarrel: 10,
  /** Muzzle speed, m/s. */
  speed: 80,
  /** Pellet drop, m/s² — a hint, not an arc. */
  gravity: -1.5,
} as const;

/** How a volley flies, when it is not GRAPESHOT's enemy band. */
export interface VolleyBallistics {
  pelletsPerBarrel: number;
  speed: number;
  gravity: number;
}

/** Deterministic 32-bit RNG (mulberry32) — fixed-seed spread patterns. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function normalize(v: Vec3): Vec3 {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}

/**
 * `count` directions uniformly spread over a cone of half-angle
 * GRAPESHOT.spreadRad around `dir`. Deterministic under `seed`: same seed,
 * same pattern — the unit tests pin it and the headless driver relies on it.
 * Uniform-in-disc sampling (r = θ_max·sqrt(u)) keeps density flat, not
 * centre-crowded.
 */
export function spreadDirections(dir: Vec3, count: number, seed: number, spreadRad: number = GRAPESHOT.spreadRad): Vec3[] {
  const axis = normalize(dir);
  // Orthonormal basis around the axis.
  const helper = Math.abs(axis[1]) < 0.9 ? [0, 1, 0] as Vec3 : [1, 0, 0] as Vec3;
  const right = normalize([
    axis[1] * helper[2] - axis[2] * helper[1],
    axis[2] * helper[0] - axis[0] * helper[2],
    axis[0] * helper[1] - axis[1] * helper[0],
  ]);
  const up: Vec3 = [
    axis[1] * right[2] - axis[2] * right[1],
    axis[2] * right[0] - axis[0] * right[2],
    axis[0] * right[1] - axis[1] * right[0],
  ];
  const rng = mulberry32(seed);
  const out: Vec3[] = [];
  for (let i = 0; i < count; i++) {
    const r = spreadRad * Math.sqrt(rng());
    const theta = rng() * Math.PI * 2;
    const cr = Math.cos(r);
    const sr = Math.sin(r);
    out.push(normalize([
      axis[0] * cr + (right[0] * Math.cos(theta) + up[0] * Math.sin(theta)) * sr,
      axis[1] * cr + (right[1] * Math.cos(theta) + up[1] * Math.sin(theta)) * sr,
      axis[2] * cr + (right[2] * Math.cos(theta) + up[2] * Math.sin(theta)) * sr,
    ]));
  }
  return out;
}

export interface Projectile {
  /** Sweep the entire ray once and consume it even on a miss. */
  hitscan?: true;
  shot?: import('../damage').ShotProvenance;
  pos: Vec3;
  vel: Vec3;
  ageSec: number;
  /** Visual ball radius, m — drawn by the mesh pool at this scale. The
   *  collision trace keeps its own fixed epsilon; only the DRAWN ball and
   *  the wound this projectile stamps differ between pellet and slug. */
  radius: number;
  /** Which crater this projectile stamps on impact. */
  kind: 'pellet' | 'slug';
  /** Pellet drop for THIS round, m/s². Unset = GRAPESHOT.gravity (every enemy round, the slug). */
  gravity?: number;
  /** SECTOR levels, enemy rounds: where the first step's wall and player tests start (the shooter's
   *  eye), so a muzzle poking past a wall line cannot fly on beyond it. Cleared after that step. */
  launchFrom?: Vec3;
  /** The actors whose skull this projectile has damaged a plate of, on an open head (skeleton-spike/
   *  skull-split-hit.ts SkullStrikes): one plate of a skull at most. Unset until the first. */
  skulls?: object[];
}

/**
 * SLUG MODE (2026-08-26): one large projectile leaving one large,
 * unmistakable crater. Built as a diagnostic first — eight barely-visible
 * 5.5 cm craters gave the owner no signal at all — and kept as a weapon
 * variant: a hand-laid zip gun firing a waxed lump of lead.
 *
 * The crater is deliberately ~3x the pellet calibre and uses the BLAST
 * profile ('blast' rim splay is the tamed lip that reads as a dish, which
 * is also exactly the lab reference look for a big crater). Severing stays
 * governed by Wound.severRadius per the damage.ts contract; a slug carries
 * full-power blast sever calibre so aimed joint shots do what the blast
 * sphere measurably does at 0.13 (sever in ~1).
 */
export const SLUG = {
  /** Visual/collision ball radius, m — a fat thumb-sized lump. */
  radius: 0.055,
  /** Muzzle speed, m/s — heavier feel than the pellet volley. */
  speed: 30,
  /** Same nod to gravity as the pellets. */
  gravity: -6,
  /** Crater radius stamped on impact, m (~the lab's blast craters). */
  woundRadius: 0.16,
  /** Connectivity carve-union calibre via Wound.severRadius: the measured
   *  "severs a shoulder in ~1" value. A deliberate hand-cannon. */
  severRadius: 0.13,
} as const;

/**
 * One volley from the muzzle at `origin` along `aimDir`.
 * barrels 1 → one seed's pattern; barrels 2 → twice the pellets from two
 * independent patterns (never mirrored twins). `ballistics` unset = GRAPESHOT's
 * enemy volley (8 a barrel, 35 m/s, -6); the player's gun passes PLAYER_GRAPESHOT.
 */
let nextShotId = 0;

export function spawnPellets(
  origin: Vec3, aimDir: Vec3, barrels: 1 | 2, seed: number, ballistics?: VolleyBallistics,
): Projectile[] {
  const n = ballistics?.pelletsPerBarrel ?? GRAPESHOT.pelletsPerBarrel;
  const speed = ballistics?.speed ?? GRAPESHOT.speed;
  const dirs = barrels === 1
    ? spreadDirections(aimDir, n, seed)
    : [...spreadDirections(aimDir, n, seed), ...spreadDirections(aimDir, n, seed ^ 0x9e3779b9)];
  const shotId = nextShotId++;
  return dirs.map((d, i) => ({
    shot: { weapon: 'shotgun' as const, shotId, barrels, barrel: (i < n ? 0 : 1) as 0 | 1 },
    pos: [...origin] as Vec3,
    vel: [d[0] * speed, d[1] * speed, d[2] * speed] as Vec3,
    ageSec: 0,
    radius: GRAPESHOT.radius,
    kind: 'pellet' as const,
    ...(ballistics ? { gravity: ballistics.gravity } : {}),
  }));
}

/**
 * ENEMY CHAINGUN ROUND (the juggernaut, 2026-09-25): ONE travelling round per
 * trigger event, not the 8-pellet volley `spawnPellets(.., 1, ..)` fires for
 * the soldier's shotgun and the cultist's tommy gun (owner: the cultist keeps
 * its volley). The spread is a jitter on the gun's heading, so a stream
 * reads as a hose rather than a laser; the SWEEP (the slow turn) is what
 * decides where it lands. A pellet-kind projectile, so the tracer, trace and
 * impact paths are the ones every enemy round already uses.
 */
export const CHAINGUN_ROUND = {
  /** Cone half-angle, rad (~1.7 deg): tighter than a pellet volley. */
  spreadRad: 0.03,
  /** m/s, the pellet's dodgeable band: you see the stream coming. */
  speed: GRAPESHOT.speed,
  /** Drawn radius, m: a bullet, smaller than a 10 cm pellet ball. */
  radius: 0.035,
} as const;

/** A single shot with player travel time and a narrower cone than the enemy stream. */
export const MACHINEGUN_ROUND = {
  speed: PLAYER_GRAPESHOT.speed,
  gravity: PLAYER_GRAPESHOT.gravity,
  spreadRad: 0.018,
} as const;

export function spawnRound(
  origin: Vec3, aimDir: Vec3, seed: number,
  ballistics: { speed: number; spreadRad: number; gravity?: number } = CHAINGUN_ROUND,
): Projectile {
  const d = spreadDirections(aimDir, 1, seed, ballistics.spreadRad)[0]!;
  return {
    shot: { weapon: 'shotgun' as const, shotId: nextShotId++, barrels: 1, barrel: 0 },
    pos: [...origin] as Vec3,
    vel: [d[0] * ballistics.speed, d[1] * ballistics.speed, d[2] * ballistics.speed],
    ageSec: 0,
    radius: CHAINGUN_ROUND.radius,
    ...(ballistics.gravity === undefined ? {} : { gravity: ballistics.gravity }),
    kind: 'pellet',
  };
}

/**
 * One slug from the muzzle along `dir`. No spread — the whole point is a
 * single known ray the owner (and the placement gate) can trust.
 * `aim` is where the player was aiming when it left (the eye and the
 * crosshair's ray): it rides the slug's provenance, copied, and a slug
 * given none carries none.
 */
export function spawnSlug(origin: Vec3, dir: Vec3, aim?: ShotAim, splash = false): Projectile {
  return {
    pos: [...origin] as Vec3,
    vel: [dir[0] * SLUG.speed, dir[1] * SLUG.speed, dir[2] * SLUG.speed],
    ageSec: 0,
    radius: SLUG.radius,
    kind: 'slug',
    shot: { weapon: 'slug', shotId: nextShotId++, ...(aim ? { aim: { eye: [...aim.eye] as Vec3, dir: [...aim.dir] as Vec3 } } : {}), ...(splash ? { splash: true } : {}) },
  };
}

/**
 * Slug hit → wound: one BIG crater riding the struck prim. Reuses the blast
 * profile's rim character (tamed lip) at slug size — 'pellet' would put a
 * volcano lip this size reads wrong beside, and there is no third shader
 * character worth adding for a diagnostic. The surface anchor drives
 * gameplay/debug readback; the carve centre rides carveLocal as ever.
 */
export function woundFromSlug(
  prims: import('../types').Primitive[],
  hit: Vec3,
  field: (p: Vec3) => number,
  /** The yaw `prims` are posed at — same contract as woundFromPellet. */
  bodyYaw = 0,
): Wound {
  const w = worldHitToWound(prims, hit, SLUG.woundRadius, 'blast', bodyYaw, field);
  w.severRadius = SLUG.severRadius;
  // Entrails (2026-09-02): a slug over the TORSO opens a body cavity — the
  // flag rides the wound beside type/age and gates the viscera ramp stop and
  // gut spawning. Torso only. A limb is genuinely a wall of meat, so the r2
  // ramp is already correct there and a cavity stop would be a lie.
  w.cavity = prims[w.primIdx]!.limb === 'torso';
  // And record the calibre for the spill roll: this wound stamps type
  // 'blast' (the crater profile), so without this marker shouldSpill reads
  // every slug at the blast pin (1.0) and SPILL_CHANCE.slug is dead.
  w.spillCalibre = 'slug';
  // Through cloth a slug TEARS: ragged hole, the wound shows through it.
  return clothifyWound(prims, w, 'heavy');
}

/** THE SPLASH ROUND (crown spike, march/crown-flag.ts; owner 2026-12-03): with ?crown the shotgun's E cycles pellet ->
 *  slug -> SPLASH, and the splash round (a slug whose shot carries `splash`) stamps this: a
 *  crater between the pellet's (0.055) and the slug's (0.16) that throws its flesh up and out (Wound.crown). Smaller
 *  sever than the slug, and no body cavity: it is a splash, not a hole through the torso. */
export const SPLASH = {
  woundRadius: 0.09,
  /** On the HEAD the crater is pellet-sized: at 9 cm it took the whole face and its crown ring was wider than the face
   *  (horn-like flaps at the sides); pellet-sized crowned craters read as a splash (owner, 2026-12-03). */
  headRadius: 0.055,
  severRadius: 0.07,
} as const;

/** Splash hit -> wound: the slug's path at SPLASH size (pellet size on the head), crowned. */
export function woundFromSplash(
  prims: import('../types').Primitive[],
  hit: Vec3,
  field: (p: Vec3) => number,
  bodyYaw = 0,
  /** Whether it throws a crown (crown-rule.ts decides for the game; the seam and tests take the default). */
  crowned = true,
): Wound {
  let w = worldHitToWound(prims, hit, SPLASH.woundRadius, 'blast', bodyYaw, field);
  if (prims[w.primIdx]?.limb === 'head') w = worldHitToWound(prims, hit, SPLASH.headRadius, 'blast', bodyYaw, field);
  w.severRadius = SPLASH.severRadius;
  w.spillCalibre = 'slug';
  if (crowned) w.crown = true;
  return clothifyWound(prims, w, 'heavy');
}

// Match the maximum straight flight distance of the stock player pellets.
export const HITSCAN_RANGE = PLAYER_GRAPESHOT.speed * GRAPESHOT.lifeSec;

/** Apply once at launch. Preserve the cone sample, wound provenance and native gravity for finite speeds. */
export function setProjectileSpeed(p: Projectile, speed: ProjectileSpeed): Projectile {
  if (speed === 'hitscan') p.hitscan = true;
  else if (typeof speed === 'number') {
    const scale = speed / Math.hypot(...p.vel);
    p.vel = [p.vel[0] * scale, p.vel[1] * scale, p.vel[2] * scale];
  }
  return p;
}

/** Integrate one frame: ballistic arc + ageing. Mutates in place.
 *  Semi-implicit Euler — gravity first, THEN move — which is the stable
 *  order for the arc we want. Each round's own `gravity`, else GRAPESHOT's. */
export function stepProjectiles(list: Projectile[], dt: number): void {
  for (const p of list) {
    if (p.hitscan) {
      const t = HITSCAN_RANGE / Math.hypot(...p.vel);
      p.pos = [p.pos[0] + p.vel[0] * t, p.pos[1] + p.vel[1] * t, p.pos[2] + p.vel[2] * t];
      continue;
    }
    const vel: Vec3 = [p.vel[0], p.vel[1] + (p.gravity ?? GRAPESHOT.gravity) * dt, p.vel[2]];
    p.pos = [
      p.pos[0] + vel[0] * dt,
      p.pos[1] + vel[1] * dt,
      p.pos[2] + vel[2] * dt,
    ];
    p.vel = vel;
    p.ageSec += dt;
  }
}

/** Carry the shots fired THIS tick (not yet stepped, ageSec 0) along with
 *  the player's move. fire() runs from the input frame, before stepPlayer, so
 *  it reads the muzzle off last frame's camera; the camera then moves by the
 *  player's step and the gun is drawn there while the shot stays behind. At
 *  walk speed that is ~11 cm sideways at 30 Hz, and strafing right it put the
 *  shot inboard of the barrel, already along its line to the crosshair, so it
 *  appeared out of the air beside the gun (owner clip, 2026-10-24). Strafing
 *  left the same lag sits outboard and the shot crosses the muzzle on its way
 *  in, which is why only one side read wrong. */
export function carryFreshShots(list: Projectile[], delta: Vec3): void {
  if (delta[0] === 0 && delta[1] === 0 && delta[2] === 0) return;
  for (const p of list) {
    if (p.ageSec !== 0) continue;
    p.pos = [p.pos[0] + delta[0], p.pos[1] + delta[1], p.pos[2] + delta[2]];
  }
}

/** Distance from point `c` to the segment [from → to] (closest approach, clamped to the segment). The
 *  player pellets' actor broad phase uses it; it used to divide the clamped fraction by the length a
 *  second time, so on steps longer than ~1 m (80 m/s pellets at < ~48 fps) a body right on the line
 *  could be rejected and the whole volley flew through it. */
export function segmentPointDistance(from: Vec3, to: Vec3, c: Vec3): number {
  const dx = to[0] - from[0], dy = to[1] - from[1], dz = to[2] - from[2];
  const len2 = dx * dx + dy * dy + dz * dz;
  const u = len2 > 0 ? Math.max(0, Math.min(1, ((c[0] - from[0]) * dx + (c[1] - from[1]) * dy + (c[2] - from[2]) * dz) / len2)) : 0;
  return Math.hypot(from[0] + dx * u - c[0], from[1] + dy * u - c[1], from[2] + dz * u - c[2]);
}

/** First crossing of segment [from → to] into the box [min, max] (slab test), as the hit point; null if
 *  the segment misses it. A segment STARTING inside the box hits at `from`. The player's pellets test the
 *  room-level colliders with this, not with an end-point-in-box test: at 80 m/s a frame's step (1.3 m at
 *  60 Hz) is longer than a 0.3 m outer wall, and a point test let the round step clean through it. */
export function segmentBoxHit(from: Vec3, to: Vec3, min: Vec3, max: Vec3): Vec3 | null {
  let t0 = 0, t1 = 1;
  for (let k = 0; k < 3; k++) {
    const d = to[k]! - from[k]!;
    if (Math.abs(d) < 1e-12) {
      if (from[k]! <= min[k]! || from[k]! >= max[k]!) return null;
      continue;
    }
    let a = (min[k]! - from[k]!) / d, b = (max[k]! - from[k]!) / d;
    if (a > b) { const t = a; a = b; b = t; }
    if (a > t0) t0 = a;
    if (b < t1) t1 = b;
    if (t0 > t1) return null;
  }
  return [from[0] + (to[0] - from[0]) * t0, from[1] + (to[1] - from[1]) * t0, from[2] + (to[2] - from[2]) * t0];
}

/** Too old, or (room levels) fallen through the y 0 floor. On a SECTOR level (`sectorLevel`) only age
 *  counts: floors there run from about −4.25 m to 4.25 m (E1M1), and the sector hit test already
 *  stops a round at every floor, wall and ceiling; a round that leaves the map starts its next step in
 *  the void, which that test kills at t 0. */
export function expired(p: Projectile, sectorLevel = false): boolean {
  return p.ageSec > GRAPESHOT.lifeSec || (!sectorLevel && p.pos[1] < -0.5);
}

/**
 * March a pellet's frame segment [from → to] against one signed-distance
 * field. Substeps no longer than GRAPESHOT.substepLen so a full-speed pellet
 * cannot tunnel a limb between frames; a bracketed hit is bisected to surface
 * precision. Returns the impact point, or null when the segment misses.
 */
export function traceProjectile(
  from: Vec3, to: Vec3, field: (p: Vec3) => number,
): Vec3 | null {
  const d: Vec3 = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
  const len = Math.hypot(d[0], d[1], d[2]);
  if (len < 1e-9) return field(from) <= GRAPESHOT.hitEps ? [...from] as Vec3 : null;
  const dir: Vec3 = [d[0] / len, d[1] / len, d[2] / len];
  const steps = Math.max(1, Math.ceil(len / GRAPESHOT.substepLen));
  const stepLen = len / steps;

  let tPrev = 0;
  if (field(from) <= GRAPESHOT.hitEps) return [...from] as Vec3; // spawned inside flesh
  for (let i = 1; i <= steps; i++) {
    const t = i * stepLen;
    const p: Vec3 = [from[0] + dir[0] * t, from[1] + dir[1] * t, from[2] + dir[2] * t];
    if (field(p) <= GRAPESHOT.hitEps) {
      // Bisect [tPrev, t] down to millimetre precision — on the TRUE surface
      // (field <= 0), not the hitEps shell. The wound stamper probes flesh
      // thickness inward from this point, and a point returned on the eps
      // shell sits up to hitEps OUTSIDE the skin: probeFlesh's first sample
      // (4 mm) was still in the air, measured zero flesh, and the carve-cap
      // shift ate the whole radius — every pellet/slug crater was a tangent,
      // invisible smudge (the owner's pale-wound report, 2026-08-27). A graze
      // that never reaches 0 keeps hi at t — the eps-shell point, as before.
      let lo = tPrev;
      let hi = t;
      for (let k = 0; k < 6; k++) {
        const mid = (lo + hi) / 2;
        const m: Vec3 = [from[0] + dir[0] * mid, from[1] + dir[1] * mid, from[2] + dir[2] * mid];
        if (field(m) <= 0) hi = mid; else lo = mid;
      }
      return [from[0] + dir[0] * hi, from[1] + dir[1] * hi, from[2] + dir[2] * hi];
    }
    tPrev = t;
  }
  return null;
}

/**
 * Hit → wound mapping glue: a pellet impact becomes a 'pellet'-profile wound
 * bound to the posed prim it actually struck, with the rim scaled to the
 * flesh behind the hit. The wound rides the body from here on (prim-local
 * frame) — that is damage.ts's contract, unchanged.
 */
export function woundFromPellet(
  prims: import('../types').Primitive[],
  hit: Vec3,
  bodyYaw: number,
  field: (p: Vec3) => number,
): Wound {
  const w = worldHitToWound(prims, hit, GRAPESHOT.woundRadius, 'pellet', bodyYaw, field);
  // Severing reads its own calibre, not the crater's — see GRAPESHOT above.
  w.severRadius = GRAPESHOT.severRadius;
  // Shotgun pellets are heavy rounds to a robe: a ragged tear, not a decal.
  return clothifyWound(prims, w, 'heavy');
}

// ---------------------------------------------------------------------------
// Rest→posed placement for severed pieces.
//
// severLimb/severDistal hand back chunk prims in BODY space (the translated
// rest pose). The rendered limb hangs off rig points that have wandered with
// gait AND rotated by bodyYaw, so spawning the piece untransformed would drop
// the arm where the zombie was spawned, not where its arm is. We fit a
// centroid + yaw-only rigid transform from the limb's rest endpoints to their
// current posed endpoints — motion is walk-cycle yaw + translation, so yaw is
// the whole rotation to first order.
// ---------------------------------------------------------------------------

export interface RigidYaw {
  /** Rest-space pivot (the limb's rest centroid). */
  c: Vec3;
  /** Posed-space image of the pivot. */
  cP: Vec3;
  yaw: number;
}

export function fitRestToPose(restPts: Vec3[], posedPts: Vec3[]): RigidYaw {
  const n = Math.min(restPts.length, posedPts.length);
  const c: [number, number, number] = [0, 0, 0];
  const cP: [number, number, number] = [0, 0, 0];
  for (let i = 0; i < n; i++) {
    const r = restPts[i]!;
    const q = posedPts[i]!;
    c[0] += r[0] / n; c[1] += r[1] / n; c[2] += r[2] / n;
    cP[0] += q[0] / n; cP[1] += q[1] / n; cP[2] += q[2] / n;
  }
  let sinSum = 0;
  let cosSum = 0;
  for (let i = 0; i < n; i++) {
    const rx = restPts[i]![0] - c[0];
    const rz = restPts[i]![2] - c[2];
    const px = posedPts[i]![0] - cP[0];
    const pz = posedPts[i]![2] - cP[2];
    // rotateYaw's convention: px = rx·cos + rz·sin, pz = -rx·sin + rz·cos.
    // Summing rz·px − rx·pz extracts +sin·|r|² so atan2 returns +yaw.
    sinSum += rz * px - rx * pz;
    cosSum += rx * px + rz * pz;
  }
  const yaw = Math.atan2(sinSum, cosSum);
  return { c: [...c] as Vec3, cP: [...cP] as Vec3, yaw };
}

export function applyRigidYaw(t: RigidYaw, p: Vec3): Vec3 {
  const x = p[0] - t.c[0];
  const z = p[2] - t.c[2];
  const cy = Math.cos(t.yaw);
  const sy = Math.sin(t.yaw);
  return [
    t.cP[0] + x * cy + z * sy,
    t.cP[1] + (p[1] - t.c[1]),
    t.cP[2] - x * sy + z * cy,
  ];
}
