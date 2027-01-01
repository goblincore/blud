// The committed cut-down levels (scripts/levels/tighten_level.py): the game refuses to start on a level it cannot read,
// or whose art file is missing.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseLevel } from './sector-json';

const DIR = resolve(__dirname, '../../../../public/assets/levels');
const files = readdirSync(DIR).filter(f => /^doom-tight-.*\.level\.json$/.test(f));

describe('cut-down levels', () => {
  it('has some', () => expect(files).toContain('doom-tight-toxin.level.json'));
  it.each(files)('%s is a level the game can start', f => {
    const raw = JSON.parse(readFileSync(resolve(DIR, f), 'utf8')) as { id: string; art?: string };
    expect(`${raw.id}.level.json`).toBe(f);
    expect(() => parseLevel(raw)).not.toThrow();
    if (raw.art) expect(existsSync(resolve(DIR, raw.art))).toBe(true);
  });
});
