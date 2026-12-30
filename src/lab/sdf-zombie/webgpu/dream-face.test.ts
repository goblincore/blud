// src/lab/sdf-zombie/webgpu/dream-face.test.ts
//
// Check character portrait framing, edge ownership and separate storage.

import { expect, it } from 'vitest';
import { maulerBody, maulerStudio } from './dream-crowd-stage';
import { crowdIds } from './dream-crowd';
import { extractLooks } from './dream-looks';
import type { DreamReference } from './dream-reference';
import { FACE_SIZE, faceLevels, detailCrop, kitHeadPixels } from './dream-face';

function capture(left = 36): DreamReference {
  const width = 96, height = 80;
  const input = new Uint32Array(width * height * 2);
  const result = new Uint32Array(width * height);
  for (let i = 0; i < result.length; i++) {
    const x = i % width, y = Math.floor(i / width);
    const head = x >= left && x < left + 24 && y >= 24 && y < 56;
    input[2*i] = head ? 0x21000000 : 0x11000000;
    input[2*i+1] = head ? 0x3f000000 : 0x3e800000;
    result[i] = head ? 0xff102030 : 0xff556677;
  }
  return { width, height, input: input.buffer, result: result.buffer, vp: [], pose: '', roomOnly: false,
    actors: [{ id: 0, soldier: true, regions: [
      { limb: 'torso', center: [0, 0, 0], orientation: [0, 0, 0, 1], radius: 1 },
      { limb: 'head', center: [0, 1, 0], orientation: [0, 0, 0, 1], radius: .1 },
    ] }] };
}

it('crops the painted head with camera context and feathers only the head', () => {
  const ref = capture();
  const crop = detailCrop(ref)!;
  const n = FACE_SIZE, center = n * (n/2) + n/2;
  expect(crop.body.byteLength).toBe(512 * 512 * 8);
  expect([...new Uint8Array(crop.body, center*8, 3)]).toEqual([48, 32, 16]);
  expect(new Float32Array(crop.body)[2*center+1]).toBe(.5);
  expect(new Float32Array(crop.body)[1]).toBe(.25);
  const face = crop.project(new ArrayBuffer(n*n*4));
  expect(face.rect).toEqual([22.5/96, 14.5/80, 51/96, 51/80]);
  const alpha = (x: number, y: number) => face.pixels[4*(y*n+x)+3];
  expect(alpha(256, 256)).toBe(255);
  expect(alpha(100, 256)).toBe(0);
  expect(alpha(138, 256)).toBe(65);
  expect(alpha(256, 105)).toBe(0);
  expect(alpha(256, 405)).toBe(0);
  expect(() => crop.project(new ArrayBuffer(4))).toThrow();
});

it('keeps the soldier chin opaque and still blends into the neck', () => {
  const ref = capture();
  const alpha = () => {
    const face = detailCrop(ref)!.project(new ArrayBuffer(FACE_SIZE*FACE_SIZE*4));
    return (y: number) => face.pixels[4*(y*FACE_SIZE+256)+3]!;
  };
  const soldier = alpha();
  expect(soldier(372)).toBe(255);
  expect(soldier(390)).toBeGreaterThan(0);
  expect(soldier(390)).toBeLessThan(255);
  expect(soldier(405)).toBe(0);
  ref.actors[0]!.soldier = false;
  ref.actors[0]!.zombie = true;
  const zombie = alpha();
  expect(zombie(372)).toBeLessThan(soldier(372));
  expect(zombie(105)).toBe(soldier(105));
});

it('saves the face independently without changing body samples', () => {
  const ref = capture();
  const base = extractLooks(ref, 123)[0]!;
  const faceDetail = detailCrop(ref)!.project(new ArrayBuffer(FACE_SIZE*FACE_SIZE*4));
  const saved = extractLooks({ ...ref, faceDetail }, 124)[0]!;
  expect(saved.samples).toEqual(base.samples);
  expect(saved.bytes - base.bytes).toBe(1024 * 1024);
  expect(saved.faceDetail).toBe(faceDetail);
});

it('rejects a clipped head and unsupported actors', () => {
  expect(detailCrop(capture(0))).toBeUndefined();
  const ref = capture();
  ref.actors[0]!.soldier = false;
  expect(detailCrop(ref)).toBeUndefined();
});

it('keeps a separate portrait on an articulated zombie and rejects group shots', () => {
  const ref = capture();
  const actor = ref.actors[0]!;
  actor.soldier = false;
  actor.zombie = actor.articulated = true;
  const faceDetail = detailCrop(ref)!.project(new ArrayBuffer(FACE_SIZE*FACE_SIZE*4));
  expect(extractLooks({ ...ref, faceDetail }, 125)[0]!.faceDetail).toBe(faceDetail);
  ref.actors.push({ ...actor, id: 1 });
  expect(detailCrop(ref)).toBeUndefined();
  expect(extractLooks({ ...ref, faceDetail }, 126)[0]!.faceDetail).toBeUndefined();
});

