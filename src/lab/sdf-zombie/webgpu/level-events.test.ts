// src/lab/sdf-zombie/webgpu/level-events.test.ts
import { describe, expect, it } from 'vitest';
import type { GateDef, TriggerDef } from './level-def';
import { arriveAt, commandsFor, expandCues, gatesOpenedBy, killsDue, makeTriggerState, stepTriggers } from './level-events';

const trig = (id: string, event: string, once = true): TriggerDef =>
  ({ id, event, once, box: { min: [0, 0, 0], max: [2, 2, 2] } });

describe('stepTriggers', () => {
  it('fires on entering, not while standing inside', () => {
    const defs = [trig('t', 'wave.0', false)];
    let s = makeTriggerState();
    let r = stepTriggers(defs, s, [5, 0, 5]);
    expect(r.events).toEqual([]);
    r = stepTriggers(defs, r.state, [1, 0, 1]);
    expect(r.events).toEqual(['wave.0']);
    r = stepTriggers(defs, r.state, [1.2, 0, 1]);
    expect(r.events).toEqual([]);
    r = stepTriggers(defs, r.state, [5, 0, 5]);
    r = stepTriggers(defs, r.state, [1, 0, 1]);
    expect(r.events).toEqual(['wave.0']); // not once: re-entering fires again
    s = r.state;
    expect(s.spent.size).toBe(0);
  });

  it('fires a once-trigger a single time', () => {
    const defs = [trig('t', 'alert.room.4')];
    let r = stepTriggers(defs, makeTriggerState(), [1, 0, 1]);
    expect(r.events).toEqual(['alert.room.4']);
    r = stepTriggers(defs, r.state, [5, 0, 5]);
    r = stepTriggers(defs, r.state, [1, 0, 1]);
    expect(r.events).toEqual([]);
  });
});

describe('gatesOpenedBy', () => {
  const gates: GateDef[] = [{ id: 'slab', opensOn: 'bell.toll.1', box: { min: [0, 0, 0], max: [1, 1, 1] } }];
  it('opens a gate on its event and keeps earlier ones open', () => {
    expect([...gatesOpenedBy(gates, new Set(), ['wave.0'])]).toEqual([]);
    const open = gatesOpenedBy(gates, new Set(['other']), ['bell.toll.1']);
    expect([...open].sort()).toEqual(['other', 'slab']);
  });
});

describe('commandsFor', () => {
  it('maps the event vocabulary to commands', () => {
    expect(commandsFor('wave.2', 'pickup.cd')).toEqual([{ kind: 'wave', wave: 2 }]);
    expect(commandsFor('bell.toll.1', 'pickup.cd')).toEqual([{ kind: 'wave', wave: 1 }]);
    expect(commandsFor('alert.room.4', 'pickup.cd')).toEqual([{ kind: 'alert-room', room: 4 }]);
    expect(commandsFor('pickup.cd', 'pickup.cd')).toEqual([{ kind: 'complete' }]);
    expect(commandsFor('pickup.shells', 'pickup.cd')).toEqual([]);
    expect(commandsFor('wave.x', 'pickup.cd')).toEqual([]);
  });
  it('sequence.<id> starts that sequence', () => {
    expect(commandsFor('sequence.ending', 'ending.end')).toEqual([{ kind: 'sequence', id: 'ending' }]);
    expect(commandsFor('sequence.long-one-2', 'x')).toEqual([{ kind: 'sequence', id: 'long-one-2' }]);
  });
  it('malformed sequence events and the end event do nothing special', () => {
    expect(commandsFor('sequence.', 'x')).toEqual([]);
    expect(commandsFor('sequence.Ending', 'x')).toEqual([]);
    expect(commandsFor('sequence.a.b', 'x')).toEqual([]);
    expect(commandsFor('egg.touch', 'ending.end')).toEqual([]);
    expect(commandsFor('ending.end', 'ending.end')).toEqual([{ kind: 'complete' }]);
  });
});

describe('light commands and cues (dynamic light §3)', () => {
  it('parses light.<mode>.room.<n>', () => {
    expect(commandsFor('light.blackout.room.4', 'pickup.cd')).toEqual([{ kind: 'light', mode: 'blackout', room: 4 }]);
    expect(commandsFor('light.die.room.1', 'pickup.cd')).toEqual([{ kind: 'light', mode: 'die', room: 1 }]);
    expect(commandsFor('light.strobe.room.5', 'pickup.cd')).toEqual([{ kind: 'light', mode: 'strobe', room: 5 }]);
    expect(commandsFor('light.melt.room.5', 'pickup.cd')).toEqual([]);
  });

  it('expands cues one level deep', () => {
    const cues = [{ on: 'pickup.flashlight', emit: ['light.die.room.1', 'alert.room.1'] }, { on: 'light.die.room.1', emit: ['x'] }];
    expect(expandCues(['pickup.flashlight'], cues)).toEqual(['pickup.flashlight', 'light.die.room.1', 'alert.room.1']);
    expect(expandCues(['other'], cues)).toEqual(['other']);
  });
});

describe('a trigger that needs an event', () => {
  const exit: TriggerDef = { ...trig('exit', 'level.end'), needs: 'kills.second' };
  it('does nothing before it, and fires on a player already standing there when it comes', () => {
    let r = stepTriggers([exit], makeTriggerState(), [1, 0, 1]);
    expect(r.events).toEqual([]);
    r = stepTriggers([exit], r.state, [1, 0, 1], new Set(['kills.first']));
    expect(r.events).toEqual([]);
    r = stepTriggers([exit], r.state, [1, 0, 1], new Set(['kills.second']));
    expect(r.events).toEqual(['level.end']);
  });
});

describe('arriving by teleporter', () => {
  const pad: TriggerDef = trig('pad', 'teleport.0', false);
  it('does not set off the pad the player lands on until they leave it', () => {
    let r = stepTriggers([pad], arriveAt([pad], makeTriggerState(), [1, 0, 1]), [1, 0, 1]);
    expect(r.events).toEqual([]);
    r = stepTriggers([pad], r.state, [5, 0, 5]);
    r = stepTriggers([pad], r.state, [1, 0, 1]);
    expect(r.events).toEqual(['teleport.0']);
  });
});

describe('killsDue', () => {
  const defs = [{ event: 'kills.first', spawns: ['a', 'b'] }, { event: 'kills.second', spawns: ['c'] }];
  it('waits for the last of a group, each group on its own, and never repeats', () => {
    expect(killsDue(defs, new Set(), id => id !== 'a')).toEqual([]);
    expect(killsDue(defs, new Set(), id => id === 'c')).toEqual(['kills.first']);
    expect(killsDue(defs, new Set(['kills.first']), () => false)).toEqual(['kills.second']);
  });
});
