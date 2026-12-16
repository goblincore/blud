// src/lab/sdf-zombie/blood-sheet-cards.test.ts
//
// Tests for the blood sheet card logic: sidecar parsing, frame choice, cell UVs, the card list, the fall and the landings.
import { describe, expect, it } from 'vitest';
import {
  BLOOD_SHEET_MAX_CARDS, BLOOD_SHEET_MAX_EVENTS, BLOOD_SHEET_TUNING, buildBloodSheetCards, variationOf, burstFrame, buildBloodSheetLandings, parseBloodSheetMeta,
  parseBloodSheetShed, sheetCellUv, sheetFallDrop, sheetFrameAt,
  type BloodSheetEventIn, type BloodSheetMeta, type BloodSheetShed,
} from './blood-sheet-cards';

const side: BloodSheetMeta = {
  version: 1, burst: 'impact', view: 'side', cols: 8, rows: 4, cell: 256, pad: 2,
  frames: 32, fps: 40, worldSize: 0.9, anchor: [0.5, 0.1],
};
const front: BloodSheetMeta = { ...side, view: 'front', anchor: [0.5, 0.5] };
const metas = { side, front };
// The geometry tests below pin the card's own plane, unvaried; the camera slide and the variation have their own blocks.
const FLAT = { camSlide: 0, vary: false };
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
  it('treats a NaN age as the start', () => {
    expect(sheetFrameAt(NaN, side)).toEqual({ frame0: 0, frame1: 1, blend: 0, done: false });
  });
});

describe('sheetCellUv', () => {
  it('puts frame 0 at the top-left cell of a flipped-Y texture, inside the gutter', () => {
    const c = sheetCellUv(0, side);
    expect(c.u0).toBeCloseTo(2 / 2048, 9); expect(c.u1).toBeCloseTo(254 / 2048, 9);
    expect(c.v1).toBeCloseTo(1 - 2 / 1024, 9); expect(c.v0).toBeCloseTo(1 - 254 / 1024, 9);
  });
  it('clamps an out-of-range frame into the flipbook', () => {
    expect(sheetCellUv(-3, side)).toEqual(sheetCellUv(0, side));
    expect(sheetCellUv(99, side)).toEqual(sheetCellUv(31, side));
  });
  it('walks rows downward', () => {
    const c = sheetCellUv(9, side); // column 1, row 1
    expect(c.u0).toBeCloseTo((256 + 2) / 2048, 9);
    expect(c.v1).toBeCloseTo(1 - (256 + 2) / 1024, 9);
  });
});

