// src/lab/sdf-zombie/wall-crawl.test.ts
//
// The climber's surfaces (wall-crawl.ts) and his decisions on them (crawl-brain.ts, stalk-brain.ts), in rooms of lines
// as a sector level has them and rooms of boxes as the arena has (webgpu/crawl-world.ts).
import { describe, expect, it } from 'vitest';
import { crawlWorldOf } from './webgpu/crawl-world';
import { buildSectorGround } from './webgpu/sector-ground';
import type { SectorMap } from './webgpu/sector-def';
import { aimPlunge, clingOf, CRAWL, crawlMid, gazeOff, hangCrawl, letGo, mountCrawl, planCrawl, routeAt, routeFoot, routeLength, stepCrawl, stepFree, surfacePoint, type CrawlRoute, type CrawlWorld } from './wall-crawl';
import { hurtStalkBrain, makeStalkBrain, STALK, stepStalkBrain, type StalkBrain } from './stalk-brain';
import { KILN_STALK } from './kiln';
import { makeRng } from './wander';
import { dot, len, qRotate, sub } from './vec';
import type { Vec3 } from './types';

/** Two rooms, x -4..4, z -5..0 and z 0.5..5.5, joined by a doorway 1.2 m wide and 2 m high through a wall 0.5 m thick. */
function rooms(ceil = 2.4, sky = false, door = false): { world: CrawlWorld; map: SectorMap } {
  const v: [number, number][] = [[-4, -5], [4, -5], [4, 0], [0.6, 0], [-0.6, 0], [-4, 0], [-4, 0.5], [-0.6, 0.5], [0.6, 0.5], [4, 0.5], [4, 5.5], [-4, 5.5]];
  const sector = (c: number, m: string) => ({ floor: 0, ceil: c, light: 1, special: 'none', zone: 0, materials: { floor: 'a', ceil: m, wall: 'a' } });
  const sectors = [sector(ceil, sky ? 'sky' : 'a'), sector(2, 'a'), sector(ceil, sky ? 'sky' : 'a')];
  const inside = (s: number): Vec3 => s === 0 ? [0, 0, -2.5] : s === 1 ? [0, 0, 0.25] : [0, 0, 3];
  const line = (a: number, b: number, front: number, back = -1) => {
    // The front sector lies to the left of a -> b, as sector-def.ts has it.
    const c = inside(front), side = (v[b]![0] - v[a]![0]) * (c[2] - v[a]![1]) - (v[b]![1] - v[a]![1]) * (c[0] - v[a]![0]);
    return { v: side > 0 ? [a, b] : [b, a], front, back, door: null, exit: false };
  };
  const lines = [line(0, 1, 0), line(1, 2, 0), line(2, 3, 0), line(3, 4, 0, 1), line(4, 5, 0), line(5, 0, 0), line(4, 7, 1), line(3, 8, 1), line(7, 8, 2, 1),
    line(6, 7, 2), line(8, 9, 2), line(9, 10, 2), line(10, 11, 2), line(11, 6, 2)];
  const map = { vertices: v, sectors, lines } as unknown as SectorMap, ground = buildSectorGround(map);
  if (door) ground.doors.lineDoor[0] = 0;
  const r = 0.34;
  const stand = (x: number, z: number) => Math.abs(x) < 4 - r && (z > -5 + r && z < -r || z > 0.5 + r && z < 5.5 - r) || Math.abs(x) < 0.6 - r && z > -1 && z < 1.5;
  return { world: crawlWorldOf({ boxes: [], stand, sectors: { map, ground } }), map };
}
const walkable = (w: CrawlWorld, from: { x: number; z: number }) => (to: Vec3) => {
  for (let i = 0; i <= 20; i++) if (!w.stand(from.x + (to[0] - from.x) * i / 20, from.z + (to[2] - from.z) * i / 20)) return false;
  return true;
};
const plan = (w: CrawlWorld, from: { x: number; z: number }, prey: { x: number; z: number }, roll: number) => planCrawl(w, from, prey, walkable(w, from), roll);
const ROLLS = Array.from({ length: 24 }, (_, i) => i / 24);

