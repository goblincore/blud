// docs/dev-notes/2026-12-03-pom-spike/bake-height.ts
//
// POM SPIKE (2026-12-03): bake a character's DETAIL HEIGHT into the alpha of a copy of its shipped body normal atlas.
//
//   npx tsx docs/dev-notes/2026-12-03-pom-spike/bake-height.ts zombie && python3 docs/dev-notes/2026-12-03-pom-spike/pack-height.py zombie
//     reads  public/assets/lab/<character>-body-n.json               (the shipped atlas's sidecar: its layout is checked)
//            src/lab/sdf-zombie/characters/<character>.blob / .detail
//     writes .lab-tmp/pom-spike/<character>-h.f32                    (raw heights; pack-height.py makes the PNG)
//
// THE HEIGHT is the same pair of skins the normal bake already finds (body-normal-bake/cpu-bake.ts texelNormals): per
// texel, the plain skin and the detailed skin along ONE ray from the region's axis point outward. h = |pd - P| - |pb - P|,
// how far the detail stands proud of the plain body (negative in a groove). It is not a height integrated back out of
// the normals: it is the displacement the .detail lines would have made if they had been marched.
//
// THE ENCODING (pack-height.py; read by march/body/blocks/post/body-pom.wgsl.ts under ?pom):
//   carve c = hMax - h >= 0, the depth BELOW THE MARCH SURFACE of the relief: the march surface is the top of the
//   shell, the detail's proudest point is flush with it, and everything else is carved in from there;
//   alpha = 255 - round(255 c / cRange), cRange = hMax - hMin (clamped to [0.5, 30] mm), misses alpha 255 (flush);
//   header row texel (W - 1, 0) = ('P', 'H', cRange in 0.01 mm as a 16-bit pair).
// Region-table texels stop at 1 + 5 * count, far short of W - 1. The rgb of every texel is the shipped bytes.
//
// The region layout is rebuilt from the bake command in the character's detail generator header (REGION_ARGS below)
// and checked against the shipped sidecar, so the height can only land in the band the normals were baked into.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bakeBodies, buildRegions, nearList, type Region, type RegionArgs } from '../../../src/lab/sdf-zombie/body-normal-bake/regions';
import { bakeShaderSource, BAKE_ENTRY } from '../../../src/lab/sdf-zombie/body-normal-bake/bake.wgsl';
import { packBakeBody } from '../../../src/lab/sdf-zombie/body-normal-bake/gpu-pack';
import { colAngle, rayDir, regionFrame, rowAxisPoint, type V } from '../../../src/lab/sdf-zombie/body-normal-bake/frame';
import { dawnDevice, compile } from '../../../scripts/lib/dawn-field';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

/** The shipped bakes' region arguments (scripts/<character>-detail-gen.ts headers). */
const REGION_ARGS: Record<string, RegionArgs> = {
  zombie: {
    torsoRows: 400,
    limbs: [
      'clavicle.l:0.3:1.1:0.12:104', 'upperArm.l:-0.05:0.3:0.10:72', 'foreArm.l:-0.15:1.25:0.10:284',
      'clavicle.r:0.3:1.1:0.12:104', 'upperArm.r:-0.05:0.3:0.10:72', 'foreArm.r:-0.15:1.25:0.10:284',
      'thigh.l:-0.2:0.35:0.14:168', 'shin.l:-0.15:0.15:0.11:100',
      'thigh.r:-0.2:0.35:0.14:168', 'shin.r:-0.15:0.15:0.11:100', 'neck:-0.3:0.9:0.09:128',
    ],
  },
  butcher: {
    torsoRows: 256,
    limbs: ['upperArm.l:0:1:0.15:96', 'foreArm.l:0:1:0.13:96', 'upperArm.r:0:1:0.15:96', 'foreArm.r:0:0.9:0.13:96'],
  },
};

/** bakeMain with the skins' DISTANCES out instead of their normals: outN[2k] = (|pb - P|, hit b, |pd - P|, hit d). */
const HEIGHT_ENTRY = /* wgsl */ `@compute @workgroup_size(64)
fn bakeMain(@builtin(global_invocation_id) id: vec3<u32>) {
  let width = bcfg.x;
  let k = id.x;
  if (k >= width * bcfg.z) { return; }
  let row = bcfg.y + k / width;
  let col = k % width;
  let P = rowsIn[row].xyz;
  let L = rowLists[row];
  let dir = cols[col].xyz;
  let r0 = bcfgF.x;
  let pb = bakeSkin(P, dir, r0, dataBase, L.x, L.y);
  let pd = bakeSkin(P, dir, r0, dataDetail, L.z, L.w);
  outN[2u * k] = vec4<f32>(length(pb.xyz - P), pb.w, length(pd.xyz - P), pd.w);
  outN[2u * k + 1u] = vec4<f32>(0.0);
}`;

const name = process.argv[2];
if (!name || !REGION_ARGS[name]) { console.error(`usage: bake-height.ts <${Object.keys(REGION_ARGS).join('|')}>`); process.exit(2); }
const CH = resolve(ROOT, 'src/lab/sdf-zombie/characters');
const { base, detail } = bakeBodies(readFileSync(resolve(CH, `${name}.blob`), 'utf8'), readFileSync(resolve(CH, `${name}.detail`), 'utf8'), name);
const { regions, height: TH } = buildRegions(base, REGION_ARGS[name]!);