describe('buildBloodSheetCards', () => {
  it('makes one side card standing on the spray axis, facing the camera', () => {
    const cards = buildBloodSheetCards([ev()], sideCam, metas, FLAT);
    expect(cards).toHaveLength(1);
    const c = cards[0]!;
    expect(c.view).toBe(0);
    expect(c.up).toEqual([0, 1, 0]);
    expect(Math.abs(c.right[0])).toBeCloseTo(1, 6);
    // right x up points at the camera (+Z)
    expect(c.right[0] * c.up[1] - c.right[1] * c.up[0]).toBeCloseTo(1, 6);
    // the wound sits at 10 % of the card's height: the centre is 0.4 sizes up the axis, less the fall
    expect(c.center[1] - 1).toBeCloseTo(0.4 * c.size - sheetFallDrop(0.3), 6);
    expect(c.frame0).toBe(12);
  });
  it('hands over to the front view when the camera is on the axis', () => {
    const cards = buildBloodSheetCards([ev()], axisCam, metas, FLAT);
    expect(cards).toHaveLength(1);
    expect(cards[0]!.view).toBe(1);
  });
  it('shows both views, weights summing to the event opacity, part-way round', () => {
    const cam = { position: [0, 1 + 2.1, 2.1] as const, right: [1, 0, 0] as const, up: [0, 0.7071, -0.7071] as const };
    const cards = buildBloodSheetCards([ev()], cam, metas, FLAT);
    expect(cards.map(c => c.view).sort()).toEqual([0, 1]);
    expect(cards[0]!.opacity + cards[1]!.opacity).toBeCloseTo(1, 6);
  });
  it('is the same for the same seed and time, and differs across seeds', () => {
    const a = buildBloodSheetCards([ev()], sideCam, metas, FLAT);
    expect(buildBloodSheetCards([ev()], sideCam, metas, FLAT)).toEqual(a);
    const sizes = new Set([1, 2, 3, 4, 5, 6].map(s => buildBloodSheetCards([ev({ seed: s })], sideCam, metas, FLAT)[0]!.size));
    expect(sizes.size).toBeGreaterThan(3);
    const mirrors = new Set(Array.from({ length: 32 }, (_, s) => buildBloodSheetCards([ev({ seed: s })], sideCam, metas, FLAT)[0]!.mirror));
    expect(mirrors.size).toBe(2);
  });
  it('gives a heavy hit a second, lagging, mirrored, turned card', () => {
    const T = BLOOD_SHEET_TUNING;
    const cards = buildBloodSheetCards([ev({ heavy: true })], sideCam, metas, FLAT);
    expect(cards).toHaveLength(2);
    expect(cards[0]!.mirror).not.toBe(cards[1]!.mirror);
    expect(Math.min(cards[0]!.frame0, cards[1]!.frame0)).toBeLessThan(12);
    const [lag, lead] = cards[0]!.frame0 < cards[1]!.frame0 ? [cards[0]!, cards[1]!] : [cards[1]!, cards[0]!];
    expect(lag.size / lead.size).toBeCloseTo(T.secondSize, 6);
    for (const c of cards) {
      expect(Math.hypot(...c.right)).toBeCloseTo(1, 6);
      expect(Math.hypot(...c.up)).toBeCloseTo(1, 6);
      expect(c.up).toEqual([0, 1, 0]);
    }
    // turned about the axis: the card normals differ, by secondTurn
    const n = (c: typeof lag) => [c.right[1] * c.up[2] - c.right[2] * c.up[1], c.right[2] * c.up[0] - c.right[0] * c.up[2], c.right[0] * c.up[1] - c.right[1] * c.up[0]];
    const n0 = n(lead), n1 = n(lag);
    const cosAng = n0[0]! * n1[0]! + n0[1]! * n1[1]! + n0[2]! * n1[2]!;
    expect(cosAng).toBeLessThan(0.9999);
    expect(Math.acos(Math.min(1, cosAng))).toBeCloseTo(T.secondTurn, 6);
  });
  it('shows only one card of a heavy hit until the second lag has passed', () => {
    expect(buildBloodSheetCards([ev({ heavy: true, time: BLOOD_SHEET_TUNING.secondLag * 0.5 })], sideCam, metas, FLAT)).toHaveLength(1);
  });
  it('fades out toward the end and drops dead or unborn events', () => {
    const late = buildBloodSheetCards([ev({ time: 0.78 })], sideCam, metas, FLAT)[0]!;
    expect(late.opacity).toBeLessThan(0.2);
    expect(buildBloodSheetCards([ev({ time: 0 })], sideCam, metas, FLAT)).toHaveLength(0);
    expect(buildBloodSheetCards([ev({ time: 0.9 })], sideCam, metas, FLAT)).toHaveLength(0);
    expect(buildBloodSheetCards([ev({ time: 0.3, lifetime: 0.2 })], sideCam, metas, FLAT)).toHaveLength(0);
  });
  it('skips events with a zero-length direction or a NaN or non-positive lifetime', () => {
    expect(buildBloodSheetCards([ev({ direction: [0, 0, 0] })], sideCam, metas, FLAT)).toHaveLength(0);
    expect(buildBloodSheetCards([ev({ lifetime: NaN })], sideCam, metas, FLAT)).toHaveLength(0);
    expect(buildBloodSheetCards([ev({ lifetime: 0 })], sideCam, metas, FLAT)).toHaveLength(0);
    expect(buildBloodSheetCards([ev({ lifetime: -1 })], sideCam, metas, FLAT)).toHaveLength(0);
  });
  it('falls back to the front card alone when the camera is at the event origin', () => {
    const cam = { position: [0, 1, 0] as const, right: [1, 0, 0] as const, up: [0, 0, -1] as const };
    const cards = buildBloodSheetCards([ev()], cam, metas, FLAT);
    expect(cards).toHaveLength(1);
    expect(cards[0]!.view).toBe(1);
    expect(cards[0]!.opacity).toBeCloseTo(1, 6);
    for (const v of [...cards[0]!.center, ...cards[0]!.right, ...cards[0]!.up]) expect(Number.isFinite(v)).toBe(true);
  });
  it('builds a front card that is unit, faces the camera and stands out of the wound toward it', () => {
    const c = buildBloodSheetCards([ev()], axisCam, metas, FLAT)[0]!;
    expect(Math.hypot(...c.right)).toBeCloseTo(1, 6);
    expect(Math.hypot(...c.up)).toBeCloseTo(1, 6);
    const view = [0, 1, 0]; // origin (0,1,0) to camera (0,4,0)
    const d = (a: readonly number[], b: readonly number[]) => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;
    expect(Math.abs(d(c.right, view))).toBeLessThan(1e-6);
    expect(Math.abs(d(c.up, view))).toBeLessThan(1e-6);
    const off = [c.center[0], c.center[1] - 1, c.center[2]];
    expect(d(off, view)).toBeCloseTo(BLOOD_SHEET_TUNING.frontPush - sheetFallDrop(0.3), 6);
  });
  it('sorts far to near', () => {
    const near = ev({ origin: [0, 1, 2] }); const far = ev({ origin: [0, 1, -2] });
    const cards = buildBloodSheetCards([near, far], sideCam, metas, FLAT);
    expect(cards[0]!.depth).toBeGreaterThan(cards[1]!.depth);
  });
  it('caps events at the newest live ones, after dropping the dead', () => {
    // 5 dead events at the head, then 12 live ones; the list is oldest first, so the last MAX survive
    const dead = Array.from({ length: 5 }, () => ev({ time: 0 }));
    const live = Array.from({ length: 12 }, (_, i) => ev({ seed: i, origin: [i * 0.01, 1, 0] }));
    const cards = buildBloodSheetCards([...dead, ...live], sideCam, metas, FLAT);
    expect(cards).toHaveLength(BLOOD_SHEET_MAX_EVENTS);
    const sizes = cards.map(c => c.size).sort();
    const expected = live.slice(-BLOOD_SHEET_MAX_EVENTS).map(e => buildBloodSheetCards([e], sideCam, metas, FLAT)[0]!.size).sort();
    expect(sizes).toEqual(expected);
    const many = Array.from({ length: 40 }, (_, i) => ev({ seed: i, heavy: true }));
    expect(buildBloodSheetCards(many, sideCam, metas, FLAT).length).toBeLessThanOrEqual(BLOOD_SHEET_MAX_CARDS);
  });
});