describe('finding a way up', () => {
  it('goes up a wall and out over the player, in a room 2.4 m high and in one 4 m high', () => {
    for (const ceil of [2.4, 4]) {
      const { world } = rooms(ceil), ways = ROLLS.map(r => plan(world, { x: -2, z: -3 }, { x: 1.5, z: -2 }, r)).filter(r => r !== null);
      expect(ways.length).toBeGreaterThan(20);
      const over = ways.filter(r => r.ceil !== null);
      expect(over.length).toBeGreaterThan(8);
      for (const r of over) {
        expect(r.ceil).toBeCloseTo(ceil);
        expect(Math.hypot(r.perch[0] - 1.5, r.perch[2] + 2)).toBeLessThan(CRAWL.perch.far);
      }
    }
  });

  it('never picks the doorway: not its jambs, not the lintel over it, and never a stop inside it', () => {
    const { world } = rooms();
    for (const x of [-2, 0, 0.5, 2]) for (const z of [-1, -2.5]) for (const r of ROLLS) {
      const way = plan(world, { x, z }, { x: 0, z: -4 }, r);
      if (!way) continue;
      // His whole width stays clear of the opening where he climbs its wall.
      if (Math.abs(way.wall[2]) < 0.01) expect(Math.abs(way.wall[0])).toBeGreaterThan(0.6 + CRAWL.half - 0.01);
      expect(way.perch[2]).toBeLessThan(-0.01);
    }
    // Hunting someone through it, he does not stop in it either.
    for (const r of ROLLS) {
      const way = plan(world, { x: 0, z: -2 }, { x: 0, z: 1.6 }, r);
      if (way) expect(way.perch[2] < -0.3 || way.perch[2] > 0.8).toBe(true);
    }
  });

  it('leaves doors alone, and has only the wall under an open sky', () => {
    const shut = rooms(2.4, false, true);
    for (const r of ROLLS) { const way = plan(shut.world, { x: 0, z: -3.5 }, { x: 0, z: -0.8 }, r); if (way) expect(way.wall[2]).not.toBeCloseTo(-5); }
    const sky = ROLLS.map(r => plan(rooms(3, true).world, { x: -2, z: -3 }, { x: 1.5, z: -2 }, r)).filter(r => r !== null);
    expect(sky.length).toBeGreaterThan(10);
    for (const r of sky) { expect(r.ceil).toBeNull(); expect(r.hold).toBeGreaterThanOrEqual(CRAWL.hold.least); }
  });

  it('knows a wall of boxes from a crate and a gate', () => {
    const wall = { min: [-5, 0, -4] as Vec3, max: [5, 3, -3.7] as Vec3 }, crate = { min: [-5, 0, 3] as Vec3, max: [5, 1, 4] as Vec3 };
    const world = (gate: boolean) => crawlWorldOf({ boxes: [wall, crate], moving: b => gate && b === wall, stand: (_x, z) => z > -3.36 && z < 2.66, ceilAt: () => 3 });
    const ways = ROLLS.map(r => plan(world(false), { x: 0, z: 0 }, { x: 2, z: 1 }, r)).filter(r => r !== null);
    expect(ways.length).toBeGreaterThan(0);
    for (const r of ways) expect(r.normal).toEqual([0, 0, 1]);
    for (const r of ROLLS) expect(plan(world(true), { x: 0, z: 0 }, { x: 2, z: 1 }, r)).toBeNull();
  });
});

const way = (ceil: number | null, hold = 1.9): CrawlRoute => ({ wall: [0, 0, -5], normal: [0, 0, 1], floor: 0, ceil, hold, perch: ceil === null ? [0, hold, -5] : [0.5, ceil, -2] });

