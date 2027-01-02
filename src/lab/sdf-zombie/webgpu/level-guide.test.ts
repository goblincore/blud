import { describe, expect, it } from 'vitest';
import type { GuideDef } from './level-def';
import { nextStep, stepText } from './level-guide';

const at = (x: number): [number, number, number] => [x, 0, 0];
const way = (from: number, to: number, x: number, more: object = {}) => [{ from, to, at: at(x), ...more }, { from: to, to: from, at: at(x) }];
/** 0 start - 1 hall - 2 (blue door) exit; the key is in 3, behind a line in 4; 5 is a secret off the hall. */
const G: GuideDef = {
  ways: [...way(0, 1, 5), ...way(1, 2, 20, { needs: 'key-blue' }), ...way(1, 3, 10, { needs: 'line.tag-1' }), ...way(0, 4, -5), ...way(1, 5, 12)],
  gives: [{ sector: 3, what: 'key-blue', at: at(11) }, { sector: 4, what: 'line.tag-1', at: at(-8) }],
  exits: [{ sector: 2, at: at(25) }], secrets: [{ sector: 5, at: at(13) }], forced: [], kills: [],
};
const next = (sector: number, held: string[], g = G) => nextStep(g, sector, at(0), new Set(held));

describe('nextStep', () => {
  it('names each thing in the order it is needed, then the exit', () => {
    expect(next(0, [])).toMatchObject({ what: 'line.tag-1', at: at(-8), distance: 8 });
    expect(next(4, ['line.tag-1'])).toMatchObject({ what: 'key-blue' });
    expect(next(3, ['line.tag-1', 'key-blue'])!.via).toEqual([{ at: at(10), pad: false }, { at: at(20), pad: false }]);
    expect(next(2, ['line.tag-1', 'key-blue'])!.what).toBe('exit');
  });
  it('says nothing when it knows no way', () => {
    expect(next(0, [], { ...G, gives: G.gives.slice(0, 1) })).toBeNull();
  });
  it('a way or an exit held by a fight says to fight', () => {
    expect(next(1, ['key-blue'], { ...G, kills: ['kills.first'], exits: [{ sector: 2, at: at(25), needs: 'kills.first' }] })!.what).toBe('kill');
    const shut = { ...G, kills: ['kills.first'], ways: [...way(0, 2, 5, { needs: 'kills.first' })] };
    expect(next(0, [], shut)).toMatchObject({ what: 'kill', at: at(5) });
    expect(next(0, ['kills.first'], shut)!.what).toBe('exit');
  });
  it('a trigger that waits is no way on until then, and who must die is gone to where they stand', () => {
    // The ring from the hall: its line does nothing before the key, and the fight behind it opens the exit.
    const g: GuideDef = { ...G, ways: [...way(0, 1, 5), ...way(0, 3, -5), ...way(1, 4, 8, { needs: 'ring' }), ...way(1, 2, 20, { needs: 'dead' })], kills: ['dead'],
      gives: [{ sector: 3, what: 'key-blue', at: at(-9) }, { sector: 1, what: 'ring', at: at(6), needs: ['key-blue'] },
        { sector: 4, what: 'dead#4', at: at(9) }, { sector: 4, what: 'dead', at: at(9), needs: ['dead#4'] }] };
    expect(next(0, [], g)).toMatchObject({ what: 'key-blue' });
    expect(next(0, ['key-blue'], g)).toMatchObject({ what: 'ring' });
    expect(next(1, ['key-blue', 'ring'], g)).toMatchObject({ what: 'kill', at: at(9) });
    expect(next(1, ['key-blue', 'ring', 'dead'], g)!.what).toBe('exit');
  });
  it('a pad sector sends on whoever walks in; who arrives there by pad walks off', () => {
    const g: GuideDef = { ...G, ways: [...way(0, 1, 5), { from: 1, to: 3, at: at(6), pad: true }, ...way(1, 2, 7), ...way(3, 2, 30)], forced: [1] };
    expect(next(0, [], g)!.via.map(v => v.at[0])).toEqual([5, 6, 30]);
    expect(next(1, [], g)!.via.map(v => v.at[0])).toEqual([7]);
  });
  it('looks for a secret only when asked', () => {
    expect(nextStep(G, 0, at(0), new Set(), [5])).toMatchObject({ what: 'secret', at: at(13) });
  });
  it('reads as an order', () => {
    expect(stepText({ what: 'key-blue', at: at(1), via: [], distance: 12.4 }, true)).toBe('GET THE BLUE KEY · 12 m · TAKE THE TELEPORTER');
  });
});