describe('the fall', () => {
  const T = BLOOD_SHEET_TUNING;
  it('is free fall from rest after the delay: 0.5 g t^2', () => {
    expect(sheetFallDrop(0)).toBe(0);
    expect(sheetFallDrop(T.fallDelay)).toBe(0);
    expect(sheetFallDrop(-1)).toBe(0);
    expect(sheetFallDrop(T.fallDelay + 0.4)).toBeCloseTo(0.5 * T.fallGravity * 0.16, 9);
    // small early (the root still reads as attached), about a metre by the end of the flipbook
    expect(sheetFallDrop(0.15)).toBeLessThan(0.04);
    expect(sheetFallDrop(0.7)).toBeGreaterThan(0.9);
  });
  it('drops every card along world -Y whatever the spray axis, side and front alike', () => {
    const dir = [0, 0, 1] as const;               // a horizontal spray
    const cam = { position: [3, 1, 0] as const, right: [0, 0, -1] as const, up: [0, 1, 0] as const };
    const early = buildBloodSheetCards([ev({ direction: dir, time: 0.01 })], cam, metas, FLAT)[0]!;
    const late = buildBloodSheetCards([ev({ direction: dir, time: 0.5 })], cam, metas, FLAT)[0]!;
    expect(late.center[0]).toBeCloseTo(early.center[0], 9);
    expect(late.center[2]).toBeCloseTo(early.center[2], 9);
    expect(early.center[1] - late.center[1]).toBeCloseTo(sheetFallDrop(0.5), 9);
    const f0 = buildBloodSheetCards([ev({ time: 0.01 })], axisCam, metas, FLAT)[0]!;
    const f1 = buildBloodSheetCards([ev({ time: 0.5 })], axisCam, metas, FLAT)[0]!;
    expect(f0.center[1] - f1.center[1]).toBeCloseTo(sheetFallDrop(0.5), 9);
  });
  it('drops a heavy hit\'s second card by its own, later, age', () => {
    const cards = buildBloodSheetCards([ev({ heavy: true, direction: [0, 0, 1], time: 0.5 })],
      { position: [3, 1, 0], right: [0, 0, -1], up: [0, 1, 0] }, metas, FLAT);
    const ys = cards.map(c => c.center[1]).sort((a, b) => a - b);
    expect(ys[1]! - ys[0]!).toBeCloseTo(sheetFallDrop(0.5) - sheetFallDrop(0.5 - T.secondLag), 9);
  });
});

