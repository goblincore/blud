import { describe, it, expect } from 'vitest';
import { createCrowdPrimAtlas, bandRowOffset } from './crowd-atlas';
import { DATA_ROWS, ROW_PRIM_A, ROW_WOUND } from './march.wgsl';
import { BASE_PRIM_STRIDE } from '../validate';

describe('crowd prim atlas', () => {
  it('offsets rows by band', () => {
    expect(bandRowOffset(0)).toBe(0);
    expect(bandRowOffset(3)).toBe(3 * DATA_ROWS);
  });
  it('writes a band row at the banded texel offset and marks dirty', () => {
    const atlas = createCrowdPrimAtlas(4);
    expect(atlas.texture.image.height).toBe(4 * DATA_ROWS);
    const src = new Float32Array(BASE_PRIM_STRIDE * 4); src[0] = 42;
    const sink = atlas.sink(2);
    sink.writeRow(ROW_PRIM_A, src, BASE_PRIM_STRIDE);
    const o = ((2 * DATA_ROWS + ROW_PRIM_A) * BASE_PRIM_STRIDE) * 4;
    expect(atlas.texels[o]).toBe(42);
    expect(atlas.dirty).toBe(true);
    expect(sink.woundLayout.woundRow).toBe(2 * DATA_ROWS + ROW_WOUND);
    expect(sink.texels).toBe(atlas.texels);
  });
  it('a one-band atlas has the legacy single-body shape', () => {
    const atlas = createCrowdPrimAtlas(1);
    expect(atlas.texture.image.width).toBe(BASE_PRIM_STRIDE);
    expect(atlas.texture.image.height).toBe(DATA_ROWS);
  });
  it('takes a per-type width: rows, wound layout and uploads all use it', () => {
    const uploads: Array<{ rows: number; len: number }> = [];
    const atlas = createCrowdPrimAtlas(2, (rows, data) => uploads.push({ rows, len: data.length }), 192);
    expect(atlas.stride).toBe(192);
    expect(atlas.texture.image.width).toBe(192);
    const sink = atlas.sink(1);
    expect(sink.stride).toBe(192);
    expect(sink.woundLayout.stride).toBe(192);
    const src = new Float32Array(192 * 4); src[150 * 4] = 7;
    sink.writeRow(ROW_PRIM_A, src, 192);
    expect(atlas.texels[((DATA_ROWS + ROW_PRIM_A) * 192 + 150) * 4]).toBe(7);
    expect(atlas.flush()).toBe(2 * DATA_ROWS);
    expect(uploads).toEqual([{ rows: 2 * DATA_ROWS, len: 2 * DATA_ROWS * 192 * 4 }]);
  });
});

describe('sparse crowd uploads', () => {
  it('groups adjacent visible slots and keeps the latest hidden pose until re-entry', () => {
    const calls: number[][] = [];
    const atlas = createCrowdPrimAtlas(7, (rows, data, firstRow) => {
      calls.push([firstRow, rows, data.length, data[ROW_PRIM_A * BASE_PRIM_STRIDE * 4]!]);
    });
    const write = (slot: number, value: number) =>
      atlas.sink(slot).writeRow(ROW_PRIM_A, Float32Array.of(value, 0, 0, 1), 1);
    for (const slot of [1, 2, 4, 5]) write(slot, slot);
    const visible = new Set([1, 2, 5]);
    const length = DATA_ROWS * BASE_PRIM_STRIDE * 4;
    expect(atlas.flush(undefined, visible)).toBe(3 * DATA_ROWS);
    expect(atlas.lastWrites).toBe(2);
    expect(calls).toEqual([[DATA_ROWS, 2 * DATA_ROWS, 2 * length, 1], [5 * DATA_ROWS, DATA_ROWS, length, 5]]);
    write(4, 42);
    expect(atlas.flush(undefined, visible)).toBe(0);
    expect(atlas.lastWrites).toBe(0);
    expect(atlas.dirty).toBe(true);
    visible.add(4);
    expect(atlas.flush(undefined, visible)).toBe(DATA_ROWS);
    expect(calls[2]).toEqual([4 * DATA_ROWS, DATA_ROWS, length, 42]);
    expect(atlas.dirty).toBe(false);
  });
  it('retains changes above a capped prefix', () => {
    const atlas = createCrowdPrimAtlas(3);
    atlas.sink(0).markDirty();
    atlas.sink(2).markDirty();
    expect(atlas.flush(0)).toBe(DATA_ROWS);
    expect(atlas.dirty).toBe(true);
    expect(atlas.flush()).toBe(3 * DATA_ROWS);
    expect(atlas.dirty).toBe(false);
  });
});
