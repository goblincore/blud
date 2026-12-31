// src/lab/sdf-zombie/webgpu/sector-json.test.ts
//
// Sector levels (spec 2026-10-24 §4): parse, validate, zone rooms, delegation to Level Format v1.

// @ts-expect-error — node:fs available in vitest via happy-dom/node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseLevel, parseSectorLevel } from './sector-json';
import { withLiftsLow } from './sector-lifts';
import { CLOSET_SPEED_M_S } from './sector-closets';

const fixture = (): any => JSON.parse(readFileSync('public/assets/levels/fixtures/sectors.level.json', 'utf8'));

describe('parseSectorLevel: the sectors fixture', () => {
  it('reads vertices, sectors and lines with defaults filled', () => {
    const L = parseSectorLevel(fixture());
    expect(L.id).toBe('sectors-fixture');
    expect(L.sectors!.vertices).toHaveLength(14);
    expect(L.sectors!.lines).toHaveLength(17);
    expect(L.sectors!.sectors.map(s => [s.floor, s.ceil, s.zone])).toEqual([[0, 4, 0], [0.5, 4, 0], [1.5, 4, 0], [-1, 4, 1]]);
    expect(L.sectors!.sectors[1]).toMatchObject({ special: 'none', hurtPerSec: 0, glow: null,
      materials: { floor: 'default', ceil: 'default', wall: 'default' } });
    expect(L.sectors!.lines[0]).toEqual({ v: [1, 0], front: 0, back: -1, door: null, exit: false });
    expect(L.sectors!.lines[1]!.back).toBe(3);
  });
  it('makes one art-shelled room per zone, boxed round its sectors', () => {
    const L = parseSectorLevel(fixture());
    expect(L.rooms.map(r => [r.id, r.name, r.minX, r.maxX, r.minZ, r.maxZ, r.floor, r.height, r.shell]))
      .toEqual([[1, 'zone-0', -4, 4, -16, 0, 0, 4, 'art'], [2, 'zone-1', 4, 8, -8, 0, -1, 5, 'art']]);
  });
  it('requires sectors, never multi-floor, and keeps the shared markers', () => {
    const L = parseSectorLevel(fixture());
    expect(L.requires).toContain('sectors');
    expect(L.requires).not.toContain('multi-floor');
    expect(L.playerStart).toMatchObject({ x: 0, y: 0, z: -1.5 });
    expect(L.ammo).toBe('infinite');
    expect(L.rooms[0]!.accents).toHaveLength(1);
  });
});

describe('parseSectorLevel: refusals (collects every problem)', () => {
  const broken = (edit: (j: any) => void) => { const j = fixture(); edit(j); return () => parseSectorLevel(j); };
  it('refuses a line to a missing vertex or sector', () => {
    expect(broken(j => { j.lines[0].v = [0, 99]; })).toThrow(/lines\[0\]\.v/);
    expect(broken(j => { j.lines[1].back = 9; })).toThrow(/lines\[1\]\.back/);
  });
  it('refuses an open sector (a vertex used an odd number of times)', () => {
    expect(broken(j => { j.lines.splice(12, 1); })).toThrow(/sector 2: not closed/);
    expect(broken(j => { j.lines[0].v.reverse(); })).toThrow(/sector 0: not closed/);
    // D wound clockwise (every one of its lines reversed): closed, but not on their left
    expect(broken(j => { for (const i of [1, 14, 15, 16]) j.lines[i].v.reverse(); })).toThrow(/sector 3: lines must keep the sector on their left/);
  });
  it('refuses a ceiling at or below the floor', () => {
    expect(broken(j => { j.sectors[1].ceil = 0.5; })).toThrow(/sectors\[1\]: ceil must be above floor/);
  });
  it('refuses unknown keys and specials', () => {
    expect(broken(j => { j.sectors[0].wobble = 1; })).toThrow(/sectors\[0\]: unknown key wobble/);
    expect(broken(j => { j.sectors[0].special = 'spin'; })).toThrow(/sectors\[0\]\.special/);
    expect(broken(j => { j.sectors[0].special = 'hurt'; })).toThrow(/sectors\[0\]\.hurtPerSec/);
  });
  it('takes a converter world scale (unitsPerM, provenance only) but not a bad one', () => {
    expect(broken(j => { j.unitsPerM = 35; })).not.toThrow();
    expect(broken(j => { j.unitsPerM = 0; })).toThrow(/unitsPerM: expected a positive number/);
    expect(broken(j => { j.unitsPerM = '35'; })).toThrow(/unitsPerM: expected a positive number/);
  });
  it('lets a door sector close (ceil == floor) but not invert', () => {
    expect(broken(j => { j.sectors[1].ceil = 0.5; j.lines[2].door = { sector: 1 }; })).not.toThrow();
    expect(broken(j => { j.sectors[1].ceil = 0.2; j.lines[2].door = { sector: 1 }; })).toThrow(/ceil must not be below floor/);
  });
});

