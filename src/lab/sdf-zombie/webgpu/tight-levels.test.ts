// The committed small, tight levels (scripts/levels/tighten_level.py): the game refuses to start on a level it cannot
// read, or whose art file is missing.
// @ts-expect-error — node:fs available in vitest
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseLevel } from './sector-json';

const DIR = 'public/assets/levels/';

describe('small, tight levels', () => {
  it.each(['toxic-gestation', 'lying-in-ward', 'gullet-test'])('%s is a level the game can start', (id: string) => {
    const raw = JSON.parse(readFileSync(`${DIR}${id}.level.json`, 'utf8')) as { id: string; art?: string };
    expect(raw.id).toBe(id);
    expect(() => parseLevel(raw)).not.toThrow();
    if (raw.art) expect(existsSync(DIR + raw.art)).toBe(true);
  });

  // Halls of the Damned, which the ward was cut from, had twelve doors that never answered: ambushes waiting for a line to be crossed.
  it('every door in the ward opens: by itself, or with the one key that lies in it', () => {
    const { doors = [], pickups = [] } = JSON.parse(readFileSync(`${DIR}lying-in-ward.level.json`, 'utf8')) as {
      doors?: { id: string; key?: string; sealed?: boolean }[]; pickups?: { item: string }[];
    };
    expect(doors.length).toBeGreaterThan(10);
    expect(doors.filter(d => d.sealed)).toEqual([]);
    expect(doors.filter(d => d.key).map(d => d.key)).toEqual(['yellow']);
    expect(pickups.filter(p => p.item.startsWith('key')).map(p => p.item)).toEqual(['key-yellow']);
  });
});
