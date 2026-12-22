import { expect, it } from 'vitest';
import { BYTE_LIMIT, LOOK_LIMIT, extractLooks, restoreLook, trimLooks } from './dream-looks';
import { FRAME_FLOATS, packMotion, type DreamActor } from './dream-motion';

it('saves only tagged zombie pixels with matching paint and depth, rejecting background and other actors', () => {
  const input = new Uint32Array(2 * 1030);
  const result = new Uint32Array(1030).fill(0xffdf7352);
  const actors = [false, true, true].map((zombie, id) => ({id, zombie, regions: []}));
  for (let i = 0; i < 1024; i++) {
    input[i * 2] = 0x32000000;
    input[i * 2 + 1] = 0x3f000000;
  }
  input[2048] = 0x11000000;
  input[2050] = 0x13000000;
  const ref = { input: input.buffer, result: result.buffer, roomOnly: false, actors, vp: [], pose: '' };
  const looks = extractLooks(ref);
  expect(looks).toHaveLength(1);
  const saved = looks[0]!;
  expect(saved.actor.id).toBe(1);
  expect(saved.bytes).toBe(12 * 1024);
  const {rgba, depth} = restoreLook(saved);
  expect(rgba[0]).toBe(result[0]);
  expect(depth[0]).toBe(0x31000000);
  expect(depth[1]).toBe(0x3f000000);
  expect(depth[2048]).toBe(0xff000000);
  expect(rgba[1024]).toBe(0);
  expect(extractLooks({ ...ref, roomOnly: true })).toHaveLength(0);
});

it('matches a saved part by limb when another limb is gone', () => {
  const saved: DreamActor = {id: 42, regions: [
    { limb: 'head', center: [0, 1, 0], radius: .3, orientation: [0, 0, 0, 1] },
    { limb: 'torso', center: [0, 0, 0], radius: .5, orientation: [0, 0, 0, 1] },
  ]};
  const out = new Float32Array(FRAME_FLOATS);
  packMotion(out, [{id: 42, regions: saved.regions.slice(1)}], [saved], true);
  expect(out[43]).toBe(0x21);
});

it('evicts oldest non-keepers to meet both limits and never evicts a keeper', () => {
  const rows = Array.from({length: LOOK_LIMIT + 3}, (_, i) => ({id: String(i), kept: +(i === 0), bytes: 10}));
  expect(trimLooks(rows)).toEqual(['1', '2']);
  expect(trimLooks([{id: 'old', kept: 1, bytes: BYTE_LIMIT}, rows[2]!])).toEqual(['2']);
  expect(trimLooks([{id: 'old', kept: 0, bytes: BYTE_LIMIT}, rows[2]!])).toEqual(['old']);
});