describe('lying along it', () => {
  it('turns steadily through both corners: back to the wall, then back to the ceiling', () => {
    const r = way(2.4), L = routeLength(r), a = routeAt(r, 0), z = routeAt(r, L);
    expect(a.at).toEqual(routeFoot(r));
    expect(a.tilt[3]).toBeCloseTo(1);
    expect(z.at[1]).toBeCloseTo(2.4);
    expect(qRotate(z.tilt, [0, 1, 0])[1]).toBeCloseTo(-1);
    let was = a;
    for (let i = 1; i <= 400; i++) {
      const p = routeAt(r, L * i / 400);
      expect(len(sub(p.at, was.at))).toBeLessThan(L / 400 * 1.01);
      // No snap in how he lies, and his middle clear of wall, floor and ceiling.
      expect(dot(p.up, was.up)).toBeGreaterThan(0.999);
      const mid: Vec3 = [p.at[0] + p.up[0] * CRAWL.belly, p.at[1] + p.up[1] * CRAWL.belly, p.at[2] + p.up[2] * CRAWL.belly];
      expect(mid[2] + 5).toBeGreaterThan(CRAWL.belly - 0.01);
      expect(mid[1]).toBeGreaterThan(CRAWL.belly - 0.01); expect(mid[1]).toBeLessThan(2.4 - CRAWL.belly + 0.01);
      expect(len(sub(qRotate(p.tilt, [0, 1, 0]), p.up))).toBeLessThan(1e-9);
      was = p;
    }
  });

  it('climbs head first and faces the player from where he stops', () => {
    const { world } = rooms();
    let c = mountCrawl(way(2.4), { x: 0.1, z: -4.3, yaw: Math.PI }), onWall: Vec3 | null = null, there = false;
    for (let i = 0; i < 400 && !there; i++) {
      const s = stepCrawl(c, 1 / 60, 3, null); c = s.crawl; there = s.there;
      if (c.on === 'route' && !onWall && qRotate(c.tilt, [0, 1, 0])[2] > 0.999) onWall = qRotate(c.tilt, [Math.sin(c.yaw), 0, Math.cos(c.yaw)]);
    }
    expect(there).toBe(true);
    expect(onWall![1]).toBeGreaterThan(0.9);
    expect(len(sub(c.at, [0.5, 2.4, -2]))).toBeLessThan(0.1);
    for (let i = 0; i < 90; i++) c = stepCrawl(c, 1 / 60, 0, [3, 1.4, -2]).crawl;
    expect(qRotate(c.tilt, [Math.sin(c.yaw), 0, Math.cos(c.yaw)])[0]).toBeGreaterThan(0.98);
    const cling = clingOf(c, world);
    expect(cling.ground[1]).toBe(0);
    expect(cling.holds.some(h => h.normal[1] === -1)).toBe(true);
  });

  it('puts each limb on the surface before it', () => {
    const holds = [{ at: [0, 0, -4.4] as Vec3, normal: [0, 1, 0] as Vec3 }, { at: [0, 0, -5] as Vec3, normal: [0, 0, 1] as Vec3 }];
    expect(surfacePoint(holds, [0, 0.5, -4.5], [0, 0, -4.2]).at[1]).toBeCloseTo(0);
    expect(surfacePoint(holds, [0, 0.5, -4.5], [0, 0.9, -4.95]).at[2]).toBeCloseTo(-5);
    expect(surfacePoint([], [0, 1, 0], [0, 2, 0])).toEqual({ at: [0, 2, 0], normal: null });
  });
});

describe('coming down', () => {
  it('lands on the spot it was aimed at, the right way up, and never through a wall', () => {
    const { world } = rooms();
    let c = mountCrawl(way(2.4), { x: 0, z: -4.4, yaw: Math.PI });
    for (let i = 0; i < 400; i++) c = stepCrawl(c, 1 / 60, 3, null).crawl;
    const aim = aimPlunge(c, world, { x: 1.5, z: -3 }, 7.5, 0)!;
    expect(aim).not.toBeNull();
    let f = { crawl: letGo(c, world, aim.vel, 0), landed: false }, n = 0;
    for (; n < 200 && !f.landed; n++) f = stepFree(f.crawl, 1 / 60, world);
    expect(f.landed).toBe(true);
    expect(Math.hypot(crawlMid(f.crawl)[0] - 1.5, crawlMid(f.crawl)[2] + 3)).toBeLessThan(0.2);
    expect(f.crawl.tilt).toEqual([0, 0, 0, 1]);
    expect(aimPlunge(c, world, { x: 1.5, z: 3 }, 30, 0)).toBeNull();
    let g = { crawl: letGo(c, world, [0, 0, 12], 0), landed: false };
    for (let i = 0; i < 200 && !g.landed; i++) g = stepFree(g.crawl, 1 / 60, world);
    expect(g.crawl.at[2]).toBeLessThan(-0.33);
  });
});

