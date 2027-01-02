import { describe, expect, it } from 'vitest';
import { bakeMarkAtlas, MARK_TILE, markTile, TILE_COLS, TILE_ROWS, TINT_ONE } from './mark-atlas';

const atlas = bakeMarkAtlas();
/** [depth 0..1, slope x, slope y, tint] at p (-1..1) of a tile. */
const at = (tile: number, x: number, y: number) => {
  const i = Math.min(MARK_TILE - 1, Math.floor((x * 0.5 + 0.5) * MARK_TILE)), j = Math.min(MARK_TILE - 1, Math.floor((y * 0.5 + 0.5) * MARK_TILE));
  const o = ((Math.floor(tile / TILE_COLS) * MARK_TILE + j) * atlas.width + (tile % TILE_COLS) * MARK_TILE + i) * 4, d = atlas.data;
  return [d[o]! / 255, (d[o + 1]! - 128) / 127, (d[o + 2]! - 128) / 127, d[o + 3]! / TINT_ONE] as const;
};
const tiles = Array.from({ length: TILE_COLS * TILE_ROWS.length }, (_, i) => i);
const points = (r0: number, r1: number) => Array.from({ length: 400 }, (_, i) => { const a = i * 2.39996, r = r0 + (r1 - r0) * Math.sqrt(i / 400); return [Math.cos(a) * r, Math.sin(a) * r] as const; });
const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
/** Share of a tile's disc that is open hole. */
const open = (t: number) => mean(points(0, 0.9).map(([x, y]) => (at(t, x, y)[0] > 0.85 ? 1 : 0)));

describe('the bullet hole tiles', () => {
  it('give each class four small holes and two craters of its own', () => {
    const all = new Set(TILE_ROWS.flatMap(w => [0, 0.25, 0.5, 0.75].map(s => markTile(w, false, s)).concat([0, 0.5].map(s => markTile(w, true, s)))));
    expect([...all].sort((a, b) => a - b)).toEqual(tiles);
    expect(markTile('soft', true, 0.9999)).toBe(tiles.length - 1);
  });
  it('are neutral all round the edge, so nothing bleeds between them', () => {
    for (const t of tiles) for (let k = 0; k < MARK_TILE; k++) { const s = (k + 0.5) / MARK_TILE * 2 - 1;
      for (const [x, y] of [[s, -0.999], [s, 0.999], [-0.999, s], [0.999, s]] as const) expect(at(t, x, y)).toEqual([0, 0, 0, 1]); }
  });
  it('are deep and dark in the middle, and mostly wall', () => {
    for (const t of tiles) {
      expect(at(t, 0, 0)[0]).toBeGreaterThan(0.9); expect(at(t, 0, 0)[3]).toBeLessThan(0.1);
      expect(open(t)).toBeGreaterThan(0.005); expect(open(t)).toBeLessThan(0.16);
    }
  });
  it('lean into the hole: its left side faces right', () => {
    for (const t of tiles) {
      const left = points(0, 0.5).filter(([x, y]) => x < -0.08 && Math.abs(y) < 0.1).map(([x, y]) => at(t, x, y)[1]);
      expect(mean(left)).toBeGreaterThan(0.02);
    }
  });
  it('show pale stone, bright metal and wood, and nothing pale in cloth', () => {
    const top = (w: typeof TILE_ROWS[number]) => Math.max(...points(0.1, 0.5).map(([x, y]) => at(markTile(w, true, 0), x, y)[3]));
    expect(top('stone')).toBeGreaterThan(1.3); expect(top('metal')).toBeGreaterThan(1.4); expect(top('wood')).toBeGreaterThan(1.3);
    expect(top('soft')).toBeLessThanOrEqual(1);
  });
  it('split wood along the grain', () => {
    const t = markTile('wood', false, 0), deep = points(0, 0.9).filter(([x, y]) => at(t, x, y)[0] > 0.12);
    expect(mean(deep.map(p => Math.abs(p[0])))).toBeGreaterThan(1.6 * mean(deep.map(p => Math.abs(p[1]))));
  });
  it('are the same every time', () => { const again = bakeMarkAtlas().data; expect(again.length).toBe(atlas.data.length); expect(again.every((v, i) => v === atlas.data[i])).toBe(true); });
});
