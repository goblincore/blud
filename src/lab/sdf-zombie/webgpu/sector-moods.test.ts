import { describe, expect, it } from 'vitest';
import type { LevelDef } from './level-def';
import { NEUTRAL_FILL, scaleMoods, stripMoods } from './sector-moods';

describe('stripMoods', () => {
  it('clears sector tints and neutralises fill lights, leaving fire lights alone', () => {
    const def = { sectors: { sectors: [{ tint: [1, 0, 0] }, {}] },
      rooms: [{ accents: [{ fixture: 'none', color: [1, 0, 0] }, { fixture: 'none', mood: 'fire', color: [1, 0.3, 0] }, { fixture: 'tube', color: [0, 1, 0] }] }] } as unknown as LevelDef;
    stripMoods(def);
    expect(def.sectors!.sectors[0]!.tint).toBeUndefined();
    expect(def.rooms[0]!.accents[0]!.color).toEqual([...NEUTRAL_FILL]);
    expect(def.rooms[0]!.accents[1]!.color).toEqual([1, 0.3, 0]);
    expect(def.rooms[0]!.accents[2]!.color).toEqual([0, 1, 0]);
  });
});

describe('scaleMoods', () => {
  const def = () => ({ sectors: { sectors: [{ tint: [0.5, 1, 1.2] }, {}] }, rooms: [{ accents: [{ fixture: 'none', color: [0.5, 0.92, 0.82] }] }] }) as unknown as LevelDef;
  it('moves the tint and the fill colour away from neutral by its factor, never to black', () => {
    const half = def(); scaleMoods(half, 0.5);
    half.sectors!.sectors[0]!.tint!.forEach((v, i) => expect(v).toBeCloseTo([0.75, 1, 1.1][i]!));
    expect(half.rooms[0]!.accents[0]!.color[0]).toBeCloseTo(0.75);
    const triple = def(); scaleMoods(triple, 3);
    expect(triple.sectors!.sectors[0]!.tint![0]).toBe(0.05);
    expect(triple.sectors!.sectors[1]!.tint).toBeUndefined();
  });
});