/** A hunt in the first room: a point for a body, moved as the game moves it. */
function hunt(sec: number, o: Partial<{ seed: number; hit: (b: StalkBrain) => 'heavy' | 'light' | null; tuning: typeof STALK | typeof KILN_STALK; gone: number; hands: (t: number) => boolean; facing: number; ceil: number }> = {}) {
  const { world } = rooms(o.ceil ?? 2.4), K = o.tuning ?? STALK, rng = makeRng(o.seed ?? 3), dt = 1 / 60;
  let b = makeStalkBrain(K), x = -2, z = -3, yaw = 0;
  const log: { state: string; t: number; up: number; mid: Vec3 | null; contact: string | null; at: Vec3; feet: [number, number]; facing?: number }[] = [];
  for (let i = 0; i < sec * 60; i++) {
    const t = i * dt, prey = o.gone !== undefined && t > o.gone ? null : { x: 1 + Math.sin(t * 0.5), z: -2, facing: o.facing ?? Math.atan2(x - 1, z + 2) };
    const out = stepStalkBrain(b, { dt, self: { x, z, yaw }, player: prey, alerted: false, sight: !!prey, roll: rng(), roll2: rng(), clear: walkable(world, { x, z }), arm: true, crawl: world, hands: o.hands?.(t) ?? true }, K);
    b = out.brain;
    const cling = out.command?.cling;
    if (cling) { [x, , z] = cling.ground; yaw = cling.yaw; }
    else {
      if (out.advance) { x += out.advance[0]; z += out.advance[2]; }
      else if (out.target && !out.halt) { const d = Math.hypot(out.target[0] - x, out.target[2] - z), s = Math.min(d, out.speed * dt); if (d > 1e-6) { x += (out.target[0] - x) / d * s; z += (out.target[2] - z) / d * s; yaw = Math.atan2(out.target[0] - x, out.target[2] - z); } }
      if (out.command?.face !== undefined) yaw = out.command.face;
    }
    log.push({ state: b.state, t, up: cling ? qRotate(cling.tilt, [0, 1, 0])[1] : 1, mid: b.climb ? crawlMid(b.climb.body) : null, contact: out.contact, at: cling?.at ?? [x, 0, z], feet: [x, z] });
    const h = o.hit?.(b);
    if (h) b = hurtStalkBrain(b, h === 'heavy', K);
  }
  return log;
}

describe('the hunt from above', () => {
  const runs = [1, 2, 3, 4].map(seed => hunt(60, { seed }));
  it('climbs, hangs from the ceiling, warns and drops, and still fights on the floor', () => {
    for (const log of runs) {
      for (const s of ['mount', 'climb', 'lurk', 'poise', 'plunge', 'throw']) expect(log.some(l => l.state === s), s).toBe(true);
      expect(log.some(l => l.up < -0.99)).toBe(true);
      const off = log.filter(l => l.mid).length / log.length;
      expect(off).toBeGreaterThan(0.12); expect(off).toBeLessThan(0.7);
    }
    expect(runs.flat().some(l => l.contact === 'pounce' && l.state === 'plunge')).toBe(true);
  });

  it('never drops to hurt without the whole warning first, and hurts once a drop', () => {
    for (const log of runs) log.forEach((l, i) => {
      if (l.contact !== 'pounce' || l.state !== 'plunge') return;
      let k = i; while (log[k]!.state === 'plunge') k--;
      expect(log[k]!.state).toBe('poise');
      let n = 0; while (log[k]!.state === 'poise') { k--; n++; }
      expect(n / 60).toBeGreaterThan(STALK.crawl.poise.sec - 0.05);
      for (let j = i + 1; log[j]?.state === 'plunge'; j++) expect(log[j]!.contact).toBeNull();
    });
  });

  it('warns for longer where the player is not looking, every time', () => {
    let behind = 0, seen = 0;
    for (const facing of [0, Math.PI]) for (const seed of [1, 2]) {
      const log = hunt(60, { seed, facing });
      log.forEach((l, i) => {
        if (l.state !== 'poise' || log[i - 1]!.state === 'poise') return;
        let n = i; while (log[n]?.state === 'poise') n++;
        if (log[n]?.state !== 'plunge') return;
        const off = gazeOff({ x: 1 + Math.sin(l.t * 0.5), z: -2, facing }, { x: l.at[0], z: l.at[2] });
        if (Math.abs(off - 0.9) < 0.05) return;   // on the edge of the view: either will do
        if (off > 0.9) behind++; else seen++;
        expect((n - i) / 60).toBeGreaterThan(STALK.crawl.poise.sec + (off > 0.9 ? STALK.crawl.poise.unseen : 0) - 0.05);
      });
    }
    expect(behind).toBeGreaterThan(3); expect(seen).toBeGreaterThan(3);
  });

  it('stays inside the room and moves without a jump', () => {
    for (const log of runs) log.forEach((l, i) => {
      if (!l.mid) return;
      expect(Math.abs(l.mid[0])).toBeLessThan(4 - 0.3); 
      // In one room or the other, never in the wall between or its doorway.
      expect(l.mid[2] < -0.3 && l.mid[2] > -4.7 || l.mid[2] > 0.8 && l.mid[2] < 5.2, String(l.mid)).toBe(true);
      expect(l.mid[1]).toBeGreaterThan(CRAWL.belly - 0.01); expect(l.mid[1]).toBeLessThan(2.4 - CRAWL.belly + 0.01);
      const was = log[i - 1]!;
      if (was.mid) expect(len(sub(l.mid, was.mid))).toBeLessThan(0.17);
      expect(Math.hypot(l.feet[0] - was.feet[0], l.feet[1] - was.feet[1])).toBeLessThan(0.25);
    });
  });

  it('a hard hit throws him off and down on his back; a light one only hurries him', () => {
    for (const at of ['climb', 'lurk', 'poise'] as const) {
      let done = false;
      const log = hunt(40, { seed: 2, hit: b => !done && b.state === at && b.t > (at === 'climb' ? 0.7 : 0.05) ? (done = true, 'heavy') : null });
      const i = log.findIndex(l => l.state === 'tumble');
      expect(i, at).toBeGreaterThan(0);
      const k = log.findIndex((l, j) => j > i && l.state !== 'tumble');
      expect(log[k]!.state).toBe('down');
      expect(log[k]!.t - log[i]!.t).toBeLessThan(0.8);
      expect(log.slice(i, k + 30).every(l => l.contact === null)).toBe(true);
    }
    let lit = false;
    const light = hunt(40, { seed: 2, hit: b => !lit && b.state === 'lurk' ? (lit = true, 'light') : null });
    expect(light.some(l => l.state === 'tumble')).toBe(false);
  });

  it('comes down when there is nobody to hunt, and falls when he loses an arm', () => {
    const i = hunt(40, { seed: 2 }).findIndex(l => l.state === 'lurk');
    const log = hunt(40, { seed: 2, gone: i / 60 });
    expect(log.slice(i + 90).every(l => l.mid === null && l.contact === null)).toBe(true);
    const off = hunt(40, { seed: 2, hands: t => t < i / 60 });
    expect(off.slice(i, i + 4).some(l => l.state === 'tumble')).toBe(true);
    expect(off.slice(i + 90).every(l => l.mid === null)).toBe(true);
  });

  it('leaves the kiln on the floor', () => {
    expect(hunt(60, { tuning: KILN_STALK }).every(l => l.mid === null)).toBe(true);
  });
});

