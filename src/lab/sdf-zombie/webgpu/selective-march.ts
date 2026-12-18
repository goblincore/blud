// src/lab/sdf-zombie/webgpu/selective-march.ts
//
// Projects posed heads and wounds onto the original T16 lattice for selective crowd marching.
import * as THREE from 'three/webgpu';
import { woundWorldPos } from '../damage';
import type { ZombieActor } from './game-actor';
import { GAME_GRAPHICS } from './game-graphics';
import { LIVE_SAMPLING } from './two-phase.wgsl';

const params = new URLSearchParams(globalThis.location?.search ?? '');
const budgeted = GAME_GRAPHICS || ['budget', 'hybrid', 'tiered'].includes(params.get('selective') ?? '');
export const SELECTIVE = LIVE_SAMPLING && (budgeted || params.get('selective') === '1') && params.get('marchcompute') !== '0';
export const HYBRID = SELECTIVE && budgeted;
export const START_HYBRID = HYBRID && params.get('selective') === 'hybrid';
export const START_TIERED = HYBRID && params.get('selective') === 'tiered';
const TILE = 8;
const SIDE = 256;
const bits = SELECTIVE ? new Uint8Array(SIDE * SIDE) : null;
export const detailMap = bits ? new THREE.DataTexture(bits, SIDE, SIDE, THREE.RedFormat) : null;
if (detailMap) detailMap.needsUpdate = true;

export function markDisc(data: Uint8Array, stride: number, width: number, height: number,
  x: number, y: number, radius: number): void {
  // Distance to the nearest point of each tile, including partial tiles at the edges.
  const x1 = Math.min(Math.ceil(width / TILE) - 1, Math.floor((x + radius) / TILE));
  const y1 = Math.min(Math.ceil(height / TILE) - 1, Math.floor((y + radius) / TILE));
  for (let j = Math.max(0, Math.floor((y - radius) / TILE)); j <= y1; j++) {
    const dy = Math.max(0, Math.abs((j + 0.5) * TILE - y) - TILE / 2);
    for (let i = Math.max(0, Math.floor((x - radius) / TILE)); i <= x1; i++) {
      const dx = Math.max(0, Math.abs((i + 0.5) * TILE - x) - TILE / 2);
      if (dx * dx + dy * dy <= radius * radius) data[j * stride + i] = 255;
    }
  }
}

// Keep the nearest marked tiles to the crosshair when a heavily wounded
// crowd fills the view. Sort once per size, never per frame.
export function makeTileBudget(width: number, height: number, stride: number) {
  const cols = Math.ceil(width / TILE), rows = Math.ceil(height / TILE);
  const order = Array.from({ length: cols * rows }, (_, i) => Math.floor(i / cols) * stride + i % cols);
  const distance = (i: number) => ((i % stride + 0.5) * TILE - width / 2) ** 2
    + ((Math.floor(i / stride) + 0.5) * TILE - height / 2) ** 2;
  order.sort((a, b) => distance(a) - distance(b));
  const limit = Math.floor(width * height * 0.1 / (TILE * TILE));
  return { width, height, apply(data: Uint8Array) {
    let left = limit;
    for (const i of order) if (data[i] && --left < 0) data[i] = 0;
  } };
}
let budget: ReturnType<typeof makeTileBudget> | undefined;