describe('a sheet over a floor', () => {
  const T = BLOOD_SHEET_TUNING;
  const dir = [0, 0, 1] as const;
  const cam = { position: [3, 1, 0] as const, right: [0, 0, -1] as const, up: [0, 1, 0] as const };
  const over = (o: Partial<BloodSheetEventIn> = {}) => ev({ direction: dir, floorY: 0, ...o });
  it('does not fade in the air: past the flipbook it holds the last frame at full opacity', () => {
    const c = buildBloodSheetCards([over({ time: 0.78 })], cam, metas, FLAT)[0]!;
    expect(c.opacity).toBe(1);
    const held = buildBloodSheetCards([over({ time: 0.9, origin: [0, 3, 0] })], cam, metas, FLAT);
    expect(held).toHaveLength(1);
    expect(held[0]!.frame0).toBe(31); expect(held[0]!.frame1).toBe(31);
    expect(held[0]!.opacity).toBe(1);
    expect(held[0]!.floorY).toBe(0);
  });
  it('without a floor still fades with its flipbook, and carries no floor', () => {
    const c = buildBloodSheetCards([ev({ direction: dir, time: 0.78 })], cam, metas, FLAT)[0]!;
    expect(c.opacity).toBeLessThan(0.2);
    expect(c.floorY).toBeUndefined();
    expect(buildBloodSheetCards([ev({ direction: dir, time: 0.9 })], cam, metas, FLAT)).toHaveLength(0);
  });
  it('fades over the last of its lifetime if it is still in the air (a high wound)', () => {
    const high = (time: number) => buildBloodSheetCards([over({ time, origin: [0, 30, 0] })], cam, metas, FLAT);
    expect(high(1.15 * T.landFadeFrom)[0]!.opacity).toBe(1);
    expect(high(1.13)[0]!.opacity).toBeLessThan(0.2);
    expect(high(1.15)).toHaveLength(0);
  });
  it('is gone once the whole card is under the floor', () => {
    const size = buildBloodSheetCards([over()], cam, metas, FLAT)[0]!.size;
    // the card stands on a horizontal axis here, so its half height is half its size
    const tUnder = T.fallDelay + Math.sqrt(2 * (1 + size / 2) / T.fallGravity);
    expect(tUnder).toBeLessThan(1.15);
    expect(buildBloodSheetCards([over({ time: tUnder - 0.02 })], cam, metas, FLAT)).toHaveLength(1);
    expect(buildBloodSheetCards([over({ time: tUnder + 0.02 })], cam, metas, FLAT)).toHaveLength(0);
  });
});

describe('parseBloodSheetShed', () => {
  const good = { version: 1, burst: 'impact', frames: 32, fps: 40, pieces: [{ kind: 'drop', r: 0.01, first: 30, path: [0, 0, 0.1, 0, 0, 0.2] }] };
  it('accepts a well-formed shed file', () => {
    expect(parseBloodSheetShed(JSON.parse(JSON.stringify(good)))).toEqual(good);
    expect(parseBloodSheetShed({ ...good, pieces: [] }).pieces).toEqual([]);
  });
  it('rejects malformed input, naming the field', () => {
    const piece = (o: object) => ({ ...good, pieces: [{ ...good.pieces[0], ...o }] });
    expect(() => parseBloodSheetShed(null)).toThrow(/object/);
    expect(() => parseBloodSheetShed({ ...good, version: 2 })).toThrow(/version/);
    expect(() => parseBloodSheetShed({ ...good, frames: 0 })).toThrow(/frames/);
    expect(() => parseBloodSheetShed({ ...good, fps: -1 })).toThrow(/fps/);
    expect(() => parseBloodSheetShed({ ...good, pieces: 'none' })).toThrow(/pieces/);
    expect(() => parseBloodSheetShed(piece({ kind: 'gib' }))).toThrow(/pieces\[0\]\.kind/);
    expect(() => parseBloodSheetShed(piece({ r: 0 }))).toThrow(/pieces\[0\]\.r/);
    expect(() => parseBloodSheetShed(piece({ first: 1.5 }))).toThrow(/pieces\[0\]\.first/);
    expect(() => parseBloodSheetShed(piece({ path: [0, 0] }))).toThrow(/pieces\[0\]\.path/);
    expect(() => parseBloodSheetShed(piece({ path: [0, 0, NaN] }))).toThrow(/pieces\[0\]\.path/);
    expect(() => parseBloodSheetShed(piece({ first: 31 }))).toThrow(/pieces\[0\]\.path/);   // runs past the flipbook
  });
});

