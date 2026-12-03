// src/lab/sdf-zombie/webgpu/game-weapon.test.ts
//
// Pure grapeshot units: seeded spread pattern, pellet volley shape, ballistic
// integration, segment trace (incl. the no-tunnel case), hit→wound mapping,
// and the rest→posed rigid fit that places severed pieces.

import { describe, expect, it } from 'vitest';
import { WOUND_PROFILES, woundWorldPos } from '../damage';
import { buildBody, DEFAULT_BUILD_OPTS } from '../build-body';
import { ZOMBIE } from '../body';
import { sdBody, sdPrimitive } from '../validate';
import {
  GRAPESHOT, PLAYER_GRAPESHOT, SLUG, applyRigidYaw, segmentBoxHit, segmentPointDistance, carryFreshShots, expired, fitRestToPose, mulberry32,
  spawnPellets, spawnRound, CHAINGUN_ROUND, spawnSlug, spreadDirections, stepProjectiles, traceProjectile,
  woundFromPellet, woundFromSlug, woundFromSplash, SPLASH,
} from './game-weapon';
import type { Vec3 } from '../types';
import type { Primitive } from '../types';

const FWD: Vec3 = [0, 0, -1];

function angleFrom(a: Vec3, b: Vec3): number {
  const dot = (a[0] * b[0] + a[1] * b[1] + a[2] * b[2])
    / (Math.hypot(...a) * Math.hypot(...b));
  return Math.acos(Math.max(-1, Math.min(1, dot)));
}

describe('spreadDirections', () => {
  it('is deterministic under a fixed seed', () => {
    const a = spreadDirections(FWD, 8, 1234);
    const b = spreadDirections(FWD, 8, 1234);
    expect(a).toEqual(b);
  });

  it('differs across seeds', () => {
    const a = spreadDirections(FWD, 8, 1);
    const b = spreadDirections(FWD, 8, 2);
    expect(a).not.toEqual(b);
  });

  it('returns unit directions within the cone half-angle', () => {
    for (const d of spreadDirections(FWD, 64, 99)) {
      expect(Math.hypot(...d)).toBeCloseTo(1, 6);
      expect(angleFrom(d, FWD)).toBeLessThanOrEqual(GRAPESHOT.spreadRad + 1e-9);
    }
  });

  it('does not collapse onto the axis or clump at one angle band', () => {
    const dirs = spreadDirections(FWD, 64, 7);
    // Flat disc sampling: radii should use the range meaningfully.
    const angles = dirs.map((d) => angleFrom(d, FWD));
    const min = Math.min(...angles);
    const max = Math.max(...angles);
    expect(max - min).toBeGreaterThan(GRAPESHOT.spreadRad * 0.5);
  });
});

describe('mulberry32', () => {
  it('repeats sequences for equal seeds only', () => {
    const a = mulberry32(42);
    const b = mulberry32(42);
    const c = mulberry32(43);
    const seqA = [a(), a(), a()];
    const seqB = [b(), b(), b()];
    const seqC = [c(), c(), c()];
    expect(seqA).toEqual(seqB);
    expect(seqA).not.toEqual(seqC);
  });
});

describe('spawnPellets', () => {
  it('fires 8 pellets per barrel by default (the enemy volley)', () => {
    expect(spawnPellets([0, 0, 0], FWD, 1, 5)).toHaveLength(GRAPESHOT.pelletsPerBarrel);
  });

  it('two barrels double the count with an independent pattern', () => {
    const both = spawnPellets([0, 0, 0], FWD, 2, 5);
    expect(both).toHaveLength(GRAPESHOT.pelletsPerBarrel * 2);
    const single = spawnPellets([0, 0, 0], FWD, 1, 5);
    // First barrel identical; second half a different pattern.
    expect(both.slice(0, 8).map(p => p.vel)).toEqual(single.map(p => p.vel));
    expect(both.slice(8).map(p => p.vel)).not.toEqual(single.map(p => p.vel));
  });

  it('launches every pellet at muzzle speed along its spread direction', () => {
    for (const p of spawnPellets([1, 2, 3], FWD, 2, 11)) {
      expect(Math.hypot(...p.vel)).toBeCloseTo(GRAPESHOT.speed, 4);
      expect(p.ageSec).toBe(0);
      expect(p.pos).toEqual([1, 2, 3]);
      expect(angleFrom(p.vel, FWD)).toBeLessThanOrEqual(GRAPESHOT.spreadRad + 1e-9);
    }
  });
});