// Rasterize a coarse depth proxy from the posed, tapered capsules. Four taps
// per tile keep this independent of the previous camera and of GPU readback.
// It is a sampling hint only. All actual surfaces are still evaluated by the SDF.
export function rasterCapsule(z: Float32Array, stride: number, rows: number,
  x: number, y: number, depth: number, radius: number,
  bx: number, by: number, bDepth: number, bRadius: number): void {
  const dx = bx - x, dy = by - y;
  const inv = 1 / Math.max(1e-6, dx * dx + dy * dy);
  const left = Math.max(0, Math.floor(Math.min(x - radius, bx - bRadius) / 4));
  const right = Math.min(stride - 1, Math.floor(Math.max(x + radius, bx + bRadius) / 4));
  const top = Math.max(0, Math.floor(Math.min(y - radius, by - bRadius) / 4));
  const bottom = Math.min(rows - 1, Math.floor(Math.max(y + radius, by + bRadius) / 4));
  for (let j = top; j <= bottom; j++) {
    const v = 4 * j + 2 - y;
    for (let i = left; i <= right; i++) {
      const u = 4 * i + 2 - x;
      const t = Math.min(1, Math.max(0, (u * dx + v * dy) * inv));
      const r = radius + t * (bRadius - radius);
      const a = u - t * dx, b = v - t * dy;
      if (a * a + b * b > r * r) continue;
      const k = j * stride + i;
      z[k] = Math.min(z[k]!, depth + t * (bDepth - depth));
    }
  }
}

// R8 values 0, 128 and 255 request one, two and four samples respectively.
// Run after the full-rate budget so the middle tier cannot evict a marked tile.
export function markEdges(mask: Uint8Array, stride: number, depth: Float32Array, cols: number, rows: number) {
  const pitch = 2 * cols;
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
    const tile = j * stride + i;
    if (mask[tile]) continue;
    const k = j * 2 * pitch + i * 2;
    const a = depth[k]!, b = depth[k+1]!, c = depth[k+pitch]!, d = depth[k+pitch+1]!;
    const near = Math.min(a,b,c,d), far = Math.max(a,b,c,d);
    // Untouched taps remain +Infinity. Promote mixed coverage and depth breaks.
    if (near < Infinity && far - near > 0.12 + 0.04 * near) mask[tile] = 128;
  }
}
let proxy: Float32Array | undefined;

export type PrepareDetail = (camera: THREE.PerspectiveCamera, width: number, height: number) => void;
export function prepareDetail(camera: THREE.PerspectiveCamera, width: number, height: number, actors: readonly ZombieActor[], tiered = false): void {
  if (!bits || !detailMap) return;
  bits.fill(0);
  const cols = Math.ceil(width / TILE), rows = Math.ceil(height / TILE);
  if (tiered) {
    if (proxy?.length !== 4 * cols * rows) proxy = new Float32Array(4 * cols * rows);
    proxy.fill(Infinity);
  }
  const v = camera.matrixWorldInverse.elements, p = camera.projectionMatrix.elements;
  function protect(x: number, y: number, z: number, radius: number) {
    const d = -(v[2]*x + v[6]*y + v[10]*z + v[14]);
    if (d < camera.near || d > 9) return;
    const sx = (1 + p[0]*(v[0]*x + v[4]*y + v[8]*z + v[12])/d - p[8]) * width/2;
    const sy = (1 - p[5]*(v[1]*x + v[5]*y + v[9]*z + v[13])/d + p[9]) * height/2;
    const projected = radius * p[5] * height / (2*d);
    if (projected < 1.5) return;
    markDisc(bits!, SIDE, width, height, sx, sy, Math.min(42, projected) + 5);
  }
  for (const actor of actors) {
    const { prims } = actor.posed();
    for (const prim of prims) {
      if (tiered && (!prim.op || prim.op === 'add')) {
        const { a, b } = prim;
        const da = -(v[2]*a[0] + v[6]*a[1] + v[10]*a[2] + v[14]);
        const db = -(v[2]*b[0] + v[6]*b[1] + v[10]*b[2] + v[14]);
        if (Math.min(da, db) >= camera.near && Math.min(da, db) < 12) {
          const fx = p[0]*width/2, fy = p[5]*height/2;
          const cx = (1-p[8])*width/2, cy = (1+p[9])*height/2;
          rasterCapsule(proxy!, 2*cols, 2*rows,
            cx + fx*(v[0]*a[0] + v[4]*a[1] + v[8]*a[2] + v[12])/da,
            cy - fy*(v[1]*a[0] + v[5]*a[1] + v[9]*a[2] + v[13])/da, da, fy*prim.radius/da,
            cx + fx*(v[0]*b[0] + v[4]*b[1] + v[8]*b[2] + v[12])/db,
            cy - fy*(v[1]*b[0] + v[5]*b[1] + v[9]*b[2] + v[13])/db, db, fy*(prim.radiusB ?? prim.radius)/db);
        }
      }
      if (prim.limb !== 'head' || prim.radius < 0.035) continue;
      const { a, b } = prim;
      protect((a[0]+b[0])/2, (a[1]+b[1])/2, (a[2]+b[2])/2, Math.max(0.115, prim.radius));
    }
    const wounds = actor.wounds();
    if (!wounds.length) continue;
    const yaw = actor.pose().yaw;
    for (const wound of wounds) {
      if (!prims[wound.primIdx]) continue;
      const [x,y,z] = woundWorldPos(prims, wound, yaw);
      protect(x, y, z, wound.radius * 1.4);
    }
  }
  if (budgeted) {
    if (budget?.width !== width || budget.height !== height) budget = makeTileBudget(width, height, SIDE);
    budget.apply(bits);
  }
  if (tiered) markEdges(bits, SIDE, proxy!, cols, rows);
  detailMap.needsUpdate = true;
}

