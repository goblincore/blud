// @ts-expect-error — node:fs available in vitest via happy-dom/node
import { readdirSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { SURFACE_LOOKS } from './webgpu/sector-materials';
import { EDGE_PRESETS, GROUND_PRESETS } from './webgpu/outdoor-presets';
import { ART_WALLS, SECTOR_WALLS, wallOf } from './wall-class';

/** The material names in a .glb: its first chunk is JSON. */
function materials(file: string): string[] {
  const b = readFileSync(file), json = JSON.parse(b.subarray(20, 20 + b.readUInt32LE(12)).toString('utf8')) as { materials?: { name?: string }[] };
  return (json.materials ?? []).map(m => m.name ?? '');
}

it('knows every sector surface kind', () => {
  expect(Object.keys(SURFACE_LOOKS).filter(k => !Object.hasOwn(SECTOR_WALLS, k))).toEqual([]);
});
it('knows every material in the shipped levels: add a new one to ART_WALLS', () => {
  const dir = 'public/assets/levels', files = (readdirSync(dir) as string[]).filter(f => ['night-train', 'the-wake', 'flat', 'flat-early'].some(l => f === `${l}.art.glb`));
  expect(files).toHaveLength(4);
  expect(files.flatMap(f => materials(`${dir}/${f}`).filter(m => !Object.hasOwn(ART_WALLS, m)).map(m => `${f}: ${m}`))).toEqual([]);
});
it('knows every outdoor ground and edge', () => {
  const tags = [...Object.keys(GROUND_PRESETS).flatMap(n => [`ground:${n}`, `path:${n}`]), ...Object.keys(EDGE_PRESETS).map(n => `edge:${n}`)];
  expect(tags.filter(t => !Object.hasOwn(ART_WALLS, t))).toEqual([]);
});
it('classes by sector kind first, then material name, else stone', () => {
  expect(wallOf('metalPlate', 'train.wool').kind).toBe('metal'); expect(wallOf(undefined, 'train.wood-worn').kind).toBe('wood');
  expect(wallOf(undefined, 'dress.velvet').kind).toBe('soft');
  for (const name of ['', 'new.thing', 'constructor']) expect(wallOf(undefined, name).kind).toBe('stone');
});