describe("the player's volley (PLAYER_GRAPESHOT)", () => {
  it('both barrels carry perBarrel x 2 pellets; one barrel perBarrel', () => {
    expect(spawnPellets([0, 0, 0], FWD, 2, 5, PLAYER_GRAPESHOT)).toHaveLength(PLAYER_GRAPESHOT.pelletsPerBarrel * 2);
    expect(spawnPellets([0, 0, 0], FWD, 1, 5, PLAYER_GRAPESHOT)).toHaveLength(PLAYER_GRAPESHOT.pelletsPerBarrel);
    expect(PLAYER_GRAPESHOT.pelletsPerBarrel).toBeGreaterThan(GRAPESHOT.pelletsPerBarrel);
  });

  it('flies at the player speed and carries its own drop', () => {
    for (const p of spawnPellets([0, 1, 0], FWD, 2, 9, PLAYER_GRAPESHOT)) {
      expect(Math.hypot(...p.vel)).toBeCloseTo(PLAYER_GRAPESHOT.speed, 4);
      expect(p.gravity).toBe(PLAYER_GRAPESHOT.gravity);
      expect(angleFrom(p.vel, FWD)).toBeLessThanOrEqual(GRAPESHOT.spreadRad + 1e-9);
    }
    const [p] = spawnPellets([0, 1, 0], FWD, 1, 9, PLAYER_GRAPESHOT);
    const vy = p!.vel[1];
    stepProjectiles([p!], 0.1);
    expect(p!.vel[1]).toBeCloseTo(vy + PLAYER_GRAPESHOT.gravity * 0.1, 9);
  });

  it('reads near-straight at room range: under 2 cm of drop at 10 m, under 6 cm at 20 m (was ~25 cm / ~1 m)', () => {
    const drop = (speed: number, g: number, dist: number) => {
      const p = { pos: [0, 10, 0] as Vec3, vel: [0, 0, -speed] as Vec3, ageSec: 0, radius: 0.05, kind: 'pellet' as const, gravity: g };
      while (p.pos[2] > -dist) stepProjectiles([p], 1 / 60);
      return 10 - p.pos[1];
    };
    expect(drop(PLAYER_GRAPESHOT.speed, PLAYER_GRAPESHOT.gravity, 10)).toBeLessThan(0.02);
    expect(drop(PLAYER_GRAPESHOT.speed, PLAYER_GRAPESHOT.gravity, 20)).toBeLessThan(0.06);
    expect(drop(GRAPESHOT.speed, GRAPESHOT.gravity, 10)).toBeGreaterThan(0.2);
  });

  it('leaves the ENEMY volley alone: 8 a barrel, 35 m/s, GRAPESHOT drop', () => {
    const enemy = spawnPellets([0, 1, 0], FWD, 1, 9);
    expect(enemy).toHaveLength(8);
    expect(GRAPESHOT.speed).toBe(35);
    expect(GRAPESHOT.gravity).toBe(-6);
    for (const p of enemy) {
      expect(Math.hypot(...p.vel)).toBeCloseTo(35, 4);
      expect(p.gravity).toBeUndefined();
    }
    const vy = enemy[0]!.vel[1];
    stepProjectiles([enemy[0]!], 0.1);
    expect(enemy[0]!.vel[1]).toBeCloseTo(vy - 0.6, 9);
  });
});