describe('buildBloodSheetLandings', () => {
  const T = BLOOD_SHEET_TUNING;
  // A spray straight up from 1 m: the piece's z is height, so its landing can be worked by hand.
  const up = (o: Partial<BloodSheetEventIn> = {}) => ev({ floorY: 0, ...o });
  const size = buildBloodSheetCards([ev()], sideCam, metas, FLAT)[0]!.size;
  const shedOf = (...pieces: BloodSheetShed['pieces'][number][]): BloodSheetShed => ({ version: 1, burst: 'impact', frames: 32, fps: 40, pieces });
  // a piece that sits still on the axis, 0.2 cells out, for the whole flipbook
  const still = { kind: 'drop' as const, r: 0.02, first: 0, path: Array.from({ length: 32 }, () => [0, 0, 0.2]).flat() };

  it('gives none without a floor, a direction or a life', () => {
    expect(buildBloodSheetLandings(ev(), shedOf(still), side, FLAT)).toEqual([]);
    expect(buildBloodSheetLandings(up({ direction: [0, 0, 0] }), shedOf(still), side, FLAT)).toEqual([]);
    expect(buildBloodSheetLandings(up({ lifetime: 0 }), shedOf(still), side, FLAT)).toEqual([]);
    expect(buildBloodSheetLandings(up(), shedOf(), side, FLAT)).toEqual([]);
  });
  it('lands a held piece when free fall has covered its height: hold, then keep falling', () => {
    const h = 1 + 0.2 * size;
    const t = T.fallDelay + Math.sqrt(2 * h / T.fallGravity);
    expect(t).toBeGreaterThan(31 / 40);                       // after the last frame: this is the held part
    const [l] = buildBloodSheetLandings(up(), shedOf(still), side, FLAT);
    expect(l!.time).toBeCloseTo(t, 6);
    expect(l!.pos[0]).toBeCloseTo(0, 6); expect(l!.pos[1]).toBe(0); expect(l!.pos[2]).toBeCloseTo(0, 6);
    expect(sheetFallDrop(l!.time)).toBeCloseTo(h, 6);         // the same fall the card has had
  });
  it('lands a piece inside the flipbook where its path and the fall meet, off the axis where it was', () => {
    // from a wound 0.3 m up; the piece moves out along +x of the atlas at 1 cell/s
    const path = Array.from({ length: 32 }, (_, k) => [k / 40, 0, 0]).flat();
    const [l] = buildBloodSheetLandings(up({ origin: [0, 0.3, 0] }), shedOf({ kind: 'rope', r: 0.02, first: 0, path }), side, FLAT);
    const t = T.fallDelay + Math.sqrt(2 * 0.3 / T.fallGravity);
    expect(t).toBeLessThan(31 / 40);
    expect(l!.time).toBeCloseTo(t, 5);
    expect(Math.hypot(l!.pos[0], l!.pos[2])).toBeCloseTo(t * size, 4);   // lateral: horizontal for a vertical axis
  });
  it('drops a piece that is gone before it gets there, and one that would land after the lifetime', () => {
    const gone = { ...still, path: still.path.slice(0, 30) };             // ends at frame 9
    expect(buildBloodSheetLandings(up(), shedOf(gone), side, FLAT)).toEqual([]);
    expect(buildBloodSheetLandings(up({ origin: [0, 30, 0] }), shedOf(still), side, FLAT)).toEqual([]);
  });
  it('lands at once a piece that is born under the floor', () => {
    const [l] = buildBloodSheetLandings(up({ origin: [0, -0.5, 0] }), shedOf({ ...still, first: 4, path: still.path.slice(0, 84) }), side, FLAT);
    expect(l!.time).toBeCloseTo(4 / 40, 9);
  });
  it('is deterministic by seed, sorted by time, camera-free, and sized by the piece', () => {
    const small = { ...still, r: 0.001 }, big = { ...still, r: 0.5, path: still.path.map((v, i) => (i % 3 === 2 ? 0.4 : i % 3 === 0 ? 0.3 : v)) };
    const a = buildBloodSheetLandings(up(), shedOf(big, small), side, FLAT);
    expect(buildBloodSheetLandings(up(), shedOf(big, small), side, FLAT)).toEqual(a);
    expect(a).toHaveLength(2);
    expect(a[0]!.time).toBeLessThan(a[1]!.time);                          // the lower one first
    expect(a[1]!.size).toBeGreaterThan(a[0]!.size * 2);
    for (const l of a) { expect(l.size).toBeGreaterThanOrEqual(T.markSize[0] * 0.8); expect(l.size).toBeLessThanOrEqual(T.markSize[1] * 1.25); }
    const other = buildBloodSheetLandings(up({ seed: 8 }), shedOf(big, small), side, FLAT);
    expect(other[1]!.yaw).not.toBeCloseTo(a[1]!.yaw, 6);
    // the off-axis piece lands the card's size times its offset from the wound, whichever way the seed rolls it
    expect(Math.hypot(a[1]!.pos[0], a[1]!.pos[2]) / size).toBeCloseTo(0.3, 5);
  });
  it('maps the axis onto the spray direction: a horizontal spray lands its pieces out along it', () => {
    const [l] = buildBloodSheetLandings(up({ direction: [0, 0, 1], origin: [0, 1.35, 0.55] }), shedOf(still), side, FLAT);
    expect(l!.pos[2]).toBeCloseTo(0.55 + 0.2 * size, 6);
    expect(l!.time).toBeCloseTo(T.fallDelay + Math.sqrt(2 * 1.35 / T.fallGravity), 6);
  });
});

