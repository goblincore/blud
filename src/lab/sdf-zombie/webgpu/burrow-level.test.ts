// @ts-expect-error — node:fs available in vitest
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { burrowLevel, GULLET } from '../../../../scripts/levels/burrow_layout';
import { createBurrow, type BurrowProbe } from './burrow';
import { buildSectorGround } from './sector-ground';
import { parseLevel } from './sector-json';

const raw = JSON.parse(readFileSync('public/assets/levels/gullet-test.level.json', 'utf8'));
const def = parseLevel(raw), map = def.sectors!, b = createBurrow(map.burrow!), ground = buildSectorGround(map);

describe('the test tunnel', () => {
  it('is what its script writes, and the game accepts it', () => expect(JSON.parse(JSON.stringify(burrowLevel(GULLET)))).toEqual(raw));

  it('every slice is under the path, in order, and the floor drawn is the floor walked on', () => {
    const probe: BurrowProbe = { d: 0, s: 0, up: 0, skin: 0, sac: 0 };
    for (const p of b.samples) {
      if (p.s < 0.6 || p.s > b.length - 0.6) continue;
      const s = ground.sectorAt(p.x, p.z);
      expect(s).toBeGreaterThanOrEqual(0);
      // The drawn floor is where the field turns from flesh to hollow, going up.
      let y = p.floor - 0.3;
      while (b.at(p.x, y, p.z, probe).d < 0) y += 0.01;
      expect(Math.abs(y - map.sectors[s]!.floor), `at ${p.s.toFixed(1)} m`).toBeLessThan(0.16);
    }
  });

  it('a body keeps its head and shoulders out of the flesh everywhere it can walk', () => {
    const probe: BurrowProbe = { d: 0, s: 0, up: 0, skin: 0, sac: 0 };
    for (const p of b.samples) {
      if (p.s < 0.8 || p.s > b.length - 0.8 || map.burrow!.valves.some(v => Math.abs(p.s - v) < 0.4)) continue;
      const w = p.half - 0.2 - 0.34;
      for (const k of [-1, 0, 1]) for (const y of [0.8, 1.62]) expect(b.at(p.x - p.tz * w * k, p.floor + y, p.z + p.tx * w * k, probe).d, `${p.s.toFixed(1)} m, ${k}, ${y}`).toBeGreaterThan(0);
    }
  });
});