describe('segmentBoxHit', () => {
  const min: Vec3 = [-1, 0, -0.15], max: Vec3 = [1, 3, 0.15]; // a 0.3 m wall across z

  it('catches a frame step that starts and ends either side of a thin wall', () => {
    const h = segmentBoxHit([0, 1.5, 1], [0, 1.5, -0.4], min, max); // 1.4 m: an 80 m/s pellet at 60 Hz
    expect(h).not.toBeNull();
    expect(h![2]).toBeCloseTo(0.15, 9);
  });

  it('misses a segment beside the box, and one stopping short of it', () => {
    expect(segmentBoxHit([2, 1.5, 1], [2, 1.5, -1], min, max)).toBeNull();
    expect(segmentBoxHit([0, 1.5, 1], [0, 1.5, 0.2], min, max)).toBeNull();
  });

  it('a segment starting inside hits at its start', () => {
    expect(segmentBoxHit([0, 1.5, 0], [0, 1.5, -2], min, max)).toEqual([0, 1.5, 0]);
  });
});

describe('carryFreshShots', () => {
  it('moves only the shots not yet stepped, by the player\'s step', () => {
    const ps = spawnPellets([0, 1.5, 0], FWD, 1, 7);
    const old = spawnPellets([0, 1.5, 0], FWD, 1, 7);
    stepProjectiles(old, 0.1);
    const was = old.map(p => [...p.pos]);
    carryFreshShots([...ps, ...old], [0.11, 0, 0]);
    for (const p of ps) expect(p.pos[0]).toBeCloseTo(0.11, 9);
    old.forEach((p, i) => expect(p.pos).toEqual(was[i]));
  });
});

describe('stepProjectiles', () => {
  it('integrates position and applies gravity to vy', () => {
    const ps = [{ pos: [0, 1, 0] as Vec3, vel: [10, 0, 0] as Vec3, ageSec: 0, radius: GRAPESHOT.radius, kind: 'pellet' as const }];
    stepProjectiles(ps, 0.1);
    expect(ps[0]!.pos[0]).toBeCloseTo(1.0, 6);
    // Semi-implicit Euler: v += g·dt THEN move, so Δy over the first step
    // is the full g·dt².
    expect(ps[0]!.pos[1]).toBeCloseTo(1 + GRAPESHOT.gravity * 0.01, 6);
    expect(ps[0]!.vel[1]).toBeCloseTo(GRAPESHOT.gravity * 0.1, 6);
    expect(ps[0]!.ageSec).toBeCloseTo(0.1, 8);
  });

  it('ages pellets out after lifeSec', () => {
    const ps = spawnPellets([0, 50, 0], FWD, 1, 3); // high spawn: floor expiry can't fire early
    const dt = GRAPESHOT.lifeSec / 2;
    stepProjectiles(ps, dt);
    expect(expired(ps[0]!)).toBe(false);
    stepProjectiles(ps, dt);
    stepProjectiles(ps, dt); // strictly past lifeSec — no float-equality edge
    expect(expired(ps[0]!)).toBe(true);
  });

  it('room levels kill a round under y -0.5; sector levels (floors to -4.25 m on E1M1) only age it out', () => {
    const [p] = spawnPellets([0, -2, 0], FWD, 1, 3);
    expect(expired(p!)).toBe(true);
    expect(expired(p!, true)).toBe(false);
    p!.ageSec = GRAPESHOT.lifeSec + 0.01;
    expect(expired(p!, true)).toBe(true);
  });
});

