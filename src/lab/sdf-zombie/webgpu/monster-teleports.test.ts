import { describe, expect, it } from 'vitest';
import type { ArrivalDef } from './level-def';
import { ARRIVAL_FIRST_S, ARRIVAL_GAP_S, makeArrivals, stepArrivals } from './monster-teleports';

const def = (spawn: string, group: string, x = 0): ArrivalDef => ({ spawn, group, pos: [x, 0, 0], yaw: 0 });
const DT = 1 / 60;

function run(defs: ArrivalDef[], secs: number, over: Partial<Parameters<typeof stepArrivals>[3]> = {}) {
  const st = makeArrivals(), log: { t: number; id: string }[] = [];
  for (let i = 0; i < secs / DT; i++) {
    for (const a of stepArrivals(defs, st, DT, { alive: () => true, alerted: () => false, clear: () => true, ...over })) log.push({ t: i * DT, id: a.spawn });
  }
  return log;
}

describe('stepArrivals', () => {
  it('nobody goes until someone in the room notices; then the whole room, one at a time', () => {
    const defs = [def('a', 'r'), def('b', 'r'), def('c', 'other', 9)];
    expect(run(defs, 3)).toEqual([]);
    const log = run(defs, 3, { alerted: id => id === 'b' });
    expect(log.map(l => l.id)).toEqual(['a', 'b']);
    expect(log[0]!.t).toBeCloseTo(ARRIVAL_FIRST_S, 1);
    expect(log[1]!.t - log[0]!.t).toBeCloseTo(ARRIVAL_GAP_S, 1);
  });
  it('waits for the landing spot, and the dead never come', () => {
    expect(run([def('a', 'r')], 2, { alerted: () => true, clear: () => false })).toEqual([]);
    expect(run([def('a', 'r'), def('b', 'r')], 2, { alerted: () => true, alive: id => id === 'b' }).map(l => l.id)).toEqual(['b']);
  });
  it('two rooms that share a pad do not land in the same step', () => {
    const log = run([def('a', 'r'), def('b', 'q')], 2, { alerted: () => true });
    expect(log).toHaveLength(2);
    expect(log[0]!.t).not.toBe(log[1]!.t);
  });
});