it('filters portrait light without bleeding the transparent background into skin', () => {
  const src = new Uint8ClampedArray(FACE_SIZE*FACE_SIZE*4);
  src.set([255, 0, 0, 255, 0, 0, 0, 255]);
  src.set([0, 255, 0, 0, 0, 255, 0, 0], 4*FACE_SIZE);
  const levels = [...faceLevels(src)];
  expect(levels.map(l => l.size)).toEqual([512,256,128,64,32]);
  expect(levels[0]!.pixels).toBe(src);
  expect([...levels[1]!.pixels.slice(0,4)]).toEqual([188,0,0,128]);
  expect(levels.every(l => l.pixels.byteLength === l.size*l.size*4)).toBe(true);
});

it('round trips Mauler portraits in Solo and keeps them out of zombie crowds', () => {
  const ref = capture();
  const actor = ref.actors[0]!;
  actor.soldier = false;
  actor.mauler = true;
  expect(maulerBody(extractLooks(ref, 100)[0]?.id)).toBe('mauler');
  actor.mauler = 'iron';
  ref.faceDetail = detailCrop(ref)!.project(new ArrayBuffer(FACE_SIZE * FACE_SIZE * 4));
  const [look] = extractLooks(ref, 100);
  expect(look?.faceDetail).toBe(ref.faceDetail);
  expect(look?.id).toBe('mauler-iron-100-0');
  expect(maulerBody(look?.id)).toBe('mauler-iron');
  expect(maulerBody(null)).toBe('mauler-iron');
  expect(maulerBody('mauler-tusk')).toBe('mauler');
  actor.mauler = 'windlass';
  const [windlass] = extractLooks(ref, 101);
  expect(windlass?.id).toBe('mauler-windlass-101-0');
  expect(maulerBody(null, 'windlass')).toBe('windlass');
  expect(maulerBody(windlass?.id)).toBe('windlass');
  expect(maulerBody(look?.id, 'windlass')).toBe('mauler-iron');
  actor.mauler = 'windlass-yoke';
  const [yoke] = extractLooks(ref, 102);
  expect(yoke?.id).toBe('mauler-windlass-yoke-102-0');
  expect(maulerBody(null, 'windlass-yoke')).toBe('windlass-yoke');
  expect(maulerBody(yoke?.id, 'windlass')).toBe('windlass-yoke');
  for (const look of ['harp', 'roar', 'piston', 'sinew', 'ring']) {
    expect(maulerBody('mauler-windlass-' + look, 'windlass-yoke')).toBe('windlass');
  }
  actor.mauler = 'windlass-bore';
  const [bore] = extractLooks(ref, 103);
  expect(bore?.id).toBe('mauler-windlass-bore-103-0');
  expect(maulerBody(null, 'windlass-bore')).toBe('windlass-bore');
  expect(maulerBody(bore?.id, 'windlass-yoke')).toBe('windlass-bore');
  for (const look of ['fault', 'spindle', 'stare', 'furrow', 'maw']) {
    expect(maulerBody('mauler-windlass-yoke-' + look, 'windlass-bore')).toBe('windlass-yoke');
  }
  const studio = (query: string) => maulerStudio(new URLSearchParams(
    'dream=1&room=1&dreamSolo=1&dreamMauler=1&' + query));
  expect(studio('dreamManual=1')).toBe(true);
  expect(studio('dreamLook=' + look!.id)).toBe(true);
  expect(studio('dreamLook=hollow')).toBe(false);
  expect(studio('dreamSoldier=1&dreamManual=1')).toBe(false);
  expect(crowdIds([{ id: look!.id, kept: 1 }], ['mauler-clay', 'hollow'], 2)).toEqual(['hollow']);
});

it('restores the skinned head details and keeps positive ControlNet distances', () => {
  const words = new Uint32Array([0x11123344, 0xbf000000, 0x11224488, 0x3f000000]);
  const restore = kitHeadPixels(words.buffer);
  expect(words[1]).toBe(0x3f000000);
  const image = new Uint32Array(2).fill(0xff141111);
  restore(image.buffer);
  expect([...image]).toEqual([0xff123344, 0xff141111]);
});

it.each(['windlass-raker', 'windlass-orb', 'windlass-iris', 'windlass-augur'])('reloads %s with its own head before matching the generic name', name => {
  expect(maulerBody(null, name)).toBe(name);
  expect(maulerBody('mauler-' + name + '-100-0', 'windlass')).toBe(name);
});

it('keeps the Iris slit clear but lets a Z roll replace the adjacent eye and cheek', () => {
  const ref = capture();
  const i = 40*ref.width! + 48;
  const depths = new Float32Array(ref.input);
  depths[2*i+1] = -.5;
  ref.pupilMask = new Uint8Array(ref.width! * ref.height!);
  kitHeadPixels(ref.input, ref.pupilMask)(ref.result);
  expect(depths[2*i+1]).toBe(.5);
  const face = detailCrop(ref)!.project(new ArrayBuffer(FACE_SIZE*FACE_SIZE*4));
  const alpha = (x: number) => face.pixels[(256*FACE_SIZE+x)*4+3];
  expect(alpha(256)).toBe(0);
  expect(alpha(272)).toBe(255);
  expect(alpha(310)).toBe(255);
});