describe('traceProjectile', () => {
  /** Signed distance to a sphere of r=0.25 centred at c. */
  const sphereAt = (c: Vec3, r = 0.25) => (p: Vec3) =>
    Math.hypot(p[0] - c[0], p[1] - c[1], p[2] - c[2]) - r;

  it('misses return null', () => {
    // Sphere OFF to the side of the segment's path.
    expect(traceProjectile([0, 1, 0], [0, 1, -5], sphereAt([1.5, 1, -3]))).toBeNull();
  });

  it('hits a sphere in the path near its front surface', () => {
    // Segment from z=+2 to z=-2 through a sphere centred on the line —
    // approaching from +z, the front surface is z=+0.25.
    const hit = traceProjectile([0, 0, 2], [0, 0, -2], sphereAt([0, 0, 0]));
    expect(hit).not.toBeNull();
    expect(hit![2]).toBeGreaterThan(0.24);
    expect(hit![2]).toBeLessThan(0.26); // front surface ≈ z=+0.25 (−eps)
  });

  it('does not tunnel a thin target at full pellet speed per frame', () => {
    // 35 m/s × 1/60 s ≈ 0.58 m — longer than a limb girth. A 0.06 m slab
    // mid-segment must still be caught.
    const slab = (p: Vec3) => Math.abs(p[2]) - 0.03;
    const from: Vec3 = [0, 0, 0.3];
    const to: Vec3 = [0, 0, 0.3 - GRAPESHOT.speed / 60];
    const hit = traceProjectile(from, to, slab);
    expect(hit).not.toBeNull();
    if (hit) expect(Math.abs(hit[2])).toBeLessThanOrEqual(0.03 + GRAPESHOT.hitEps + 1e-6);
  });

  it('reports the spawn point when spawned inside flesh', () => {
    const hit = traceProjectile([0, 0, -0.4], [0, 0, -1], sphereAt([0, 0, -0.4]));
    expect(hit).not.toBeNull();
    expect(hit![2]).toBeCloseTo(-0.4, 6);
  });

  it('bisects to the TRUE surface, not the hitEps shell', () => {
    // The pale-wound root cause (2026-08-27): a hit returned on the eps
    // shell sits up to hitEps OUTSIDE the skin, and the wound stamper's
    // flesh probe measured zero thickness from there — the carve cap then
    // ate the whole radius and every crater went tangent/invisible. The
    // returned point must be ON the flesh (field <= 0) whenever the ray
    // actually penetrates.
    const hit = traceProjectile([0, 0, 2], [0, 0, -2], sphereAt([0, 0, 0]));
    expect(hit).not.toBeNull();
    expect(sphereAt([0, 0, 0])(hit!)).toBeLessThanOrEqual(0);
    // ...and within a millimetre of it (6 halvings of a 0.05 m substep).
    expect(Math.abs(sphereAt([0, 0, 0])(hit!))).toBeLessThan(0.002);
  });

  it('keeps the eps-shell point for a graze that never penetrates', () => {
    // A field whose minimum along the segment is positive-but-under-eps:
    // detection must still fire (the pellet registers) and the bisect must
    // leave hi at the detection point rather than inventing a crossing.
    const strictGraze = (p: Vec3) => Math.abs(p[2] - 0.1) + 0.005; // min +0.005 < eps
    const hit = traceProjectile([0, 0, 2], [0, 0, -2], strictGraze);
    expect(hit).not.toBeNull();
    // field at the returned point is within eps but positive (no crossing):
    expect(strictGraze(hit!)).toBeGreaterThan(0);
    expect(strictGraze(hit!)).toBeLessThanOrEqual(GRAPESHOT.hitEps);
  });
});

describe('woundFromPellet', () => {
  /** One fat vertical capsule prim: the whole "body". */
  const prim: Primitive = {
    a: [0, 0.4, 0], b: [0, 1.4, 0], radius: 0.22, scale: [1, 1, 1],
    blendK: 0.05, limb: 'torso', cluster: 0,
  };
  const field = (p: Vec3) =>
    Math.hypot(p[0], p[2]) - 0.22 + Math.max(0, Math.abs(p[1] - 0.9) - 0.5);

  it('binds the wound to the struck prim in its local frame', () => {
    const hit: Vec3 = [0.22, 0.9, 0];
    const w = woundFromPellet([prim], hit, 0, field);
    expect(w.primIdx).toBe(0);
    expect(w.type).toBe('pellet');
    expect(w.radius).toBeCloseTo(GRAPESHOT.woundRadius, 6);
    // The decoupling: the crater is the stock pellet calibre; severing
    // reads its own (larger) radius.
    expect(w.radius).toBeCloseTo(WOUND_PROFILES.pellet.radius, 6);
    expect(w.severRadius).toBeCloseTo(GRAPESHOT.severRadius, 6);
    // Roundtrip through the prim frame lands back on the hit.
    const back = woundWorldPos([prim], w, 0);
    expect(Math.hypot(back[0] - hit[0], back[1] - hit[1], back[2] - hit[2]))
      .toBeLessThan(1e-6);
  });
});