const meta = JSON.parse(readFileSync(resolve(ROOT, `public/assets/lab/${name}-body-n.json`), 'utf8'));
const W: number = meta.width;
if (meta.height !== TH || meta.regions.length !== regions.length) throw new Error(`layout differs from the shipped ${name} atlas`);
regions.forEach((R, i) => {
  const S = meta.regions[i];
  const close = (a: V, b: number[]) => a.every((x, j) => Math.abs(x - b[j]!) < 2e-4);
  if (S.row0 !== R.row0 || S.rows !== R.rows || !close(R.head, S.head) || !close(R.tail, S.tail)) throw new Error(`region ${R.label} differs from the shipped sidecar`);
});

const gpu = await dawnDevice();
if (!gpu) throw new Error('no WebGPU adapter (npm install webgpu)');
const { device } = gpu;
const source = bakeShaderSource().replace(BAKE_ENTRY, HEIGHT_ENTRY);
if (!source.includes('length(pb.xyz - P)')) throw new Error('entry swap failed');
const pipeline = await compile(device, source, 'bakeMain');
const upload = (body: typeof base): GPUTexture => {
  const packed = packBakeBody(body);
  const tex = device.createTexture({ size: [packed.width, packed.height], format: 'rgba32float', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
  device.queue.writeTexture({ texture: tex }, packed.texels, { bytesPerRow: packed.width * 16, rowsPerImage: packed.height }, [packed.width, packed.height]);
  return tex;
};
const texB = upload(base), texD = upload(detail);

/** Per image texel: h in metres, NaN on a plain-skin miss. */
const H = new Float32Array(W * TH).fill(NaN);
const ROWS = 8;
async function bakeRegion(R: Region): Promise<void> {
  const F = regionFrame(R.head, R.tail);
  const rowsIn = new Float32Array(R.rows * 4), rowLists = new Uint32Array(R.rows * 4), list: number[] = [];
  for (let row = 0; row < R.rows; row++) {
    const P = rowAxisPoint(R.head, R.tail, row, R.rows);
    rowsIn.set(P, row * 4);
    const lb = nearList(base, R.limb, P, R.r0), ld = nearList(detail, R.limb, P, R.r0);
    rowLists.set([list.length, lb.length, list.length + lb.length, ld.length], row * 4);
    list.push(...lb, ...ld);
  }
  const cols = new Float32Array(W * 4);
  for (let col = 0; col < W; col++) cols.set(rayDir(F, colAngle(col, W)), col * 4);
  const buf = (data: ArrayBufferView, usage: number) => {
    const b = device.createBuffer({ size: Math.max(16, Math.ceil(data.byteLength / 4) * 4), usage: usage | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(b, 0, data as BufferSource);
    return b;
  };
  const S = GPUBufferUsage.STORAGE;
  const bufs = [buf(Uint32Array.from(list), S), buf(rowsIn, S), buf(rowLists, S), buf(cols, S)];
  const outBuf = device.createBuffer({ size: W * ROWS * 32, usage: S | GPUBufferUsage.COPY_SRC });
  const readBuf = device.createBuffer({ size: W * ROWS * 32, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
  const cfgBuf = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const cfgF = buf(new Float32Array([R.r0, 0, 0, 0]), GPUBufferUsage.UNIFORM);
  const bind = device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: texB.createView() }, { binding: 1, resource: texD.createView() },
      { binding: 2, resource: { buffer: bufs[0]! } }, { binding: 3, resource: { buffer: bufs[1]! } },
      { binding: 4, resource: { buffer: bufs[2]! } }, { binding: 5, resource: { buffer: bufs[3]! } },
      { binding: 6, resource: { buffer: outBuf } }, { binding: 7, resource: { buffer: cfgBuf } }, { binding: 8, resource: { buffer: cfgF } },
    ],
  });
  for (let r0 = 0; r0 < R.rows; r0 += ROWS) {
    const n = Math.min(ROWS, R.rows - r0);
    device.queue.writeBuffer(cfgBuf, 0, new Uint32Array([W, r0, n, 0]));
    const enc = device.createCommandEncoder();
    const pass = enc.beginComputePass();
    pass.setPipeline(pipeline); pass.setBindGroup(0, bind);
    pass.dispatchWorkgroups(Math.ceil(W * n / 64));
    pass.end();
    enc.copyBufferToBuffer(outBuf, 0, readBuf, 0, W * n * 32);
    device.queue.submit([enc.finish()]);
    await readBuf.mapAsync(GPUMapMode.READ, 0, W * n * 32);
    const out = new Float32Array(readBuf.getMappedRange(0, W * n * 32).slice(0));
    readBuf.unmap();
    for (let r = 0; r < n; r++) for (let col = 0; col < W; col++) {
      const k = (r * W + col) * 8;
      if (out[k + 1]! < 0.5) continue;
      // A detailed-skin miss keeps the plain skin (texelNormals' `?? pb`): no relief.
      H[(R.row0 + r0 + r) * W + col] = out[k + 3]! > 0.5 ? out[k + 2]! - out[k]! : 0;
    }
  }
  for (const b of [...bufs, outBuf, readBuf, cfgBuf, cfgF]) b.destroy();
}

const t0 = Date.now();
for (const R of regions) await bakeRegion(R);
texB.destroy(); texD.destroy(); device.destroy();

// The heights go out raw (float32, row-major W x TH, NaN where the plain skin was missed); pack-height.py packs them
// into the atlas copy (Node has no PNG decoder here, and the copy must keep the shipped rgb bytes exactly).
const outDir = resolve(ROOT, '.lab-tmp/pom-spike');
mkdirSync(outDir, { recursive: true });
writeFileSync(resolve(outDir, `${name}-h.f32`), Buffer.from(H.buffer));
writeFileSync(resolve(outDir, `${name}-h.json`), JSON.stringify({ width: W, height: TH }));
console.log(`bake-height: ${name} ${W}x${TH}, ${((Date.now() - t0) / 1000).toFixed(1)} s -> .lab-tmp/pom-spike/${name}-h.f32`);
