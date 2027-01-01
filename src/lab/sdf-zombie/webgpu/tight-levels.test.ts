// The committed small, tight levels (scripts/levels/tighten_level.py): the game refuses to start on a level it cannot
// read, or whose art file is missing.
// @ts-expect-error — node:fs available in vitest
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseLevel } from './sector-json';

const DIR = 'public/assets/levels/';

describe('small, tight levels', () => {
  it.each(['toxic-gestation'])('%s is a level the game can start', (id: string) => {
    const raw = JSON.parse(readFileSync(`${DIR}${id}.level.json`, 'utf8')) as { id: string; art?: string };
    expect(raw.id).toBe(id);
    expect(() => parseLevel(raw)).not.toThrow();
    if (raw.art) expect(existsSync(DIR + raw.art)).toBe(true);
  });
});
