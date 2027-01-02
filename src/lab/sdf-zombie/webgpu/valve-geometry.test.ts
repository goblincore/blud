import { describe, expect, it } from 'vitest';
import type { SectorDoorDef } from './sector-def';
import { valveMesh } from './valve-geometry';

const def: SectorDoorDef = { id: 'v', sector: 1, faces: [0, 1], a: [-0.95, 0], b: [0.95, 0], width: 1.9, depth: 0.4, height: 2.3, zones: [0, 1], style: 'valve', speed: 2, wait: 3, key: null };

describe('a muscle valve', () => {
  for (const sign of [1, -1]) {
    const m = valveMesh(def, 0, sign), at = (v: number, open: number) => [0, 1, 2].map(k => m.position[3 * v + k]! + open * m.travel[3 * v + k]!);
    const count = m.position.length / 3;
    it(`closes to a point and opens past a walking body (side ${sign})`, () => {
      const ring = (open: number) => Array.from({ length: count }, (_, v) => at(v, open));
      expect(Math.min(...ring(0).map(p => Math.hypot(p[0]!, p[1]! - 1.058)))).toBeLessThan(0.06);
      for (const p of ring(1)) if (p[1]! > 0.3 && p[1]! < 1.7) expect(Math.abs(p[0]!)).toBeGreaterThan(0.6);
      for (const p of ring(1)) if (Math.abs(p[0]!) < 0.35) expect(p[1]! < 0.1 || p[1]! > 1.85).toBe(true);
    });
    it(`its faces and normals look to its own side (side ${sign})`, () => {
      let good = 0;
      for (let i = 0; i < m.index.length; i += 3) {
        const [a, b, c] = [0, 1, 2].map(k => at(m.index[i + k]!, 0)) as [number[], number[], number[]];
        const nz = (b[0]! - a[0]!) * (c[1]! - a[1]!) - (b[1]! - a[1]!) * (c[0]! - a[0]!);
        if (nz * sign >= -1e-6) good++;
      }
      expect(good / (m.index.length / 3)).toBeGreaterThan(0.95);
      expect(m.normal.every(Number.isFinite) && m.openNormal.every(Number.isFinite)).toBe(true);
    });
  }
});
