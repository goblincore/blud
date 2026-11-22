// scripts/zombie-hand-residual.ts — bake the zombie's HAND residual: the curled fingers carved into the mitten.
//
// The game marches the zombie's MITTEN hand (its `lod=far` set: palm, one finger-mass capsule, a straight thumb;
// CharacterEntry.lodAlways 'far'). This bakes the SDF of its CURLED hand (the `lod=near` set: four bent fingers and a
// thumb, the same field the CPU sees) on a grid round the left hand, in the body's REST frame, in the residual
// layer's 'mesh' format (webgpu/residual-volume.ts, from PR goblincore/blud#133): the shader pulls the mitten toward
// it by at most CLAMP, so the gaps between the fingers and their hooks come back where the mitten has none.
// MIRRORED: the body is symmetric at rest, so the grid holds the +x hand and the shader samples at |x|
// (volumePose0.w = 3).
//
//   npx tsx scripts/zombie-hand-residual.ts [h=0.002] [clamp=0.02] [band=0.04]
// Writes public/assets/lab/zombie-hand-residual.binz (gzipped r16float, x fastest) and
// src/lab/sdf-zombie/characters/zombie-hand-residual.json (the manifest).
import { readFileSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { parseBlob } from '../src/lab/sdf-zombie/blob-parse';
import { compileBlob, compileFace } from '../src/lab/sdf-zombie/blob-compile';
import { buildBody } from '../src/lab/sdf-zombie/build-body';
import { sdBody } from '../src/lab/sdf-zombie/validate';
import { lodSet } from '../src/lab/sdf-zombie/body-normal-bake/regions';
import type { Vec3 } from '../src/lab/sdf-zombie/types';

const [hS, clampS, bandS] = process.argv.slice(2);
const H = Number(hS ?? 0.002), CLAMP = Number(clampS ?? 0.02), BAND = Number(bandS ?? 0.04);
/** Box padding past the hand prims' reach, so the offset has faded before the box ends. */
const PAD = 0.035;

const src = readFileSync('src/lab/sdf-zombie/characters/zombie.blob', 'utf8');
const doc = parseBlob(src);
const built = buildBody(compileBlob(doc, compileFace(doc)));
const near = lodSet(built, 'near');

// The box: every left-side hand prim of both LOD sets (extremity or lod), plus its reach.
const lo: Vec3 = [Infinity, Infinity, Infinity], hi: Vec3 = [-Infinity, -Infinity, -Infinity];
for (const p of built.prims) {
  if (!(p.extremity || p.lod) || p.a[0] < 0) continue;
  const r = Math.max(p.radius, p.radiusB ?? p.radius) * Math.max(...p.scale);
  for (const e of [p.a, p.b]) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k]!, e[k]! - r); hi[k] = Math.max(hi[k]!, e[k]! + r); }
}
for (let k = 0; k < 3; k++) { lo[k] -= PAD; hi[k] += PAD; }
lo[0] = Math.max(lo[0]!, 0.001); // the +x half only (mirrored)
const dims = [0, 1, 2].map(k => Math.ceil((hi[k]! - lo[k]!) / H) + 1) as [number, number, number];
const [nx, ny, nz] = dims;
console.log(`box ${lo.map(v => v.toFixed(3))} .. ${hi.map(v => v.toFixed(3))}, ${nx}x${ny}x${nz} = ${(nx * ny * nz / 1e6).toFixed(2)} M voxels`);

// Half float of mesh SDF / band, as bake-residual.ts writes it.
const f32 = new Float32Array(1), u32 = new Uint32Array(f32.buffer);
const toHalf = (x: number): number => {
  f32[0] = x; const b = u32[0]!, s = (b >>> 16) & 0x8000, e = ((b >>> 23) & 0xff) - 127 + 15, m = b & 0x7fffff;
  if (e <= 0) return s;
  if (e >= 31) return s | 0x7c00;
  return (s | (e << 10)) + ((m + 0x1000) >>> 13);
};
const out = new Uint16Array(nx * ny * nz);
let band = 0;
const t0 = Date.now();
for (let k = 0; k < nz; k++) {
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const q: Vec3 = [lo[0]! + i * H, lo[1]! + j * H, lo[2]! + k * H];
    const dm = sdBody(q, near);
    if (Math.abs(dm) < BAND) band++;
    out[(k * ny + j) * nx + i] = toHalf(Math.max(-1, Math.min(1, dm / BAND)));
  }
  if (k % 10 === 0) process.stdout.write(`  slice ${k}/${nz} (${((Date.now() - t0) / 1000).toFixed(0)} s)\r`);
}
writeFileSync('public/assets/lab/zombie-hand-residual.binz', gzipSync(new Uint8Array(out.buffer), { level: 9 }));
writeFileSync('src/lab/sdf-zombie/characters/zombie-hand-residual.json',
  JSON.stringify({ dims, min: lo, h: H, clamp: CLAMP, band: BAND, format: 'mesh', mirror: true }, null, 1) + '\n');
console.log(`\nband voxels ${band}; wrote public/assets/lab/zombie-hand-residual.binz in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