describe('the camera slide', () => {
  const T = BLOOD_SHEET_TUNING;
  // project a world point onto the camera's image plane (pinhole at the camera, looking down -Z here)
  const proj = (cam: typeof sideCam, p: readonly number[]) => {
    const d = [p[0]! - cam.position[0], p[1]! - cam.position[1], p[2]! - cam.position[2]];
    return [d[0]! / -d[2]!, d[1]! / -d[2]!];
  };
  const corners = (c: { center: readonly number[]; right: readonly number[]; up: readonly number[]; size: number }) =>
    [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => [0, 1, 2].map(i => c.center[i]! + (c.right[i]! * a! + c.up[i]! * b!) * c.size / 2));

  it('is on by default and draws the card nearer by camSlide without moving it on screen', () => {
    const flat = buildBloodSheetCards([ev()], sideCam, metas, FLAT)[0]!;
    const slid = buildBloodSheetCards([ev()], sideCam, metas, { vary: false })[0]!;
    expect(slid.depth).toBeCloseTo(flat.depth - T.camSlide, 6);
    expect(slid.size).toBeCloseTo(flat.size * slid.depth / flat.depth, 6);
    const a = corners(flat).map(p => proj(sideCam, p)), b = corners(slid).map(p => proj(sideCam, p));
    for (let i = 0; i < 4; i++) { expect(b[i]![0]).toBeCloseTo(a[i]![0]!, 6); expect(b[i]![1]).toBeCloseTo(a[i]![1]!, 6); }
  });

  it('slides a wound facing the camera or side-on fully, and one facing away not at all', () => {
    const slideOf = (direction: [number, number, number]) => {
      const flat = buildBloodSheetCards([ev({ direction })], sideCam, metas, FLAT);
      const slid = buildBloodSheetCards([ev({ direction })], sideCam, metas, { camSlide: 0.3, vary: false });
      return flat.map((c, i) => c.depth - slid[i]!.depth);
    };
    for (const d of slideOf([1, 0, 0])) expect(d).toBeCloseTo(0.3, 6);   // side-on: the case the body was hiding
    for (const d of slideOf([0, 0, 1])) expect(d).toBeCloseTo(0.3, 6);   // toward the camera
    for (const d of slideOf([0, 0, -1])) expect(d).toBeCloseTo(0, 6);    // away: the body should hide it
  });

  it('never slides a card more than camSlideMaxFrac of its distance', () => {
    const near = { position: [0, 1.2, 0.3] as const, right: [1, 0, 0] as const, up: [0, 1, 0] as const };
    const flat = buildBloodSheetCards([ev()], near, metas, FLAT)[0]!;
    const slid = buildBloodSheetCards([ev()], near, metas, { camSlide: 5, vary: false })[0]!;
    expect(slid.depth).toBeCloseTo(flat.depth * (1 - T.camSlideMaxFrac), 6);
  });
});