describe('parseSectorLevel: review fixes', () => {
  const broken = (edit: (j: any) => void) => { const j = fixture(); edit(j); return () => parseSectorLevel(j); };
  it('treats back: null as a solid wall', () => {
    const j = fixture(); j.lines[0].back = null;
    expect(parseSectorLevel(j).sectors!.lines[0]!.back).toBe(-1);
  });
  it('reports a sector mistake and a marker mistake in one error', () => {
    let msg = '';
    try { const j = fixture(); j.sectors[1].ceil = 0.5; j.start.pos = [50, 0, 50]; parseSectorLevel(j); }
    catch (e) { msg = (e as Error).message; }
    expect(msg).toMatch(/sectors\[1\]: ceil must be above floor/);
    expect(msg).toMatch(/start/);
    expect(msg.match(/level sectors-fixture:/g)).toHaveLength(1);
  });
  it('refuses bad materials', () => {
    expect(broken(j => { j.sectors[0].materials = 'tech'; })).toThrow(/sectors\[0\]\.materials: expected an object/);
    expect(broken(j => { j.sectors[0].materials.floor = 3; })).toThrow(/sectors\[0\]\.materials\.floor: expected a name/);
  });
  it('accepts door: null and refuses a non-object door', () => {
    expect(broken(j => { j.lines[2].door = null; })).not.toThrow();
    expect(broken(j => { j.lines[2].door = 5; })).toThrow(/lines\[2\]\.door: expected an object/);
  });
  it('refuses a zero-length line', () => {
    expect(broken(j => { j.vertices[1] = [...j.vertices[0]]; })).toThrow(/lines\[0\]\.v: zero-length line/);
  });
});

describe('parseSectorLevel: markers in void', () => {
  const broken = (edit: (j: any) => void) => { const j = fixture(); edit(j); return () => parseSectorLevel(j); };
  it('refuses a start in the column hole, and still parses the fixture as is', () => {
    expect(() => parseSectorLevel(fixture())).not.toThrow();
    expect(broken(j => { j.start.pos = [0, 0, -4]; })).toThrow(/start: must stand in a sector/);
  });
  it('refuses spawns and pickups in void, in one error', () => {
    let msg = '';
    try {
      const j = fixture();
      j.start.pos = [0, 0, -4];
      j.spawns = [{ id: 's1', kind: 'zombie', pos: [0, 0, -4] }];
      j.pickups = [{ id: 'p1', item: 'shells', pos: [20, 0, 20] }];
      parseSectorLevel(j);
    } catch (e) { msg = (e as Error).message; }
    expect(msg).toMatch(/start: must stand in a sector/);
    expect(msg).toMatch(/spawn s1: must stand in a sector/);
    expect(msg).toMatch(/pickup p1: must stand in a sector/);
    expect(msg).not.toMatch(/unknown key/);
    expect(msg.match(/level sectors-fixture:/g)).toHaveLength(1);
  });
});