describe('spawnSlug', () => {
  it('carries the aim it is given, copied, and none when given none', () => {
    const aim = { eye: [1, 1.62, 2] as [number, number, number], dir: [0, 0, -1] as [number, number, number] };
    const shot = spawnSlug([1.2, 1.5, 1.5], [0, 0, -1], aim).shot;
    expect(shot).toMatchObject({ weapon: 'slug', aim: { eye: [1, 1.62, 2], dir: [0, 0, -1] } });
    aim.eye[0] = 9; aim.dir[2] = 9;
    expect(shot).toMatchObject({ aim: { eye: [1, 1.62, 2], dir: [0, 0, -1] } });
    expect(spawnSlug([0, 0, 0], [0, 0, -1]).shot).not.toHaveProperty('aim');
  });
  it('marks the crown spike\'s splash round on its shot, and only that one', () => {
    expect(spawnSlug([0, 0, 0], [0, 0, -1], undefined, true).shot).toMatchObject({ weapon: 'slug', splash: true });
    expect(spawnSlug([0, 0, 0], [0, 0, -1]).shot).not.toHaveProperty('splash');
  });
  it('uses distinct shot identities across slugs and shotgun volleys', () => {
    const first = spawnSlug([0, 0, 0], [0, 0, -1]).shot;
    const volley = spawnPellets([0, 0, 0], [0, 0, -1], 2, 123);
    const last = spawnSlug([0, 0, 0], [0, 0, -1]).shot;
    expect(first).toMatchObject({ weapon: 'slug', shotId: expect.any(Number) });
    expect(last).toMatchObject({ weapon: 'slug', shotId: expect.any(Number) });
    const id = (shot: typeof first) => shot && 'shotId' in shot ? shot.shotId : undefined;
    expect(new Set([id(first), id(volley[0]!.shot), id(last)]).size).toBe(3);
    expect(new Set(volley.map(p => id(p.shot))).size).toBe(1);
  });

  it('fires ONE projectile straight down the given ray', () => {
    const p = spawnSlug([1, 2, 3], [0, 0, -1]);
    expect(p.kind).toBe('slug');
    expect(p.radius).toBeCloseTo(SLUG.radius, 6);
    expect(p.pos).toEqual([1, 2, 3]);
    expect(p.vel).toEqual([0, 0, -SLUG.speed]);
  });

  it('stamps ONE crater of slug calibre riding the struck prim', () => {
    // ANGLED capsule on purpose — an axis-aligned prim would make a
    // degenerate fixture (the project's dominant failure mode): frame
    // discontinuities and yaw-threading errors cannot show up on it.
    const prim: Primitive = {
      a: [0.3, 0.5, 0.2], b: [-0.4, 1.5, -0.25], radius: 0.2, scale: [1, 1, 1],
      blendK: 0.05, limb: 'torso', cluster: 0,
    };
    // A real field for THIS prim: distance to the segment's swept capsule.
    const ab: Vec3 = [prim.b[0] - prim.a[0], prim.b[1] - prim.a[1], prim.b[2] - prim.a[2]];
    const field = (p: Vec3) => {
      const ap: Vec3 = [p[0] - prim.a[0], p[1] - prim.a[1], p[2] - prim.a[2]];
      const t = Math.max(0, Math.min(1,
        (ap[0] * ab[0] + ap[1] * ab[1] + ap[2] * ab[2]) / (ab[0]**2 + ab[1]**2 + ab[2]**2)));
      const cx = prim.a[0] + ab[0] * t - p[0];
      const cy = prim.a[1] + ab[1] * t - p[1];
      const cz = prim.a[2] + ab[2] * t - p[2];
      return Math.hypot(cx, cy, cz) - prim.radius;
    };
    // March a ray onto the surface to find an honest hit point.
    const hit = traceProjectile([-1, 0.9, 1], [1.5, 0.9, -1.2], field);
    expect(hit).not.toBeNull();
    const w = woundFromSlug([prim], hit!, field);
    expect(w.type).toBe('blast');            // blast profile: the tamed lip
    expect(w.radius).toBeCloseTo(SLUG.woundRadius, 6);
    expect(w.severRadius).toBeCloseTo(SLUG.severRadius, 6);
    // THE PLACEMENT GATE (pure form): the surface anchor roundtrips onto the
    // hit through the prim-local frame — within tracing precision.
    const back = woundWorldPos([prim], w, 0);
    expect(Math.hypot(back[0] - hit![0], back[1] - hit![1], back[2] - hit![2]))
      .toBeLessThan(1e-6);
  });
});