describe('the per-hit variation', () => {
  const T = BLOOD_SHEET_TUNING;
  const dot3 = (a: readonly number[], b: readonly number[]) => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;
  it('draws rate, offset, stretch and tilt from the seed, inside their ranges, and is deterministic', () => {
    const vs = Array.from({ length: 64 }, (_, seed) => variationOf({ direction: [0, 1, 0], seed }));
    for (const v of vs) {
      expect(v.rate).toBeGreaterThanOrEqual(T.rate[0]); expect(v.rate).toBeLessThanOrEqual(T.rate[1]);
      expect(v.offset).toBeGreaterThanOrEqual(T.startOffset[0]); expect(v.offset).toBeLessThanOrEqual(T.startOffset[1]);
      expect(v.stretch).toBeGreaterThanOrEqual(T.stretch[0]); expect(v.stretch).toBeLessThanOrEqual(T.stretch[1]);
      expect(Math.hypot(...v.axis)).toBeCloseTo(1, 9);
      expect(Math.acos(Math.min(1, v.axis[1]))).toBeLessThanOrEqual(T.tilt + 1e-9);
    }
    expect(new Set(vs.map(v => v.rate.toFixed(3))).size).toBeGreaterThan(32);
    expect(variationOf({ direction: [0, 1, 0], seed: 5 })).toEqual(variationOf({ direction: [0, 1, 0], seed: 5 }));
    expect(variationOf({ direction: [0, 1, 0], seed: 5 }, false)).toEqual({ rate: 1, offset: 0, stretch: 1, axis: [0, 1, 0] });
  });
  it('plays the flipbook at the rate from the offset, and stands the side card on the tilted axis, stretched', () => {
    const e = ev({ seed: 11 });
    const v = variationOf(e);
    const c = buildBloodSheetCards([e], sideCam, metas, { camSlide: 0 })[0]!;
    const f = (v.offset + e.time * v.rate) * side.fps;
    expect(c.frame0).toBe(Math.floor(f));
    expect(c.blend).toBeCloseTo(f - Math.floor(f), 6);
    expect(dot3(c.up, v.axis)).toBeCloseTo(1, 9);
    expect(c.stretch).toBe(v.stretch);
  });
  it('ends an unfloored sheet when its own, faster or slower, flipbook runs out', () => {
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const e = ev({ seed, lifetime: 10 });
      const v = variationOf(e);
      const end = (side.frames / side.fps - v.offset) / v.rate;
      expect(buildBloodSheetCards([ev({ seed, lifetime: 10, time: end - 0.02 })], sideCam, metas)).toHaveLength(1);
      expect(buildBloodSheetCards([ev({ seed, lifetime: 10, time: end + 0.02 })], sideCam, metas)).toHaveLength(0);
    }
  });
});

