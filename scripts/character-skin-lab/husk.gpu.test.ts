// scripts/character-skin-lab/husk.gpu.test.ts
//
// Check moving neck folds and the source of their paint in the Mauler projection shader.

import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { parityGpu } from '../body-normal-bake/gpu-parity-lib';
import { compile } from '../lib/dawn-field';
import { crowdLayout } from '../../src/lab/sdf-zombie/webgpu/dream-crowd';
import { restoreLook, type DreamLook } from '../../src/lab/sdf-zombie/webgpu/dream-looks';
import { FRAME_FLOATS, packMotion } from '../../src/lab/sdf-zombie/webgpu/dream-motion';
import { dreamCapture, dreamWarp } from '../../src/lab/sdf-zombie/webgpu/dream.wgsl';

const gpu = await parityGpu();

it.skipIf(!gpu)('compiles both capture views without the playback-only skin layers', async () => {
  for (const overlap of [false, true]) {
    await compile(gpu!.device, dreamCapture(640, 480, overlap), 'capture');
  }
});

function archive(name: string): DreamLook {
  return JSON.parse(readFileSync('public/assets/character-skin-lab/mauler-iron-' + name + '.json', 'utf8'));
}

async function probe(frame: Float32Array<ArrayBuffer>, body: string, entries: GPUBindGroupEntry[] = []) {
  const { device } = gpu!;
  const pipeline = await compile(device, dreamWarp(1024, 768, true, true) + /* wgsl */ `
    @group(0) @binding(14) var<storage, read_write> samples: array<vec4f>;
    @compute @workgroup_size(1) fn probe(@builtin(global_invocation_id) id: vec3u) {
      ${body}
    }`, 'probe');
  const size = 65 * 16;
  const pose = device.createBuffer({ size: frame.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const out = device.createBuffer({ size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
  const read = device.createBuffer({ size, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  try {
    device.queue.writeBuffer(pose, 0, frame);
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [
      { binding: 8, resource: { buffer: pose } }, { binding: 14, resource: { buffer: out } }, ...entries,
    ] }));
    pass.dispatchWorkgroups(65);
    pass.end();
    encoder.copyBufferToBuffer(out, 0, read, 0, size);
    device.queue.submit([encoder.finish()]);
    await read.mapAsync(GPUMapMode.READ);
    return new Float32Array(read.getMappedRange()).slice();
  } finally {
    read.destroy();
    out.destroy();
    pose.destroy();
  }
}

it.skipIf(!gpu).each(['husk', 'rivet', 'snarl'])('keeps one continuous projection from jaw to spine on %s', async name => {
  const husk = name === 'husk';
  const saved = { ...archive(name).actor, husk, ironNeck: !husk };
  const actor = structuredClone(saved);
  const head = actor.regions[0]!;
  head.center = [head.center[0] - .15, head.center[1], head.center[2]];
  head.orientation = [0, 0, 0, -1]; // Same rotation, opposite quaternion hemisphere.
  const frame = new Float32Array(FRAME_FLOATS);
  packMotion(frame, [actor], [saved], true);

  // Force both nearest-region choices from the jaw up to Husk's high
  // eye or the first stationary fold behind the other two skulls.
  const samples = await probe(frame, /* wgsl */ `
    let jaw = ${husk ? 'vec3f(-.12,1,.70)' : 'vec3f(-.12,1.04,.73)'};
    let top = ${husk ? 'vec3f(-.124,1.56,.489)' : 'vec3f(-.124,1.66,.32)'};
    let p = mix(jaw,top,f32(id.x)/64.0) + vec3f(-4.8,0,-7.25);
    let a = maulerSurface(p,0);
    let b = maulerSurface(p,1);
    samples[id.x] = vec4f(a.rest.x-p.x,distance(a.rest,b.rest),distance(a.local,b.local),a.rotation.w);
  `);
  expect(samples[0]).toBeCloseTo(.15, 5);
  expect(samples[32 * 4]).toBeGreaterThan(.01);
  expect(samples[32 * 4]).toBeLessThanOrEqual(husk ? .07 : .15);
  expect(samples[64 * 4]).toBeCloseTo(0, 5);
  for (let i = 0; i < samples.length; i += 4) {
    expect(samples[i+1]).toBeCloseTo(0, 5);
    expect(samples[i+2]).toBeCloseTo(0, 5);
    expect(samples[i+3]).toBeCloseTo(1, 5);
    if (i) expect(Math.abs(samples[i]! - samples[i-4]!)).toBeLessThan(husk ? .008 : .010);
  }
});

it.skipIf(!gpu).each(['rivet', 'snarl'])('fills the exposed %s arch with torso pixels only', async name => {
  const { device } = gpu!;
  const look = archive(name);
  const { cameras, width, height } = crowdLayout([look]);
  const { depth } = restoreLook(look);
  // Colour the real saved torso green. Any sample of the face, arm,
  // or background will contribute red, even through bilinear filtering.
  const pixels = new Uint32Array(width * height);
  for (let i = 0; i < pixels.length; i++) pixels[i] = (depth[2*i]! >>> 28) === 2 ? 0xff00ff00 : 0xff0000ff;
  const frame = new Float32Array(FRAME_FLOATS);
  packMotion(frame, [{ ...look.actor, ironNeck: true }], [look.actor], true);
  const camera = device.createBuffer({ size: cameras.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const paint = device.createTexture({ size: [width, height], format: 'rgba8unorm',
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
  try {
    device.queue.writeBuffer(camera, 0, cameras);
    device.queue.writeTexture({ texture: paint }, pixels, { bytesPerRow: width*4 }, [width, height]);
    const samples = await probe(frame, /* wgsl */ `
      let x = mix(-.38,.38,f32(id.x)/64.0);
      let p = vec3f(x,1.61-1.88*x*x,.30) + vec3f(-4.8,0,-7.25);
      let hit = PaintHit(p,i32(id.x%2u),vec4f(0,0,0,1),1);
      samples[id.x] = ironNeckPaint(hit,vec4f(0));
    `, [
      { binding: 4, resource: device.createSampler({ minFilter: 'linear', magFilter: 'linear' }) },
      { binding: 6, resource: paint.createView({ dimension: '2d-array' }) },
      { binding: 12, resource: { buffer: camera } },
    ]);
    for (let i = 0; i < samples.length; i += 4) {
      expect(samples[i]).toBe(0);
      expect(samples[i+1]).toBeGreaterThan(0);
      expect(samples[i+3]).toBe(1);
    }
  } finally {
    paint.destroy();
    camera.destroy();
  }
});