describe('waiting overhead', () => {
  const hang = (sec: number, seenAt: number, o: Partial<{ held: (t: number) => boolean; shotAt: number; seed: number }> = {}) => {
    const { world } = rooms(2.4), rng = makeRng(o.seed ?? 3), dt = 1 / 60, log: { state: string; t: number; y: number; contact: string | null }[] = [];
    let b = makeStalkBrain(STALK, Math.PI / 2), x = -2, z = -3, yaw = 0;
    for (let i = 0; i < sec * 60; i++) {
      const t = i * dt, sight = t >= seenAt;
      if (o.shotAt !== undefined && Math.abs(t - o.shotAt) < dt / 2) b = hurtStalkBrain(b, false, STALK);
      const out = stepStalkBrain(b, { dt, self: { x, z, yaw }, player: sight ? { x: 0.3, z: -2 } : null, alerted: sight, sight, roll: rng(), roll2: rng(), clear: walkable(world, { x, z }), arm: true,
        crawl: world, hands: true, held: o.held?.(t) ?? false }, STALK);
      b = out.brain;
      const cling = out.command?.cling;
      if (cling) { [x, , z] = cling.ground; yaw = cling.yaw; }
      log.push({ state: b.state, t, y: cling?.at[1] ?? 0, contact: out.contact });
    }
    return log;
  };
  it('he hangs from the ceiling from the first step, and comes down on you once he has seen you', () => {
    const log = hang(8, 2);
    expect(log.filter(l => l.t < 2).every(l => l.state === 'hang' && Math.abs(l.y - 2.4) < 1e-6)).toBe(true);
    expect(log.find(l => l.state !== 'hang')!.t).toBeLessThan(2.05);
    const order = log.map(l => l.state).filter((s, i, a) => s !== a[i - 1]);
    expect(order.slice(0, 2)).toEqual(['hang', 'lurk']);
    expect(order).toContain('poise');
    expect(order.indexOf('plunge')).toBeGreaterThan(order.indexOf('poise'));
  });
  it('one who waits for an event lets you by until it has fired, unless he is shot', () => {
    expect(hang(6, 0, { held: t => t < 4 }).find(l => l.state !== 'hang')!.t).toBeCloseTo(4, 1);
    expect(hang(6, 0, { held: () => true, shotAt: 1 }).find(l => l.state !== 'hang')!.t).toBeCloseTo(1, 1);
  });
  it('under no ceiling he can hold, he starts on the floor', () => {
    const { world } = rooms(3, true);
    expect(hangCrawl(world, { x: -2, z: -3 }, 0)).toBeNull();
  });
});