describe('cavity flag by damage type (entrails)', () => {
  // The real zombie: the flag's whole point is that it reads the STRUCK
  // prim's limb off the authored body, not off a hand-rolled fixture.
  const body = buildBody(ZOMBIE, DEFAULT_BUILD_OPTS);
  const field = (p: Vec3) => sdBody(p, body);

  /** First live prim of `limb` with an outward surface point whose arg-min
   *  prim IS that prim (the same arg-min rule worldHitToWound uses), so the
   *  hit genuinely binds where the test claims it does. Stations run along
   *  the axis pushed out +x by the scaled radius (sdPrimitive divides the
   *  sample by scale per axis). */
  function surfaceHitOn(limb: string): { primIdx: number; hit: Vec3 } {
    for (let i = 0; i < body.prims.length; i++) {
      const p = body.prims[i]!;
      if (p.op === 'sub' || p.op === 'groove' || p.dead) continue;
      if (p.limb !== limb) continue;
      const ab: Vec3 = [p.b[0] - p.a[0], p.b[1] - p.a[1], p.b[2] - p.a[2]];
      for (const t of [0.35, 0.5, 0.65]) {
        const hit: Vec3 = [
          p.a[0] + ab[0] * t + p.radius * p.scale[0],
          p.a[1] + ab[1] * t,
          p.a[2] + ab[2] * t,
        ];
        let bestIdx = -1;
        let best = Infinity;
        body.prims.forEach((q, j) => {
          if (q.op === 'sub' || q.op === 'groove' || q.dead) return;
          const d = sdPrimitive(hit, q);
          if (d < best) { best = d; bestIdx = j; }
        });
        if (bestIdx === i) return { primIdx: i, hit };
      }
    }
    throw new Error(`no self-owned surface hit found on limb ${limb}`);
  }

  const torsoHit = surfaceHitOn('torso');
  const limbHit = surfaceHitOn('legL');

  it('a slug to the torso opens a cavity', () => {
    const w = woundFromSlug(body.prims, torsoHit.hit, field);
    expect(w.primIdx).toBe(torsoHit.primIdx);
    expect(w.cavity).toBe(true);
  });

  it('a pellet never does, even on the torso', () => {
    // A pellet hole is too small to reach a cavity, and that is already the
    // distinction the game draws between pellet and slug.
    const w = woundFromPellet(body.prims, torsoHit.hit, 0, field);
    expect(w.primIdx).toBe(torsoHit.primIdx);
    expect(w.cavity).toBeFalsy();
  });

  it('a slug to a LIMB never does — a thigh is a wall of meat', () => {
    const w = woundFromSlug(body.prims, limbHit.hit, field);
    expect(w.primIdx).toBe(limbHit.primIdx);
    expect(w.cavity).toBeFalsy();
  });

  it('the crown spike\'s splash round: crowned, between a pellet and a slug, and never a cavity', () => {
    const w = woundFromSplash(body.prims, torsoHit.hit, field);
    expect(w.crown).toBe(true);
    expect(w.cavity).toBeFalsy();
    expect(w.radius).toBe(SPLASH.woundRadius);
    expect(SPLASH.woundRadius).toBeGreaterThan(0.055);
    expect(SPLASH.woundRadius).toBeLessThan(SLUG.woundRadius);
    expect(woundFromSlug(body.prims, torsoHit.hit, field).crown).toBeFalsy();
  });

  it('a splash round the crown rule declines is the same crater, uncrowned', () => {
    const w = woundFromSplash(body.prims, torsoHit.hit, field, 0, false);
    expect(w.crown).toBeFalsy();
    expect(w.radius).toBe(SPLASH.woundRadius);
  });

  it('the splash round stamps a pellet-sized crater on the head', () => {
    const head = surfaceHitOn('head');
    const w = woundFromSplash(body.prims, head.hit, field);
    expect(body.prims[w.primIdx]!.limb).toBe('head');
    expect(w.radius).toBe(SPLASH.headRadius);
    expect(w.crown).toBe(true);
  });
});

