// src/lab/sdf-zombie/blood-sheet-cards.test.ts
//
// Tests for the blood sheet card logic: sidecar parsing, frame choice, cell UVs and the card list.
import { describe, expect, it } from 'vitest';
import {
  BLOOD_SHEET_MAX_CARDS, buildBloodSheetCards, parseBloodSheetMeta, sheetCellUv, sheetFrameAt,
  type BloodSheetEventIn, type BloodSheetMeta,
} from './blood-sheet-cards';

const side: BloodSheetMeta = {
  version: 1, burst: 'impact', view: 'side', cols: 8, rows: 4, cell: 256, pad: 2,
  frames: 32, fps: 40, worldSize: 0.9, anchor: [0.5, 0.1],
};
const front: BloodSheetMeta = { ...side, view: 'front', anchor: [0.5, 0.5] };
const metas = { side, front };
const ev = (o: Partial<BloodSheetEventIn> = {}): BloodSheetEventIn => ({
  origin: [0, 1, 0], direction: [0, 1, 0], seed: 7, time: 0.3, lifetime: 1.15,
  scale: 1, opacity: 1, heavy: false, ...o,
});
// A camera 3 m to the +Z side of the origin, looking at it: across a +Y spray axis.
const sideCam = { position: [0, 1, 3] as const, right: [1, 0, 0] as const, up: [0, 1, 0] as const };
// A camera 3 m up the axis, looking down it.
const axisCam = { position: [0, 4, 0] as const, right: [1, 0, 0] as const, up: [0, 0, -1] as const };

describe('parseBloodSheetMeta', () => {
  it('accepts a well-formed sidecar', () => {
    expect(parseBloodSheetMeta(JSON.parse(JSON.stringify(side)))).toEqual(side);
  });
  it('rejects more frames than cells, a bad view and a gutter that eats the cell', () => {
    expect(() => parseBloodSheetMeta({ ...side, frames: 33 })).toThrow(/frames/);
    expect(() => parseBloodSheetMeta({ ...side, view: 'top' })).toThrow(/view/);
    expect(() => parseBloodSheetMeta({ ...side, pad: 128 })).toThrow(/pad/);
    expect(() => parseBloodSheetMeta({ ...side, version: 2 })).toThrow(/version/);
  });
});

describe('sheetFrameAt', () => {
  it('blends the two nearest frames', () => {
    expect(sheetFrameAt(0, side)).toEqual({ frame0: 0, frame1: 1, blend: 0, done: false });
    const f = sheetFrameAt(0.2625, side); // 10.5 frames at 40 fps
    expect(f.frame0).toBe(10); expect(f.frame1).toBe(11); expect(f.blend).toBeCloseTo(0.5, 6);
  });
  it('holds the last frame and reports done after it', () => {
    expect(sheetFrameAt(31 / 40, side)).toEqual({ frame0: 31, frame1: 31, blend: 0, done: false });
    expect(sheetFrameAt(0.81, side).done).toBe(true);
    expect(sheetFrameAt(-1, side).frame0).toBe(0);
  });
});

describe('sheetCellUv', () => {
  it('puts frame 0 at the top-left cell of a flipped-Y texture, inside the gutter', () => {
    const c = sheetCellUv(0, side);
    expect(c.u0).toBeCloseTo(2 / 2048, 9); expect(c.u1).toBeCloseTo(254 / 2048, 9);
    expect(c.v1).toBeCloseTo(1 - 2 / 1024, 9); expect(c.v0).toBeCloseTo(1 - 254 / 1024, 9);
  });
  it('walks rows downward', () => {
    const c = sheetCellUv(9, side); // column 1, row 1
    expect(c.u0).toBeCloseTo((256 + 2) / 2048, 9);
    expect(c.v1).toBeCloseTo(1 - (256 + 2) / 1024, 9);
  });
});

describe('buildBloodSheetCards', () => {
  it('makes one side card standing on the spray axis, facing the camera', () => {
    const cards = buildBloodSheetCards([ev()], sideCam, metas);
    expect(cards).toHaveLength(1);
    const c = cards[0]!;
    expect(c.view).toBe(0);
    expect(c.up).toEqual([0, 1, 0]);
    expect(Math.abs(c.right[0])).toBeCloseTo(1, 6);
    // right x up points at the camera (+Z)
    expect(c.right[0] * c.up[1] - c.right[1] * c.up[0]).toBeCloseTo(1, 6);
    // the wound sits at 10 % of the card's height: the centre is 0.4 sizes up the axis
    expect(c.center[1] - 1).toBeCloseTo(0.4 * c.size, 6);
    expect(c.frame0).toBe(12);
  });
  it('hands over to the front view when the camera is on the axis', () => {
    const cards = buildBloodSheetCards([ev()], axisCam, metas);
    expect(cards).toHaveLength(1);
    expect(cards[0]!.view).toBe(1);
  });
  it('shows both views, weights summing to the event opacity, part-way round', () => {
    const cam = { position: [0, 1 + 2.1, 2.1] as const, right: [1, 0, 0] as const, up: [0, 0.7071, -0.7071] as const };
    const cards = buildBloodSheetCards([ev()], cam, metas);
    expect(cards.map(c => c.view).sort()).toEqual([0, 1]);
    expect(cards[0]!.opacity + cards[1]!.opacity).toBeCloseTo(1, 6);
  });
  it('is the same for the same seed and time, and differs across seeds', () => {
    const a = buildBloodSheetCards([ev()], sideCam, metas);
    expect(buildBloodSheetCards([ev()], sideCam, metas)).toEqual(a);
    const sizes = new Set([1, 2, 3, 4, 5, 6].map(s => buildBloodSheetCards([ev({ seed: s })], sideCam, metas)[0]!.size));
    expect(sizes.size).toBeGreaterThan(3);
  });
  it('gives a heavy hit a second, lagging, mirrored card', () => {
    const cards = buildBloodSheetCards([ev({ heavy: true })], sideCam, metas);
    expect(cards).toHaveLength(2);
    expect(cards[0]!.mirror).not.toBe(cards[1]!.mirror);
    expect(Math.min(cards[0]!.frame0, cards[1]!.frame0)).toBeLessThan(12);
  });
  it('fades out toward the end and drops dead or unborn events', () => {
    const late = buildBloodSheetCards([ev({ time: 0.78 })], sideCam, metas)[0]!;
    expect(late.opacity).toBeLessThan(0.2);
    expect(buildBloodSheetCards([ev({ time: 0 })], sideCam, metas)).toHaveLength(0);
    expect(buildBloodSheetCards([ev({ time: 0.9 })], sideCam, metas)).toHaveLength(0);
    expect(buildBloodSheetCards([ev({ time: 0.3, lifetime: 0.2 })], sideCam, metas)).toHaveLength(0);
  });
  it('sorts far to near and never exceeds the cap', () => {
    const near = ev({ origin: [0, 1, 2] }); const far = ev({ origin: [0, 1, -2] });
    const cards = buildBloodSheetCards([near, far], sideCam, metas);
    expect(cards[0]!.depth).toBeGreaterThan(cards[1]!.depth);
    const many = Array.from({ length: 40 }, (_, i) => ev({ seed: i, heavy: true }));
    expect(buildBloodSheetCards(many, sideCam, metas).length).toBeLessThanOrEqual(BLOOD_SHEET_MAX_CARDS);
  });
});