// Read only from a paused benchmark. No GPU readback or synchronization on the draw path.
export function readDetailMap(width: number, height: number, middle = false) {
  if (!bits) return null;
  const rows = [];
  for (let y = 0; y < Math.ceil(height / TILE); y++) {
    rows.push(Array.from(bits.subarray(y * SIDE, y * SIDE + Math.ceil(width / TILE)), b => b === (middle ? 128 : 255) ? 1 : 0));
  }
  return rows;
}

// Group four 8x8 workgroups into a 16x16 square. Each group covers a distinct
// parity, so the three optional groups can skip the entire march in sparse tiles.
// -1 and 0/1 retain dense/two-phase. -2 through -5 select a single parity.
// -6 and -7 select opposite diagonals. The mask adds the remaining parities.
export function detailPhase(twoPhase: boolean, frame: number, sx: number, sy: number): number {
  return twoPhase ? -6 - (frame & 1) : -2 - sx - 2 * sy;
}

export const DETAIL_PIXEL = /* wgsl */ `fn detailPixel(
  origin: vec2<f32>, cell: vec2<f32>, phase: f32
) -> vec2<f32> {
  if (phase <= -2.0) {
    let c = vec2<i32>(cell);
    let q = (c / 16) * 16 + (c % 8) * 2 + (c / 8) % 2;
    return origin + vec2<f32>(q);
  }
  let row = origin.y + cell.y;
  let odd = f32((i32(row) + i32(phase)) & 1);
  return origin + vec2<f32>(select(cell.x, cell.x * 2.0 + odd, phase >= 0.0), cell.y);
}`;

export const DETAIL_GATE = /* wgsl */ `fn detailGate(
  tiles: texture_2d<f32>, p: vec2<i32>, phase: f32
) -> f32 {
  if (phase > -2.0) { return 1.0; }
  if (phase <= -6.0) {
    if (((p.x + p.y) & 1) == i32(-phase) - 6) { return 1.0; }
  } else if ((p.x & 1) + 2 * (p.y & 1) == i32(-phase) - 2) { return 1.0; }
  let tier = textureLoad(tiles, p / ${TILE}, 0).r;
  if (tier > 0.75) { return 1.0; }
  // The rotating base ray is always on this frame's diagonal. Only its
  // opposite is extra, so sparse reconstruction can still read its base taps.
  let base = i32(-phase) - 2;
  let diagonal = (base & 1) ^ (base >> 1u);
  return select(0.0, 1.0, tier > 0.25 && ((p.x + p.y) & 1) == diagonal);
}`;
