// src/lab/sdf-zombie/webgpu/crawl-world.test.ts
//
// The thin imp on the walls of a real sector level (toxic-gestation: rooms 2.3 to 4.8 m high, doors, lifts, closets),
// his whole body and brain as the game runs them, without a renderer.
// @ts-expect-error — node:fs available in vitest
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildFromBlob } from '../body-normal-bake/regions';
import { characterEntry } from '../character-registry';
import { planCrawl, type CrawlWorld } from '../wall-crawl';
import { makeRng } from '../wander';
import { translateBody } from '../translate';
import { add, len, sub } from '../vec';
import type { Vec3 } from '../types';
import { sectorActiveLevel } from './active-level';
import { barrelBox } from './barrel-runtime';
import { crawlWorldOf } from './crawl-world';
import { makeStalkerMind } from './enemy-mind';
import { createZombieActor, type ActorOptions } from './game-actor';
import { parseSectorLevel } from './sector-json';
import { createSectorNavigation } from './sector-navigation';
import type { SectorGround } from './sector-ground';
import { sectorSightBlocker } from './sector-ray';

const def = parseSectorLevel(JSON.parse(readFileSync('public/assets/levels/toxic-gestation.level.json', 'utf8')));
const level = sectorActiveLevel(def), map = def.sectors!, ground = level.ground as SectorGround;
const boxes = [...level.staticColliders, ...(def.barrels ?? []).map(barrelBox)];
const nav = createSectorNavigation(map, ground, level.rooms, boxes);
const stand = (x: number, z: number) => nav.canStand([x, ground.floorAt(x, z), z]);
const world: CrawlWorld = crawlWorldOf({ boxes, stand, sectors: { map, ground } });
const blocked = sectorSightBlocker(map, ground);
const homes = def.spawns.map(s => s.pos);
/** A place in sight of `at`, `far` off, on floor he could cross. */
function preyAt(at: Vec3, far: number, rng: () => number): Vec3 | null {
  for (let i = 0; i < 40; i++) {
    const a = rng() * 2 * Math.PI, x = at[0] + Math.sin(a) * far, z = at[2] + Math.cos(a) * far, p: Vec3 = [x, ground.floorAt(x, z), z];
    if (stand(p[0], p[2]) && Math.abs(p[1] - at[1]) < 0.3 && nav.canTravel(at, p) && !blocked(add(at, [0, 1.4, 0]), add(p, [0, 1.4, 0]))) return p;
  }
  return null;
}

describe('the climber in a real level', () => {
  it('finds ways up in most rooms, always on a fixed wall clear of doors', () => {
    const rng = makeRng(5);
    let asked = 0, found = 0, over = 0;
    for (const at of homes) for (let n = 0; n < 6; n++) {
      const p = preyAt(at, 3 + 2 * rng(), rng);
      if (!p) continue;
      asked++;
      const way = planCrawl(world, { x: at[0], z: at[2] }, { x: p[0], z: p[2] }, to => nav.canStand([to[0], ground.floorAt(to[0], to[2]), to[2]]) && nav.canTravel(at, to), rng());
      if (!way) continue;
      found++; if (way.ceil !== null) over++;
      map.lines.forEach((l, i) => {
        if (ground.doors.lineDoor[i]! < 0) return;
        const a = map.vertices[l.v[0]]!, b = map.vertices[l.v[1]]!, mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        expect(Math.hypot(mid[0]! - way.perch[0], mid[1]! - way.perch[2])).toBeGreaterThan(0.6);
      });
      if (way.ceil !== null) expect(nav.passageAt?.(way.perch) ?? -1).toBe(-1);
    }
    expect(asked).toBeGreaterThan(80);
    expect(found / asked).toBeGreaterThan(0.4);
    expect(over).toBeGreaterThan(20);
  });

  it.each([0, 9, 22, 33])('keeps every joint inside the room, home %i', home => {
    const at = homes[home]!, rng = makeRng(home + 1), p = preyAt(at, 3.5, rng)!;
    const imp = characterEntry('imp'), mind = makeStalkerMind(), body = translateBody(buildFromBlob(imp.src), at);
    const actor = createZombieActor({ id: 1, room: 1, seed: 7 + home, start: at, bounds: nav.bounds, body, furniture: [], ground, navigation: nav, sectorSight: blocked, crawl: world,
      view: { setRootShift() {}, update() {}, setHeadRotation() {}, setTime() {} } as unknown as ActorOptions['view'], profile: imp.profile, mind, onMeleeContact: () => {} } as ActorOptions);
    let off = 0, was: Vec3[] | null = null, wasOff = false, deep = 0, fastest = 0;
    for (let i = 0; i < 60 * 24; i++) {
      const me = actor.pose().pos;
      actor.setBrainInput({ x: p[0], z: p[2], y: p[1], room: 1, facing: Math.atan2(me[0] - p[0], me[2] - p[2]) } as never, false);
      actor.step(1 / 60);
      const mid = actor.offFloor!(), pts = actor.rigJoints().points.map(v => [...v] as Vec3);
      const held = !!mid && ['climb', 'lurk', 'poise'].includes(actor.debug().state);
      if (mid) {
        off++;
        for (const q of pts) { const hit = world.cast(mid, q); if (hit) deep = Math.max(deep, len(sub(q, hit.at))); }
      }
      if (held && was && wasOff) pts.forEach((v, k) => { fastest = Math.max(fastest, len(sub(v, was![k]!)) * 60); });
      was = pts; wasOff = held;
    }
    expect(off / 60, 'seconds off the floor').toBeGreaterThan(3);
    // A joint is the middle of a limb: a claw presses its surface, and no limb goes through it.
    expect(deep, 'deepest joint (m)').toBeLessThan(0.1);
    // What his floor gait is allowed (motion-stalker.test.ts). A flicked knee or wrist went at 40 m/s.
    expect(fastest, 'fastest joint on a surface (m/s)').toBeLessThan(37);
  }, 30000);
});
