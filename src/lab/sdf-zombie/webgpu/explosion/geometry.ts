// src/lab/sdf-zombie/webgpu/explosion/geometry.ts
//
// Own the four GPU layers and write world-space billboard and shockwave vertices.

import * as THREE from 'three/webgpu';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import { createExplosionLookMaterial, makeExplosionLookUniforms } from './materials';
import { EXPLOSION_VFX_LIMITS } from './tuning';

/** Segments around the shockwave annulus (one quad each). */
export const RING_SEGMENTS = 48;
/** Annulus half-thickness as a fraction of its radius. */
const RING_THICKNESS_FRAC = 0.16;
const VERTS_PER_QUAD = 4;
const INDICES_PER_QUAD = 6;
const TAU = Math.PI * 2;

/** The 4 corners of a unit quad, CCW, paired with their uv. */
const QUAD_CORNERS: readonly (readonly [number, number, number, number])[] = [
  [-1, -1, 0, 0], [1, -1, 1, 0], [1, 1, 1, 1], [-1, 1, 0, 1],
];

/** One dynamic layer: the geometry the CPU refills, its attributes, and how
 *  many quads are live this frame. */
export interface Layer {
  pos: Float32Array;
  uv: Float32Array;
  burst: Float32Array;
  geo: THREE.BufferGeometry;
  mesh: THREE.Mesh;
  count: number;
}

function makeLayer(
  quads: number, material: MeshBasicNodeMaterial, name: string, renderOrder: number,
): Layer {
  const verts = quads * VERTS_PER_QUAD;
  const pos = new Float32Array(verts * 3);
  const uv = new Float32Array(verts * 2);
  const burst = new Float32Array(verts * 4);
  const geo = new THREE.BufferGeometry();
  const posAttr = new THREE.BufferAttribute(pos, 3);
  const uvAttr = new THREE.BufferAttribute(uv, 2);
  const burstAttr = new THREE.BufferAttribute(burst, 4);
  posAttr.setUsage(THREE.DynamicDrawUsage);
  uvAttr.setUsage(THREE.DynamicDrawUsage);
  burstAttr.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('position', posAttr);
  geo.setAttribute('aUv', uvAttr);
  geo.setAttribute('aBurst', burstAttr);
  // Unused by MeshBasicNodeMaterial's lighting model, but present so a future
  // normal-reading node cannot fault on a missing vertex buffer.
  geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(verts * 3), 3));
  const idx = new Uint32Array(quads * INDICES_PER_QUAD);
  for (let q = 0; q < quads; q++) {
    const v = q * VERTS_PER_QUAD;
    const i = q * INDICES_PER_QUAD;
    idx[i] = v; idx[i + 1] = v + 1; idx[i + 2] = v + 2;
    idx[i + 3] = v; idx[i + 4] = v + 2; idx[i + 5] = v + 3;
  }
  const idxAttr = new THREE.BufferAttribute(idx, 1);
  idxAttr.setUsage(THREE.StaticDrawUsage);
  geo.setIndex(idxAttr);
  geo.setDrawRange(0, 0);
  const mesh = new THREE.Mesh(geo, material);
  mesh.name = name;
  // Vertices are WORLD-space and the mesh never moves, so three's bounding-
  // sphere cull would test a stale sphere and remove the whole effect.
  mesh.frustumCulled = false;
  mesh.renderOrder = renderOrder;
  mesh.visible = false;
  mesh.matrixAutoUpdate = false;
  return { pos, uv, burst, geo, mesh, count: 0 };
}

/**
 * Write one camera-facing quad at quad slot `quad`. `rx`/`ry` are half
 * extents, `roll` rotates the quad inside the billboard plane. This is the
 * module's hot loop — a few hundred calls per frame at absolute worst.
 */
export function writeQuad(
  L: Layer, quad: number,
  cx: number, cy: number, cz: number,
  rx: number, ry: number, roll: number,
  rX: number, rY: number, rZ: number,
  uX: number, uY: number, uZ: number,
  seed: number, age: number, heat: number, glow: number,
): void {
  const c = Math.cos(roll);
  const s = Math.sin(roll);
  const vBase = quad * VERTS_PER_QUAD;
  for (let k = 0; k < 4; k++) {
    const corner = QUAD_CORNERS[k]!;
    const ox = corner[0] * rx;
    const oy = corner[1] * ry;
    const lx = ox * c - oy * s;
    const ly = ox * s + oy * c;
    const o = (vBase + k) * 3;
    L.pos[o] = cx + rX * lx + uX * ly;
    L.pos[o + 1] = cy + rY * lx + uY * ly;
    L.pos[o + 2] = cz + rZ * lx + uZ * ly;
    const po = (vBase + k) * 2;
    L.uv[po] = corner[2];
    L.uv[po + 1] = corner[3];
    const bo = (vBase + k) * 4;
    L.burst[bo] = seed;
    L.burst[bo + 1] = age;
    L.burst[bo + 2] = heat;
    L.burst[bo + 3] = glow;
  }
}