describe('fitRestToPose / applyRigidYaw', () => {
  it('recovers translation + yaw between rest and posed point sets', () => {
    const yaw = 0.7;
    const shift: Vec3 = [3, 0, -2];
    const rest: Vec3[] = [[0.1, 1.0, 0.2], [-0.3, 1.4, 0.1], [0.25, 0.8, -0.15]];
    const posed = rest.map((p) => [
      shift[0] + p[0] * Math.cos(yaw) + p[2] * Math.sin(yaw),
      shift[1] + p[1],
      shift[2] - p[0] * Math.sin(yaw) + p[2] * Math.cos(yaw),
    ] as Vec3);
    const t = fitRestToPose(rest, posed);
    expect(t.yaw).toBeCloseTo(yaw, 6);
    for (let i = 0; i < rest.length; i++) {
      const back = applyRigidYaw(t, rest[i]!);
      expect(Math.hypot(back[0] - posed[i]![0], back[1] - posed[i]![1], back[2] - posed[i]![2]))
        .toBeLessThan(1e-9);
    }
  });

  it('degenerates to pure translation at zero yaw', () => {
    const t = fitRestToPose([[1, 1, 1]], [[2, 1, 4]]);
    const back = applyRigidYaw(t, [1, 1, 1]);
    expect(back).toEqual([2, 1, 4]);
  });
});

describe('spawnRound (the chaingun)', () => {
  it('is ONE pellet-kind round inside its tight cone, at pellet speed', () => {
    for (let seed = 1; seed < 50; seed++) {
      const r = spawnRound([0, 1, 0], FWD, seed);
      const v = Math.hypot(...r.vel);
      expect(v).toBeCloseTo(CHAINGUN_ROUND.speed, 6);
      expect(Math.acos(-r.vel[2] / v)).toBeLessThanOrEqual(CHAINGUN_ROUND.spreadRad + 1e-9);
      expect(r.kind).toBe('pellet');
      expect(r.radius).toBeLessThan(GRAPESHOT.radius);
    }
  });
  it('is deterministic per seed and differs across seeds', () => {
    expect(spawnRound([0, 0, 0], FWD, 7).vel).toEqual(spawnRound([0, 0, 0], FWD, 7).vel);
    expect(spawnRound([0, 0, 0], FWD, 7).vel).not.toEqual(spawnRound([0, 0, 0], FWD, 8).vel);
  });
});

describe('segmentPointDistance (the pellet-vs-actor broad phase)', () => {
  it('finds a body on the line far along a long step (the old double division rejected it)', () => {
    // A 3.3 m step (80 m/s at ~24 fps, or a sector first step from the eye): torso 2.5 m along it.
    expect(segmentPointDistance([0, 1, 0], [0, 1, 3.3], [0, 1, 2.5])).toBeCloseTo(0, 9);
    // The old maths put the closest point at 2.5/3.3 m along → 1.74 m off: past the 1.35 m reject.
  });
  it('clamps to the ends and measures off-line distance', () => {
    expect(segmentPointDistance([0, 0, 0], [0, 0, 4], [0, 0, 6])).toBeCloseTo(2, 9);
    expect(segmentPointDistance([0, 0, 0], [0, 0, 4], [0, 0, -1])).toBeCloseTo(1, 9);
    expect(segmentPointDistance([0, 0, 0], [0, 0, 4], [1, 0, 2])).toBeCloseTo(1, 9);
  });
  it('a zero-length step measures from its point', () => {
    expect(segmentPointDistance([1, 2, 3], [1, 2, 3], [1, 2, 5])).toBeCloseTo(2, 9);
  });
});
