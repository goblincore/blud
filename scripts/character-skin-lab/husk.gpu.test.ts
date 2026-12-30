// scripts/character-skin-lab/husk.gpu.test.ts
//
// Check the moving fold from Husk's jaw to its high eye in the actual projection shader.

import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { parityGpu } from '../body-normal-bake/gpu-parity-lib';
import { compile } from '../lib/dawn-field';
import type { DreamLook } from '../../src/lab/sdf-zombie/webgpu/dream-looks';
import { FRAME_FLOATS, packMotion } from '../../src/lab/sdf-zombie/webgpu/dream-motion';
import { dreamWarp } from '../../src/lab/sdf-zombie/webgpu/dream.wgsl';

const gpu = await parityGpu();

it.skipIf(!gpu)('stretches a single projection between the moving skull and stationary socket', async () => {
  const { device } = gpu!;
  const look: DreamLook = JSON.parse(readFileSync('public/assets/character-skin-lab/mauler-iron-husk.json', 'utf8'));
  const saved = { ...look.actor, husk: true };
  const actor = structuredClone(saved);
  const head = actor.regions[0]!;
  head.center = [head.center[0] - .15, head.center[1], head.center[2]];
  head.orientation = [0, 0, 0, -1]; // Same rotation, opposite quaternion hemisphere.
  const frame = new Float32Array(FRAME_FLOATS);
  packMotion(frame, [actor], [saved], true);

  // At each point, force both nearest-region choices. They must agree
  // even when the live boundary moves across a captured detail.
  const pipeline = await compile(device, dreamWarp(1024, 768, true, true) + /* wgsl */ `
    @group(0) @binding(14) var<storage, read_write> samples: array<vec4f>;
    @compute @workgroup_size(1) fn probe(@builtin(global_invocation_id) id: vec3u) {
      let p = mix(vec3f(-.12,1,.70),vec3f(-.124,1.56,.489),f32(id.x)/64.0) + vec3f(-4.8,0,-7.25);
      let a = huskSurface(p,0);
      let b = huskSurface(p,1);
      samples[id.x] = vec4f(a.rest.x-p.x,distance(a.rest,b.rest),distance(a.local,b.local),a.rotation.w);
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
      { binding: 8, resource: { buffer: pose } }, { binding: 14, resource: { buffer: out } },
    ] }));
    pass.dispatchWorkgroups(65);
    pass.end();
    encoder.copyBufferToBuffer(out, 0, read, 0, size);
    device.queue.submit([encoder.finish()]);
    await read.mapAsync(GPUMapMode.READ);
    const samples = new Float32Array(read.getMappedRange());
    expect(samples[0]).toBeCloseTo(.15, 5); // The splints stay on the jaw.
    // The forehead shares the pull with the spine, up to the 7 cm limit.
    expect(samples[32 * 4]).toBeGreaterThan(.01);
    expect(samples[32 * 4]).toBeLessThanOrEqual(.07);
    expect(samples[64 * 4]).toBeCloseTo(0, 5);
    for (let i = 0; i < samples.length; i += 4) {
      expect(samples[i+1]).toBeCloseTo(0, 5);
      expect(samples[i+2]).toBeCloseTo(0, 5);
      expect(samples[i+3]).toBeCloseTo(1, 5);
      if (i) expect(Math.abs(samples[i]! - samples[i-4]!)).toBeLessThan(.008);
    }
  } finally {
    read.destroy();
    out.destroy();
    pose.destroy();
  }
});
