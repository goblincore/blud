// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { float, texture } from 'three/tsl';
import { bloodSurfaceGeometry, bloodSurfaceMaterial } from './blood-surface-material';

/** Every node object reachable from a material's colour, roughness and normal nodes. */
function walk(m: THREE.MeshStandardNodeMaterial): { textures: unknown[]; code: string } {
  const seen = new Set<object>(), textures: unknown[] = [];
  let code = '';
  const visit = (o: unknown, depth: number) => {
    if (!o || typeof o !== 'object' || seen.has(o) || depth > 40) return;
    seen.add(o);
    const n = o as Record<string, unknown>;
    if (n.isTextureNode) textures.push(o);
    if (typeof n.code === 'string') code += n.code + '\n';
    if (n.isTexture || n.isMaterial) return;
    for (const v of Object.values(n)) {
      if (Array.isArray(v)) for (const x of v) visit(x, depth + 1); else visit(v, depth + 1);
    }
  };
  for (const k of ['colorNode', 'roughnessNode', 'normalNode'] as const) visit(m[k], 0);
  return { textures, code };
}

describe('the surface blood material', () => {
  it('without paint is the old stain material: sbSurface / sbRoughness / sbNormal and no paint texture', () => {
    const w = walk(bloodSurfaceMaterial(null, null));
    expect(w.code).toMatch(/fn sbSurface/); expect(w.code).toMatch(/fn sbRoughness/); expect(w.code).toMatch(/fn sbNormal/);
    expect(w.code).not.toMatch(/fn bsSurface|fn bpShade/);
    expect(w.textures).toHaveLength(0);
  });
  it('with paint picks per vertex (bsSurface / bsRoughness / bsNormal); the samples wait for the paint branch', () => {
    const tex = texture(new THREE.DataArrayTexture(new Uint8Array(8), 1, 1, 1));
    let calls = 0;
    const w = walk(bloodSurfaceMaterial(null, { at: () => { calls++; return tex as never; }, base: float(0) as never, clock: float(0) as never }));
    expect(w.code).toMatch(/fn bsSurface/); expect(w.code).toMatch(/fn bsNormal/); expect(w.code).toMatch(/fn bsRoughness/);
    // built inside the If on stainData.w (at shader build), not up front where every stain pixel would pay for them
    expect(calls).toBe(0);
  });
  it('every blood geometry carries the same six attributes, paint defaults to stainData 0 and layer 0', () => {
    const g = bloodSurfaceGeometry({ positions: [0, 0, 0, 1, 0, 0, 0, 0, 1], normals: [0, 1, 0, 0, 1, 0, 0, 1, 0], uvs: [0, 0, 1, 0, 0, 1], tangents: [1, 0, 0, 1, 0, 0, 1, 0, 0] });
    expect(Object.keys(g.attributes).sort()).toEqual(['normal', 'paintLayer', 'position', 'stainData', 'stainTangent', 'uv']);
    expect(Array.from(g.getAttribute('stainData').array)).toEqual(new Array(12).fill(0));
    expect(Array.from(g.getAttribute('paintLayer').array)).toEqual([0, 0, 0]);
  });
});
