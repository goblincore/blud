// @vitest-environment happy-dom
// src/lab/sdf-zombie/webgpu/saw-chain-motion.test.ts
//
// Verify the actual exported cutters stay rigid as they orbit the guide.
// @ts-expect-error — node:fs is available in Vitest but not in the app tsconfig.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Group, Mesh, Texture, Vector3 } from 'three/webgpu';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { SAW_LOOK } from './game-chainsaw';
import { SAW_POSE } from './chainsaw/pose';
import { makeSawChainMotion } from './chainsaw/chain-motion';

describe('saw chain teeth', () => {
  it('transports the teeth and their normals around the nose with a continuous, repeatable loop', async () => {
    const bytes = readFileSync('public/assets/lab/chainsaw.glb');
    // Texture decoding needs a browser. Use the real model geometry and exported UVs.
    const loader = new GLTFLoader().register(() => ({
      name: 'skipImageDecode', loadTexture: async () => new Texture(),
    }));
    const { scene } = await loader.parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '');
    const chain = scene.getObjectByName('Chain') as Mesh;
    const movement = makeSawChainMotion(chain)!;
    expect(movement.pitch).toBeCloseTo(SAW_LOOK.chainPitch, 6);
    const p = chain.geometry.getAttribute('position'), n = chain.geometry.getAttribute('normal');
    const uv = chain.geometry.getAttribute('uv');
    const links = chain.userData.track[4];
    expect(links).toBe(20);
    expect(movement.pitch).toBeGreaterThan(0.045);
    for (const hz of [30, 60]) {
      const travel = SAW_POSE.chainFull / (movement.pitch * hz);
      expect(Math.abs(travel - Math.round(travel))).toBeGreaterThan(0.08);
    }
    const top = new Vector3().fromBufferAttribute(p, 0);
    const normal = new Vector3().fromBufferAttribute(n, 0);
    const u = uv.getX(0);
    const end = Array.from({ length: p.count }, (_, i) => i).find(i =>
      Math.floor(uv.getX(i)) === Math.floor(u) && Math.abs(p.getY(i) - top.y) > 0.022)!;
    expect(end).toBeDefined();
    const size = top.distanceTo(new Vector3().fromBufferAttribute(p, end));
    movement.move(0.5);
    expect(p.getZ(0)).toBeCloseTo(top.z - movement.pitch / 2, 6);
    movement.move(links / 2);
    expect(p.getY(0)).toBeLessThan(0);
    expect(n.getY(0)).toBeCloseTo(-normal.y, 6);
    expect(n.getZ(0)).toBeCloseTo(-normal.z, 6);
    for (let phase = 0; phase < links; phase += 0.25) {
      movement.move(phase);
      const a = new Vector3().fromBufferAttribute(p, 0), b = new Vector3().fromBufferAttribute(p, end);
      expect(a.distanceTo(b)).toBeCloseTo(size, 6);
      expect(uv.getX(0)).toBe(u);
    }
    movement.move(links);
    expect(top.distanceTo(new Vector3().fromBufferAttribute(p, 0))).toBeLessThan(1e-6);
    expect(normal.distanceTo(new Vector3().fromBufferAttribute(n, 0))).toBeLessThan(1e-6);
  });

  it('leaves an older chain without a track to the scrolling texture fallback', () => {
    expect(makeSawChainMotion(new Group())).toBeNull();
  });
});
