// @ts-expect-error — node:fs available in vitest via happy-dom/node
import { readFileSync, readdirSync } from 'node:fs';
// @ts-expect-error — node:path available in vitest via happy-dom/node
import { join } from 'node:path';
import * as THREE from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { createCrowdRecords } from './crowd-records';
import { createFlameCards } from './flame-cards';
import { markLive } from './mark-live';
import { createShotgunCasings } from './shotgun-casings';
import { createImpactSplashLayer } from './splash/layer';

describe('uploads happen only when something was written', () => {
  it('marks the live rows, replacing a range not yet uploaded', () => {
    const a = new THREE.InstancedBufferAttribute(new Float32Array(40), 4);
    markLive(a, 7); markLive(a, 3);
    expect(a.updateRanges).toEqual([{ start: 0, count: 12 }]);
    expect(a.version).toBe(2);
    const rows = new THREE.InstancedInterleavedBuffer(new Float32Array(64), 16);
    markLive(rows, 2, 16);
    expect(rows.updateRanges).toEqual([{ start: 0, count: 32 }]);
  });

  // three writes a DynamicDrawUsage buffer on every draw that binds it, changed or not (mark-live.ts).
  it('no game buffer asks for DynamicDrawUsage, except the disco stars (rewritten every frame they are drawn)', () => {
    const root = new URL('.', import.meta.url).pathname;
    const users = (readdirSync(root, { recursive: true }) as string[])
      .filter((f: string) => f.endsWith('.ts') && !f.endsWith('.test.ts') && /setUsage\([\w.]*DynamicDrawUsage/.test(readFileSync(join(root, f), 'utf8')));
    expect(users).toEqual(['game-disco.ts']);
  });

  it('a crowd record written after the flush is still uploaded', () => {
    const r = createCrowdRecords(2);
    r.alive(0, true); r.flush();
    expect(r.dirty).toBe(false);
    const flushed = r.attribute.version;
    r.flush();
    expect(r.attribute.version).toBe(flushed);
    r.alive(1, true);
    expect(r.attribute.version).toBeGreaterThan(flushed);
    const late = r.attribute.version;
    r.dirty = true;   // live-mesh.ts copies a record in place and says so
    expect(r.attribute.version).toBeGreaterThan(late);
  });

  it('an idle splash layer and idle flame cards mark nothing', () => {
    const layer = createImpactSplashLayer(), cards = createFlameCards({ maxBodies: 1 });
    const camera = new THREE.PerspectiveCamera();
    const versions = () => {
      const out: number[] = [];
      for (const root of [layer.object, cards.object]) root.traverse(o => {
        const m = o as THREE.InstancedMesh;
        if (!m.geometry) return;
        if (m.isInstancedMesh) out.push(m.instanceMatrix.version);
        for (const a of Object.values(m.geometry.attributes)) out.push((a as THREE.BufferAttribute).version);
      });
      return out;
    };
    try {
      const spray = layer.object.children.filter((o): o is THREE.InstancedMesh => (o as THREE.InstancedMesh).isInstancedMesh);
      layer.emit([0, 1, 0], [0, 1, 0], 7).time = 0.2;
      layer.sync(camera);
      expect(layer.dropletCount).toBeGreaterThan(0);
      expect(spray.some(m => m.instanceMatrix.updateRanges[0]?.count === layer.dropletCount * 16)).toBe(true);
      layer.clear(); layer.sync(camera); cards.update([], camera, 0);
      const before = versions();
      layer.sync(camera); cards.update([], camera, 1);
      expect(versions()).toEqual(before);
    } finally { layer.dispose(); cards.dispose(); }
  });

  it('a settled shell marks nothing', () => {
    const casings = createShotgunCasings(4);
    const mesh = casings.object.children[0] as THREE.InstancedMesh;
    casings.eject([0, 1, 0], [1, 0, 0]);
    for (let i = 0; i < 300; i++) casings.step(1 / 60);
    const rest = mesh.instanceMatrix.version;
    casings.step(1 / 60);
    expect(mesh.instanceMatrix.version).toBe(rest);
    casings.dispose();
  });
});
