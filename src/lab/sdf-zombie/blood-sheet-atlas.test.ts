// src/lab/sdf-zombie/blood-sheet-atlas.test.ts
//
// The committed blood sheet atlases agree with their sidecars and stay inside the size budget.
import { describe, expect, it } from 'vitest';
// @ts-expect-error — node:fs available in vitest via happy-dom/node
import { readFileSync, statSync } from 'node:fs';
import { parseBloodSheetMeta } from './blood-sheet-cards';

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