describe('parseSectorLevel: barrels (plan 3b)', () => {
  const broken = (edit: (j: any) => void) => { const j = fixture(); edit(j); return () => parseSectorLevel(j); };
  it('reads the fixture\'s five barrels in file order', () => {
    expect(parseSectorLevel(fixture()).barrels).toEqual([
      { id: 'b1', pos: [6.2, -1, -7.0] },
      { id: 'b2', pos: [7.3, -1, -7.0] },
      { id: 'b3', pos: [7.3, -1, -0.8] },
      { id: 'b4', pos: [-3.0, 1.5, -15.0] },
      { id: 'b5', pos: [0.0, 0, -5.6] },
    ]);
  });
  it('refuses a barrel in the column hole', () => {
    expect(broken(j => { j.barrels.push({ id: 'b9', pos: [0, 0, -4] }); })).toThrow(/barrel b9: must stand in a sector/);
  });
  it('refuses a barrel off its floor (more than 1 cm), accepts float noise', () => {
    expect(broken(j => { j.barrels[0].pos = [6.2, -0.9, -7.0]; })).toThrow(/barrel b1: must stand on its floor/);
    expect(broken(j => { j.barrels[3].pos = [-3.0, 0, -15.0]; })).toThrow(/barrel b4: must stand on its floor/);
    expect(broken(j => { j.barrels[0].pos = [6.2, -1.005, -7.0]; })).not.toThrow();
  });
  it('refuses a duplicate id', () => {
    expect(broken(j => { j.barrels.push({ id: 'b1', pos: [0, 0, -1] }); })).toThrow(/barrel b1: duplicate id/);
  });
  it('refuses an unknown key, a non-string id and a bad pos', () => {
    expect(broken(j => { j.barrels[0].hp = 20; })).toThrow(/barrels\[0\]: unknown key hp/);
    expect(broken(j => { j.barrels[0].id = 7; })).toThrow(/barrels\[0\]\.id: expected a name/);
    expect(broken(j => { j.barrels[0].pos = [1, 2]; })).toThrow(/barrels\[0\]\.pos: expected \[x, y, z\]/);
    expect(broken(j => { j.barrels = {}; })).toThrow(/barrels: expected an array of objects/);
  });
  it('leaves barrels absent when the file has none', () => {
    const j = fixture(); delete j.barrels;
    const L = parseSectorLevel(j);
    expect('barrels' in L).toBe(false);
  });
});

describe('parseLevel', () => {
  it('sends sector files to the sector parser and the rest to Level Format v1', () => {
    expect(parseLevel(fixture()).sectors).toBeDefined();
    const rooms = JSON.parse(readFileSync('public/assets/levels/fixtures/two-rooms.level.json', 'utf8'));
    expect(parseLevel(rooms).sectors).toBeUndefined();
  });
});

describe('parseSectorLevel: lights go to the zone of the sector they stand in', () => {
  // Sector 1 (x -4..4, z -8..-12) moved to zone 1: zone 1's box (sectors 1 and 3) now overlaps zone 0's.
  const overlapping = () => { const j = fixture(); j.sectors[1].zone = 1; return j; };
  it('a light in a zone-1 sector inside zone 0\'s box lands in zone 1', () => {
    const j = overlapping();
    j.lights.push({ pos: [0, 3, -10], color: [0.2, 1, 0.3], power: 14, mood: 'fire', fixture: 'none' });
    const L = parseSectorLevel(j);
    const z0 = L.rooms.find(r => r.name === 'zone-0')!, z1 = L.rooms.find(r => r.name === 'zone-1')!;
    expect(z0.minZ).toBeLessThanOrEqual(-10);                     // the boxes do overlap there
    expect(z0.accents.map(a => a.pos)).toEqual([[0, 3.4, -6]]);
    expect(z1.accents.map(a => a.pos)).toHaveLength(2);
    expect(z1.accents.map(a => a.pos)).toEqual(expect.arrayContaining([[6, 3.4, -4], [0, 3, -10]]));
  });
  it('leaves correctly boxed lights alone', () => {
    const L = parseSectorLevel(fixture());
    expect(L.rooms.map(r => r.accents.map(a => a.power))).toEqual([[10], [6]]);
  });
});