describe('multi-angle side views', () => {
  const N = 4;
  const multi = { side: { ...side, rows: side.rows * N, angles: N }, front };
  const dot3 = (a: readonly number[], b: readonly number[]) => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;
  const add = (a: readonly number[], b: readonly number[], k: number) => [a[0]! + b[0]! * k, a[1]! + b[1]! * k, a[2]! + b[2]! * k];
  // a seed whose first card is mirrored and one whose is not
  const seedWith = (m: boolean) => Array.from({ length: 64 }, (_, i) => i).find(i => buildBloodSheetCards([ev({ seed: i })], sideCam, metas, FLAT)[0]!.mirror === m)!;

  it('parses angles on a side sidecar only, and counts them against the grid', () => {
    expect(parseBloodSheetMeta({ ...side, rows: 16, angles: 4 }).angles).toBe(4);
    expect(parseBloodSheetMeta({ ...side }).angles).toBeUndefined();
    expect(() => parseBloodSheetMeta({ ...side, angles: 4 })).toThrow(/frames/);
    expect(() => parseBloodSheetMeta({ ...front, rows: 16, angles: 4 })).toThrow(/angles/);
  });

  for (const mirror of [false, true]) {
    it(`a camera standing at baked angle k sees angle k, and a burst point lands where the bake drew it (mirror ${mirror})`, () => {
      const seed = seedWith(mirror);
      const e = ev({ seed, origin: [0, 1, 0], direction: [0, 1, 0] });
      const { lat, dep, w } = burstFrame(e, variationOf(e, false));
      const ms = mirror ? -1 : 1;
      for (let k = 0; k < N; k++) {
        const th = 2 * Math.PI * k / N;
        // where bake camera k stands, in the world: burst x is lat * ms (the landings' mirroring), y is dep
        const toCam = add(add([0, 0, 0], lat, Math.sin(th) * ms), dep, -Math.cos(th));
        const cam = { position: add(e.origin, toCam, 3) as [number, number, number], right: [1, 0, 0] as const, up: [0, 1, 0] as const };
        const cards = buildBloodSheetCards([e], cam, multi, FLAT);
        expect(cards).toHaveLength(1);
        const c = cards[0]!;
        expect(Math.floor(c.frame0 / side.frames)).toBe(k);
        expect(c.mirror).toBe(mirror);
        // a point of the burst (cells): bake camera k draws it at image x = (cos th, sin th) . (x, y)
        for (const [px, py] of [[0.3, 0.1], [-0.2, 0.25], [0.05, -0.3]] as const) {
          const P = add(add([0, 0, 0], lat, px * ms * c.size), dep, py * c.size);
          const imgX = Math.cos(th) * px + Math.sin(th) * py;
          // the card reads u right to left when mirrored, so image x runs along -right then
          expect(dot3(P, c.right) / c.size).toBeCloseTo(imgX * ms, 6);
        }
        expect(Math.abs(dot3(c.up, w))).toBeCloseTo(1, 9);
      }
    });
  }

  it('cross-fades two neighbouring angles half-way between them, weights summing to the card opacity', () => {
    const e = ev({ seed: seedWith(false), direction: [0, 1, 0] });
    const { lat, dep } = burstFrame(e, variationOf(e, false));
    const th = Math.PI / 4;                                     // half-way between angle 0 and angle 1
    const toCam = add(add([0, 0, 0], lat, Math.sin(th)), dep, -Math.cos(th));
    const cards = buildBloodSheetCards([e], { position: add(e.origin, toCam, 3) as [number, number, number], right: [1, 0, 0], up: [0, 1, 0] }, multi, FLAT);
    expect(cards).toHaveLength(2);
    expect(cards.map(c => Math.floor(c.frame0 / side.frames)).sort()).toEqual([0, 1]);
    expect(cards[0]!.opacity + cards[1]!.opacity).toBeCloseTo(1, 6);
  });
});

describe('the front card follows the burst frame', () => {
  const dot3 = (a: readonly number[], b: readonly number[]) => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;
  const add = (a: readonly number[], b: readonly number[], k: number) => [a[0]! + b[0]! * k, a[1]! + b[1]! * k, a[2]! + b[2]! * k];
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    for (const behind of [false, true]) {
      it(`a burst point lands on the card where the front bake drew it (seed ${seed}, ${behind ? 'from behind' : 'from the tip'})`, () => {
        const e = ev({ seed, origin: [0, 1, 0], direction: [0, 1, 0] });
        const { lat, dep, w } = burstFrame(e, variationOf(e, false));
        const cam = { position: [0, behind ? -3 : 4, 0] as [number, number, number], right: [1, 0, 0] as const, up: [0, 0, -1] as const };
        const cards = buildBloodSheetCards([e], cam, metas, FLAT);
        expect(cards).toHaveLength(1);
        const c = cards[0]!;
        expect(c.view).toBe(1);
        const ms = buildBloodSheetCards([e], sideCam, metas, FLAT)[0]!.mirror ? -1 : 1;   // the event's own mirroring
        const toCam = behind ? [0, -1, 0] : [0, 1, 0];
        expect(dot3(c.right, toCam)).toBeCloseTo(0, 9);
        expect(dot3(c.up, toCam)).toBeCloseTo(0, 9);
        for (const [px, py] of [[0.3, 0.1], [-0.2, 0.25]] as const) {
          // the landings' placement of a burst point, and the front bake's image of it: x = px, y = py
          const P = add(add([0, 0, 0], lat, px * ms * c.size), dep, py * c.size);
          expect(dot3(P, c.right) * (c.mirror ? -1 : 1) / c.size).toBeCloseTo(px, 6);
          expect(dot3(P, c.up) / c.size).toBeCloseTo(py, 6);
        }
        expect(Math.abs(dot3(w, [0, 1, 0]))).toBeCloseTo(1, 9);
      });
    }
  }
});
