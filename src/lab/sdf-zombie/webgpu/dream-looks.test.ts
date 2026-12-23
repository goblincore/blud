import { portraitCrop, portraitRows } from './dream-portrait';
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

it('repaints just head pixels at twice the color resolution and preserves high-index samples', () => {
  const width = 640, height = 480;
  const input = new Uint32Array(2 * width * height);
  const result = new Uint32Array(width * height).fill(0xff202020);
  const actors: DreamActor[] = [{ id: 1, zombie: true, regions: (['torso','head'] as const).map(limb =>
    ({ limb, center: [0,0,0], radius: .2, orientation: [0,0,0,1] })) }];
  const offset = 390 * width + 300;
  for (let y = 0; y < 64; y++) for (let x = 0; x < 20; x++) {
    const i = offset + y * width + x;
    input[2*i] = y < 20 ? 0x21000000 : 0x11000000;
    input[2*i+1] = 0x3f000000;
  }
  const ref = { width, height, actors, input: input.buffer, result: result.buffer, roomOnly: false, vp: [], pose: '' };
  const crop = portraitCrop(ref)!;
  expect(crop.body.byteLength).toBe(320*320*8);
  expect(crop.head).toHaveLength(400);
  expect(new Uint32Array(crop.body)[2*(160*320+160)+1]).toBe(0x3f000000);
  const portrait = crop.project(new Uint32Array(320*320).fill(0xffdddddd).buffer);
  const look = extractLooks({ ...ref, portrait })[0]!;
  expect(look.bytes).toBe(1280*12+400*16);
  const { head, rgba, depth } = restoreLook(look);
  expect(head).toEqual(crop.head);
  expect(depth[2*offset]).toBe(0x21000000);
  expect(rgba[offset+25*width]).toBe(0xff202020);
  const rows: number[][] = [];
  portraitRows(width, head, portrait, (x,y,row) => rows.push([x,y,row.length]));
  expect(rows).toHaveLength(40);
  expect(rows[0]).toEqual([600,780,40]);
  expect(rows[39]).toEqual([600,819,40]);
  expect(portrait[2]! & 255).toBeLessThan(portrait[100]! & 255);
  expect(portrait.at(-1)).toBe(result[offset]);
  expect(portraitCrop({ ...ref, actors: actors.concat(actors) })).toBeUndefined();
  input[0] = 0x21000000;
  expect(portraitCrop(ref)).toBeUndefined();
});

it('restores unversioned browser looks at the original resolution', () => {
  const legacy = { id: 'old', kept: 0, time: 0, bytes: 0, samples: new Uint32Array(), vp: [], actor: { id: 2, regions: [] } };
  expect(restoreLook(legacy).rgba.length).toBe(448*336);
});

it.each([640, 896, 1024])('keeps far-edge samples at native width %i with their own depth', width => {
  const height = width * 3 / 4;
  const count = width * height;
  const input = new Uint32Array(count * 2);
  const result = new Uint32Array(count);
  for (let i = count - 1024; i < count; i++) {
    input[2*i] = 0x21000000;
    input[2*i + 1] = 0x3f000000;
    result[i] = 0xff000000 | i;
  }
  const [saved] = extractLooks({
    width, height, input: input.buffer, result: result.buffer,
    actors: [{ id: 0, zombie: true, regions: [] }], roomOnly: false, vp: [], pose: '',
  });
  expect(saved!.bytes).toBe(1024 * 12);
  const restored = restoreLook(saved!);
  expect([restored.width, restored.height]).toEqual([width, height]);
  expect(restored.rgba.at(-1)).toBe(result.at(-1));
  expect(restored.depth.at(-2)).toBe(0x21000000);
  expect(restored.depth.at(-1)).toBe(0x3f000000);
});