/**
 * Write one shockwave annulus as RING_SEGMENTS quads starting at `quad`.
 * `flat` lays it in the world XZ plane (a dome on the floor, seen edge-on);
 * otherwise it lies in the camera plane (an airburst shell, whose silhouette
 * is a circle). The flat case gets its own basis — reusing the camera basis
 * would collapse the annulus into a line.
 */
export function writeRing(
  L: Layer, quad: number,
  cx: number, cy: number, cz: number,
  radiusM: number, flat: boolean,
  camRX: number, camRY: number, camRZ: number,
  camUX: number, camUY: number, camUZ: number,
  seed: number, alpha: number, glow: number,
): void {
  const r0 = radiusM * (1 - RING_THICKNESS_FRAC);
  const r1 = radiusM * (1 + RING_THICKNESS_FRAC);
  const rX = flat ? 1 : camRX, rY = flat ? 0 : camRY, rZ = flat ? 0 : camRZ;
  const uX = flat ? 0 : camUX, uY = flat ? 0 : camUY, uZ = flat ? 1 : camUZ;
  for (let sIdx = 0; sIdx < RING_SEGMENTS; sIdx++) {
    const a0 = (sIdx / RING_SEGMENTS) * TAU;
    const a1 = ((sIdx + 1) / RING_SEGMENTS) * TAU;
    const u0 = sIdx / RING_SEGMENTS;
    const u1 = (sIdx + 1) / RING_SEGMENTS;
    const c0 = Math.cos(a0), s0 = Math.sin(a0);
    const c1 = Math.cos(a1), s1 = Math.sin(a1);
    const corners: readonly (readonly [number, number, number, number])[] = [
      [c0 * r0, s0 * r0, u0, 0],
      [c1 * r0, s1 * r0, u1, 0],
      [c1 * r1, s1 * r1, u1, 1],
      [c0 * r1, s0 * r1, u0, 1],
    ];
    const vBase = (quad + sIdx) * VERTS_PER_QUAD;
    for (let k = 0; k < 4; k++) {
      const q = corners[k]!;
      const o = (vBase + k) * 3;
      L.pos[o] = cx + rX * q[0] + uX * q[1];
      L.pos[o + 1] = cy + rY * q[0] + uY * q[1];
      L.pos[o + 2] = cz + rZ * q[0] + uZ * q[1];
      const po = (vBase + k) * 2;
      L.uv[po] = q[2];
      L.uv[po + 1] = q[3];
      const bo = (vBase + k) * 4;
      L.burst[bo] = seed;
      L.burst[bo + 1] = 0;
      L.burst[bo + 2] = alpha;
      L.burst[bo + 3] = glow;
    }
  }
}

export function createExplosionGeometry() {
  const L = EXPLOSION_VFX_LIMITS;
  const maxFireQuads = L.maxBursts * L.maxFirePerBurst;
  const maxSmokeQuads = L.maxBursts * L.maxSmokePerBurst;
  const maxEmberQuads = L.maxBursts * L.maxEmberPerBurst;
  const maxRingQuads = L.maxBursts * RING_SEGMENTS;

  const uniforms = makeExplosionLookUniforms();
  const fire = makeLayer(maxFireQuads, createExplosionLookMaterial('fire', uniforms),
    'ExplosionFire', 1);
  const smoke = makeLayer(maxSmokeQuads, createExplosionLookMaterial('smoke', uniforms),
    'ExplosionSmoke', 0);
  const ember = makeLayer(maxEmberQuads, createExplosionLookMaterial('ember', uniforms),
    'ExplosionEmbers', 2);
  const ring = makeLayer(maxRingQuads, createExplosionLookMaterial('ring', uniforms),
    'ExplosionShockwave', 3);

  const object = new THREE.Group();
  object.name = 'ExplosionVfx';
  // Smoke is painted FIRST, then the emissive layers over it: all four
  // materials have depthWrite off, so this is a pure ordering decision, and
  // dark smoke drawn over a white-hot core would eat the brightest part of
  // the burst.
  object.add(smoke.mesh, fire.mesh, ember.mesh, ring.mesh);
  object.matrixAutoUpdate = false;

  const layers = [smoke, fire, ember, ring];
  function upload() {
    for (const layer of layers) {
      layer.geo.setDrawRange(0, layer.count * INDICES_PER_QUAD);
      layer.mesh.visible = layer.count > 0;
      if (layer.count > 0) {
        (layer.geo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
        (layer.geo.getAttribute('aUv') as THREE.BufferAttribute).needsUpdate = true;
        (layer.geo.getAttribute('aBurst') as THREE.BufferAttribute).needsUpdate = true;
      }
    }
  }

  function dispose() {
    object.removeFromParent();
    for (const layer of layers) {
      layer.geo.dispose();
      (layer.mesh.material as THREE.Material).dispose();
    }
  }

  return { object, uniforms, fire, smoke, ember, ring, upload, dispose };
}
