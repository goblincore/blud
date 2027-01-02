// The committed small, tight levels (scripts/levels/tighten_level.py): the game refuses to start on a level it cannot
// read, or whose art file is missing.
// @ts-expect-error — node:fs available in vitest
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseLevel } from './sector-json';

const DIR = 'public/assets/levels/';

describe('small, tight levels', () => {
  it.each(['the-confinement', 'toxic-gestation', 'lying-in-ward', 'gullet-test'])('%s is a level the game can start', (id: string) => {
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

  // It is the one thing the level keeps from you: no light from the cell before it opens, and nothing behind its walls shares the ring's zone.
  it('the cell keeps its light, its guards and its flesh to itself until it opens', () => {
    const d = JSON.parse(readFileSync(`${DIR}the-confinement.level.json`, 'utf8')) as {
      sectors: { zone: number }[]; closets: { id: string; sector: number; opensOn: string }[]; triggers: { event: string; needs?: string }[];
      lights: { color: number[]; on?: string }[]; spawns: { id: string; kind: string }[]; kills: { event: string; spawns: string[] }[];
    };
    const zone = (id: string) => d.sectors[d.closets.find(c => c.id === id)!.sector]!.zone;
    expect(zone('cell-s')).not.toBe(zone('lid-n'));
    expect(zone('cell-s')).not.toBe(zone('south-gate'));
    expect(d.lights.filter(l => l.on === 'cell.open').length).toBeGreaterThanOrEqual(4);
    expect(d.triggers.filter(t => t.event === 'ring.in').map(t => t.needs)).toEqual(['cell.open', 'cell.open']);
    expect(d.spawns.filter(s => s.kind === 'teratoma' || s.kind === 'homunculus')).toEqual([]);
    expect(d.kills[0]!.spawns.map(id => d.spawns.find(s => s.id === id)!.kind)).toEqual(['kiln', 'kiln']);
  });

  it('the imps in the plastic, and those over the way out with the key, are overhead before you come', () => {
    const { spawns } = parseLevel(JSON.parse(readFileSync(`${DIR}the-confinement.level.json`, 'utf8')));
    expect(spawns.filter(s => s.perch === true).length).toBe(4);
    expect(spawns.filter(s => s.perch === 'pickup.key-blue').length).toBe(2);
  });

  // A piece is lit by the lamps of the room its file names: the level rebuilt without its art can number them afresh.
  it.each(['the-confinement', 'toxic-gestation', 'lying-in-ward'])('every set piece of %s is lit by the room it stands in', id => {
    const level = JSON.parse(readFileSync(`${DIR}${id}.level.json`, 'utf8')), glb = readFileSync(`${DIR}${level.art}`);
    const { nodes } = JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)).toString('utf8')) as { nodes: { name: string; extras?: { room?: number } }[] };
    const rooms = new Set(level.sectors.map((s: { zone: number }) => s.zone + 1)), named = nodes.filter(n => n.extras?.room !== undefined);
    expect(named.length).toBeGreaterThan(5);
    expect(named.filter(n => !rooms.has(n.extras!.room))).toEqual([]);
  });
});
