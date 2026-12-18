// src/lab/sdf-zombie/blood-sheet-atlas.test.ts
//
// The committed blood sheet atlases agree with their sidecars and stay inside the size budget, and the shed file agrees with both.
import { describe, expect, it } from 'vitest';
// @ts-expect-error — node:fs available in vitest via happy-dom/node
import { readFileSync, statSync } from 'node:fs';
import { buildBloodSheetLandings, parseBloodSheetMeta, parseBloodSheetShed } from './blood-sheet-cards';

const DIR = 'public/assets/lab/blood-sheets';

describe.each(['impact-side', 'impact-front'])('%s', (name) => {
  const meta = parseBloodSheetMeta(JSON.parse(readFileSync(`${DIR}/${name}.json`, 'utf8')));
  const png = readFileSync(`${DIR}/${name}.png`);
  it('is a PNG whose size is the sidecar\'s grid', () => {
    expect(png.toString('latin1', 1, 4)).toBe('PNG');
    expect(png.readUInt32BE(16)).toBe(meta.cols * meta.cell);
    expect(png.readUInt32BE(20)).toBe(meta.rows * meta.cell);
    expect(png[24]).toBe(8);   // bit depth
    expect(png[25]).toBe(6);   // RGBA
  });
  it('names its own view and burst', () => {
    expect(`${meta.burst}-${meta.view}`).toBe(name);
  });
  it('is under 1.5 MB', () => {
    expect(statSync(`${DIR}/${name}.png`).size).toBeLessThan(1.5 * 1024 * 1024);
  });
});

it('both views share frames, rate and size', () => {
  const [a, b] = ['impact-side', 'impact-front'].map(n => parseBloodSheetMeta(JSON.parse(readFileSync(`${DIR}/${n}.json`, 'utf8'))));
  expect([a!.frames, a!.fps, a!.worldSize]).toEqual([b!.frames, b!.fps, b!.worldSize]);
});

describe('impact-shed', () => {
  const side = parseBloodSheetMeta(JSON.parse(readFileSync(`${DIR}/impact-side.json`, 'utf8')));
  const shed = parseBloodSheetShed(JSON.parse(readFileSync(`${DIR}/impact-shed.json`, 'utf8')));
  it('is the same burst, frames and rate as the atlases, a few dozen pieces, under 64 KB', () => {
    expect([shed.burst, shed.frames, shed.fps]).toEqual([side.burst, side.frames, side.fps]);
    expect(shed.pieces.length).toBeGreaterThan(24);
    expect(shed.pieces.length).toBeLessThan(96);
    expect(statSync(`${DIR}/impact-shed.json`).size).toBeLessThan(64 * 1024);
  });
  it('keeps every piece inside the cell the side atlas shows', () => {
    for (const p of shed.pieces) for (let i = 0; i < p.path.length; i += 3) {
      expect(Math.abs(p.path[i]!)).toBeLessThanOrEqual(0.5);
      expect(Math.abs(p.path[i + 1]!)).toBeLessThanOrEqual(0.5);
      expect(p.path[i + 2]!).toBeGreaterThanOrEqual(-side.anchor[1]);
      expect(p.path[i + 2]!).toBeLessThanOrEqual(1 - side.anchor[1]);
    }
  });
  it('lands most of its pieces from a chest-high horizontal hit, spread over time and floor', () => {
    const marks = buildBloodSheetLandings({
      origin: [0, 1.35, 0.55], direction: [0, 0, 1], seed: 12345, time: 0, lifetime: 1.15, scale: 0.4, opacity: 1, heavy: false, floorY: 0,
    }, shed, side);
    expect(marks.length).toBeGreaterThan(shed.pieces.length / 2);
    expect(marks[marks.length - 1]!.time - marks[0]!.time).toBeGreaterThan(0.08);     // not all at once
    const zs = marks.map(m => m.pos[2]);
    expect(Math.min(...zs)).toBeGreaterThan(0.4);                                       // out along the spray, not behind the wound
    expect(Math.max(...zs) - Math.min(...zs)).toBeGreaterThan(0.25);
  });
});