describe('parseSectorLevel: per-side wall families', () => {
  it('reads walls on a line and leaves lines without them bare', () => {
    const j = fixture();
    j.lines[1].walls = { front: { lower: 'metal-plate' }, back: { upper: 'door' } };
    const L = parseSectorLevel(j);
    expect(L.sectors!.lines[1]!.walls).toEqual({ front: { lower: 'metal-plate' }, back: { upper: 'door' } });
    expect(L.sectors!.lines[0]!.walls).toBeUndefined();
  });
  it('refuses unknown sides and parts, empty names and a back side on a one-sided line', () => {
    const j = fixture();
    j.lines[1].walls = { left: {}, front: { side: 'x', mid: '' } };
    j.lines[0].walls = { back: { mid: 'tech' } };
    expect(() => parseSectorLevel(j)).toThrow(/lines\[1\]\.walls: unknown key left.*lines\[1\]\.walls\.front: unknown key side.*lines\[1\]\.walls\.front\.mid: expected a name/);
    expect(() => parseSectorLevel(j)).toThrow(/lines\[0\]\.walls\.back: a one-sided line has no back side/);
  });
});

describe('parseSectorLevel: locks and gun switches', () => {
  const doorway = (door: any, switches?: any): any => ({
    version: 1, id: 'doorway', name: 'Doorway', geometry: 'sectors', ammo: 'infinite', loadout: ['melee'],
    start: { pos: [-2, 0, 0], yaw: 0 },
    vertices: [[-4, -1], [0, -1], [0.5, -1], [4.5, -1], [4.5, 1], [0.5, 1], [0, 1], [-4, 1]],
    sectors: [{ floor: 0, ceil: 3, zone: 0 }, { floor: 0, ceil: 2.5, zone: 0 }, { floor: 0, ceil: 3, zone: 1 }],
    lines: [
      { v: [0, 1], front: 0 }, { v: [1, 6], front: 0, back: 1 }, { v: [6, 7], front: 0 }, { v: [7, 0], front: 0 },
      { v: [1, 2], front: 1 }, { v: [2, 5], front: 1, back: 2 }, { v: [5, 6], front: 1 },
      { v: [2, 3], front: 2 }, { v: [3, 4], front: 2 }, { v: [4, 5], front: 2 },
    ],
    doors: [{ id: 'd', sector: 1, faces: [1, 5], a: [0.25, -1], b: [0.25, 1], width: 2, depth: 0.5, height: 2.5, zones: [0, 1], ...door }],
    ...(switches ? { switches } : {}),
  });

  it('reads a sealed door, its event and the switch', () => {
    const map = parseSectorLevel(doorway({ opensOn: 'switch.a', sealed: true }, [{ id: 's', line: 2, event: 'switch.a' }])).sectors!;
    expect(map.doors![0]).toMatchObject({ opensOn: 'switch.a', sealed: true });
    expect(map.switches).toEqual([{ id: 's', line: 2, event: 'switch.a' }]);
  });

  it('a level without them reads as before', () => {
    const map = parseSectorLevel(doorway({})).sectors!;
    expect(map.switches).toBeUndefined();
    expect(map.doors![0]!.sealed).toBeUndefined();
  });

  it('refuses a sealed door nothing names, a bad switch line and a duplicate id', () => {
    expect(() => parseSectorLevel(doorway({ sealed: true }))).toThrow(/sealed needs opensOn/);
    expect(() => parseSectorLevel(doorway({}, [{ id: 's', line: 99, event: 'e' }]))).toThrow(/switches\[0\]\.line/);
    expect(() => parseSectorLevel(doorway({}, [{ id: 's', line: 2, event: 'e' }, { id: 's', line: 3, event: 'e' }]))).toThrow(/duplicate id/);
    expect(() => parseSectorLevel(doorway({}, [{ id: 's', line: 2 }]))).toThrow(/switches\[0\]\.event/);
  });

  it('a lift keeps its low floor as `low` and rests at its top', () => {
    const j = doorway({});
    j.lifts = [{ id: 'l', sector: 2, top: 1 }];
    const map = parseSectorLevel(j).sectors!;
    expect(map.lifts![0]).toMatchObject({ id: 'l', sector: 2, low: 0, top: 1 });
    expect(map.sectors[2]!.floor).toBe(1);
    expect(withLiftsLow(map).sectors[2]!.floor).toBe(0);
    expect(map.sectors[2]!.floor).toBe(1);
  });

  it('refuses a lift whose top is not above its floor and under its ceiling', () => {
    const j = doorway({});
    j.lifts = [{ id: 'l', sector: 2, top: 0 }];
    expect(() => parseSectorLevel(j)).toThrow(/lifts\[0\]\.top/);
    j.lifts = [{ id: 'l', sector: 2, top: 9 }];
    expect(() => parseSectorLevel(j)).toThrow(/under the sector's ceiling/);
  });

  it('reads a closet at its open heights (the game shuts it), with the default speed', () => {
    const j = doorway({});
    delete j.doors;
    j.closets = [{ id: 'c', sector: 1, opensOn: 'line.tag-1', moves: 'ceil', shut: 0 }];
    const map = parseSectorLevel(j).sectors!;
    expect(map.closets![0]).toMatchObject({ id: 'c', sector: 1, opensOn: 'line.tag-1', moves: 'ceil', shut: 0, speed: CLOSET_SPEED_M_S });
    expect(map.sectors[1]!.ceil).toBe(2.5);
  });

  it('refuses a closet on a door, a bad shut height or a bad kind', () => {
    const j = doorway({});
    j.closets = [{ id: 'c', sector: 1, opensOn: 'e', moves: 'ceil', shut: 0 }];
    expect(() => parseSectorLevel(j)).toThrow(/already a door, lift or closet/);
    delete j.doors;
    j.closets = [{ id: 'c', sector: 1, opensOn: 'e', moves: 'ceil', shut: 2.5 }];
    expect(() => parseSectorLevel(j)).toThrow(/closets\[0\]\.shut/);
    j.closets = [{ id: 'c', sector: 1, opensOn: 'e', moves: 'floor', shut: 0 }];
    expect(() => parseSectorLevel(j)).toThrow(/closets\[0\]\.shut/);
    j.closets = [{ id: 'c', sector: 1, opensOn: 'e', moves: 'wall', shut: 0 }];
    expect(() => parseSectorLevel(j)).toThrow(/closets\[0\]\.moves/);
  });

  it('takes key pickups', () => {
    const j = doorway({ key: 'red' });
    j.pickups = [{ id: 'k', item: 'key-red', pos: [-2, 0, 0.5] }];
    expect(parseSectorLevel(j).pickups[0]!.item).toBe('key-red');
  });
});

describe('parseSectorLevel: teleporters, kill events, impassable lines, triggers that wait', () => {
  const edit = (f: (j: any) => void) => { const j = fixture(); f(j); return j; };
  it('reads them', () => {
    const L = parseSectorLevel(edit(j => {
      j.teleports = [{ id: 't', on: 'teleport.0', pos: [0, 0, -1], yaw: 1 }];
      j.spawns = [{ id: 'z', kind: 'zombie', pos: [0, 0, -1] }];
      j.kills = [{ event: 'kills.first', spawns: ['z'] }];
      j.lines[1].impass = true;
      j.triggers = [{ id: 'exit', event: 'level.end', min: [-1, 0, -2], max: [1, 2, -1], needs: 'kills.first' }];
    }));
    expect(L.teleports).toEqual([{ id: 't', on: 'teleport.0', pos: [0, 0, -1], yaw: 1 }]);
    expect(L.kills).toEqual([{ event: 'kills.first', spawns: ['z'] }]);
    expect(L.sectors!.lines[1]!.impass).toBe(true);
    expect(L.triggers.find(t => t.id === 'exit')!.needs).toBe('kills.first');
  });
  it('refuses a teleporter into the void and a kill event for no such spawn', () => {
    expect(() => parseSectorLevel(edit(j => { j.teleports = [{ id: 't', on: 'x', pos: [90, 0, 90], yaw: 0 }]; }))).toThrow(/teleport t: must stand in a sector/);
    expect(() => parseSectorLevel(edit(j => { j.kills = [{ event: 'k', spawns: ['nobody'] }]; }))).toThrow(/no spawn nobody/);
  });
});
