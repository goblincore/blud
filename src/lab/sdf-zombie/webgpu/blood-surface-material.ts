// The surface blood material: one lit material per room that draws both the old geometry stains and the baked blood
// paint, so a level compiles one blood program per room, not two (boot cost, 2026-12-11).
//
// Lighting is the room's own lights node, as each kind had before; the look is the WGSL in surface-blood.wgsl.ts
// (bsSurface / bsRoughness / bsNormal pick the stain or the paint shading by the vertex's stainData.w). Every blood
// mesh carries the same six attributes (bloodSurfaceGeometry): three keys a program on the geometry's attribute
// names, so a stain decal and a paint overlay must match to share it.
import * as THREE from 'three/webgpu';
import { Fn, If, attribute, float, normalLocal, output, transformNormalToView, uv, vec4, wgslFn } from 'three/tsl';
import { BP_NORMAL_WGSL, BP_SHADE_WGSL } from './blood-paint.wgsl';
import { BS_NORMAL_WGSL, BS_ROUGHNESS_WGSL, BS_SURFACE_WGSL, SBFINISH_WGSL, SBHASH_WGSL, SBMASK_WGSL, SBNORMAL_WGSL,
  SBROUGHNESS_WGSL, SBSURFACE_WGSL } from './surface-blood.wgsl';

const hashFn = wgslFn(SBHASH_WGSL);
const maskFn = wgslFn(SBMASK_WGSL, [hashFn] as never);
const sbSurfaceFn = wgslFn(SBSURFACE_WGSL, [maskFn] as never);
const sbRoughFn = wgslFn(SBROUGHNESS_WGSL);
const sbNormalFn = wgslFn(SBNORMAL_WGSL, [maskFn] as never);
const bpShadeFn = wgslFn(BP_SHADE_WGSL);
const bpNormalFn = wgslFn(BP_NORMAL_WGSL);
const bsSurfaceFn = wgslFn(BS_SURFACE_WGSL, [sbSurfaceFn, bpShadeFn] as never);
const bsRoughFn = wgslFn(BS_ROUGHNESS_WGSL, [sbRoughFn] as never);
const bsNormalFn = wgslFn(BS_NORMAL_WGSL, [sbNormalFn, bpNormalFn] as never);
const finishFn = wgslFn(SBFINISH_WGSL);

type Node = ReturnType<typeof float>;
/** The paint's side of the material: its tile sample at this fragment offset by (x, y) texels (an explicit-level
 *  sample, so it may sit in the paint-only branch), its tile base, and the clock the fade-in counts on. Fresh nodes
 *  per call (one set per material). */
export interface PaintSampler { at(x: number, y: number): Node; base: Node; clock: Node }

/** A room's blood material. Without `paint` (?bloodpaint=0) it is the old stain material exactly. */
export function bloodSurfaceMaterial(lights: THREE.MeshStandardNodeMaterial['lightsNode'], paint: PaintSampler | null): THREE.MeshStandardNodeMaterial {
  const m = new THREE.MeshStandardNodeMaterial({ transparent: true, depthWrite: false, metalness: 0,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
  m.name = 'surface-blood-wetness';
  const data = attribute('stainData', 'vec4'), tangent = attribute('stainTangent', 'vec3');
  if (paint) {
    // the five tile samples only on paint vertices (stainData.w 0): (R, G, dR along u, dR along v); stains skip them
    const r = (x: number, y: number) => (paint.at(x, y) as unknown as { r: Node }).r;
    const packed = Fn(() => {
      const out = vec4(0, 0, 0, 0).toVar();
      If((data as unknown as { w: Node }).w.lessThan(0.5), () => {
        const c = paint.at(0, 0) as unknown as { r: Node; g: Node };
        out.assign(vec4(c.r, c.g, r(1, 0).sub(r(-1, 0)), r(0, 1).sub(r(0, -1))));
      });
      return out;
    })() as unknown as { z: Node; w: Node };
    m.colorNode = vec4(bsSurfaceFn({ p: uv(), data, paint: packed as never, base: paint.base, clock: paint.clock }) as never);
    m.roughnessNode = float(bsRoughFn({ data }) as never);
    m.normalNode = transformNormalToView(bsNormalFn({ p: uv(), data, n: normalLocal, tangent, dx: packed.z, dy: packed.w }) as never);
  } else {
    m.colorNode = vec4(sbSurfaceFn({ p: uv(), data }) as never);
    m.roughnessNode = float(sbRoughFn({ data }) as never);
    m.normalNode = transformNormalToView(sbNormalFn({ p: uv(), data, n: normalLocal, tangent }) as never);
  }
  m.outputNode = finishFn({ lit: output });
  m.lightsNode = lights;
  // A small dark-red readability floor, consistent with the airborne goo.
  m.emissive.setRGB(0.018, 0.0007, 0.0012);
  return m;
}

export interface BloodSoup {
  positions: number[]; normals: number[]; uvs: number[]; tangents: number[];
  /** Per vertex: (seed, born, look, 1) for a stain; omitted for paint (all 0). */
  data?: number[];
  /** Per vertex: the paint tile's texture layer; omitted for a stain (all 0). */
  layers?: number[];
}
/** A blood mesh's geometry with all six attributes, empty or not. */
export function bloodSurfaceGeometry(s: BloodSoup): THREE.BufferGeometry {
  const n = s.positions.length / 3, g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(s.positions, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(s.normals, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(s.uvs, 2));
  g.setAttribute('stainTangent', new THREE.Float32BufferAttribute(s.tangents, 3));
  g.setAttribute('stainData', new THREE.Float32BufferAttribute(s.data ?? new Array<number>(n * 4).fill(0), 4));
  g.setAttribute('paintLayer', new THREE.Float32BufferAttribute(s.layers ?? new Array<number>(n).fill(0), 1));
  return g;
}
